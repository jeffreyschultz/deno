// Copyright 2018-2026 the Deno authors. MIT license.

use std::cell::Cell;
use std::collections::HashMap;
use std::ffi::c_void;
use std::num::NonZeroUsize;
use std::rc::Rc;

use deno_core::uv_compat::uv_buf_t;
use deno_core::uv_compat::uv_stream_t;
use deno_core::v8;

/// Callback that consumes a raw read before `on_uv_read` hands it to JS.
///
/// # Safety
///
/// `ptr` is an opaque, non-owning pointer chosen by the interceptor
/// installer. It must stay valid until the interceptor is replaced or the
/// read callback state that holds it is removed, because libuv may invoke
/// `callback` on any later read. `callback` must not dereference `ptr` after
/// it returns or keep a copy of it beyond the call.
#[derive(Clone, Copy)]
pub(crate) struct ReadInterceptor {
  pub ptr: *mut c_void,
  pub callback:
    unsafe fn(*mut c_void, *mut uv_stream_t, isize, *const uv_buf_t),
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) struct ReadCallbackKey {
  index: u32,
  generation: u32,
}

/// Strong JS references and raw isolate state captured when a read starts.
///
/// `isolate` is a raw pointer because `on_uv_read` is a C callback invoked by
/// libuv with no `Isolate` parameter. It is captured from the active
/// `PinScope` in `read_start_with_handle` and is only used on the same thread
/// while the stream's event loop is alive; the registry entry is removed by
/// `read_stop_internal` before the isolate is torn down. The `Global` fields
/// keep `onread`, the shared stream base state array, and the JS handle object
/// alive for as long as the read is registered.
pub(crate) struct ReadCallbackState {
  pub isolate: v8::UnsafeRawIsolatePtr,
  pub onread: Option<v8::Global<v8::Function>>,
  pub stream_base_state: Option<v8::Global<v8::Int32Array>>,
  pub handle: Option<v8::Global<v8::Object>>,
  pub bytes_read: Rc<Cell<u64>>,
  pub read_interceptor: Option<ReadInterceptor>,
}

/// Owned clone of a [`ReadCallbackState`], taken before invoking JS so the
/// registry borrow is released. The cloned `Global`s keep the JS objects alive
/// for the callback's duration; the raw isolate pointer still follows the
/// same thread and lifetime invariant as `ReadCallbackState::isolate`.
#[derive(Clone)]
pub(crate) struct ReadCallbackSnapshot {
  pub isolate: v8::UnsafeRawIsolatePtr,
  pub onread: Option<v8::Global<v8::Function>>,
  pub stream_base_state: Option<v8::Global<v8::Int32Array>>,
  pub handle: Option<v8::Global<v8::Object>>,
  pub bytes_read: Rc<Cell<u64>>,
  pub read_interceptor: Option<ReadInterceptor>,
}

impl ReadCallbackState {
  fn snapshot(&self) -> ReadCallbackSnapshot {
    ReadCallbackSnapshot {
      isolate: self.isolate,
      onread: self.onread.clone(),
      stream_base_state: self.stream_base_state.clone(),
      handle: self.handle.clone(),
      bytes_read: self.bytes_read.clone(),
      read_interceptor: self.read_interceptor,
    }
  }
}

#[derive(Default)]
pub(crate) struct ReadCallbackRegistry {
  slots: Vec<ReadCallbackSlot>,
  free_head: Option<u32>,
}

struct ReadCallbackSlot {
  generation: u32,
  state: Option<ReadCallbackState>,
  next_free: Option<u32>,
}

impl ReadCallbackRegistry {
  pub fn insert(&mut self, state: ReadCallbackState) -> ReadCallbackKey {
    if let Some(index) = self.free_head {
      let slot = &mut self.slots[index as usize];
      self.free_head = slot.next_free.take();
      slot.state = Some(state);
      return ReadCallbackKey {
        index,
        generation: slot.generation,
      };
    }

    let index = self.slots.len() as u32;
    self.slots.push(ReadCallbackSlot {
      generation: 0,
      state: Some(state),
      next_free: None,
    });
    ReadCallbackKey {
      index,
      generation: 0,
    }
  }

  pub fn snapshot(&self, key: ReadCallbackKey) -> Option<ReadCallbackSnapshot> {
    let slot = self.slots.get(key.index as usize)?;
    if slot.generation != key.generation {
      return None;
    }
    slot.state.as_ref().map(ReadCallbackState::snapshot)
  }

  #[allow(dead_code, reason = "used by upcoming TLSWrap")]
  pub fn update_interceptor(
    &mut self,
    key: ReadCallbackKey,
    interceptor: Option<ReadInterceptor>,
  ) -> bool {
    let Some(slot) = self.slots.get_mut(key.index as usize) else {
      return false;
    };
    if slot.generation != key.generation {
      return false;
    }
    let Some(state) = slot.state.as_mut() else {
      return false;
    };
    state.read_interceptor = interceptor;
    true
  }

  pub fn remove(&mut self, key: ReadCallbackKey) -> Option<ReadCallbackState> {
    let slot = self.slots.get_mut(key.index as usize)?;
    if slot.generation != key.generation {
      return None;
    }
    let state = slot.state.take()?;
    slot.generation = slot.generation.wrapping_add(1);
    slot.next_free = self.free_head;
    self.free_head = Some(key.index);
    Some(state)
  }
}

pub(crate) struct WriteRequestCallbackState {
  /// Raw isolate pointer captured from the `PinScope` in the write op so
  /// `after_uv_write` can re-enter the same isolate on the event-loop thread.
  pub isolate: v8::UnsafeRawIsolatePtr,
  pub req_wrap_obj: v8::Global<v8::Object>,
  pub stream_handle: v8::Global<v8::Object>,
  pub stream_base_state: v8::Global<v8::Int32Array>,
  pub bytes: usize,
  /// Owned byte buffers that back the write's iovecs (specifically,
  /// the encoded-strings concat buffer for mixed `writev` calls).
  /// Kept alive by this field until the request is taken from the
  /// registry in `after_uv_write`; dropped there, which releases the
  /// memory via the system allocator. Buffer-chunk iovecs don't go
  /// here — they're retained JS-side via `req.buffer = data` in
  /// `writevGeneric` (matches Node's StreamBase behavior, which
  /// doesn't retain chunks on the WriteWrap either).
  ///
  /// Typed as `Box<[MaybeUninit<u8>]>` rather than `Vec<u8>` because
  /// the encoders only fill the windows referenced by iovecs — bytes
  /// outside those windows may be uninitialized. Storing as
  /// `MaybeUninit` makes that fact part of the type so a future
  /// refactor can't accidentally `&buf[..]` into uninit memory.
  #[allow(
    dead_code,
    reason = "retention anchor; read via Drop when the request completes"
  )]
  pub owned_buffers: smallvec::SmallVec<[Box<[std::mem::MaybeUninit<u8>]>; 1]>,
  /// Strong references to the backing stores of zero-copied Buffer chunks.
  ///
  /// Buffer-chunk iovecs point directly into an `ArrayBuffer`'s backing
  /// store. JS-side `req.buffer = data` retention keeps the *view* alive but
  /// does NOT stop the underlying `ArrayBuffer` from being detached (e.g.
  /// `structuredClone(ab, { transfer: [ab] })`), which can free or reuse the
  /// backing store while the async write is still in flight and leak that
  /// memory to the peer. Holding a `SharedRef<BackingStore>` here keeps the
  /// store alive until the request completes in `after_uv_write`, where it is
  /// dropped. Resizable stores are never placed here (their data pointer is
  /// not stable across the async call) — those chunks are copied instead.
  #[allow(
    dead_code,
    reason = "retention anchor; dropped when the request completes"
  )]
  pub retained_backing_stores:
    smallvec::SmallVec<[v8::SharedRef<v8::BackingStore>; 4]>,
}

pub(crate) struct ShutdownRequestCallbackState {
  /// Raw isolate pointer captured from the `PinScope` in the shutdown op so
  /// `after_uv_shutdown` can re-enter the same isolate on the event-loop
  /// thread.
  pub isolate: v8::UnsafeRawIsolatePtr,
  pub req_wrap_obj: v8::Global<v8::Object>,
  pub stream_handle: v8::Global<v8::Object>,
}

pub(crate) enum RequestCallbackState {
  Write(WriteRequestCallbackState),
  Shutdown(ShutdownRequestCallbackState),
}

/// Opaque identifier for an in-flight write or shutdown request.
///
/// The identifier is stored in the `data` field of `uv_write_t` or
/// `uv_shutdown_t`, which libuv callbacks pass back as a `*mut c_void`.
/// It is an integer token, never a dereferenceable pointer:
/// [`RequestCallbackRegistry::take`] converts it back to a map key and never
/// dereferences it. `NonZeroUsize` keeps token 0 unused so a null `data`
/// field cannot alias a live request.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) struct RequestToken(NonZeroUsize);

impl RequestToken {
  /// Encode the token as the opaque `data` value passed to libuv.
  pub(crate) fn as_uv_data(self) -> *mut c_void {
    self.0.get() as *mut c_void
  }

  /// Decode a request `data` value. Returns `None` for null.
  pub(crate) fn from_uv_data(ptr: *mut c_void) -> Option<Self> {
    NonZeroUsize::new(ptr as usize).map(Self)
  }
}

/// Registry of in-flight libuv write and shutdown requests.
///
/// Each entry owns the request's JS references and its buffer-retention
/// anchors until the matching `after_uv_*` callback removes the entry. The
/// raw `uv_write_t` / `uv_shutdown_t` allocation itself is owned by the
/// caller (allocated with `Box::into_raw` and reclaimed with `Box::from_raw`
/// in the completion callback) and only references this registry through the
/// opaque [`RequestToken`] in its `data` field.
#[derive(Default)]
pub(crate) struct RequestCallbackRegistry {
  next_id: usize,
  states: HashMap<usize, RequestCallbackState>,
}

impl RequestCallbackRegistry {
  /// Store `state` under a fresh token. The caller writes
  /// `token.as_uv_data()` into the libuv request's `data` field.
  pub fn insert(&mut self, state: RequestCallbackState) -> RequestToken {
    let id = self.next_id.checked_add(1).unwrap_or(1);
    self.next_id = id;
    self.states.insert(id, state);
    RequestToken(NonZeroUsize::new(id).expect("request token is non-zero"))
  }

  /// Remove the state for an opaque request `data` value. Null and unknown
  /// tokens return `None`.
  pub fn take(&mut self, ptr: *mut c_void) -> Option<RequestCallbackState> {
    let token = RequestToken::from_uv_data(ptr)?;
    self.states.remove(&token.0.get())
  }
}
