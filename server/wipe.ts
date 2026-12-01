// "Delete all data": everything the app created, at the end of a study.
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import type { Wiped } from "../shared/types.ts";
import type { Engine } from "./bot.ts";
import { DEFAULTS, forgetSecrets, type Config } from "./config.ts";
import { DATA, erase } from "./data.ts";

const count = (dir: string) => (existsSync(join(DATA, dir)) ? readdirSync(join(DATA, dir)).length : 0);

/** Returns what's gone and the settings that stay. The kill and don't-remember lists go too: they're names of people. */
export async function deleteAll(engine: Engine, getCfg: () => Config, also: { secrets: boolean; settings: boolean }): Promise<{ wiped: Wiped; cfg: Config }> {
  const people = engine.memory.list().reduce((n, s) => n + s.people.length, 0);
  await engine.shutDown();
  const wiped: Wiped = { runs: count("runs"), servers: count("servers") + count("dms"), people, drafts: engine.drafts.size, ...erase() };
  engine.forgetAll();
  let cfg = getCfg();
  if (also.settings) {
    const { discordToken, providerKeys, providerUrls, plainHttp, providerLabels, saveSecrets, killAll } = cfg; // a key stays with its address
    cfg = { ...DEFAULTS, discordToken, providerKeys, providerUrls, plainHttp, providerLabels, saveSecrets, killAll };
  }
  if (also.secrets) cfg = forgetSecrets(cfg);
  return { wiped, cfg: { ...cfg, killedUsers: [], dontRemember: [], stoppedChannels: {} } };
}
