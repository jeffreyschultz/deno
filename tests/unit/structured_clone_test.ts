// Copyright 2018-2026 the Deno authors. MIT license.

import { assert, assertEquals, assertThrows } from "./test_util.ts";

// Basic tests for the structured clone algorithm. Mainly tests TypeScript
// typings. Actual functionality is tested in WPT.

Deno.test("self.structuredClone", async () => {
  const arrayOriginal = ["hello world"];
  const channelOriginal = new MessageChannel();
  const [arrayCloned, portTransferred] = self
    .structuredClone(
      [arrayOriginal, channelOriginal.port2] as [string[], MessagePort],
      {
        transfer: [channelOriginal.port2],
      },
    );
  assert(arrayOriginal !== arrayCloned); // not the same identity
  assertEquals(arrayCloned, arrayOriginal); // but same value
  channelOriginal.port1.postMessage("1");
  await new Promise((resolve) => portTransferred.onmessage = () => resolve(1));
  channelOriginal.port1.close();
  portTransferred.close();
});

Deno.test("correct DataCloneError message", () => {
  assertThrows(
    () => {
      const sab = new SharedArrayBuffer(1024);
      structuredClone(sab, {
        // @ts-expect-error cannot assign SharedArrayBuffer because it's not tranferable
        transfer: [sab],
      });
    },
    DOMException,
    "Value not transferable",
  );

  const ab = new ArrayBuffer(1);
  // detach ArrayBuffer
  structuredClone(ab, { transfer: [ab] });
  assertThrows(
    () => {
      structuredClone(ab, { transfer: [ab] });
    },
    DOMException,
    "ArrayBuffer at index 0 is already detached",
  );

  const ab2 = new ArrayBuffer(0);
  assertThrows(
    () => {
      structuredClone([ab2, ab], { transfer: [ab2, ab] });
    },
    DOMException,
    "ArrayBuffer at index 1 is already detached",
  );

  // ab2 should not be detached after above failure
  structuredClone(ab2, { transfer: [ab2] });
});

Deno.test("structuredClone URL throws DataCloneError", () => {
  // URL is not [Serializable] per the WHATWG/HTML spec, so cloning it must
  // throw a DataCloneError rather than silently producing an empty object.
  assertThrows(
    () => structuredClone(new URL("https://example.com/")),
    DOMException,
    "Cannot clone object of unsupported type.",
  );
  assertThrows(
    () => structuredClone(new URLSearchParams("a=1&b=2")),
    DOMException,
    "Cannot clone object of unsupported type.",
  );
});

Deno.test("postMessage URL throws DataCloneError", () => {
  // Posting a non-serializable value must take the same path as
  // structuredClone and throw, instead of silently delivering `{}`.
  const { port1, port2 } = new MessageChannel();
  try {
    assertThrows(
      () => port2.postMessage(new URL("https://example.org/")),
      DOMException,
      "Cannot clone object of unsupported type.",
    );
    assertThrows(
      () => port2.postMessage(new URLSearchParams("a=1")),
      DOMException,
      "Cannot clone object of unsupported type.",
    );
  } finally {
    port1.close();
    port2.close();
  }
});

Deno.test("structuredClone CryptoKey", async () => {
  // AES key
  const aesKey = await crypto.subtle.generateKey(
    { name: "AES-GCM", length: 256 },
    true,
    ["encrypt", "decrypt"],
  );
  const aesClone = structuredClone(aesKey);
  assert(aesKey !== aesClone);
  assertEquals(aesClone.type, aesKey.type);
  assertEquals(aesClone.extractable, aesKey.extractable);
  assertEquals(aesClone.algorithm, aesKey.algorithm);
  assertEquals([...aesClone.usages], [...aesKey.usages]);

  // Verify the cloned key actually works
  const data = new TextEncoder().encode("hello");
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encrypted = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv },
    aesClone,
    data,
  );
  const decrypted = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv },
    aesKey,
    encrypted,
  );
  assertEquals(new Uint8Array(decrypted), data);

  // Non-extractable key can be cloned
  const nonExtractable = await crypto.subtle.generateKey(
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
  const nonExtractableClone = structuredClone(nonExtractable);
  assertEquals(nonExtractableClone.extractable, false);
  assertEquals(nonExtractableClone.algorithm, nonExtractable.algorithm);

  // HMAC key
  const hmacKey = await crypto.subtle.generateKey(
    { name: "HMAC", hash: "SHA-256" },
    true,
    ["sign", "verify"],
  );
  const hmacClone = structuredClone(hmacKey);
  assertEquals(hmacClone.type, hmacKey.type);
  assertEquals(hmacClone.algorithm, hmacKey.algorithm);
  assertEquals([...hmacClone.usages], [...hmacKey.usages]);

  // EC key pair
  const ecKeyPair = await crypto.subtle.generateKey(
    { name: "ECDSA", namedCurve: "P-256" },
    true,
    ["sign", "verify"],
  ) as CryptoKeyPair;
  const ecPrivateClone = structuredClone(ecKeyPair.privateKey);
  const ecPublicClone = structuredClone(ecKeyPair.publicKey);
  assertEquals(ecPrivateClone.type, "private");
  assertEquals(ecPublicClone.type, "public");

  // Ed25519 key pair
  const edKeyPair = await crypto.subtle.generateKey(
    "Ed25519",
    true,
    ["sign", "verify"],
  ) as CryptoKeyPair;
  const edClone = structuredClone(edKeyPair.privateKey);
  assertEquals(edClone.type, "private");
  assertEquals(edClone.algorithm.name, "Ed25519");
});

type ArrayBufferKind = "fixed" | "resizable" | "growable";

function makeArrayBuffer(
  kind: ArrayBufferKind,
  bytes: number[],
): ArrayBuffer {
  const buffer = kind === "fixed"
    ? new ArrayBuffer(bytes.length)
    : new ArrayBuffer(bytes.length, {
      maxByteLength: kind === "resizable" ? bytes.length + 8 : bytes.length,
    });
  new Uint8Array(buffer).set(bytes);
  return buffer;
}

function assertClonedArrayBuffer(
  source: ArrayBuffer,
  clone: ArrayBuffer,
  expectedBytes: number[],
) {
  assert(clone !== source);
  assertEquals(clone.byteLength, source.byteLength);
  assertEquals(clone.maxByteLength, source.maxByteLength);
  assertEquals(clone.resizable, source.resizable);
  assertEquals([...new Uint8Array(clone)], expectedBytes);
  // The clone must own a copy: changing it must not change the source.
  new Uint8Array(clone)[0] = 0xff;
  assertEquals(new Uint8Array(source)[0], expectedBytes[0]);
  new Uint8Array(clone)[0] = expectedBytes[0];
}

Deno.test("structuredClone preserves resizable and growable ArrayBuffers", () => {
  for (const kind of ["fixed", "resizable", "growable"] as const) {
    const source = makeArrayBuffer(kind, [1, 2, 3, 4]);
    const clone = structuredClone(source);
    assertClonedArrayBuffer(source, clone, [1, 2, 3, 4]);
    if (kind === "fixed") {
      assert(!clone.resizable);
      assertEquals(clone.maxByteLength, 4);
    } else {
      assert(clone.resizable);
      if (kind === "resizable") {
        // The cloned buffer can still grow, and the resize does not touch the
        // source buffer.
        clone.resize(8);
        assertEquals(clone.byteLength, 8);
        assertEquals(clone.maxByteLength, 12);
        assertEquals([...new Uint8Array(clone).subarray(0, 4)], [1, 2, 3, 4]);
      } else {
        assertThrows(() => clone.resize(5), RangeError);
      }
      assertEquals(source.byteLength, 4);
    }
  }
});

Deno.test("structuredClone clones a resized buffer with its current length", () => {
  const source = new ArrayBuffer(4, { maxByteLength: 12 });
  new Uint8Array(source).set([1, 2, 3, 4]);
  source.resize(8);
  new Uint8Array(source).set([5, 6, 7, 8], 4);

  const clone = structuredClone(source);
  assertClonedArrayBuffer(source, clone, [1, 2, 3, 4, 5, 6, 7, 8]);
  assertEquals(clone.byteLength, 8);
  assertEquals(clone.maxByteLength, 12);
});

Deno.test("structuredClone preserves resizable buffers behind views", () => {
  for (const kind of ["fixed", "resizable", "growable"] as const) {
    const source = makeArrayBuffer(kind, [1, 2, 3, 4]);
    const view = new Uint8Array(source, 1, 2);
    const clonedView = structuredClone(view);
    assert(clonedView !== view);
    assertEquals([...clonedView], [2, 3]);
    const clonedBuffer = clonedView.buffer as ArrayBuffer;
    assertEquals(clonedBuffer.byteLength, 4);
    assertEquals(clonedBuffer.maxByteLength, source.maxByteLength);
    assertEquals(clonedBuffer.resizable, source.resizable);

    const clonedDataView = structuredClone(new DataView(source, 1, 2));
    assertEquals(clonedDataView.byteLength, 2);
    const dataViewBuffer = clonedDataView.buffer as ArrayBuffer;
    assertEquals(dataViewBuffer.byteLength, 4);
    assertEquals(dataViewBuffer.maxByteLength, source.maxByteLength);
    assertEquals(dataViewBuffer.resizable, source.resizable);
  }
});

Deno.test("PerformanceMark detail clones resizable and growable ArrayBuffers", () => {
  for (const kind of ["fixed", "resizable", "growable"] as const) {
    const source = makeArrayBuffer(kind, [1, 2, 3, 4]);
    const mark = performance.mark(`clone-ab-${kind}`, { detail: source });
    const detail = mark.detail as ArrayBuffer;
    assertClonedArrayBuffer(source, detail, [1, 2, 3, 4]);
    assert(detail !== source);
  }
});

Deno.test("PerformanceMark detail clones views over resizable buffers", () => {
  for (const kind of ["fixed", "resizable", "growable"] as const) {
    const source = makeArrayBuffer(kind, [1, 2, 3, 4]);
    const view = new Uint8Array(source, 1, 2);
    const mark = performance.mark(`clone-view-${kind}`, { detail: view });
    const clonedView = mark.detail as Uint8Array;
    assertEquals([...clonedView], [2, 3]);
    const clonedBuffer = clonedView.buffer as ArrayBuffer;
    assert(clonedBuffer !== source);
    assertEquals(clonedBuffer.byteLength, source.byteLength);
    assertEquals(clonedBuffer.maxByteLength, source.maxByteLength);
    assertEquals(clonedBuffer.resizable, source.resizable);
  }
});

Deno.test("postMessage clones and transfers resizable ArrayBuffers", async () => {
  for (const kind of ["fixed", "resizable", "growable"] as const) {
    const { port1, port2 } = new MessageChannel();
    try {
      const source = makeArrayBuffer(kind, [1, 2, 3, 4]);
      const message = new Promise<ArrayBuffer>((resolve) => {
        port2.onmessage = (event) => resolve(event.data);
      });
      port1.postMessage(source);
      const clone = await message;
      assertClonedArrayBuffer(source, clone, [1, 2, 3, 4]);
      assertEquals(source.byteLength, 4);
    } finally {
      port1.close();
      port2.close();
    }
  }

  const { port1, port2 } = new MessageChannel();
  try {
    const source = makeArrayBuffer("resizable", [1, 2, 3, 4]);
    const message = new Promise<ArrayBuffer>((resolve) => {
      port2.onmessage = (event) => resolve(event.data);
    });
    port1.postMessage(source, { transfer: [source] });
    const transferred = await message;
    assert(transferred !== source);
    assertEquals([...new Uint8Array(transferred)], [1, 2, 3, 4]);
    assertEquals(transferred.byteLength, 4);
    assertEquals(transferred.maxByteLength, 12);
    assert(transferred.resizable);
    assertEquals(source.byteLength, 0);
  } finally {
    port1.close();
    port2.close();
  }
});
