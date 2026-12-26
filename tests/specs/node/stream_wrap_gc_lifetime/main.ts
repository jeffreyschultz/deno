// Regression test: raw pointers that the Node libuv wrappers keep across
// event-loop turns must survive GC while native callbacks are pending.
//
// Covers the audited ownership paths (T-0005):
// - pending zero-copied TCP write chunks and the shutdown request box
//   (`stream_wrap.rs` / `stream_wrap_state.rs`)
// - the unix-socket connect request box and connection callback
//   (`pipe_wrap.rs`)
// - the `onread` user buffer, whose backing store is pinned natively and
//   whose JS view is kept alive by the read callback state
//   (`stream_wrap.rs`)
//
// The test detaches a write chunk and forces full GCs while requests are in
// flight. A dangling raw pointer or unrooted handle turns into a crash,
// corrupted payload, or hang.

import net from "node:net";
import path from "node:path";
import { Buffer } from "node:buffer";

declare const gc: () => void;

function churnHeap() {
  for (let i = 0; i < 24; i++) {
    new Uint8Array(256 * 1024).fill(0x11);
  }
}

function forceGc(rounds = 5) {
  for (let i = 0; i < rounds; i++) {
    churnHeap();
    gc();
  }
}

// 1. TCP write + shutdown under GC, with the written ArrayBuffer detached.
{
  const SIZE = 1024 * 1024;
  const server = net.createServer((sock) => {
    const chunks: Buffer[] = [];
    sock.on("data", (d) => chunks.push(d));
    sock.on("end", () => {
      const all = Buffer.concat(chunks);
      const ok = all.length === SIZE && all.every((b) => b === 0x5a);
      sock.end(ok ? "ok" : `bad:${all.length}`);
    });
    sock.on("error", () => {});
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as net.AddressInfo;

  const result = await new Promise<string>((resolve, reject) => {
    const client = net.connect(port, "127.0.0.1");
    client.on("error", reject);
    client.on("connect", () => {
      const payload = Buffer.alloc(SIZE, 0x5a);
      client.write(payload);
      try {
        structuredClone(payload.buffer, { transfer: [payload.buffer] });
      } catch {
        // already neutered
      }
      forceGc();
      client.end();
    });
    const parts: Buffer[] = [];
    client.on("data", (d) => parts.push(d));
    client.on("end", () => resolve(Buffer.concat(parts).toString()));
    setTimeout(() => reject(new Error("tcp timeout")), 10000);
  });
  if (result !== "ok") {
    throw new Error(`tcp write failed: ${result}`);
  }
  await new Promise<void>((resolve) => server.close(() => resolve()));
  console.log("tcp: ok");
}

// 2. Unix socket connect request box + connection callback under GC.
{
  const tmpDir = Deno.makeTempDirSync({ prefix: "deno_stream_wrap_gc_" });
  const sockPath = path.join(tmpDir, "sock");
  const server = net.createServer((sock) => {
    sock.on("data", (d) => sock.end(d));
    sock.on("error", () => {});
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(sockPath, () => resolve());
  });

  const result = await new Promise<string>((resolve, reject) => {
    const client = net.connect(sockPath);
    client.on("error", reject);
    client.on("connect", () => {
      forceGc();
      client.end("ping");
    });
    client.on("data", (d) => resolve(d.toString()));
    setTimeout(() => reject(new Error("unix timeout")), 10000);
  });
  if (result !== "ping") {
    throw new Error(`unix connect failed: ${result}`);
  }
  await new Promise<void>((resolve) => server.close(() => resolve()));
  try {
    Deno.removeSync(tmpDir, { recursive: true });
  } catch {
    // best-effort cleanup
  }
  console.log("unix: ok");
}

// 3. onread user buffer under GC.
{
  const PAYLOAD = 64 * 1024;
  let received = 0;
  const server = net.createServer((sock) => {
    sock.on("data", () => {
      sock.end(Buffer.alloc(PAYLOAD, 0x7e));
    });
    sock.on("error", () => {});
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as net.AddressInfo;

  const result = await new Promise<number>((resolve, reject) => {
    const client = net.connect({
      port,
      host: "127.0.0.1",
      onread: {
        buffer: new Uint8Array(PAYLOAD * 2),
        callback(nread: number) {
          received += nread;
          return true;
        },
      },
    });
    client.on("error", reject);
    client.on("connect", () => {
      forceGc();
      client.write("go");
    });
    client.on("close", () => resolve(received));
    setTimeout(() => reject(new Error("onread timeout")), 10000);
  });
  if (result !== PAYLOAD) {
    throw new Error(`onread received ${result}, expected ${PAYLOAD}`);
  }
  await new Promise<void>((resolve) => server.close(() => resolve()));
  console.log("onread: ok");
}

console.log("done");
