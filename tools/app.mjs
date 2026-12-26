// Radar without the hub, and linked to it: status, open, stop, copy, update, link, unlink (the hub kit's code,
// vendor/hub-web-kit/src/alone).
//
//   node tools/app.mjs status
//   node tools/app.mjs update --apply
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { runAlone } from "../vendor/hub-web-kit/src/alone/index.ts";

// As long as tools/launch.ps1 waits: a busy PC can take minutes to compile and start the server.
process.exitCode = await runAlone(join(dirname(fileURLToPath(import.meta.url)), ".."), process.argv.slice(2), { waitMs: 180_000 });
