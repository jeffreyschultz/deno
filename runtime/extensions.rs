// Copyright 2018-2026 the Deno authors. MIT license.

//! Canonical builder for every runtime extension stack.
//!
//! The snapshot, eager `snapshot_info`, main worker (including the
//! unconfigured warm-boot runtime), and web worker stacks all come from
//! [`build_extension_stack`]. Extension order, op sets, and the lazy-init
//! argument order ([`warm_boot_extension_args`]) are defined in one place so
//! the four modes cannot drift. Each mode passes explicit options.

use std::rc::Rc;
use std::sync::Arc;

use deno_cache::CreateCache;
use deno_core::Extension;
use deno_core::ExtensionArguments;
use deno_core::ModuleSpecifier;
use deno_cron::CronHandlerImpl;
use deno_fs::FileSystem;
use deno_io::Stdio;
use deno_napi::DenoRtNativeAddonLoaderRc;
use deno_node::ExtNodeSys;
use deno_node::NodeExtInitServices;
use deno_os::ExitCode;
use deno_process::NpmProcessStateProviderRc;
use deno_resolver::npm::DenoInNpmPackageChecker;
use deno_resolver::npm::NpmResolver;
use deno_tls::RootCertStoreProvider;
use deno_tls::TlsKeys;
use deno_web::BlobStoreTrait;
use deno_web::InMemoryBroadcastChannel;
use node_resolver::InNpmPackageChecker;
use node_resolver::NpmPackageFolderResolver;

use crate::ops;
use crate::ops::bootstrap::SnapshotOptions;
use crate::shared::runtime;
use crate::worker::FormatJsErrorFn;
use crate::worker::WorkerOptions;
use crate::worker::WorkerServiceOptions;

type WebOptions<TInNpmPackageChecker, TNpmPackageFolderResolver, TExtNodeSys> =
  WebWorkerStackOptions<
    TInNpmPackageChecker,
    TNpmPackageFolderResolver,
    TExtNodeSys,
  >;

pub(crate) struct SnapshotStackOptions {
  pub snapshot_options: SnapshotOptions,
}

pub(crate) struct WorkerStackOptions {
  pub has_snapshot: bool,
  pub unconfigured_runtime: bool,
}

pub(crate) struct WebWorkerStackOptions<
  TInNpmPackageChecker: InNpmPackageChecker,
  TNpmPackageFolderResolver: NpmPackageFolderResolver,
  TExtNodeSys: ExtNodeSys,
> {
  pub main_module: ModuleSpecifier,
  pub blob_store: Arc<dyn BlobStoreTrait>,
  pub broadcast_channel: InMemoryBroadcastChannel,
  pub user_agent: String,
  pub no_legacy_abort: bool,
  pub root_cert_store_provider: Option<Arc<dyn RootCertStoreProvider>>,
  pub unsafely_ignore_certificate_errors: Option<Vec<String>>,
  pub create_cache: Option<CreateCache>,
  pub seed: Option<u64>,
  pub deno_rt_native_addon_loader: Option<DenoRtNativeAddonLoaderRc>,
  pub fs: Arc<dyn FileSystem>,
  pub npm_process_state_provider: Option<NpmProcessStateProviderRc>,
  pub node_services: Option<
    NodeExtInitServices<
      TInNpmPackageChecker,
      TNpmPackageFolderResolver,
      TExtNodeSys,
    >,
  >,
  pub create_web_worker_cb: Arc<ops::worker_host::CreateWebWorkerCb>,
  pub format_js_error_fn: Option<Arc<FormatJsErrorFn>>,
  pub bundle_provider: Option<Arc<dyn deno_bundle_runtime::BundleProvider>>,
  pub startup_snapshot: Option<&'static [u8]>,
  pub stdio: Stdio,
}

pub(crate) enum ExtensionStackMode<
  TInNpmPackageChecker: InNpmPackageChecker,
  TNpmPackageFolderResolver: NpmPackageFolderResolver,
  TExtNodeSys: ExtNodeSys,
> {
  /// Stack embedded in the runtime snapshot (all extensions are lazy).
  #[cfg_attr(
    not(feature = "snapshot"),
    allow(dead_code, reason = "only built with the `snapshot` feature")
  )]
  Snapshot(SnapshotStackOptions),
  /// Eager stack used by tsc and the LSP (`runtime/snapshot_info.rs`).
  SnapshotInfo,
  /// Main worker stack, also used by the unconfigured warm-boot runtime.
  Worker(WorkerStackOptions),
  /// Dedicated web worker stack.
  WebWorker(
    WebWorkerStackOptions<
      TInNpmPackageChecker,
      TNpmPackageFolderResolver,
      TExtNodeSys,
    >,
  ),
}

/// Build the extension stack for one runtime mode.
///
/// Ordering is important: it matches the snapshot build, the worker, the web
/// worker, and `snapshot_info`. Keep every mode in this one `vec!`.
pub(crate) fn build_extension_stack<
  TInNpmPackageChecker: InNpmPackageChecker + 'static,
  TNpmPackageFolderResolver: NpmPackageFolderResolver + 'static,
  TExtNodeSys: ExtNodeSys + 'static,
>(
  mode: ExtensionStackMode<
    TInNpmPackageChecker,
    TNpmPackageFolderResolver,
    TExtNodeSys,
  >,
) -> Vec<Extension> {
  let info_fs = Arc::new(deno_fs::RealFs);
  let mut mode = mode;

  macro_rules! pick {
    ($snapshot:expr, $info:expr, $worker:expr, $web:expr) => {
      match &mut mode {
        ExtensionStackMode::Snapshot(m) => ($snapshot)(m),
        ExtensionStackMode::SnapshotInfo => ($info)(),
        ExtensionStackMode::Worker(m) => ($worker)(m),
        ExtensionStackMode::WebWorker(m) => ($web)(m),
      }
    };
  }

  vec![
    // Web APIs
    pick!(
      |_| deno_telemetry::deno_telemetry::lazy_init(),
      || deno_telemetry::deno_telemetry::init(),
      |_| deno_telemetry::deno_telemetry::init(),
      |_| deno_telemetry::deno_telemetry::init()
    ),
    pick!(
      |_| deno_webidl::deno_webidl::lazy_init(),
      || deno_webidl::deno_webidl::init(),
      |_| deno_webidl::deno_webidl::init(),
      |_| deno_webidl::deno_webidl::init()
    ),
    pick!(
      |_| deno_web::deno_web::lazy_init(),
      || deno_web::deno_web::init(
        deno_web::BlobStore::default_arc(),
        Default::default(),
        Default::default(),
        deno_web::InMemoryBroadcastChannel::default(),
      ),
      |_| deno_web::deno_web::lazy_init(),
      |w: &mut WebOptions<_, _, _>| deno_web::deno_web::init(
        w.blob_store.clone(),
        Some(w.main_module.clone()),
        Default::default(),
        w.broadcast_channel.clone(),
      )
    ),
    pick!(
      |_| deno_webgpu::deno_webgpu::lazy_init(),
      || deno_webgpu::deno_webgpu::init(),
      |_| deno_webgpu::deno_webgpu::init(),
      |_| deno_webgpu::deno_webgpu::init()
    ),
    pick!(
      |_| deno_image::deno_image::lazy_init(),
      || deno_image::deno_image::init(),
      |_| deno_image::deno_image::init(),
      |_| deno_image::deno_image::init()
    ),
    pick!(
      |_| deno_canvas::deno_canvas::lazy_init(),
      || deno_canvas::deno_canvas::init(),
      |_| deno_canvas::deno_canvas::init(),
      |_| deno_canvas::deno_canvas::init()
    ),
    pick!(
      |_| deno_fetch::deno_fetch::lazy_init(),
      || deno_fetch::deno_fetch::init(Default::default()),
      |_| deno_fetch::deno_fetch::lazy_init(),
      |w: &mut WebOptions<_, _, _>| deno_fetch::deno_fetch::init(
        deno_fetch::Options {
          user_agent: w.user_agent.clone(),
          root_cert_store_provider: w.root_cert_store_provider.clone(),
          unsafely_ignore_certificate_errors: w
            .unsafely_ignore_certificate_errors
            .clone(),
          file_fetch_handler: Rc::new(deno_fetch::FsFetchHandler),
          request_builder_hook: Some(crate::worker::request_builder_hook),
          ..Default::default()
        }
      )
    ),
    pick!(
      |_| deno_cache::deno_cache::lazy_init(),
      || deno_cache::deno_cache::init(None),
      |_| deno_cache::deno_cache::lazy_init(),
      |w: &mut WebOptions<_, _, _>| deno_cache::deno_cache::init(
        w.create_cache.take()
      )
    ),
    pick!(
      |_| deno_websocket::deno_websocket::lazy_init(),
      || deno_websocket::deno_websocket::init(),
      |_| deno_websocket::deno_websocket::lazy_init(),
      |_| deno_websocket::deno_websocket::init()
    ),
    pick!(
      |_| deno_webstorage::deno_webstorage::lazy_init(),
      || deno_webstorage::deno_webstorage::init(None),
      |_| deno_webstorage::deno_webstorage::lazy_init(),
      // Web workers do not expose `localStorage` / `sessionStorage`.
      |_| deno_webstorage::deno_webstorage::init(None).disable()
    ),
    pick!(
      |_| deno_crypto::deno_crypto::lazy_init(),
      || deno_crypto::deno_crypto::init(None),
      |_| deno_crypto::deno_crypto::lazy_init(),
      |w: &mut WebOptions<_, _, _>| deno_crypto::deno_crypto::init(w.seed)
    ),
    pick!(
      |_| deno_ffi::deno_ffi::lazy_init(),
      || deno_ffi::deno_ffi::init(None),
      |_| deno_ffi::deno_ffi::lazy_init(),
      |w: &mut WebOptions<_, _, _>| deno_ffi::deno_ffi::init(
        w.deno_rt_native_addon_loader.clone()
      )
    ),
    pick!(
      |_| deno_net::deno_net::lazy_init(),
      || deno_net::deno_net::init(None, None),
      |_| deno_net::deno_net::lazy_init(),
      |w: &mut WebOptions<_, _, _>| deno_net::deno_net::init(
        w.root_cert_store_provider.clone(),
        w.unsafely_ignore_certificate_errors.clone(),
      )
    ),
    pick!(
      |_| deno_tls::deno_tls::lazy_init(),
      || deno_tls::deno_tls::init(),
      |_| deno_tls::deno_tls::init(),
      |_| deno_tls::deno_tls::init()
    ),
    pick!(
      |_| deno_kv::deno_kv::lazy_init(),
      || deno_kv::deno_kv::init(
        Box::new(deno_kv::sqlite::SqliteDbHandler::new(None, None)),
        deno_kv::KvConfig::builder().build(),
      ),
      |_| deno_kv::deno_kv::lazy_init(),
      |w: &mut WebOptions<_, _, _>| deno_kv::deno_kv::init(
        Box::new(deno_kv::dynamic::MultiBackendDbHandler::remote_or_sqlite(
          None,
          w.seed,
          deno_kv::remote::HttpOptions {
            user_agent: w.user_agent.clone(),
            root_cert_store_provider: w.root_cert_store_provider.clone(),
            unsafely_ignore_certificate_errors: w
              .unsafely_ignore_certificate_errors
              .clone(),
            client_cert_chain_and_key: TlsKeys::Null,
            proxy: None,
          },
        )),
        deno_kv::KvConfig::builder().build(),
      )
    ),
    pick!(
      |_| deno_cron::deno_cron::init(Box::new(
        deno_cron::local::LocalCronHandler::new()
      )),
      || deno_cron::deno_cron::init(Box::new(
        deno_cron::local::LocalCronHandler::new()
      )),
      |_| deno_cron::deno_cron::init(Box::new(
        CronHandlerImpl::create_from_env()
      )),
      |_| deno_cron::deno_cron::init(Box::new(
        CronHandlerImpl::create_from_env()
      ))
    ),
    pick!(
      |_| deno_napi::deno_napi::lazy_init(),
      || deno_napi::deno_napi::init(None),
      |_| deno_napi::deno_napi::lazy_init(),
      |w: &mut WebOptions<_, _, _>| deno_napi::deno_napi::init(
        w.deno_rt_native_addon_loader.clone()
      )
    ),
    pick!(
      |_| deno_http::deno_http::lazy_init(),
      || deno_http::deno_http::init(deno_http::Options::default()),
      |_| deno_http::deno_http::lazy_init(),
      |w: &mut WebOptions<_, _, _>| deno_http::deno_http::init(
        deno_http::Options {
          no_legacy_abort: w.no_legacy_abort,
          ..Default::default()
        }
      )
    ),
    pick!(
      |_| deno_io::deno_io::lazy_init(),
      || deno_io::deno_io::init(Some(Default::default())),
      |_| deno_io::deno_io::lazy_init(),
      |w: &mut WebOptions<_, _, _>| deno_io::deno_io::init(Some(
        w.stdio.clone()
      ))
    ),
    pick!(
      |_| deno_fs::deno_fs::lazy_init(),
      || deno_fs::deno_fs::init(info_fs.clone()),
      |_| deno_fs::deno_fs::lazy_init(),
      |w: &mut WebOptions<_, _, _>| deno_fs::deno_fs::init(w.fs.clone())
    ),
    pick!(
      |_| deno_os::deno_os::lazy_init(),
      || deno_os::deno_os::init(Default::default()),
      |_| deno_os::deno_os::lazy_init(),
      |_| deno_os::deno_os::init(Some(ExitCode::default()))
    ),
    pick!(
      |_| deno_process::deno_process::lazy_init(),
      || deno_process::deno_process::init(Default::default()),
      |_| deno_process::deno_process::lazy_init(),
      |w: &mut WebOptions<_, _, _>| deno_process::deno_process::init(
        w.npm_process_state_provider.take()
      )
    ),
    pick!(
      |_| deno_node_crypto::deno_node_crypto::lazy_init(),
      || deno_node_crypto::deno_node_crypto::init(),
      |_| deno_node_crypto::deno_node_crypto::init(),
      |_| deno_node_crypto::deno_node_crypto::init()
    ),
    pick!(
      |_| deno_node_sqlite::deno_node_sqlite::lazy_init(),
      || deno_node_sqlite::deno_node_sqlite::init(),
      |_| deno_node_sqlite::deno_node_sqlite::init(),
      |_| deno_node_sqlite::deno_node_sqlite::init()
    ),
    pick!(
      |_| deno_node::deno_node::lazy_init::<
        DenoInNpmPackageChecker,
        NpmResolver<sys_traits::impls::RealSys>,
        sys_traits::impls::RealSys,
      >(),
      || deno_node::deno_node::init::<
        DenoInNpmPackageChecker,
        NpmResolver<sys_traits::impls::RealSys>,
        sys_traits::impls::RealSys,
      >(None, info_fs.clone()),
      |_| deno_node::deno_node::lazy_init::<
        TInNpmPackageChecker,
        TNpmPackageFolderResolver,
        TExtNodeSys,
      >(),
      |w: &mut WebOptions<_, _, _>| deno_node::deno_node::init::<
        TInNpmPackageChecker,
        TNpmPackageFolderResolver,
        TExtNodeSys,
      >(
        w.node_services.take(), w.fs.clone()
      )
    ),
    // Ops from this crate
    pick!(
      |_| ops::runtime::deno_runtime::lazy_init(),
      || ops::runtime::deno_runtime::init("deno:runtime".parse().unwrap()),
      |_| ops::runtime::deno_runtime::lazy_init(),
      |w: &mut WebOptions<_, _, _>| ops::runtime::deno_runtime::init(
        w.main_module.clone()
      )
    ),
    pick!(
      |_| ops::worker_host::deno_worker_host::lazy_init(),
      || ops::worker_host::deno_worker_host::init(
        Arc::new(|_| unreachable!("not used in snapshot.")),
        None,
      ),
      |_| ops::worker_host::deno_worker_host::lazy_init(),
      |w: &mut WebOptions<_, _, _>| ops::worker_host::deno_worker_host::init(
        w.create_web_worker_cb.clone(),
        w.format_js_error_fn.clone(),
      )
    ),
    pick!(
      |_| ops::fs_events::deno_fs_events::init(),
      || ops::fs_events::deno_fs_events::init(),
      |_| ops::fs_events::deno_fs_events::init(),
      |_| ops::fs_events::deno_fs_events::init()
    ),
    pick!(
      |_| ops::permissions::deno_permissions::init(),
      || ops::permissions::deno_permissions::init(),
      |_| ops::permissions::deno_permissions::init(),
      |_| ops::permissions::deno_permissions::init()
    ),
    pick!(
      |_| ops::tty::deno_tty::init(),
      || ops::tty::deno_tty::init(),
      |_| ops::tty::deno_tty::init(),
      |_| ops::tty::deno_tty::init()
    ),
    pick!(
      |_| ops::http::deno_http_runtime::init(),
      || ops::http::deno_http_runtime::init(),
      |_| ops::http::deno_http_runtime::init(),
      |_| ops::http::deno_http_runtime::init()
    ),
    pick!(
      |_| deno_bundle_runtime::deno_bundle_runtime::lazy_init(),
      || deno_bundle_runtime::deno_bundle_runtime::init(None),
      |_| deno_bundle_runtime::deno_bundle_runtime::lazy_init(),
      |w: &mut WebOptions<_, _, _>| {
        deno_bundle_runtime::deno_bundle_runtime::init(w.bundle_provider.take())
      }
    ),
    pick!(
      |_| ops::desktop::deno_desktop::lazy_init(),
      || ops::desktop::deno_desktop::init(),
      |_| ops::desktop::deno_desktop::init(),
      |_| ops::desktop::deno_desktop::init()
    ),
    pick!(
      |s: &mut SnapshotStackOptions| ops::bootstrap::deno_bootstrap::init(
        Some(std::mem::take(&mut s.snapshot_options)),
        false,
      ),
      || ops::bootstrap::deno_bootstrap::init(None, false),
      |w: &mut WorkerStackOptions| ops::bootstrap::deno_bootstrap::init(
        w.has_snapshot.then(Default::default),
        w.unconfigured_runtime,
      ),
      |w: &mut WebOptions<_, _, _>| ops::bootstrap::deno_bootstrap::init(
        w.startup_snapshot.and_then(|_| Default::default()),
        false,
      )
    ),
    pick!(
      |_| runtime::lazy_init(),
      || runtime::init(),
      |_| runtime::init(),
      |_| runtime::init()
    ),
    // Declared in every stack so `99_main.js` can reference its ops; the ops
    // are usable in worker scope only.
    pick!(
      |_| ops::web_worker::deno_web_worker::lazy_init(),
      || ops::web_worker::deno_web_worker::init(),
      |_| ops::web_worker::deno_web_worker::init().disable(),
      |_| ops::web_worker::deno_web_worker::init()
    ),
  ]
}

/// Build the lazy-init arguments that warm the worker's lazy extensions.
///
/// The order must match the lazy extensions produced by
/// [`build_extension_stack`] with [`ExtensionStackMode::Worker`].
pub(crate) fn warm_boot_extension_args<
  TInNpmPackageChecker: InNpmPackageChecker + 'static,
  TNpmPackageFolderResolver: NpmPackageFolderResolver + 'static,
  TExtNodeSys: ExtNodeSys + 'static,
>(
  services: &WorkerServiceOptions<
    TInNpmPackageChecker,
    TNpmPackageFolderResolver,
    TExtNodeSys,
  >,
  node_services: Option<
    NodeExtInitServices<
      TInNpmPackageChecker,
      TNpmPackageFolderResolver,
      TExtNodeSys,
    >,
  >,
  options: &WorkerOptions,
  main_module: &ModuleSpecifier,
  exit_code: &ExitCode,
  create_cache: Option<CreateCache>,
) -> Vec<ExtensionArguments> {
  vec![
    deno_web::deno_web::args(
      services.blob_store.clone(),
      options.bootstrap.location.clone(),
      true,
      services.broadcast_channel.clone(),
    ),
    deno_fetch::deno_fetch::args(deno_fetch::Options {
      user_agent: options.bootstrap.user_agent.clone(),
      root_cert_store_provider: services.root_cert_store_provider.clone(),
      unsafely_ignore_certificate_errors: options
        .unsafely_ignore_certificate_errors
        .clone(),
      file_fetch_handler: Rc::new(deno_fetch::FsFetchHandler),
      resolver: services.fetch_dns_resolver.clone(),
      request_builder_hook: Some(crate::worker::request_builder_hook),
      ..Default::default()
    }),
    deno_cache::deno_cache::args(create_cache),
    deno_websocket::deno_websocket::args(),
    deno_webstorage::deno_webstorage::args(options.origin_storage_dir.clone()),
    deno_crypto::deno_crypto::args(options.seed),
    deno_ffi::deno_ffi::args(services.deno_rt_native_addon_loader.clone()),
    deno_net::deno_net::args(
      services.root_cert_store_provider.clone(),
      options.unsafely_ignore_certificate_errors.clone(),
    ),
    deno_kv::deno_kv::args(
      Box::new(deno_kv::dynamic::MultiBackendDbHandler::remote_or_sqlite(
        options.origin_storage_dir.clone(),
        options.seed,
        deno_kv::remote::HttpOptions {
          user_agent: options.bootstrap.user_agent.clone(),
          root_cert_store_provider: services.root_cert_store_provider.clone(),
          unsafely_ignore_certificate_errors: options
            .unsafely_ignore_certificate_errors
            .clone(),
          client_cert_chain_and_key: TlsKeys::Null,
          proxy: None,
        },
      )),
      deno_kv::KvConfig::builder().build(),
    ),
    deno_napi::deno_napi::args(services.deno_rt_native_addon_loader.clone()),
    deno_http::deno_http::args(deno_http::Options {
      no_legacy_abort: options.bootstrap.no_legacy_abort,
      ..Default::default()
    }),
    deno_io::deno_io::args(Some(options.stdio.clone())),
    deno_fs::deno_fs::args(services.fs.clone()),
    deno_os::deno_os::args(Some(exit_code.clone())),
    deno_process::deno_process::args(
      services.npm_process_state_provider.clone(),
    ),
    deno_node::deno_node::args::<
      TInNpmPackageChecker,
      TNpmPackageFolderResolver,
      TExtNodeSys,
    >(node_services, services.fs.clone()),
    ops::runtime::deno_runtime::args(main_module.clone()),
    ops::worker_host::deno_worker_host::args(
      options.create_web_worker_cb.clone(),
      options.format_js_error_fn.clone(),
    ),
    deno_bundle_runtime::deno_bundle_runtime::args(
      services.bundle_provider.clone(),
    ),
  ]
}
