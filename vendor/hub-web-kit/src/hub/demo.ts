// @hub/web-kit/hub/demo: a hub on invented data: no hub running, no program run, nothing kept on disk. Its own reads, each
// given an invented document in the place of its program, so what the page draws has gone through the hub's real `shape`.
// Node only.
import { portFrom, startServer } from "../server/node.ts";
import { createHubReads, type HubRead } from "./reads.ts";
import { hubServer, type HubAbout, type HubPort } from "./serve.ts";

/** Asked in a demo's environment: its reads are answered before it listens, so that a test finds its lists at once. */
export const DEMO_READY = "HUB_DEMO_READY";

/** The reads, each given its invented document `slowMs` after it is asked. One without a document is a mistake of the demo. */
export function inventedReads(reads: Record<string, HubRead>, invented: Record<string, unknown>, slowMs = 0): Record<string, HubRead> {
  for (const name of Object.keys(reads)) if (!Object.hasOwn(invented, name)) throw new Error(`the demo has no invented document for the read ${name}`);
  return Object.fromEntries(Object.entries(reads).map(([name, read]) => [name, { ...read, run: async () => {
    if (slowMs > 0) await new Promise((done) => setTimeout(done, slowMs));
    return invented[name];
  } }]));
}

/** Starts the demo and prints its address. Its reads take 0.8 s, so that the page's first state shows. */
export async function startDemo(about: HubAbout, reads: Record<string, HubRead>, invented: Record<string, unknown>, port: HubPort): Promise<ReturnType<typeof startServer>> {
  const listen = portFrom(process.argv.slice(2), process.env, { ...port, name: "demo" });
  const ready = Boolean(process.env[DEMO_READY]);
  const made = createHubReads({ reads: inventedReads(reads, invented, ready ? 0 : 800) });
  if (ready) {
    for (const name of made.names) made.again(name);
    await made.idle();
  }
  return startServer({ fetch: hubServer({ ...about, reads: made, port: listen, env: {} }).fetch, port: listen }, () => console.log(`demo, invented data: http://127.0.0.1:${listen}/`));
}
