// Writes dist/server.js, the file the kit's commands start and recognise Radar's process by (@hub/web-kit/alone). Radar
// runs from its sources, so this file only leads to tools/serve.mjs. `pnpm build` runs it.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const dist = join(import.meta.dirname, "..", "dist");
mkdirSync(dist, { recursive: true });
writeFileSync(join(dist, "server.js"), '// Written by tools/build-server.mjs.\nimport "../tools/serve.mjs";\n');
