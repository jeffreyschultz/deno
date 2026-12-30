// Copyright 2018-2026 the Deno authors. MIT license.

//! Value types shared by the CLI argument parser and the crates that consume
//! its flags. This crate has no dependency on the Deno runtime graph, so the
//! parser can build and test without it. The defining crates re-export these
//! types at their old paths.

use base64::prelude::BASE64_STANDARD;
use base64::prelude::Engine;
use deno_semver::package::PackageReq;
use serde::Deserialize;
use serde::Serialize;

#[derive(Clone, Debug, Eq, PartialEq)]
pub enum CaData {
  /// The string is a file path
  File(String),
  /// The string holds the actual certificate
  Bytes(Vec<u8>),
}

impl CaData {
  pub fn parse(input: String) -> Option<Self> {
    if let Some(x) = input.strip_prefix("base64:") {
      Some(CaData::Bytes(BASE64_STANDARD.decode(x).ok()?))
    } else {
      Some(CaData::File(input))
    }
  }
}

#[derive(Clone, Default, Debug, Eq, PartialEq, Serialize, Deserialize)]
pub struct UnstableConfig {
  pub detect_cjs: bool,
  pub lazy_dynamic_imports: bool,
  pub raw_imports: bool,
  pub sloppy_imports: bool,
  pub npm_lazy_caching: bool,
  pub tsgo: bool,
  pub features: Vec<String>, // --unstabe-kv --unstable-cron
}

impl UnstableConfig {
  pub fn enable_node_compat(&mut self) {
    self.sloppy_imports = true;
    self.detect_cjs = true;
    if !self.features.iter().any(|f| f == "node-globals") {
      self.features.push("node-globals".to_string());
    }
  }
}

#[derive(Debug, thiserror::Error, deno_error::JsError)]
pub enum SysDescriptorParseError {
  #[class(type)]
  #[error("unknown system info kind \"{0}\"")]
  InvalidKind(String),
  #[class(generic)]
  #[error("Empty sys not allowed")]
  Empty, // Error
}

#[derive(Clone, Eq, PartialEq, Hash, Debug, PartialOrd, Ord)]
pub struct SysDescriptor(String);

impl SysDescriptor {
  pub fn parse(kind: String) -> Result<Self, SysDescriptorParseError> {
    match kind.as_str() {
      "hostname" | "inspector" | "osRelease" | "osUptime" | "loadavg"
      | "networkInterfaces" | "systemMemoryInfo" | "uid" | "gid" | "cpus"
      | "homedir" | "getegid" | "statfs" | "getPriority" | "setPriority"
      | "userInfo" | "setegid" | "seteuid" | "setgid" | "setuid" | "ca"
      | "umask" => Ok(Self(kind)),

      // the underlying permission check changed to `userInfo` to better match the API,
      // alias this to avoid breaking existing projects with `--allow-sys=username`
      "username" => Ok(Self("userInfo".into())),
      _ => Err(SysDescriptorParseError::InvalidKind(kind)),
    }
  }

  pub fn as_str(&self) -> &str {
    &self.0
  }

  pub fn into_string(self) -> String {
    self.0
  }
}

#[derive(Clone, Debug, Eq, PartialEq, Copy, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum BundlePlatform {
  Browser,
  #[default]
  Deno,
}

#[derive(Clone, Debug, Eq, PartialEq, Copy, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum BundleFormat {
  #[default]
  Esm,
  Cjs,
  Iife,
}

#[derive(Clone, Debug, Eq, PartialEq, Copy, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum SourceMapType {
  #[default]
  Linked,
  Inline,
  External,
}

impl std::fmt::Display for BundleFormat {
  fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
    match self {
      BundleFormat::Esm => write!(f, "esm"),
      BundleFormat::Cjs => write!(f, "cjs"),
      BundleFormat::Iife => write!(f, "iife"),
    }
  }
}

impl std::fmt::Display for SourceMapType {
  fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
    match self {
      SourceMapType::Linked => write!(f, "linked"),
      SourceMapType::Inline => write!(f, "inline"),
      SourceMapType::External => write!(f, "external"),
    }
  }
}

#[derive(Clone, Debug, Eq, PartialEq, Copy, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum PackageHandling {
  #[default]
  Bundle,
  External,
}

impl std::fmt::Display for PackageHandling {
  fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
    match self {
      PackageHandling::Bundle => write!(f, "bundle"),
      PackageHandling::External => write!(f, "external"),
    }
  }
}

/// The set of npm packages that are allowed to run lifecycle scripts.
#[derive(Debug, Clone, Eq, PartialEq, Default)]
pub enum PackagesAllowedScripts {
  All,
  Some(Vec<PackageReq>),
  #[default]
  None,
}

/// Options for controlling where the inspector WebSocket URL is published.
/// Mirrors Node.js --inspect-publish-uid behavior.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct InspectPublishUid {
  /// Publish to stderr (console).
  pub console: bool,
  /// Publish via HTTP endpoint (/json, /json/list, /json/version).
  pub http: bool,
}

impl Default for InspectPublishUid {
  fn default() -> Self {
    Self {
      console: true,
      http: true,
    }
  }
}

#[cfg(test)]
mod tests {
  use super::*;

  #[test]
  fn ca_data_parse_handles_base64_and_file_paths() {
    assert_eq!(
      CaData::parse("base64:aGVsbG8=".to_string()),
      Some(CaData::Bytes(b"hello".to_vec()))
    );
    assert_eq!(
      CaData::parse("cert.pem".to_string()),
      Some(CaData::File("cert.pem".to_string()))
    );
    assert_eq!(CaData::parse("base64:!!!".to_string()), None);
  }

  #[test]
  fn sys_descriptor_parses_and_aliases_username() {
    assert_eq!(
      SysDescriptor::parse("hostname".to_string())
        .unwrap()
        .as_str(),
      "hostname"
    );
    assert_eq!(
      SysDescriptor::parse("username".to_string())
        .unwrap()
        .into_string(),
      "userInfo"
    );
    assert!(matches!(
      SysDescriptor::parse("bogus".to_string()),
      Err(SysDescriptorParseError::InvalidKind(kind)) if kind == "bogus"
    ));
  }

  #[test]
  fn flag_defaults_and_display_match_the_cli() {
    assert_eq!(BundleFormat::default().to_string(), "esm");
    assert_eq!(BundleFormat::Cjs.to_string(), "cjs");
    assert_eq!(SourceMapType::default().to_string(), "linked");
    assert_eq!(SourceMapType::External.to_string(), "external");
    assert_eq!(PackageHandling::default().to_string(), "bundle");
    assert_eq!(PackageHandling::External.to_string(), "external");
    assert_eq!(BundlePlatform::default(), BundlePlatform::Deno);
    assert_eq!(
      PackagesAllowedScripts::default(),
      PackagesAllowedScripts::None
    );
    let uid = InspectPublishUid::default();
    assert!(uid.console);
    assert!(uid.http);
  }
}
