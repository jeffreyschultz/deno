// Puts a fake jsr binary at the pinned jsr CLI location in DENO_DIR so
// `deno publish` and `deno pack` work offline. The version must match
// JSR_CLI_VERSION in cli/tools/jsr_cli.rs.
const denoDir = Deno.env.get("DENO_DIR")!;
const versionDir = `${denoDir}/dl/jsr-cli/0.16.1`;
Deno.mkdirSync(versionDir, { recursive: true });
const binPath = `${versionDir}/jsr`;
Deno.writeTextFileSync(binPath, '#!/bin/sh\necho "jsr $*"\n');
Deno.chmodSync(binPath, 0o755);
