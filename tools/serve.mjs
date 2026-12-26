// Starts Radar's server in this process, with the settings tools/settings.ps1 kept on this PC: the launcher and the kit's
// commands (tools/app.mjs) both start it through dist/server.js.
import { join } from "node:path";
import { register } from "tsx/esm/api";

register();
const { keptSettings } = await import("../src/node/kept-settings.ts");
Object.assign(process.env, keptSettings(join(import.meta.dirname, "..", "data", "settings.xml")));
await (await import("../src/node/server.ts")).main();
