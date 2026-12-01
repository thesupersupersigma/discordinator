import { Images } from "lucide-react";
import { LOOKS_STT, LOOKS_VISION } from "../../../shared/models.ts";
import type { AppState } from "../../../shared/types.ts";
import { ModelPicker, ReasoningPicker } from "./ModelPicker.tsx";
import { ProviderPicker, ProviderSetup } from "./Providers.tsx";
import { Card, Field, Slider, Switch } from "./ui.tsx";

export function MediaCard({ state, set, keyRev }: { state: AppState; set: (patch: Record<string, unknown>) => Promise<void>; keyRev: number }) {
  const c = state.config;
  const main = `${c.provider}:${c.model}`;
  const direct = c.visionCapable[main] ?? LOOKS_VISION.test(c.model);
  const stt = state.providers[c.sttProvider];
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

          <ProviderPicker state={state} stt label="Speech-to-text" value={c.sttProvider} onPick={(v) => set({ sttProvider: v })} hint="For voice messages and the sound of videos." />
          {c.sttProvider !== c.provider && <ProviderSetup state={state} id={c.sttProvider} set={set} />}
          <ModelPicker key={`stt ${c.sttProvider} ${stt.url} ${keyRev}`} of={c.sttProvider} stt label="Speech-to-text model" value={c.sttModel} ready={stt.ready} onPick={(m) => set({ sttModel: m })} suggest={LOOKS_STT} noneText="Nothing in this list looks like a speech-to-text model." />

          {c.model && <Switch checked={direct} onChange={(v) => set({ visionCapable: { [main]: v } })} label={`${c.model} can see pictures`} hint="On: it gets the pictures themselves, again for each reply while they're in the context. Off: the vision model below describes each one once." />}
          <ProviderPicker state={state} label="Vision" value={c.visionProvider} onPick={(v) => set({ visionProvider: v })} hint="Writes captions for models that can't see, and for videos." />
          {c.visionProvider !== c.provider && c.visionProvider !== c.sttProvider && <ProviderSetup state={state} id={c.visionProvider} set={set} />}
          <ModelPicker key={`vision ${c.visionProvider} ${vision.url} ${keyRev}`} of={c.visionProvider} label="Captions by" value={c.visionModel} ready={vision.ready} onPick={(m) => set({ visionModel: m })} suggest={LOOKS_VISION} noneText="Nothing in this list looks like a vision model." />
          <ReasoningPicker state={state} of={c.visionProvider} model={c.visionModel} set={set} />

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
            {day}: {u.visionCalls} vision call{u.visionCalls === 1 ? "" : "s"}, {u.sttSec}s transcribed, {u.reasoningTokens ?? 0} reasoning tokens
          </div>
        ))}
      </Field>
    </Card>
  );
}
