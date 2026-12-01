import { Bug, TriangleAlert } from "lucide-react";
import { useEffect, useState } from "react";
import type { AppState, ChannelInfo, GuildInfo } from "../../../shared/types.ts";
import { api } from "../api.ts";
import { Picker } from "./Picker.tsx";
import { DMS } from "./ServerRail.tsx";
import { Card, Field, Segmented } from "./ui.tsx";

export function DebugCard({ state, set }: { state: AppState; set: (patch: Record<string, unknown>) => Promise<void> }) {
  const c = state.config;
  return (
    <Card title="Debug echo" icon={<Bug size={18} />} delay={0.16}>
      <Field label="Post the activity log to Discord" hint="Posted from your account, a few lines at a time. The AI ignores these messages. A channel of your own that nobody else can see is best.">
        <Segmented
          id="debug-echo"
          value={c.debugEcho}
          onChange={(v) => set({ debugEcho: v })}
          options={[
            { value: "off", label: "Off" },
            { value: "channel", label: "One channel" },
            { value: "same", label: "Where it happens" },
          ]}
        />
      </Field>
      {c.debugEcho === "channel" && state.user && <ChannelPicker state={state} set={set} />}
      {c.debugEcho !== "off" && (
        <Field label="Lines" hint="Each level includes the ones more serious than it. All also posts messages and what the AI is doing.">
          <Segmented
            id="debug-level"
            value={c.debugLevel}
            onChange={(v) => set({ debugLevel: v })}
            options={[
              { value: "error", label: "Error" },
              { value: "warn", label: "Warn" },
              { value: "info", label: "Info" },
              { value: "all", label: "All" },
            ]}
          />
        </Field>
      )}
      {state.live.echoRisk && (
        <div className="warn-box" role="alert">
          <TriangleAlert size={16} /> A run is active and this posts into a watched channel: people there will see that it's an experiment.
        </div>
      )}
    </Card>
  );
}

function ChannelPicker({ state, set }: { state: AppState; set: (patch: Record<string, unknown>) => Promise<void> }) {
  const picked = state.config.debugChannel;
  const [guilds, setGuilds] = useState<GuildInfo[]>([]);
  const [guild, setGuild] = useState(picked ? (picked.guildId ?? DMS) : "");
  const [channels, setChannels] = useState<ChannelInfo[]>([]);
  const [error, setError] = useState("");
  const fail = (e: Error) => setError(e.message);

  useEffect(() => {
    api.guilds().then(setGuilds, fail);
  }, []);
  useEffect(() => {
    if (!guild) return;
    let live = true;
    setChannels([]);
    (guild === DMS ? api.dms() : api.channels(guild)).then((l) => live && (setChannels(l), setError("")), (e: Error) => live && fail(e));
    return () => void (live = false);
  }, [guild]);

  const servers = [{ id: DMS, name: "Direct messages" }, ...guilds];
  const shown = picked && (picked.guildId ?? DMS) === guild ? picked : null;
  return (
    <>
      <Picker label="Server" what="servers" value={guild} options={servers} onPick={setGuild} />
      <Picker
        label="Channel"
        what="channels"
        value={shown?.id ?? ""}
        options={channels.length || !shown ? channels.map((ch) => ({ id: ch.id, name: ch.name })) : [{ id: shown.id, name: shown.name }]}
        disabled={!guild}
        onPick={(id) => {
          const ch = channels.find((x) => x.id === id);
          if (ch) void set({ debugChannel: { id, name: ch.name, guildId: guild === DMS ? null : guild, guildName: guilds.find((g) => g.id === guild)?.name ?? "" } });
        }}
        hint={error ? <span className="err-text" role="alert">{error}</span> : picked ? undefined : "Pick one: nothing is posted until then."}
      />
    </>
  );
}
