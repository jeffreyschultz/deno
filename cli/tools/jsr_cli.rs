// Copyright 2018-2026 the Deno authors. MIT license.

//! `deno publish` and `deno pack` run the jsr CLI
//! (https://github.com/jsr-io/cli). Deno type checks the package, then
//! downloads the pinned jsr binary and runs it.

use std::path::Path;
use std::path::PathBuf;
use std::sync::Arc;

use base64::Engine;
use base64::prelude::BASE64_STANDARD;
use deno_config::workspace::JsrPackageConfig;
use deno_core::anyhow::Context;
use deno_core::anyhow::bail;
use deno_core::error::AnyError;
use deno_core::url::Url;
use deno_lib::args::CaData;
use sha2::Digest;

use crate::args::ConfigFlag;
use crate::args::Flags;
use crate::args::PackFlags;
use crate::args::PublishFlags;
use crate::factory::CliFactory;
use crate::graph_util::CreatePublishGraphOptions;
use crate::http_util::HttpClient;
use crate::tools::lint::collect_no_slow_type_diagnostics;
use crate::type_checker::CheckOptions;
use crate::util::archive;
use crate::util::progress_bar::ProgressBar;
use crate::util::progress_bar::ProgressBarStyle;

/// The jsr CLI version Deno runs for `deno publish` and `deno pack`.
///
/// The version is pinned so every Deno binary runs the same jsr CLI and no
/// registry lookup is needed at run time. `cli/jsr_cli_sums.lock` holds the
/// SHA-256 digests of the release archives for this version and is the trust
/// anchor for downloads. To upgrade, bump this constant, update the
/// `# version:` directive and digests in `cli/jsr_cli_sums.lock`, and run the
/// `jsr_cli` unit tests and specs. See `doc/package-management.md`.
const JSR_CLI_VERSION: &str = "0.16.1";
const JSR_CLI_RELEASES_URL: &str = "https://github.com/jsr-io/cli/releases";
/// Committed SHA-256 digests of the jsr CLI release archives for
/// `JSR_CLI_VERSION`, in GNU `sha256sum` format. The unit tests check the
/// version directive and that every release target has a digest.
const JSR_CLI_SUMS: &str = include_str!("../jsr_cli_sums.lock");
/// The pinned jsr CLI does not define `--reload`, `--cached-only`, or
/// `--import-map`, so those flags stay on Deno's side. `DENO_DIR` is forwarded
/// through the environment instead.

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

/// Returns the path of the pinned jsr binary, downloading it into `DENO_DIR`
/// if needed. An already downloaded binary is reused without a network
/// request, so `deno publish` and `deno pack` work offline once the pinned
/// binary is in `DENO_DIR`.
async fn resolve_jsr_cli(factory: &CliFactory) -> Result<PathBuf, AnyError> {
  let dl_dir = factory.deno_dir()?.dl_folder_path().join("jsr-cli");
  let client = factory.http_client_provider().get_or_create()?;
  resolve_jsr_cli_in(&client, &dl_dir, JSR_CLI_RELEASES_URL).await
}

async fn resolve_jsr_cli_in(
  client: &HttpClient,
  dl_dir: &Path,
  releases_url: &str,
) -> Result<PathBuf, AnyError> {
  let exe_name = if cfg!(windows) { "jsr.exe" } else { "jsr" };
  let bin_path = dl_dir.join(JSR_CLI_VERSION).join(exe_name);
  if !bin_path.exists() {
    download_jsr_cli(client, &bin_path, releases_url)
      .await
      .with_context(|| {
        format!("Failed downloading the jsr CLI {JSR_CLI_VERSION}")
      })?;
  }
  Ok(bin_path)
}

/// Pick out the hex digest for `file` from a GNU `sha256sum`-style file. Each
/// line is `<hex>  <filename>` (optionally `<hex>  *<filename>` for binary
/// mode).
fn parse_sha256sum(contents: &str, file: &str) -> Option<String> {
  for line in contents.lines() {
    let mut parts = line.split_whitespace();
    // Skip blank / whitespace-only lines instead of bailing out of the
    // whole parse on the first empty line and quietly missing later entries.
    let Some(hex) = parts.next() else { continue };
    let Some(name) = parts.next() else { continue };
    if name.trim_start_matches('*') == file {
      return Some(hex.to_lowercase());
    }
  }
  None
}

async fn download_jsr_cli(
  client: &HttpClient,
  bin_path: &Path,
  releases_url: &str,
) -> Result<(), AnyError> {
  download_jsr_cli_with_sums(
    client,
    bin_path,
    releases_url,
    JSR_CLI_VERSION,
    JSR_CLI_SUMS,
  )
  .await
}

/// Downloads `jsr-<target>.zip` for `version`, checks it against the pinned
/// `sums` lock, and unpacks the binary at `bin_path`. The digest lookup happens
/// before the download, so a target without a pinned digest fails without
/// touching the network.
async fn download_jsr_cli_with_sums(
  client: &HttpClient,
  bin_path: &Path,
  releases_url: &str,
  version: &str,
  sums: &str,
) -> Result<(), AnyError> {
  let archive_name = format!("jsr-{}.zip", env!("TARGET"));
  let expected_hash =
    parse_sha256sum(sums, &archive_name).ok_or_else(|| {
      deno_core::anyhow::anyhow!(
        "no pinned SHA-256 for {archive_name} in cli/jsr_cli_sums.lock \
       (the jsr CLI v{version} release may not include this target; \
       refresh the lock file when bumping JSR_CLI_VERSION)"
      )
    })?;
  let archive_url: Url = format!(
    "{}/download/v{version}/{archive_name}",
    releases_url.trim_end_matches('/')
  )
  .parse()?;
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

  use deno_semver::Version;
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
    fn bytes(body: Vec<u8>) -> Self {
      Self {
        status: 200,
        content_type: "application/octet-stream",
        body,
      }
    }
  }

  struct TestHttpServer {
    base_url: Url,
    requests: Arc<Mutex<Vec<String>>>,
    handle: tokio::task::JoinHandle<()>,
  }

  impl TestHttpServer {
    async fn start(routes: HashMap<String, TestHttpResponse>) -> Self {
      let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
      let addr = listener.local_addr().unwrap();
      let routes = Arc::new(routes);
      let requests: Arc<Mutex<Vec<String>>> = Arc::default();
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
            requests.lock().unwrap().push(path.clone());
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

    fn requests(&self) -> Vec<String> {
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
  fn pinned_version_is_valid() {
    let version = Version::parse_from_npm(JSR_CLI_VERSION).unwrap();
    assert_eq!(version.to_string(), JSR_CLI_VERSION);
  }

  #[test]
  fn pinned_sums_lock_matches_pinned_version() {
    let directive = JSR_CLI_SUMS.lines().find_map(|line| {
      let rest = line.trim_start().strip_prefix('#')?.trim();
      let version = rest.strip_prefix("version:")?.trim();
      Some(version)
    });
    let expected = format!("v{JSR_CLI_VERSION}");
    assert_eq!(directive, Some(expected.as_str()));
  }

  #[test]
  fn pinned_sums_lock_covers_release_targets() {
    for target in [
      "aarch64-apple-darwin",
      "aarch64-pc-windows-msvc",
      "aarch64-unknown-linux-gnu",
      "aarch64-unknown-linux-musl",
      "x86_64-apple-darwin",
      "x86_64-pc-windows-msvc",
      "x86_64-unknown-linux-gnu",
      "x86_64-unknown-linux-musl",
    ] {
      let archive = format!("jsr-{target}.zip");
      let hash = parse_sha256sum(JSR_CLI_SUMS, &archive)
        .unwrap_or_else(|| panic!("missing digest for {archive}"));
      assert_eq!(hash.len(), 64, "{archive}");
      assert!(hash.chars().all(|c| c.is_ascii_hexdigit()), "{archive}");
    }
  }

  #[test]
  fn parse_sha256sum_handles_binary_mode_star() {
    let contents = "ABC123  *jsr-x.zip\n";
    assert_eq!(
      parse_sha256sum(contents, "jsr-x.zip").as_deref(),
      Some("abc123")
    );
    assert_eq!(parse_sha256sum(contents, "other.zip"), None);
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
  async fn resolve_jsr_cli_in_reuses_downloaded_binary_without_network() {
    let temp_dir = tempfile::TempDir::new().unwrap();
    let dl_dir = temp_dir.path().join("jsr-cli");
    let bin_path = dl_dir.join(JSR_CLI_VERSION).join(exe_name());
    std::fs::create_dir_all(bin_path.parent().unwrap()).unwrap();
    std::fs::write(&bin_path, b"fake jsr binary").unwrap();
    let server = TestHttpServer::start(HashMap::new()).await;
    let client = test_http_client();

    let resolved =
      resolve_jsr_cli_in(&client, &dl_dir, server.base_url.as_str())
        .await
        .unwrap();
    assert_eq!(resolved, bin_path);
    assert!(server.requests().is_empty());
  }

  #[tokio::test]
  async fn resolve_jsr_cli_in_reports_http_error() {
    let archive_name = format!("jsr-{}.zip", env!("TARGET"));
    let server = TestHttpServer::start(HashMap::new()).await;
    let client = test_http_client();
    let temp_dir = tempfile::TempDir::new().unwrap();
    let dl_dir = temp_dir.path().join("jsr-cli");

    let err = resolve_jsr_cli_in(&client, &dl_dir, server.base_url.as_str())
      .await
      .err()
      .unwrap();
    let message = format!("{err:#}");
    assert!(
      message
        .contains(&format!("Failed downloading the jsr CLI {JSR_CLI_VERSION}")),
      "{message}"
    );
    assert!(message.contains("Not Found"), "{message}");
    assert_eq!(
      server.requests(),
      [format!("/download/v{JSR_CLI_VERSION}/{archive_name}")]
    );
    assert!(!dl_dir.join(JSR_CLI_VERSION).join(exe_name()).exists());
  }

  #[tokio::test]
  async fn resolve_jsr_cli_in_reports_download_failure() {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    drop(listener);
    let client = test_http_client();
    let temp_dir = tempfile::TempDir::new().unwrap();
    let dl_dir = temp_dir.path().join("jsr-cli");

    let err = resolve_jsr_cli_in(&client, &dl_dir, &format!("http://{addr}"))
      .await
      .err()
      .unwrap();
    let message = format!("{err:#}");
    assert!(
      message
        .contains(&format!("Failed downloading the jsr CLI {JSR_CLI_VERSION}")),
      "{message}"
    );
  }

  #[tokio::test]
  async fn download_jsr_cli_verifies_pinned_sum_and_extracts() {
    let exe_name = exe_name();
    let archive_name = format!("jsr-{}.zip", env!("TARGET"));
    let binary = b"fake jsr binary";
    let archive = build_fake_zip(exe_name, binary);
    let sums = format!("{}  {archive_name}\n", sha256_hex(&archive));
    let route = format!("/download/v{JSR_CLI_VERSION}/{archive_name}");
    let mut routes = HashMap::new();
    routes.insert(route.clone(), TestHttpResponse::bytes(archive));
    let server = TestHttpServer::start(routes).await;
    let client = test_http_client();
    let temp_dir = tempfile::TempDir::new().unwrap();
    let bin_path = temp_dir
      .path()
      .join("jsr-cli")
      .join(JSR_CLI_VERSION)
      .join(exe_name);

    download_jsr_cli_with_sums(
      &client,
      &bin_path,
      server.base_url.as_str(),
      JSR_CLI_VERSION,
      &sums,
    )
    .await
    .unwrap();

    assert_eq!(std::fs::read(&bin_path).unwrap(), binary);
    #[cfg(unix)]
    {
      use std::os::unix::fs::PermissionsExt;
      let mode = std::fs::metadata(&bin_path).unwrap().permissions().mode();
      assert_ne!(mode & 0o111, 0, "jsr binary should be executable");
    }
    assert_eq!(server.requests(), [route]);
  }

  #[tokio::test]
  async fn download_jsr_cli_reports_checksum_mismatch() {
    let exe_name = exe_name();
    let archive_name = format!("jsr-{}.zip", env!("TARGET"));
    let archive = build_fake_zip(exe_name, b"fake jsr binary");
    let expected_hash = "0".repeat(64);
    let sums = format!("{expected_hash}  {archive_name}\n");
    let route = format!("/download/v{JSR_CLI_VERSION}/{archive_name}");
    let mut routes = HashMap::new();
    routes.insert(route.clone(), TestHttpResponse::bytes(archive));
    let server = TestHttpServer::start(routes).await;
    let client = test_http_client();
    let temp_dir = tempfile::TempDir::new().unwrap();
    let bin_path = temp_dir
      .path()
      .join("jsr-cli")
      .join(JSR_CLI_VERSION)
      .join(exe_name);

    let err = download_jsr_cli_with_sums(
      &client,
      &bin_path,
      server.base_url.as_str(),
      JSR_CLI_VERSION,
      &sums,
    )
    .await
    .unwrap_err();
    let message = format!("{err:#}");
    assert!(message.contains("Checksum mismatch"), "{message}");
    assert!(message.contains(&expected_hash), "{message}");
    assert!(message.contains(&route), "{message}");
    assert!(!bin_path.exists());
    assert_eq!(server.requests(), [route]);
  }

  #[tokio::test]
  async fn download_jsr_cli_requires_a_pinned_sum_before_network() {
    let archive_name = format!("jsr-{}.zip", env!("TARGET"));
    let server = TestHttpServer::start(HashMap::new()).await;
    let client = test_http_client();
    let temp_dir = tempfile::TempDir::new().unwrap();
    let bin_path = temp_dir
      .path()
      .join("jsr-cli")
      .join(JSR_CLI_VERSION)
      .join(exe_name());

    let err = download_jsr_cli_with_sums(
      &client,
      &bin_path,
      server.base_url.as_str(),
      JSR_CLI_VERSION,
      "# version: v0.16.1\n",
    )
    .await
    .unwrap_err();
    let message = format!("{err:#}");
    assert!(
      message.contains(&format!("no pinned SHA-256 for {archive_name}")),
      "{message}"
    );
    assert!(message.contains("cli/jsr_cli_sums.lock"), "{message}");
    assert!(server.requests().is_empty());
    assert!(!bin_path.exists());
  }
}
