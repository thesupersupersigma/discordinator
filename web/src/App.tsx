import { AnimatePresence, motion } from "motion/react";
import { Loader2 } from "lucide-react";
import { useEffect, useState } from "react";
import type { AppState, ChannelInfo, GuildInfo } from "../../shared/types.ts";
import { api, useLive } from "./api.ts";
import { AlertBanner, beep } from "./components/AlertBanner.tsx";
import { ExperimentPanel } from "./components/ExperimentPanel.tsx";
import { ChannelList } from "./components/ChannelList.tsx";
import { ConnectScreen } from "./components/ConnectScreen.tsx";
import { DraftsPanel } from "./components/DraftsPanel.tsx";
import { LogFeed } from "./components/LogFeed.tsx";
import { RunPanel } from "./components/RunPanel.tsx";
import { DMS, ServerRail } from "./components/ServerRail.tsx";
import { SettingsPanel } from "./components/SettingsPanel.tsx";
import { TopBar } from "./components/TopBar.tsx";
import { ToastProvider, useToast } from "./components/ui.tsx";

export function App() {
  return (
    <ToastProvider>
      <Shell />
    </ToastProvider>
  );
}

function Shell() {
  const { state, setState, logs, setLogs, online } = useLive(beep);
  const toast = useToast();
  const onState = (s: AppState) => setState(s);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!e.ctrlKey || !e.shiftKey || e.code !== "KeyK") return;
      e.preventDefault();
      api.kill("all", true).then(onState, (err: Error) => toast(err.message, "error"));
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  if (!state) {
    return (
      <div className="boot">
        <Loader2 className="spin" size={28} />
      </div>
    );
  }

  return (
    <>
      <TopBar state={state} online={online} onState={onState} />
      <AlertBanner state={state} onState={onState} />
      <AnimatePresence mode="wait">
        {!state.user ? (
          <ConnectScreen key="connect" state={state} onState={onState} />
        ) : (
          <Workspace key={`app-${state.user.id}`} state={state} onState={onState} logs={logs} clearLogs={() => setLogs([])} />
        )}
      </AnimatePresence>
    </>
  );
}

function Workspace({ state, onState, logs, clearLogs }: { state: AppState; onState: (s: AppState) => void; logs: ReturnType<typeof useLive>["logs"]; clearLogs: () => void }) {
  const toast = useToast();
  const [guilds, setGuilds] = useState<GuildInfo[] | null>(null);
  const [selected, setSelected] = useState<string>(DMS);
  const [channels, setChannels] = useState<ChannelInfo[] | null>(null);
  const [chanError, setChanError] = useState<string | null>(null);

  useEffect(() => {
    api.guilds().then(setGuilds, (e: Error) => toast(e.message, "error"));
  }, []);

  useEffect(() => {
    let live = true;
    setChannels(null);
    setChanError(null);
    (selected === DMS ? api.dms() : api.channels(selected)).then(
      (c) => live && setChannels(c),
      (e: Error) => live && setChanError(e.message),
    );
    return () => {
      live = false;
    };
  }, [selected]);

  const guild = guilds?.find((g) => g.id === selected);
  const title = selected === DMS ? "Direct messages" : (guild?.name ?? "…");

  const toggle = async (c: ChannelInfo, on: boolean) => {
    try {
      onState(await api.watch({ id: c.id, name: c.name, guildId: selected === DMS ? null : selected, guildName: selected === DMS ? "" : (guild?.name ?? "") }, on));
    } catch (e) {
      toast((e as Error).message, "error");
    }
  };
  const record = (c: ChannelInfo, on: boolean) => api.record(c.id, on).then(onState, (e: Error) => toast(e.message, "error"));

  return (
    <motion.main className="app" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.3 }}>
      <ServerRail guilds={guilds} selected={selected} watched={state.config.watched} onSelect={setSelected} />
      <ChannelList title={title} channels={channels} error={chanError} watched={state.config.watched} recording={state.live.recording} onToggle={toggle} onRecord={record} />
      <div className="main">
        <div className="col col-settings">
          <SettingsPanel state={state} onState={onState} />
        </div>
        <div className="col col-live">
          <RunPanel state={state} onState={onState} />
          <DraftsPanel drafts={state.drafts} tag={state.config.aiTag} />
          <ExperimentPanel state={state} onState={onState} />
          <LogFeed logs={logs} onClear={clearLogs} />
        </div>
      </div>
    </motion.main>
  );
}
