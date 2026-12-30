// Copyright 2018-2026 the Deno authors. MIT license.

use deno_core::Extension;

pub fn get_extensions_in_snapshot() -> Vec<Extension> {
  crate::extensions::build_extension_stack::<
    deno_resolver::npm::DenoInNpmPackageChecker,
    deno_resolver::npm::NpmResolver<sys_traits::impls::RealSys>,
    sys_traits::impls::RealSys,
  >(crate::extensions::ExtensionStackMode::SnapshotInfo)
}
