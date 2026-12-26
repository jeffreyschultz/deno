// Copyright 2018-2026 the Deno authors. MIT license.

//! `deno publish` and `deno pack` run the jsr CLI
//! (https://github.com/jsr-io/cli). Deno type checks the package, then
//! downloads the newest compatible jsr binary and runs it.

use std::path::Path;
use std::path::PathBuf;
use std::sync::Arc;
use std::time::SystemTime;
use std::time::UNIX_EPOCH;

use base64::Engine;
use base64::prelude::BASE64_STANDARD;
use deno_config::workspace::JsrPackageConfig;
use deno_core::anyhow::Context;
use deno_core::anyhow::bail;
use deno_core::error::AnyError;
use deno_core::serde_json;
use deno_core::url::Url;
use deno_lib::args::CaData;
use deno_semver::Version;
use deno_semver::VersionReq;
use http::HeaderMap;
use http::HeaderValue;
use sha2::Digest;

use crate::args::ConfigFlag;
use crate::args::Flags;
use crate::args::PackFlags;
use crate::args::PublishFlags;
use crate::factory::CliFactory;
use crate::graph_util::CreatePublishGraphOptions;
use crate::http_util::HttpClient;
use crate::http_util::get_response_body_with_progress;
use crate::tools::lint::collect_no_slow_type_diagnostics;
use crate::type_checker::CheckOptions;
use crate::util::archive;
use crate::util::progress_bar::ProgressBar;
use crate::util::progress_bar::ProgressBarStyle;

/// The jsr CLI versions this Deno runs. Every version in the range must
/// accept the arguments built below.
const JSR_CLI_VERSION_REQ: &str = ">=0.16.0 <1.0.0";
const JSR_CLI_RELEASES_URL: &str = "https://github.com/jsr-io/cli/releases";
/// The jsr CLI `>=0.16.0 <1.0.0` does not define `--reload`,
/// `--cached-only`, or `--import-map`, so those flags stay on Deno's side.
/// `DENO_DIR` is forwarded through the environment instead.
const JSR_CLI_VERSION_CACHE_FILE: &str = "version-cache.json";
const JSR_CLI_VERSION_CACHE_TTL_SECS: u64 = 24 * 60 * 60;
const NPM_ABBREVIATED_PACKUMENT_ACCEPT: &str =
  "application/vnd.npm.install-v1+json";

pub async fn publish(
  flags: Arc<Flags>,
  publish_flags: PublishFlags,
) -> Result<i32, AnyError> {
  let mut args = vec!["publish".to_string()];
  push_flag(&mut args, "--dry-run", publish_flags.dry_run);
  push_flag(
    &mut args,
    "--allow-slow-types",
    publish_flags.allow_slow_types,
  );
  push_flag(&mut args, "--allow-dirty", publish_flags.allow_dirty);
  push_flag(&mut args, "--no-provenance", publish_flags.no_provenance);
  if let Some(version) = &publish_flags.set_version {
    args.extend(["--set-version".to_string(), version.clone()]);
  }
  push_shared_args(&mut args, &flags);

  let factory = CliFactory::from_flags(flags.clone());
  let deno_dir_root = factory.deno_dir().ok().map(|dir| dir.root.clone());
  let mut envs = jsr_cli_envs(&flags, deno_dir_root.as_deref());
  if let Some(token) = publish_flags.token {
    envs.push(("JSR_TOKEN", token));
  }
  type_check_packages(&factory, publish_flags.allow_slow_types, true).await?;
  run_jsr_cli(&factory, args, envs).await
}

pub async fn pack(
  flags: Arc<Flags>,
  pack_flags: PackFlags,
) -> Result<i32, AnyError> {
  let mut args = vec!["pack".to_string()];
  if let Some(output) = &pack_flags.output {
    args.extend(["--output".to_string(), output.clone()]);
  }
  push_flag(&mut args, "--dry-run", pack_flags.dry_run);
  push_flag(&mut args, "--allow-slow-types", pack_flags.allow_slow_types);
  push_flag(&mut args, "--allow-dirty", pack_flags.allow_dirty);
  if let Some(version) = &pack_flags.set_version {
    args.extend(["--set-version".to_string(), version.clone()]);
  }
  push_flag(&mut args, "--no-source-maps", pack_flags.no_source_maps);
  if !pack_flags.files.ignore.is_empty() {
    args.push(format!("--ignore={}", pack_flags.files.ignore.join(",")));
  }
  push_shared_args(&mut args, &flags);
  if !pack_flags.files.include.is_empty() {
    args.push("--".to_string());
    args.extend(pack_flags.files.include.iter().cloned());
  }

  let factory = CliFactory::from_flags(flags.clone());
  let deno_dir_root = factory.deno_dir().ok().map(|dir| dir.root.clone());
  let envs = jsr_cli_envs(&flags, deno_dir_root.as_deref());
  type_check_packages(&factory, pack_flags.allow_slow_types, false).await?;
  run_jsr_cli(&factory, args, envs).await
}

fn push_flag(args: &mut Vec<String>, flag: &str, enabled: bool) {
  if enabled {
    args.push(flag.to_string());
  }
}

/// The config, unstable feature and log level flags.
fn push_shared_args(args: &mut Vec<String>, flags: &Flags) {
  match &flags.config_flag {
    ConfigFlag::Discover => {}
    ConfigFlag::Path(path) => {
      args.extend(["--config".to_string(), path.clone()]);
    }
    ConfigFlag::Disabled => args.push("--no-config".to_string()),
  }
  push_flag(
    args,
    "--unstable-sloppy-imports",
    flags.unstable_config.sloppy_imports,
  );
  push_flag(
    args,
    "--unstable-raw-imports",
    flags.unstable_config.raw_imports,
  );
  match flags.log_level {
    Some(log::Level::Error | log::Level::Warn) => args.push("--quiet".into()),
    Some(log::Level::Debug) => args.push("--log-level=debug".into()),
    Some(log::Level::Trace) => args.push("--log-level=trace".into()),
    Some(log::Level::Info) | None => {}
  }
}

fn jsr_cli_envs(
  flags: &Flags,
  deno_dir_root: Option<&Path>,
) -> Vec<(&'static str, String)> {
  let mut envs = Vec::new();
  if let Some(root) = deno_dir_root {
    envs.push(("DENO_DIR", root.to_string_lossy().into_owned()));
  }
  match &flags.ca_data {
    Some(CaData::File(path)) => envs.push(("DENO_CERT", path.clone())),
    Some(CaData::Bytes(bytes)) => envs.push((
      "DENO_CERT",
      format!("base64:{}", BASE64_STANDARD.encode(bytes)),
    )),
    None => {}
  }
  envs
}

/// Type checks the packages like `deno publish` and `deno pack` always did,
/// as the jsr CLI doesn't type check. Problems only the jsr CLI reports, like
/// slow types or a missing config file, are left to it.
async fn type_check_packages(
  factory: &CliFactory,
  allow_slow_types: bool,
  check_public_api: bool,
) -> Result<(), AnyError> {
  let cli_options = factory.cli_options()?;
  if !cli_options.type_check_mode().is_true() {
    return Ok(());
  }
  let packages = cli_options.start_dir.jsr_packages_for_publish();
  if packages.is_empty() {
    return Ok(());
  }

  // type checks the source of the packages
  let build_fast_check_graph = check_public_api && !allow_slow_types;
  let graph = factory
    .module_graph_creator()
    .await?
    .create_publish_graph(CreatePublishGraphOptions {
      packages: &packages,
      build_fast_check_graph,
      validate_graph: true,
      skip_unanalyzable_exports: false,
    })
    .await?;
  if !build_fast_check_graph || has_slow_types(&graph, &packages)? {
    return Ok(());
  }

  // type checks the public API output, as a temporary measure until we know
  // that it's reliable and stable
  let mut diagnostics_by_folder =
    factory.type_checker().await?.check_diagnostics(
      graph,
      CheckOptions {
        build_fast_check_graph: false, // already built
        lib: cli_options.ts_type_lib_window(),
        reload: cli_options.reload_flag(),
        type_check_mode: cli_options.type_check_mode(),
        log_roots: false,
      },
    )?;
  // ignore unused (type) parameter diagnostics that may occur due to fast
  // check not having function body implementations
  for result in diagnostics_by_folder.by_ref() {
    let check_diagnostics = result?.filter(|d| d.include_when_remote());
    if check_diagnostics.has_diagnostic() {
      bail!(
        concat!(
          "Failed ensuring public API type output is valid.\n\n",
          "{:#}\n\n",
          "You may have discovered a bug in Deno. Please open an issue at: ",
          "https://github.com/denoland/deno/issues/"
        ),
        check_diagnostics
      );
    }
  }
  Ok(())
}

fn has_slow_types(
  graph: &deno_graph::ModuleGraph,
  packages: &[JsrPackageConfig],
) -> Result<bool, AnyError> {
  for package in packages {
    let export_urls = package.config_file.resolve_export_value_urls()?;
    if !collect_no_slow_type_diagnostics(graph, &export_urls).is_empty() {
      return Ok(true);
    }
  }
  Ok(false)
}

async fn run_jsr_cli(
  factory: &CliFactory,
  args: Vec<String>,
  envs: Vec<(&'static str, String)>,
) -> Result<i32, AnyError> {
  let bin_path =
    match std::env::var_os("JSR_BIN_PATH").filter(|path| !path.is_empty()) {
      Some(path) => PathBuf::from(path),
      None => resolve_jsr_cli(factory).await?,
    };
  log::debug!("Running {} {}", bin_path.display(), args.join(" "));
  let status = tokio::process::Command::new(&bin_path)
    .args(&args)
    .envs(envs)
    .status()
    .await
    .with_context(|| format!("Failed running {}", bin_path.display()))?;
  Ok(status.code().unwrap_or(1))
}

/// Returns the path of the newest jsr binary in `JSR_CLI_VERSION_REQ`,
/// downloading it into `DENO_DIR` if needed. Falls back to the newest
/// downloaded one when the version can't be resolved, like when offline.
async fn resolve_jsr_cli(factory: &CliFactory) -> Result<PathBuf, AnyError> {
  let version_req = VersionReq::parse_from_npm(JSR_CLI_VERSION_REQ).unwrap();
  let dl_dir = factory.deno_dir()?.dl_folder_path().join("jsr-cli");
  let client = factory.http_client_provider().get_or_create()?;
  let registry_url = factory.npmrc()?.get_registry_url("jsr").clone();

  resolve_jsr_cli_in(
    &client,
    &registry_url,
    &version_req,
    &dl_dir,
    JSR_CLI_RELEASES_URL,
  )
  .await
}

async fn resolve_jsr_cli_in(
  client: &HttpClient,
  registry_url: &Url,
  version_req: &VersionReq,
  dl_dir: &Path,
  releases_url: &str,
) -> Result<PathBuf, AnyError> {
  let version =
    resolve_version(client, registry_url, version_req, dl_dir).await?;
  let exe_name = if cfg!(windows) { "jsr.exe" } else { "jsr" };
  let bin_path = dl_dir.join(version.to_string()).join(exe_name);
  if !bin_path.exists() {
    download_jsr_cli(client, &version, &bin_path, releases_url)
      .await
      .with_context(|| format!("Failed downloading the jsr CLI {version}"))?;
  }
  Ok(bin_path)
}

/// Uses the cached version while it is fresh, resolves it from the registry
/// otherwise, and falls back to the newest downloaded version when the
/// registry can't be reached.
async fn resolve_version(
  client: &HttpClient,
  registry_url: &Url,
  version_req: &VersionReq,
  dl_dir: &Path,
) -> Result<Version, AnyError> {
  let cache_path = dl_dir.join(JSR_CLI_VERSION_CACHE_FILE);
  if let Some(version) =
    read_cached_version(&cache_path, registry_url, version_req, now_unix_secs())
  {
    log::debug!("Using cached jsr CLI version {version}");
    return Ok(version);
  }
  match resolve_newest_version(client, registry_url, version_req).await {
    Ok(version) => {
      write_cached_version(
        &cache_path,
        registry_url,
        &version,
        now_unix_secs(),
      );
      Ok(version)
    }
    Err(err) => match newest_downloaded_version(dl_dir, version_req) {
      Some(version) => {
        log::debug!("Using downloaded jsr CLI {version}: {err:#}");
        Ok(version)
      }
      None => Err(err.context("Failed resolving the jsr CLI")),
    },
  }
}

/// Resolves the version from the `jsr` npm package, which is published for
/// every release of the jsr CLI. Requests the abbreviated packument so the
/// response stays small.
async fn resolve_newest_version(
  client: &HttpClient,
  registry_url: &Url,
  version_req: &VersionReq,
) -> Result<Version, AnyError> {
  #[derive(serde::Deserialize)]
  struct PackageInfo {
    versions: serde_json::Map<String, serde_json::Value>,
  }

  let url = registry_url.join("jsr")?;
  let data = download_abbreviated_packument(client, &url)
    .await
    .with_context(|| {
      format!("Failed downloading the jsr CLI version list from {url}")
    })?;
  let info: PackageInfo = serde_json::from_slice(&data)
    .with_context(|| format!("Invalid jsr CLI version list from {url}"))?;
  info
    .versions
    .keys()
    .filter_map(|version| Version::parse_from_npm(version).ok())
    .filter(|version| version_req.matches(version))
    .max()
    .with_context(|| {
      format!("No jsr CLI version matches {JSR_CLI_VERSION_REQ}")
    })
}

async fn download_abbreviated_packument(
  client: &HttpClient,
  url: &Url,
) -> Result<Vec<u8>, AnyError> {
  let mut headers = HeaderMap::new();
  headers.insert(
    http::header::ACCEPT,
    HeaderValue::from_static(NPM_ABBREVIATED_PACKUMENT_ACCEPT),
  );
  let response = client.send(url, headers).await?;
  let status = response.status();
  if !status.is_success() {
    bail!("HTTP {status} from {url}");
  }
  let (_, body) = get_response_body_with_progress(response, None).await?;
  Ok(body)
}

#[derive(serde::Serialize, serde::Deserialize)]
struct VersionCache {
  registry_url: String,
  version: String,
  resolved_at: u64,
}

fn now_unix_secs() -> u64 {
  SystemTime::now()
    .duration_since(UNIX_EPOCH)
    .map(|duration| duration.as_secs())
    .unwrap_or_default()
}

fn read_cached_version(
  cache_path: &Path,
  registry_url: &Url,
  version_req: &VersionReq,
  now_secs: u64,
) -> Option<Version> {
  let text = std::fs::read_to_string(cache_path).ok()?;
  let cache: VersionCache = serde_json::from_str(&text).ok()?;
  if cache.registry_url != registry_url.as_str() {
    return None;
  }
  if now_secs.saturating_sub(cache.resolved_at) > JSR_CLI_VERSION_CACHE_TTL_SECS
  {
    return None;
  }
  let version = Version::parse_from_npm(&cache.version).ok()?;
  version_req.matches(&version).then_some(version)
}

fn write_cached_version(
  cache_path: &Path,
  registry_url: &Url,
  version: &Version,
  resolved_at: u64,
) {
  let cache = VersionCache {
    registry_url: registry_url.to_string(),
    version: version.to_string(),
    resolved_at,
  };
  let result = (|| -> Result<(), AnyError> {
    if let Some(parent) = cache_path.parent() {
      std::fs::create_dir_all(parent)?;
    }
    std::fs::write(cache_path, serde_json::to_string(&cache)?)?;
    Ok(())
  })();
  if let Err(err) = result {
    log::debug!("Failed writing the jsr CLI version cache: {err:#}");
  }
}

fn newest_downloaded_version(
  dl_dir: &Path,
  version_req: &VersionReq,
) -> Option<Version> {
  std::fs::read_dir(dl_dir)
    .ok()?
    .filter_map(|entry| entry.ok())
    .filter_map(|entry| {
      Version::parse_from_npm(entry.file_name().to_str()?).ok()
    })
    .filter(|version| version_req.matches(version))
    .max()
}

async fn download_jsr_cli(
  client: &HttpClient,
  version: &Version,
  bin_path: &Path,
  releases_url: &str,
) -> Result<(), AnyError> {
  let archive_name = format!("jsr-{}.zip", env!("TARGET"));
  let archive_url: Url = format!(
    "{}/download/v{version}/{archive_name}",
    releases_url.trim_end_matches('/')
  )
  .parse()?;
  let checksum_url: Url = format!("{archive_url}.sha256sum").parse()?;

  let checksum = client.download_text(checksum_url).await?;
  // formatted as "<hash>  <filename>"
  let expected_hash = checksum
    .split_whitespace()
    .next()
    .unwrap_or_default()
    .to_lowercase();
  let archive_data = {
    let progress_bars = ProgressBar::new(ProgressBarStyle::DownloadBars);
    let progress = progress_bars.update(archive_url.as_str());
    client
      .download_with_progress_and_retries(
        archive_url.clone(),
        &Default::default(),
        &progress,
      )
      .await?
      .into_bytes()?
  };
  let actual_hash =
    faster_hex::hex_string(&sha2::Sha256::digest(&archive_data));
  if actual_hash != expected_hash {
    bail!(
      "Checksum mismatch for {archive_url}.\n  Expected: {expected_hash}\n  Actual:   {actual_hash}"
    );
  }

  let version_dir = bin_path.parent().unwrap();
  let dl_dir = version_dir.parent().unwrap();
  std::fs::create_dir_all(dl_dir)?;
  // unpack next to the destination, then move it into place, so that a
  // concurrent run never sees a partial binary
  let temp_dir = tempfile::TempDir::new_in(dl_dir)?;
  let exe_name = bin_path.file_name().unwrap().to_str().unwrap();
  let unpacked = archive::unpack_into_dir(archive::UnpackArgs {
    exe_name,
    archive_name: &archive_name,
    archive_data: &archive_data,
    dest_path: temp_dir.path(),
  })?;
  #[cfg(unix)]
  {
    use std::os::unix::fs::PermissionsExt;
    std::fs::set_permissions(
      &unpacked,
      std::fs::Permissions::from_mode(0o755),
    )?;
  }
  std::fs::create_dir_all(version_dir)?;
  if let Err(err) = std::fs::rename(&unpacked, bin_path)
    && !bin_path.exists()
  {
    return Err(err.into());
  }
  Ok(())
}

#[cfg(test)]
mod test {
  use std::collections::HashMap;
  use std::io::Write;
  use std::sync::Arc;
  use std::sync::Mutex;

  use tokio::io::AsyncReadExt;
  use tokio::io::AsyncWriteExt;
  use tokio::net::TcpListener;

  use super::*;
  use crate::http_util::HttpClientProvider;

  struct TestHttpResponse {
    status: u16,
    content_type: &'static str,
    body: Vec<u8>,
  }

  impl TestHttpResponse {
    fn json(body: impl Into<String>) -> Self {
      Self {
        status: 200,
        content_type: "application/json",
        body: body.into().into_bytes(),
      }
    }

    fn text(body: impl Into<String>) -> Self {
      Self {
        status: 200,
        content_type: "text/plain",
        body: body.into().into_bytes(),
      }
    }

    fn bytes(body: Vec<u8>) -> Self {
      Self {
        status: 200,
        content_type: "application/octet-stream",
        body,
      }
    }

    fn status(status: u16, body: &str) -> Self {
      Self {
        status,
        content_type: "text/plain",
        body: body.as_bytes().to_vec(),
      }
    }
  }

  #[derive(Clone, Debug)]
  struct RecordedRequest {
    path: String,
    accept: Option<String>,
  }

  struct TestHttpServer {
    base_url: Url,
    requests: Arc<Mutex<Vec<RecordedRequest>>>,
    handle: tokio::task::JoinHandle<()>,
  }

  impl TestHttpServer {
    async fn start(routes: HashMap<String, TestHttpResponse>) -> Self {
      let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
      let addr = listener.local_addr().unwrap();
      let routes = Arc::new(routes);
      let requests: Arc<Mutex<Vec<RecordedRequest>>> = Arc::default();
      let server_requests = requests.clone();
      let handle = tokio::spawn(async move {
        loop {
          let Ok((mut stream, _)) = listener.accept().await else {
            break;
          };
          let routes = routes.clone();
          let requests = server_requests.clone();
          tokio::spawn(async move {
            let mut request = Vec::new();
            let mut chunk = [0u8; 1024];
            loop {
              let Ok(count) = stream.read(&mut chunk).await else {
                return;
              };
              if count == 0 {
                return;
              }
              request.extend_from_slice(&chunk[..count]);
              if request.windows(4).any(|window| window == b"\r\n\r\n") {
                break;
              }
            }
            let text = String::from_utf8_lossy(&request);
            let path = text
              .lines()
              .next()
              .and_then(|line| line.split_whitespace().nth(1))
              .unwrap_or("/")
              .to_string();
            let accept = text.lines().find_map(|line| {
              let (name, value) = line.split_once(':')?;
              if name.eq_ignore_ascii_case("accept") {
                Some(value.trim().to_string())
              } else {
                None
              }
            });
            requests.lock().unwrap().push(RecordedRequest {
              path: path.clone(),
              accept,
            });
            let response = routes.get(&path);
            let (status, content_type, body) = match response {
              Some(response) => (
                response.status,
                response.content_type,
                response.body.as_slice(),
              ),
              None => (404, "text/plain", b"not found".as_slice()),
            };
            let reason = http::StatusCode::from_u16(status)
              .ok()
              .and_then(|status| status.canonical_reason())
              .unwrap_or("Error");
            let head = format!(
              "HTTP/1.1 {status} {reason}\r\nContent-Type: {content_type}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
              body.len()
            );
            let _ = stream.write_all(head.as_bytes()).await;
            let _ = stream.write_all(body).await;
            let _ = stream.shutdown().await;
          });
        }
      });
      let base_url = Url::parse(&format!("http://{addr}/")).unwrap();
      Self {
        base_url,
        requests,
        handle,
      }
    }

    fn requests(&self) -> Vec<RecordedRequest> {
      self.requests.lock().unwrap().clone()
    }
  }

  impl Drop for TestHttpServer {
    fn drop(&mut self) {
      self.handle.abort();
    }
  }

  fn test_http_client() -> HttpClient {
    HttpClientProvider::new(None, None).get_or_create().unwrap()
  }

  fn packument_json(versions: &[&str]) -> String {
    let mut versions_map = serde_json::Map::new();
    for version in versions {
      versions_map.insert((*version).to_string(), serde_json::json!({}));
    }
    serde_json::json!({ "name": "jsr", "versions": versions_map }).to_string()
  }

  fn exe_name() -> &'static str {
    if cfg!(windows) { "jsr.exe" } else { "jsr" }
  }

  fn build_fake_zip(exe_name: &str, contents: &[u8]) -> Vec<u8> {
    let mut buf = Vec::new();
    let mut writer = zip::ZipWriter::new(std::io::Cursor::new(&mut buf));
    writer
      .start_file(exe_name, zip::write::SimpleFileOptions::default())
      .unwrap();
    writer.write_all(contents).unwrap();
    writer.finish().unwrap();
    buf
  }

  fn sha256_hex(data: &[u8]) -> String {
    faster_hex::hex_string(&sha2::Sha256::digest(data))
  }

  #[test]
  fn version_req_parses() {
    VersionReq::parse_from_npm(JSR_CLI_VERSION_REQ).unwrap();
  }

  #[test]
  fn shared_args() {
    let mut args = Vec::new();
    let mut flags = Flags {
      config_flag: ConfigFlag::Path("deno.jsonc".to_string()),
      log_level: Some(log::Level::Debug),
      ..Default::default()
    };
    flags.unstable_config.sloppy_imports = true;
    push_shared_args(&mut args, &flags);
    assert_eq!(
      args,
      [
        "--config",
        "deno.jsonc",
        "--unstable-sloppy-imports",
        "--log-level=debug"
      ]
    );
  }

  #[test]
  fn envs_forward_deno_dir_and_cert() {
    let flags = Flags::default();
    let deno_dir = Some(Path::new("/cache/deno"));
    assert_eq!(
      jsr_cli_envs(&flags, deno_dir),
      [("DENO_DIR", "/cache/deno".to_string())]
    );
    assert!(jsr_cli_envs(&flags, None).is_empty());

    let mut flags = Flags {
      ca_data: Some(CaData::File("/certs/ca.pem".to_string())),
      ..Default::default()
    };
    assert_eq!(
      jsr_cli_envs(&flags, deno_dir),
      [
        ("DENO_DIR", "/cache/deno".to_string()),
        ("DENO_CERT", "/certs/ca.pem".to_string())
      ]
    );

    flags.ca_data = Some(CaData::Bytes(b"pem".to_vec()));
    assert_eq!(
      jsr_cli_envs(&flags, deno_dir),
      [
        ("DENO_DIR", "/cache/deno".to_string()),
        (
          "DENO_CERT",
          format!("base64:{}", BASE64_STANDARD.encode(b"pem"))
        )
      ]
    );
  }

  #[tokio::test]
  async fn resolve_newest_version_requests_abbreviated_packument() {
    let mut routes = HashMap::new();
    routes.insert(
      "/jsr".to_string(),
      TestHttpResponse::json(packument_json(&[
        "0.15.0", "0.16.0", "0.16.1", "1.0.0",
      ])),
    );
    let server = TestHttpServer::start(routes).await;
    let client = test_http_client();
    let version_req = VersionReq::parse_from_npm(JSR_CLI_VERSION_REQ).unwrap();

    let version =
      resolve_newest_version(&client, &server.base_url, &version_req)
        .await
        .unwrap();
    assert_eq!(version.to_string(), "0.16.1");

    let requests = server.requests();
    assert_eq!(requests.len(), 1);
    assert_eq!(requests[0].path, "/jsr");
    assert_eq!(
      requests[0].accept.as_deref(),
      Some(NPM_ABBREVIATED_PACKUMENT_ACCEPT)
    );
  }

  #[tokio::test]
  async fn resolve_newest_version_reports_http_error() {
    let mut routes = HashMap::new();
    routes.insert(
      "/jsr".to_string(),
      TestHttpResponse::status(503, "service unavailable"),
    );
    let server = TestHttpServer::start(routes).await;
    let client = test_http_client();
    let version_req = VersionReq::parse_from_npm(JSR_CLI_VERSION_REQ).unwrap();

    let err = resolve_newest_version(&client, &server.base_url, &version_req)
      .await
      .err()
      .unwrap();
    let message = format!("{err:#}");
    assert!(
      message.contains("Failed downloading the jsr CLI version list"),
      "{message}"
    );
    assert!(message.contains("503"), "{message}");
    assert!(message.contains(server.base_url.as_str()), "{message}");
  }

  #[tokio::test]
  async fn resolve_version_uses_cache_and_downloaded_fallback() {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    drop(listener);
    let registry_url = Url::parse(&format!("http://{addr}/")).unwrap();
    let client = test_http_client();
    let version_req = VersionReq::parse_from_npm(JSR_CLI_VERSION_REQ).unwrap();
    let temp_dir = tempfile::TempDir::new().unwrap();
    let dl_dir = temp_dir.path().join("jsr-cli");

    // No cache and no downloaded binary: the error names the registry and
    // what failed.
    let err = resolve_version(&client, &registry_url, &version_req, &dl_dir)
      .await
      .err()
      .unwrap();
    let message = format!("{err:#}");
    assert!(
      message.contains("Failed resolving the jsr CLI"),
      "{message}"
    );
    assert!(
      message.contains("Failed downloading the jsr CLI version list"),
      "{message}"
    );
    assert!(message.contains(registry_url.as_str()), "{message}");

    // Downloaded binaries: uses the newest version in range and ignores
    // files and folders that are not versions.
    for name in ["0.15.0", "0.16.0", "0.16.1", "not-a-version"] {
      std::fs::create_dir_all(dl_dir.join(name)).unwrap();
    }
    std::fs::write(dl_dir.join(JSR_CLI_VERSION_CACHE_FILE), "stale").unwrap();
    let version =
      resolve_version(&client, &registry_url, &version_req, &dl_dir)
        .await
        .unwrap();
    assert_eq!(version.to_string(), "0.16.1");

    // A downloaded binary is used directly when offline.
    let bin_path = dl_dir.join("0.16.1").join(exe_name());
    std::fs::write(&bin_path, b"fake").unwrap();
    std::fs::remove_file(dl_dir.join(JSR_CLI_VERSION_CACHE_FILE)).unwrap();
    let resolved = resolve_jsr_cli_in(
      &client,
      &registry_url,
      &version_req,
      &dl_dir,
      "http://127.0.0.1:1",
    )
    .await
    .unwrap();
    assert_eq!(resolved, bin_path);

    // A fresh cache entry is reused without a network request.
    let cache_path = dl_dir.join(JSR_CLI_VERSION_CACHE_FILE);
    let now = now_unix_secs();
    write_cached_version(&cache_path, &registry_url, &version, now);
    let cached = resolve_version(&client, &registry_url, &version_req, &dl_dir)
      .await
      .unwrap();
    assert_eq!(cached, version);

    // Expired, other registry, out-of-range, and corrupt cache entries are
    // ignored.
    write_cached_version(&cache_path, &registry_url, &version, 1_000);
    assert_eq!(
      read_cached_version(
        &cache_path,
        &registry_url,
        &version_req,
        1_000 + JSR_CLI_VERSION_CACHE_TTL_SECS + 1
      ),
      None
    );
    assert_eq!(
      read_cached_version(&cache_path, &registry_url, &version_req, 1_000),
      Some(version.clone())
    );
    let other_registry = Url::parse("http://127.0.0.1:1/").unwrap();
    assert_eq!(
      read_cached_version(&cache_path, &other_registry, &version_req, 1_000),
      None
    );
    let out_of_range = Version::parse_from_npm("1.2.0").unwrap();
    write_cached_version(&cache_path, &registry_url, &out_of_range, 1_000);
    assert_eq!(
      read_cached_version(&cache_path, &registry_url, &version_req, 1_000),
      None
    );
    std::fs::write(&cache_path, "not json").unwrap();
    assert_eq!(
      read_cached_version(&cache_path, &registry_url, &version_req, 1_000),
      None
    );
  }

  #[tokio::test]
  async fn resolve_jsr_cli_downloads_extracts_and_reuses_cached_binary() {
    let exe_name = exe_name();
    let archive_name = format!("jsr-{}.zip", env!("TARGET"));
    let binary = b"fake jsr binary";
    let archive = build_fake_zip(exe_name, binary);
    let checksum = format!("{}  {archive_name}\n", sha256_hex(&archive));
    let mut routes = HashMap::new();
    routes.insert(
      "/jsr".to_string(),
      TestHttpResponse::json(packument_json(&["0.15.0", "0.16.0", "0.16.1"])),
    );
    routes.insert(
      format!("/download/v0.16.1/{archive_name}"),
      TestHttpResponse::bytes(archive),
    );
    routes.insert(
      format!("/download/v0.16.1/{archive_name}.sha256sum"),
      TestHttpResponse::text(checksum),
    );
    let server = TestHttpServer::start(routes).await;
    let client = test_http_client();
    let version_req = VersionReq::parse_from_npm(JSR_CLI_VERSION_REQ).unwrap();
    let temp_dir = tempfile::TempDir::new().unwrap();
    let dl_dir = temp_dir.path().join("jsr-cli");
    let releases_url = server.base_url.as_str().trim_end_matches('/');

    let bin_path = resolve_jsr_cli_in(
      &client,
      &server.base_url,
      &version_req,
      &dl_dir,
      releases_url,
    )
    .await
    .unwrap();
    assert_eq!(bin_path, dl_dir.join("0.16.1").join(exe_name));
    assert_eq!(std::fs::read(&bin_path).unwrap(), binary);
    #[cfg(unix)]
    {
      use std::os::unix::fs::PermissionsExt;
      let mode = std::fs::metadata(&bin_path).unwrap().permissions().mode();
      assert_ne!(mode & 0o111, 0, "jsr binary should be executable");
    }
    let requests = server.requests();
    assert_eq!(
      requests
        .iter()
        .map(|request| request.path.clone())
        .collect::<Vec<_>>(),
      [
        "/jsr".to_string(),
        format!("/download/v0.16.1/{archive_name}.sha256sum"),
        format!("/download/v0.16.1/{archive_name}"),
      ]
    );
    assert!(dl_dir.join(JSR_CLI_VERSION_CACHE_FILE).exists());

    // The second call reuses the version cache and the extracted binary.
    let second = resolve_jsr_cli_in(
      &client,
      &server.base_url,
      &version_req,
      &dl_dir,
      releases_url,
    )
    .await
    .unwrap();
    assert_eq!(second, bin_path);
    assert_eq!(server.requests().len(), requests.len());
  }

  #[tokio::test]
  async fn resolve_jsr_cli_reports_checksum_mismatch() {
    let exe_name = exe_name();
    let archive_name = format!("jsr-{}.zip", env!("TARGET"));
    let archive = build_fake_zip(exe_name, b"fake jsr binary");
    let expected_hash = "0".repeat(64);
    let mut routes = HashMap::new();
    routes.insert(
      "/jsr".to_string(),
      TestHttpResponse::json(packument_json(&["0.16.1"])),
    );
    routes.insert(
      format!("/download/v0.16.1/{archive_name}"),
      TestHttpResponse::bytes(archive),
    );
    routes.insert(
      format!("/download/v0.16.1/{archive_name}.sha256sum"),
      TestHttpResponse::text(format!("{expected_hash}  {archive_name}\n")),
    );
    let server = TestHttpServer::start(routes).await;
    let client = test_http_client();
    let version_req = VersionReq::parse_from_npm(JSR_CLI_VERSION_REQ).unwrap();
    let temp_dir = tempfile::TempDir::new().unwrap();
    let dl_dir = temp_dir.path().join("jsr-cli");

    let err = resolve_jsr_cli_in(
      &client,
      &server.base_url,
      &version_req,
      &dl_dir,
      server.base_url.as_str().trim_end_matches('/'),
    )
    .await
    .err()
    .unwrap();
    let message = format!("{err:#}");
    assert!(
      message.contains("Failed downloading the jsr CLI 0.16.1"),
      "{message}"
    );
    assert!(message.contains("Checksum mismatch"), "{message}");
    assert!(message.contains(&expected_hash), "{message}");
    assert!(
      message.contains(&format!("/download/v0.16.1/{archive_name}")),
      "{message}"
    );
    assert!(!dl_dir.join("0.16.1").join(exe_name).exists());
  }
}
