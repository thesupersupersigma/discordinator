import { Images } from "lucide-react";
import { useEffect, useState } from "react";
import { LOOKS_STT, LOOKS_VISION } from "../../../shared/models.ts";
import type { AppState, ProviderId } from "../../../shared/types.ts";
import { ModelPicker } from "./ModelPicker.tsx";
import { Card, Field, SecretInput, Segmented, Slider, Switch } from "./ui.tsx";

const SERVERS = {
  groq: { url: "https://api.groq.com/openai/v1", model: "whisper-large-v3" },
  openai: { url: "https://api.openai.com/v1", model: "whisper-1" },
  silk: { url: "https://api.silkcompute.com", model: "" }, // whether it has one is only known from its list
  custom: { url: "http://localhost:8000/v1", model: "whisper-1" },
};
type Server = keyof typeof SERVERS;

export function MediaCard({ state, set, keyRev }: { state: AppState; set: (patch: Record<string, unknown>) => Promise<void>; keyRev: number }) {
  const c = state.config;
  const server = (Object.keys(SERVERS) as Server[]).find((s) => s !== "custom" && SERVERS[s].url === c.sttUrl) ?? "custom";
  const [url, setUrl] = useState(c.sttUrl);
  const [sttRev, setSttRev] = useState(0); // bumped per saved key, so a replaced key reloads the list
  useEffect(() => setUrl(c.sttUrl), [c.sttUrl]);

  const main = `${c.provider}:${c.model}`;
  const direct = c.visionCapable[main] ?? LOOKS_VISION.test(c.model);
  const sttKeySaved = c.has.sttKey || (server === "silk" && c.has.silkKey);
  const vision = state.providers[c.visionProvider];
  const days = Object.entries(state.live.mediaUsage).sort().reverse();

  return (
    <Card title="Media" icon={<Images size={18} />} delay={0.13}>
      <Switch checked={c.media} onChange={(v) => set({ media: v })} label="Understand media" hint="Off: the AI only sees file names, like “[attached: meme.png]”." />
      {c.media && (
        <>
          <div className="toggles">
            <Switch checked={c.mediaVoice} onChange={(v) => set({ mediaVoice: v })} label="Voice messages & audio" />
            <Switch checked={c.mediaImages} onChange={(v) => set({ mediaImages: v })} label="Images" />
            <Switch checked={c.mediaGifs} onChange={(v) => set({ mediaGifs: v })} label="GIFs" />
            <Switch checked={c.mediaVideos} onChange={(v) => set({ mediaVideos: v })} label="Videos" />
            <Switch checked={c.mediaStickers} onChange={(v) => set({ mediaStickers: v })} label="Stickers" />
            <Switch checked={c.listenDelay} onChange={(v) => set({ listenDelay: v })} label="Listen before replying" hint="A reply to a voice message waits as long as the message is." />
          </div>

          <Field label="Speech-to-text" hint="For voice messages and the sound of videos. Changing the server forgets its key, so it's never sent to another one.">
            <Segmented<Server>
              id="stt"
              value={server}
              onChange={(s) => s !== server && set({ sttUrl: SERVERS[s].url, sttModel: SERVERS[s].model })}
              options={[
                { value: "groq", label: "Groq" },
                { value: "openai", label: "OpenAI" },
                { value: "silk", label: "Silk" },
                { value: "custom", label: "Custom" },
              ]}
            />
          </Field>
          {server === "custom" && (
            <Field label="Server address" hint="OpenAI-compatible, e.g. a local whisper.cpp or speaches server. https:// unless it's on this PC.">
              <input aria-label="Speech-to-text server address" value={url} spellCheck={false} onChange={(e) => setUrl(e.target.value)} onBlur={() => url !== c.sttUrl && set({ sttUrl: url }).then(() => setUrl((u) => u.trim()))} />
            </Field>
          )}
          <Field label="Speech-to-text API key">
            <SecretInput key={c.sttUrl} saved={sttKeySaved} placeholder={server === "silk" ? "uses your Silk key" : server === "custom" ? "only if the server needs one" : "API key"} onSave={(v) => set({ sttKey: v }).then(() => setSttRev((n) => n + 1))} />
          </Field>
          <ModelPicker key={`${c.sttUrl} ${sttRev} ${server === "silk" ? keyRev : 0}`} of="stt" label="Speech-to-text model" value={c.sttModel} keySaved={sttKeySaved || server === "custom"} onPick={(m) => set({ sttModel: m })} suggest={LOOKS_STT} noneText="Nothing in this server's list looks like a speech-to-text model." />

          <Switch checked={direct} onChange={(v) => set({ visionCapable: { [main]: v } })} label={`${c.model} can see pictures`} hint="On: it gets the pictures themselves, again for each reply while they're in the context. Off: the vision model below describes each one once." />
          <Field label="Vision model" hint="Writes captions for models that can't see, and for videos.">
            <Segmented<ProviderId>
              id="vision"
              value={c.visionProvider}
              onChange={(v) => v !== c.visionProvider && set({ visionProvider: v, visionModel: v === "anthropic" ? state.providers.anthropic.defaultModel : "" })}
              options={[
                { value: "anthropic", label: "Anthropic" },
                { value: "silk", label: "Silk Compute" },
              ]}
            />
          </Field>
          <ModelPicker key={`${c.visionProvider} ${keyRev}`} of={c.visionProvider} label="Captions by" value={c.visionModel} keySaved={c.has[vision.keyField]} onPick={(m) => set({ visionModel: m })} suggest={LOOKS_VISION} noneText="Nothing in this list looks like a vision model." />
          {!c.has[vision.keyField] && <div className="hint">Captions need a {vision.label} key. Pick it in Brain and paste the key there.</div>}

          <Slider label="New items per reply" value={c.mediaCap} min={0} max={10} onCommit={(v) => set({ mediaCap: v })} />
          <Slider label="Biggest download" value={c.mediaMaxMB} min={1} max={100} unit=" MB" onCommit={(v) => set({ mediaMaxMB: v })} />
          <Slider label="Longest voice message or video" value={c.mediaMaxSec} min={5} max={600} step={5} unit="s" onCommit={(v) => set({ mediaMaxSec: v })} />

          <div className="hint" role="status">
            {state.ffmpeg ? "ffmpeg found: videos and GIFs are watched frame by frame, with sound." : <>ffmpeg not found: videos and GIFs are only seen as a thumbnail. To install it, run <code>winget install Gyan.FFmpeg</code> and restart.</>}
          </div>
        </>
      )}
      <Field label="Used per day">
        {days.length === 0 && <div className="hint">nothing yet</div>}
        {days.map(([day, u]) => (
          <div className="hint" key={day}>
            {day}: {u.visionCalls} vision call{u.visionCalls === 1 ? "" : "s"}, {u.sttSec}s transcribed
          </div>
        ))}
      </Field>
    </Card>
  );
}
