// Puts a fake jsr binary into DENO_DIR so `deno publish` or `deno pack` can
// fall back to it when the jsr CLI version can't be resolved (offline).
const denoDir = Deno.env.get("DENO_DIR")!;
const versionDir = `${denoDir}/dl/jsr-cli/0.16.0`;
Deno.mkdirSync(versionDir, { recursive: true });
const binPath = `${versionDir}/jsr`;
Deno.writeTextFileSync(binPath, '#!/bin/sh\necho "jsr $*"\n');
Deno.chmodSync(binPath, 0o755);
