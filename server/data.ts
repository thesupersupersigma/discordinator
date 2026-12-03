// Where the app keeps what it creates. Everything is in data/ (gitignored):
//   servers/<guildId>/   server profile, people/ = notes on people there, self.json = what the account said about itself
//   personas/            persona sheets the owner wrote (Delete all data keeps them unless asked)
//   dms/<channelId>/     the same for a DM or group DM, without a profile
//   runs/<runId>/        experiment runs
//   media-cache/         transcripts and captions
import { lstatSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Deleted } from "../shared/types.ts";

export const DATA = process.env.DMCP_DATA || fileURLToPath(new URL("../data/", import.meta.url)); // the mock points this at a temp folder

/** Files and bytes in a folder. Doesn't follow links. */
function measure(path: string): Deleted {
  const s = lstatSync(path, { throwIfNoEntry: false });
  if (!s) return { files: 0, bytes: 0 };
  if (!s.isDirectory()) return { files: 1, bytes: s.size };
  return readdirSync(path).reduce((sum, f) => {
    const m = measure(join(path, f));
    return { files: sum.files + m.files, bytes: sum.bytes + m.bytes };
  }, { files: 0, bytes: 0 });
}

/** Deletes a file or folder inside data/ (no path = everything in it) and says how much that was. */
export function erase(...path: string[]): Deleted {
  if (path.some((p) => /[\\/]|^\.{0,2}$/.test(p))) throw new Error("Bad path");
  const target = join(DATA, ...path);
  const size = measure(target);
  if (!lstatSync(target, { throwIfNoEntry: false })) return size;
  for (const f of path.length ? [target] : readdirSync(DATA, { withFileTypes: true }).map((e) => join(DATA, e.name))) {
    rmSync(f, { recursive: true, force: true, maxRetries: 3 }); // a link is removed, not what it points to
  }
  return size;
}
