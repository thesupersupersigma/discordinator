import { motion } from "motion/react";
import { BrainCircuit, LogOut, OctagonX, Play, WifiOff } from "lucide-react";
import type { AppState } from "../../../shared/types.ts";
import { api, avatarUrl } from "../api.ts";
import { Button, useAction } from "./ui.tsx";

const GATEWAY_LABEL: Record<string, [string, string]> = {
  ready: ["live", "ok"],
  resumed: ["live", "ok"],
  connecting: ["connecting", "warn"],
  reconnecting: ["reconnecting", "warn"],
  closed: ["offline", "off"],
};

export function TopBar({ state, online, onState }: { state: AppState; online: boolean; onState: (s: AppState) => void }) {
  const act = useAction();
  const [label, tone] = GATEWAY_LABEL[state.gateway] ?? [state.gateway, "warn"];
  return (
    <header className="topbar">
      <div className="brand">
        <motion.span className="brand-icon" whileHover={{ rotate: [0, -12, 12, 0] }} transition={{ duration: 0.5 }}>
          <BrainCircuit size={22} />
        </motion.span>
        <span className="brand-name">
          discord<span className="accent-text">inator</span>
        </span>
      </div>

      <div className="topbar-right">
        {!online && (
          <span className="pill pill-err">
            <WifiOff size={14} /> panel lost the server
          </span>
        )}
        {state.config.killAll ? (
          <Button className="kill" variant="primary" onClick={act(async () => onState(await api.kill("all", false)))}>
            <Play size={16} /> Resume all
          </Button>
        ) : (
          <Button className="kill" variant="danger" title="Stop the AI everywhere, right now (Ctrl+Shift+K)" onClick={act(async () => onState(await api.kill("all", true)))}>
            <OctagonX size={16} /> Kill switch
          </Button>
        )}
        {state.user && (
          <>
            <span className={`pill pill-${tone}`}>
              <span className="dot" />
              gateway {label}
            </span>
            <motion.div className="me" initial={{ opacity: 0, x: 10 }} animate={{ opacity: 1, x: 0 }}>
              <img src={avatarUrl(state.user)} alt="" />
              <div>
                <div className="me-name">{state.user.global_name || state.user.username}</div>
                <div className="me-tag">@{state.user.username}</div>
              </div>
            </motion.div>
            <Button variant="subtle" title="Disconnect" onClick={act(async () => onState(await api.disconnect()))}>
              <LogOut size={16} />
            </Button>
          </>
        )}
      </div>
    </header>
  );
}
