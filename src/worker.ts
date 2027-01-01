// Radar on Cloudflare Workers: the same app over D1 (binding DB), with passkey accounts at RADAR_ORIGIN (the
// page's https origin), the ingest API when RADAR_INGEST_TOKEN is set, YouTube when RADAR_YOUTUBE_KEY is (a secret),
// the GitHub export when RADAR_GITHUB_* are (the token a secret), and the ingestor the proposals and the reports as a cron trigger (scheduled). the owner chose the home PC with Tailscale as the first host
//: this entry stays ready for a later Cloudflare host.
import { workerEntry } from "@hub/web-kit/server/worker";
import { d1Db, type D1Like } from "@hub/web-kit/store";
import { createRadar } from "./api/radar.ts";
import { githubConfigFrom } from "./export/github.ts";
import { runIngest } from "./core/ingest.ts";
import { adaptersFor } from "./sources/index.ts";
import { ReportStore } from "./store/reports.ts";
import { Store } from "./store/store.ts";
import { SuggestionStore } from "./store/suggestions.ts";
import { SourceStore } from "./store/sources.ts";

interface WorkerEnv {
  DB: D1Like;
  RADAR_ORIGIN?: string;
  /** The first account's code, a secret: without it nobody signs up, since anybody can reach the address. */
  RADAR_INVITE?: string;
  RADAR_INGEST_TOKEN?: string;
  RADAR_YOUTUBE_KEY?: string;
  RADAR_GITHUB_REPO?: string;
  RADAR_GITHUB_BRANCH?: string;
  RADAR_GITHUB_TOKEN?: string;
  RADAR_GITHUB_ACCOUNT?: string;
}

// The kit's Workers entry: RADAR_ORIGIN checked as an origin, D1 from the binding DB, the page's guards added.
export default workerEntry<WorkerEnv>({
  originVar: "RADAR_ORIGIN",
  create: ({ db, origin, env }) => createRadar({ db, auth: { mode: "passkey", origin, firstNeedsCode: true, ...(env.RADAR_INVITE && { invite: env.RADAR_INVITE }) }, ingestToken: env.RADAR_INGEST_TOKEN, adapters: adaptersFor(env), github: githubConfigFrom(env) }),
  async scheduled(_event, env) {
    const r = await runIngest({ sink: new SourceStore(d1Db(env.DB)).sink(), adapters: adaptersFor(env), limit: 50 });
    console.log(`radar ingest: ${r.checked} checked, ${r.added} new, ${r.failed.length} failed`);
    const db = d1Db(env.DB);
    await new SuggestionStore(db, new Store(db), new SourceStore(db)).lookDue((input, init) => fetch(input, init), console.log);
    const built = await new ReportStore(d1Db(env.DB)).buildDue();
    if (built.length) console.log(`radar: ${built.length} report(s) built`);
  },
});
