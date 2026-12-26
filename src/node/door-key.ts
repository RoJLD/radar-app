// Prints the part of the address that lets this computer's window in (`#key=…`, ten minutes, one use) when Radar is open
// to other devices, nothing when it answers this computer alone. Whoever runs it can read the store already.
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { openingStore } from "@hub/web-kit/opening";
import { openSqlite, sqliteDb } from "@hub/web-kit/store/sqlite";

const path = resolve(process.env.RADAR_DB ?? "data/radar.db");
if (existsSync(path)) {
  const sqlite = openSqlite(path);
  const door = openingStore(sqliteDb(sqlite));
  const { level } = await door.read();
  if (level !== "me") console.log(`#key=${await door.ownerKey()}`);
  sqlite.close();
}
