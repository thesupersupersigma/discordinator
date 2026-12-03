// "Delete all data": everything the app created, at the end of a study.
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import type { Wiped } from "../shared/types.ts";
import type { Engine } from "./bot.ts";
import { DEFAULTS, forgetSecrets, type Config } from "./config.ts";
import { DATA, erase } from "./data.ts";

const count = (dir: string) => (existsSync(join(DATA, dir)) ? readdirSync(join(DATA, dir)).length : 0);

/** Returns what's gone and the settings that stay. The kill and don't-remember lists go too: they're names of people. */
export async function deleteAll(engine: Engine, getCfg: () => Config, also: { secrets: boolean; settings: boolean; personas: boolean }): Promise<{ wiped: Wiped; cfg: Config }> {
  const people = engine.memory.list().reduce((n, s) => n + s.people.length, 0);
  await engine.shutDown();
  const counts = { runs: count("runs"), recordings: count("recordings") && readdirSync(join(DATA, "recordings")).filter((f) => f.startsWith("rec-")).length, servers: count("servers") + count("dms"), people, drafts: engine.drafts.size, personas: also.personas ? count("personas") : 0 };
  const files = existsSync(DATA) ? readdirSync(DATA).filter((f) => also.personas || f !== "personas") : []; // the owner wrote those: they stay unless asked
  const size = files.map((f) => erase(f)).reduce((x, y) => ({ files: x.files + y.files, bytes: x.bytes + y.bytes }), { files: 0, bytes: 0 });
  const wiped: Wiped = { ...counts, ...size };
  engine.forgetAll();
  let cfg = getCfg();
  if (also.settings) {
    const { discordToken, providerKeys, providerUrls, plainHttp, providerLabels, saveSecrets, killAll } = cfg; // a key stays with its address
    cfg = { ...DEFAULTS, discordToken, providerKeys, providerUrls, plainHttp, providerLabels, saveSecrets, killAll };
  }
  if (also.secrets) cfg = forgetSecrets(cfg);
  return { wiped, cfg: { ...cfg, killedUsers: [], dontRemember: [], stoppedChannels: {}, ...(also.personas && { personas: {} }) } };
}
