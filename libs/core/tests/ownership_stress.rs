// Copyright 2018-2026 the Deno authors. MIT license.

//! Ownership stress harness for the three V8 ownership bridges in `deno_core`:
//!
//! - `V8Slice` (JS `ArrayBuffer` backing stores held from Rust),
//! - `ExternalPointer` (raw pointer externals handed to and taken from JS),
//! - `cppgc` objects (Rust values owned by V8's garbage collector).
//!
//! Run with:
//!
//! ```text
//! cargo test -p deno_core --test ownership_stress
//! ```

use std::cell::Cell;
use std::ffi::CStr;
use std::sync::Mutex;
use std::sync::atomic::AtomicUsize;
use std::sync::atomic::Ordering;

use deno_core::ExternalPointer;
use deno_core::GarbageCollected;
use deno_core::JsBuffer;
use deno_core::JsRuntime;
use deno_core::RuntimeOptions;
use deno_core::op2;
use deno_core::serde_v8::V8Slice;
use deno_core::v8;

struct StressExternal {
  value: u32,
  bumps: Cell<u32>,
}

deno_core::external!(StressExternal, "ownership stress external");

struct OtherExternal;

deno_core::external!(OtherExternal, "other ownership stress external");

#[op2(fast)]
fn op_external_new(#[smi] value: u32) -> *const std::ffi::c_void {
  ExternalPointer::new(StressExternal {
    value,
    bumps: Cell::new(0),
  })
  .into_raw()
}

#[op2(fast)]
fn op_external_bump(ptr: *const std::ffi::c_void) {
  let ptr = ExternalPointer::<StressExternal>::from_raw(ptr);
  // SAFETY: the pointer came from `op_external_new` and JS did not take it.
  let external = unsafe { ptr.unsafely_deref() };
  external.bumps.set(external.bumps.get() + 1);
}

#[op2(fast)]
fn op_external_value(ptr: *const std::ffi::c_void) -> u32 {
  let ptr = ExternalPointer::<StressExternal>::from_raw(ptr);
  // SAFETY: the pointer came from `op_external_new` and JS did not take it.
  let external = unsafe { ptr.unsafely_deref() };
  external.value + external.bumps.get()
}

#[op2(fast)]
fn op_external_take(ptr: *const std::ffi::c_void) -> u32 {
  let ptr = ExternalPointer::<StressExternal>::from_raw(ptr);
  // SAFETY: `op_external_take` is called once per pointer and JS drops its
  // reference to the external after this call.
  let external = unsafe { ptr.unsafely_take() };
  external.value + external.bumps.get()
}

static HELD_SLICES: Mutex<Vec<V8Slice<u8>>> = Mutex::new(Vec::new());

#[op2]
fn op_buffer_hold(#[buffer] buf: JsBuffer) -> u32 {
  let slice = buf.into_parts();
  let checksum = slice
    .iter()
    .fold(0u32, |acc, &byte| acc.wrapping_add(u32::from(byte)));
  let mut held = HELD_SLICES.lock().unwrap();
  held.push(slice.clone());
  held.push(slice);
  checksum
}

static GC_DROPS: AtomicUsize = AtomicUsize::new(0);

struct StressGcObject {
  value: u32,
}

// SAFETY: the object holds no V8 values, so it has nothing to trace.
unsafe impl GarbageCollected for StressGcObject {
  fn trace(&self, _visitor: &mut v8::cppgc::Visitor) {}

  fn get_name(&self) -> &'static CStr {
    c"StressGcObject"
  }
}

impl Drop for StressGcObject {
  fn drop(&mut self) {
    GC_DROPS.fetch_add(1, Ordering::SeqCst);
  }
}

#[op2]
#[cppgc]
fn op_gc_new(value: u32) -> StressGcObject {
  StressGcObject { value }
}

#[op2(fast)]
fn op_gc_value(#[cppgc] object: &StressGcObject) -> u32 {
  object.value
}

deno_core::extension!(
  ownership_stress_ext,
  ops = [
    op_external_new,
    op_external_bump,
    op_external_value,
    op_external_take,
    op_buffer_hold,
    op_gc_new,
    op_gc_value,
  ],
);

fn new_runtime() -> JsRuntime {
  static INIT: std::sync::Once = std::sync::Once::new();
  INIT.call_once(|| {
    // `collect_garbage_for_testing` requires V8's `--expose-gc` flag.
    v8::V8::set_flags_from_string("--expose-gc");
  });
  JsRuntime::new(RuntimeOptions {
    extensions: vec![ownership_stress_ext::init()],
    ..Default::default()
  })
}

fn collect_garbage(runtime: &mut JsRuntime) {
  {
    let isolate = runtime.v8_isolate();
    isolate.low_memory_notification();
    if let Some(heap) = isolate.get_cpp_heap() {
      // SAFETY: the harness calls this between scripts, with no cppgc
      // references on the Rust stack.
      unsafe {
        heap.collect_garbage_for_testing(
          v8::cppgc::EmbedderStackState::NoHeapPointers,
        );
      }
    }
  }
  runtime.v8_isolate().perform_microtask_checkpoint();
}

#[test]
fn external_pointers_survive_gc_and_take_back() {
  let mut runtime = new_runtime();
  runtime
    .execute_script(
      "stress.js",
      r#"
      globalThis.exts = [];
      for (let i = 0; i < 128; i++) {
        globalThis.exts.push(Deno.core.ops.op_external_new(i * 3));
      }
      for (let i = 0; i < 128; i += 2) {
        Deno.core.ops.op_external_bump(globalThis.exts[i]);
      }
      "#,
    )
    .unwrap();

  collect_garbage(&mut runtime);

  runtime
    .execute_script(
      "stress.js",
      r#"
      for (let i = 0; i < 128; i++) {
        const want = i * 3 + (i % 2 === 0 ? 1 : 0);
        const got = Deno.core.ops.op_external_value(globalThis.exts[i]);
        if (got !== want) {
          throw new Error(`external ${i}: ${got} !== ${want}`);
        }
      }
      globalThis.exts.reverse();
      for (let i = 0; i < 128; i++) {
        const original = 127 - i;
        const want = original * 3 + (original % 2 === 0 ? 1 : 0);
        const got = Deno.core.ops.op_external_take(globalThis.exts[i]);
        if (got !== want) {
          throw new Error(`take ${original}: ${got} !== ${want}`);
        }
      }
      globalThis.exts = null;
      "#,
    )
    .unwrap();
}

#[test]
fn external_pointer_validates_marker_and_takes_once() {
  let raw = ExternalPointer::new(StressExternal {
    value: 7,
    bumps: Cell::new(2),
  })
  .into_raw();

  let result = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
    let wrong = ExternalPointer::<OtherExternal>::from_raw(raw);
    // SAFETY: the pointer is still live; this must panic on the marker check.
    let _ = unsafe { wrong.unsafely_deref() };
  }));
  assert!(result.is_err());

  let ptr = ExternalPointer::<StressExternal>::from_raw(raw);
  // SAFETY: the wrong-type dereference panicked before taking ownership.
  let taken = unsafe { ptr.unsafely_take() };
  assert_eq!(taken.value, 7);
  assert_eq!(taken.bumps.get(), 2);
}

#[test]
fn v8slice_outlives_js_buffer_and_isolate() {
  HELD_SLICES.lock().unwrap().clear();
  let mut runtime = new_runtime();
  runtime
    .execute_script(
      "stress.js",
      r#"
      for (let round = 0; round < 4; round++) {
        const buf = new Uint8Array(65536);
        for (let i = 0; i < buf.length; i++) {
          buf[i] = (i + round) & 0xff;
        }
        Deno.core.ops.op_buffer_hold(buf);
      }
      "#,
    )
    .unwrap();

  let check_slices = || {
    let held = HELD_SLICES.lock().unwrap();
    assert_eq!(held.len(), 8);
    for (round, pair) in held.chunks(2).enumerate() {
      for slice in pair {
        assert_eq!(slice.len(), 65536);
        for (i, &byte) in slice.iter().enumerate() {
          assert_eq!(byte, ((i + round) & 0xff) as u8);
        }
      }
    }
  };

  check_slices();
  collect_garbage(&mut runtime);
  check_slices();

  // The backing stores are owned by the `V8Slice` handles, not the isolate.
  drop(runtime);
  check_slices();
  HELD_SLICES.lock().unwrap().clear();
}

#[test]
fn cppgc_objects_are_reclaimed_after_js_references_drop() {
  GC_DROPS.store(0, Ordering::SeqCst);
  let mut runtime = new_runtime();
  runtime
    .execute_script(
      "stress.js",
      r#"
      globalThis.gcObjects = [];
      for (let i = 0; i < 64; i++) {
        globalThis.gcObjects.push(Deno.core.ops.op_gc_new(i));
      }
      for (let i = 0; i < 64; i++) {
        const got = Deno.core.ops.op_gc_value(globalThis.gcObjects[i]);
        if (got !== i) {
          throw new Error(`gc object ${i}: ${got}`);
        }
      }
      "#,
    )
    .unwrap();

  collect_garbage(&mut runtime);
  runtime
    .execute_script(
      "stress.js",
      r#"
      for (let i = 0; i < globalThis.gcObjects.length; i++) {
        if (Deno.core.ops.op_gc_value(globalThis.gcObjects[i]) !== i) {
          throw new Error("value changed after GC");
        }
      }
      globalThis.gcObjects = null;
      "#,
    )
    .unwrap();

  let deadline = std::time::Instant::now() + std::time::Duration::from_secs(30);
  while GC_DROPS.load(Ordering::SeqCst) < 64
    && std::time::Instant::now() < deadline
  {
    collect_garbage(&mut runtime);
    std::thread::sleep(std::time::Duration::from_millis(10));
  }
  assert_eq!(
    GC_DROPS.load(Ordering::SeqCst),
    64,
    "cppgc objects were not reclaimed"
  );
}
