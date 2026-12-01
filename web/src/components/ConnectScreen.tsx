import { motion } from "motion/react";
import { KeyRound, Plug, ShieldAlert, Sparkles } from "lucide-react";
import { useState } from "react";
import type { AppState } from "../../../shared/types.ts";
import { api } from "../api.ts";
import { Button, Switch, useToast } from "./ui.tsx";

export function ConnectScreen({ state, onState }: { state: AppState; onState: (s: AppState) => void }) {
  const [token, setToken] = useState("");
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  const hasSaved = state.config.has.discordToken;

  const connect = async (useSaved: boolean) => {
    setBusy(true);
    try {
      onState(await api.connect(useSaved ? undefined : token));
      setToken("");
    } catch (e) {
      toast((e as Error).message, "error");
    } finally {
      setBusy(false);
    }
  };

  return (
    <motion.div
      className="connect-wrap"
      initial={{ opacity: 0, scale: 0.96 }}
      animate={{ opacity: 1, scale: 1 }}
      exit={{ opacity: 0, scale: 1.04, filter: "blur(8px)" }}
      transition={{ duration: 0.4 }}
    >
      <div className="connect-card">
        <motion.div className="orb" animate={{ rotate: 360 }} transition={{ duration: 12, repeat: Infinity, ease: "linear" }}>
          <div className="orb-inner">
            <Sparkles size={34} />
          </div>
        </motion.div>
        <h1>let the ai cook</h1>
        <p className="muted">Paste your Discord token, pick a channel, and let Claude or a Silk Compute model reply as you.</p>

        <div className="secret big">
          <KeyRound size={18} className="muted" />
          <input
            type="password"
            placeholder={hasSaved ? "Saved token found — or paste a new one" : "Discord token"}
            value={token}
            onChange={(e) => setToken(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && token && connect(false)}
            spellCheck={false}
            autoComplete="off"
          />
        </div>

        <Switch
          checked={state.config.saveSecrets}
          onChange={async (v) => onState(await api.config({ saveSecrets: v }))}
          label="Remember token & keys on this PC"
          hint="Stored in config.json next to the app (gitignored). Off = forgotten when you close it."
        />

        <div className="connect-actions">
          <Button variant="primary" loading={busy} disabled={!token} onClick={() => connect(false)}>
            <Plug size={16} /> Connect
          </Button>
          {hasSaved && (
            <Button loading={busy} onClick={() => connect(true)}>
              Use saved token
            </Button>
          )}
        </div>

        <div className="warn">
          <ShieldAlert size={16} />
          <span>Automating a user account breaks Discord's ToS and can get it banned. An alt is the safer bet. Your token never leaves this PC except to talk to Discord.</span>
        </div>
      </div>
    </motion.div>
  );
}
