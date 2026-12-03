"use client";

import { useEffect, useRef, useState } from "react";
import { useShallow } from "zustand/react/shallow";
import { useEditorStore } from "@/stores/useEditorStore";
import { VOICES, VoiceLanguage, MAX_VOICEOVER_CHARS } from "@/lib/voices";
import { parseTimedScript, timedText, formatClock } from "@/lib/timedScript";
import {
  Mic,
  Play,
  Square,
  Download,
  Plus,
  Trash2,
  RefreshCw,
  FileText,
  AlertCircle,
  Check,
  User,
  Baby,
  Clock,
} from "lucide-react";

interface VoiceJob {
  id: string;
  status: "PROCESSING" | "COMPLETED" | "FAILED";
  progress: number;
  error: string | null;
  url: string | null;
  voiceId?: string;
  duration: number | null;
  timed?: boolean;
  squeezed?: number;
}

// Survives switching panels (the panel unmounts)
const memory: { text: string; language: VoiceLanguage; voiceId: string; speed: number; result: VoiceJob | null } = {
  text: "",
  language: "hindi",
  voiceId: "hi_f1",
  speed: 1,
  result: null,
};

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export default function VoicePanel() {
  const { projectId, audio, updateAudio, saveToServer } = useEditorStore(
    useShallow((s) => ({
      projectId: s.projectId,
      audio: s.audio,
      updateAudio: s.updateAudio,
      saveToServer: s.saveToServer,
    }))
  );

  const [text, setText] = useState(memory.text);
  const [language, setLanguage] = useState<VoiceLanguage>(memory.language);
  const [voiceId, setVoiceId] = useState(memory.voiceId);
  const [speed, setSpeed] = useState(memory.speed);
  const [result, setResult] = useState<VoiceJob | null>(memory.result);
  const [job, setJob] = useState<VoiceJob | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [scriptLoading, setScriptLoading] = useState<string | null>(null);
  const [samplePlaying, setSamplePlaying] = useState<string | null>(null);
  const [sampleLoading, setSampleLoading] = useState<string | null>(null);
  const sampleAudioRef = useRef<HTMLAudioElement | null>(null);
  const aliveRef = useRef(true);

  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
      sampleAudioRef.current?.pause();
    };
  }, []);

  useEffect(() => {
    Object.assign(memory, { text, language, voiceId, speed, result });
  }, [text, language, voiceId, speed, result]);

  const voices = VOICES.filter((v) => v.language === language);
  const isGenerating = job?.status === "PROCESSING";
  const isAdded = Boolean(result?.url && audio.voiceoverUrl === result.url);
  const timedLines = parseTimedScript(text);
  const spokenChars = timedLines ? timedLines.reduce((n, l) => n + l.text.length, 0) : text.length;

  /** Start a voice job and wait for it to finish. */
  const runJob = async (body: object, onProgress?: (j: VoiceJob) => void): Promise<VoiceJob> => {
    const res = await fetch(`/api/projects/${projectId}/voiceover`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "Could not start the voice-over");
    let current: VoiceJob = data.job;
    while (current.status === "PROCESSING") {
      onProgress?.(current);
      await sleep(1000);
      if (!aliveRef.current) return current;
      const poll = await fetch(`/api/projects/${projectId}/voiceover?job=${current.id}`);
      const pollData = await poll.json();
      if (!poll.ok) throw new Error(pollData.error || "Lost track of the voice-over");
      current = pollData.job;
    }
    if (current.status === "FAILED") throw new Error(current.error || "Voice-over failed");
    return current;
  };

  const handleGenerate = async () => {
    setError(null);
    try {
      const done = await runJob({ text, voiceId, speed }, (j) => aliveRef.current && setJob(j));
      if (!aliveRef.current) return;
      setJob(null);
      setResult(done);
    } catch (err: any) {
      if (!aliveRef.current) return;
      setJob(null);
      setError(err.message);
    }
  };

  const handleSample = async (id: string) => {
    if (samplePlaying === id) {
      sampleAudioRef.current?.pause();
      setSamplePlaying(null);
      return;
    }
    sampleAudioRef.current?.pause();
    setSamplePlaying(null);
    setSampleLoading(id);
    setError(null);
    try {
      const done = await runJob({ sample: true, voiceId: id });
      if (!aliveRef.current || !done.url) return;
      const el = new Audio(done.url);
      sampleAudioRef.current = el;
      el.onended = () => setSamplePlaying(null);
      await el.play();
      setSamplePlaying(id);
    } catch (err: any) {
      if (aliveRef.current) setError(err.message);
    } finally {
      if (aliveRef.current) setSampleLoading(null);
    }
  };

  /** Fill the script box from the Full Script (Hindi for Hindi voices, English for English). */
  const handleUseFullScript = async () => {
    setError(null);
    const lang = language === "hindi" ? "hindi" : "english";
    setScriptLoading("Loading script");
    try {
      let res = await fetch(`/api/projects/${projectId}/script?lang=${lang}`);
      let data = await res.json();
      if (res.ok && data.status !== "done" && data.status !== "running") {
        res = await fetch(`/api/projects/${projectId}/script`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ lang }),
        });
        data = await res.json();
      }
      while (res.ok && data.status === "running") {
        if (!aliveRef.current) return;
        setScriptLoading(`Writing script${data.progress ? ` (${data.progress}%)` : ""}`);
        await sleep(2000);
        res = await fetch(`/api/projects/${projectId}/script?lang=${lang}`);
        data = await res.json();
      }
      if (!res.ok || data.status !== "done") throw new Error(data.error || "Could not load the Full Script");
      // Timed lines keep the voice in step with the video; the times are never spoken
      const filled = data.segments?.length ? timedText(data.segments) : data.text || "";
      if (aliveRef.current) setText(filled);
    } catch (err: any) {
      if (aliveRef.current) setError(err.message);
    } finally {
      if (aliveRef.current) setScriptLoading(null);
    }
  };

  const handleAddToVideo = () => {
    if (!result?.url) return;
    const voice = VOICES.find((v) => v.id === result.voiceId);
    updateAudio({
      voiceoverUrl: result.url,
      voiceoverName: voice ? `${voice.language === "hindi" ? "Hindi" : "English"} ${voice.label}` : "Voice-over",
      voiceoverDuration: result.duration || 0,
      voiceoverStart: 0,
    });
    saveToServer();
  };

  const handleRemove = () => {
    updateAudio({ voiceoverUrl: null, voiceoverName: null, voiceoverDuration: 0, voiceoverStart: 0 });
    saveToServer();
  };

  const GenderIcon = ({ gender }: { gender: string }) =>
    gender === "child" ? <Baby className="h-3.5 w-3.5" /> : <User className="h-3.5 w-3.5" />;

  return (
    <div className="flex h-full flex-col">
      <div className="border-b border-ink-600/80 p-4">
        <h2 className="text-base font-bold text-paper mb-1">Voice-over</h2>
        <p className="text-xs text-paper/75">Turn a script into speech. Runs on this computer, nothing is sent outside.</p>
      </div>

      <div className="flex-1 overflow-y-auto p-4 space-y-5">
        {/* Language */}
        <div className="flex rounded-xl border border-ink-500 bg-ink-900 p-0.5">
          {(["hindi", "english"] as VoiceLanguage[]).map((l) => (
            <button
              key={l}
              onClick={() => {
                setLanguage(l);
                setVoiceId(VOICES.find((v) => v.language === l)!.id);
              }}
              className={`flex-1 rounded-lg px-3 py-1.5 text-xs font-semibold transition-all ${
                language === l ? "bg-coral-400 text-cream" : "text-paper/75 hover:text-paper"
              }`}
            >
              {l === "hindi" ? "Hindi" : "English"}
            </button>
          ))}
        </div>

        {/* Voices */}
        <div>
          <span className="block text-xs uppercase font-medium tracking-wider text-paper/75 mb-2">Voice</span>
          <div className="grid grid-cols-2 gap-2">
            {voices.map((v) => {
              const selected = voiceId === v.id;
              return (
                <div
                  key={v.id}
                  onClick={() => setVoiceId(v.id)}
                  className={`flex items-center justify-between rounded-xl border p-2.5 cursor-pointer transition-all ${
                    selected ? "border-coral-400 bg-coral-500/10 shadow-glow" : "border-ink-600 bg-ink-900 hover:border-ink-500"
                  }`}
                >
                  <span className="flex items-center gap-1.5 text-xs font-semibold text-paper">
                    <span className={v.gender === "female" ? "text-pink-400" : v.gender === "male" ? "text-sky-400" : "text-amber-400"}>
                      <GenderIcon gender={v.gender} />
                    </span>
                    {v.label}
                  </span>
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      handleSample(v.id);
                    }}
                    title="Listen to a sample"
                    className="flex h-6 w-6 items-center justify-center rounded-lg bg-ink-600 text-paper/80 hover:text-paper"
                  >
                    {sampleLoading === v.id ? (
                      <RefreshCw className="h-3 w-3 animate-spin" />
                    ) : samplePlaying === v.id ? (
                      <Square className="h-3 w-3" />
                    ) : (
                      <Play className="h-3 w-3" />
                    )}
                  </button>
                </div>
              );
            })}
          </div>
          {voices.find((v) => v.id === voiceId)?.gender === "child" && (
            <p className="mt-2 text-[10px] text-paper/50">Child voice is a raised-pitch voice, so it sounds less natural.</p>
          )}
        </div>

        {/* Script */}
        <div>
          <div className="flex items-center justify-between mb-2">
            <span className="text-xs uppercase font-medium tracking-wider text-paper/75">Script</span>
            <button
              onClick={handleUseFullScript}
              disabled={Boolean(scriptLoading)}
              className="flex items-center gap-1 text-[11px] font-semibold text-coral-500 hover:text-coral-300 disabled:opacity-60"
            >
              {scriptLoading ? <RefreshCw className="h-3 w-3 animate-spin" /> : <FileText className="h-3 w-3" />}
              {scriptLoading || "Use Full Script"}
            </button>
          </div>
          <textarea
            value={text}
            onChange={(e) => setText(e.target.value.slice(0, MAX_VOICEOVER_CHARS * 2))}
            rows={8}
            placeholder={language === "hindi" ? "यहाँ अपनी स्क्रिप्ट लिखें या पेस्ट करें..." : "Write or paste your script here..."}
            className="w-full resize-y rounded-xl border border-ink-600 bg-ink-900 p-3 text-xs leading-relaxed text-paper placeholder:text-paper/40 focus:border-coral-400 focus:outline-none"
          />
          <div className="flex justify-between text-[10px] text-paper/50">
            <span>{language === "hindi" ? "Hindi voices read Devanagari (हिंदी) best." : ""}</span>
            <span className={spokenChars > MAX_VOICEOVER_CHARS ? "text-red-400" : ""}>
              {spokenChars}/{MAX_VOICEOVER_CHARS}
            </span>
          </div>
          {timedLines && (
            <div className="mt-2 flex items-start gap-1.5 rounded-lg border border-coral-500/30 bg-coral-500/5 p-2 text-[10px] text-paper/80">
              <Clock className="h-3 w-3 shrink-0 mt-0.5 text-coral-500" />
              <span>
                Timed script: {timedLines.length} lines, {formatClock(timedLines[0].start)} to{" "}
                {formatClock(timedLines[timedLines.length - 1].end)}. Each line is spoken at its own time in the
                video; the times are not read out.
              </span>
            </div>
          )}
        </div>

        {/* Speed */}
        <div>
          <div className="flex justify-between text-xs text-paper mb-1.5 font-medium">
            <span>Speed</span>
            <span className="font-mono text-coral-500">{speed.toFixed(1)}x</span>
          </div>
          <input
            type="range"
            min="6"
            max="16"
            value={Math.round(speed * 10)}
            onChange={(e) => setSpeed(parseInt(e.target.value) / 10)}
            className="w-full h-1.5 rounded-lg bg-ink-600 cursor-pointer"
          />
        </div>

        {/* Generate */}
        <button
          onClick={handleGenerate}
          disabled={!text.trim() || isGenerating || spokenChars > MAX_VOICEOVER_CHARS}
          className="flex w-full items-center justify-center gap-2 rounded-xl bg-coral-400 px-4 py-2.5 text-xs font-semibold text-cream hover:bg-coral-300 transition-all shadow-glow disabled:opacity-40"
        >
          {isGenerating ? <RefreshCw className="h-3.5 w-3.5 animate-spin" /> : <Mic className="h-3.5 w-3.5" />}
          {isGenerating ? `Generating... ${job?.progress ?? 0}%` : "Generate Voice-over"}
        </button>

        {isGenerating && (
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-ink-600">
            <div className="h-full bg-coral-400 transition-all" style={{ width: `${Math.max(3, job?.progress ?? 0)}%` }} />
          </div>
        )}

        {error && (
          <div className="flex items-start gap-2 rounded-xl border border-red-400/30 bg-red-500/10 p-3 text-[11px] text-red-300">
            <AlertCircle className="h-3.5 w-3.5 shrink-0 mt-0.5" />
            <span>{error}</span>
          </div>
        )}

        {/* Result */}
        {result?.url && (
          <div className="space-y-3 rounded-xl border border-ink-600 bg-ink-900 p-3">
            <span className="block text-xs font-semibold text-paper">
              Your voice-over{result.duration ? ` (${result.duration.toFixed(1)}s)` : ""}
            </span>
            <audio src={result.url} controls preload="metadata" className="w-full h-9" />
            {result.timed && (
              <p className="text-[10px] text-paper/60">
                Follows the video timing. Add it at 0s.
                {result.squeezed ? ` ${result.squeezed} long line(s) were spoken faster to stay on time.` : ""}
              </p>
            )}
            <div className="flex gap-2">
              <a
                href={result.url}
                download="voiceover.mp3"
                className="flex flex-1 items-center justify-center gap-1.5 rounded-xl border border-ink-500 bg-ink-800 px-3 py-1.5 text-xs font-semibold text-paper hover:border-coral-500/50"
              >
                <Download className="h-3.5 w-3.5" />
                MP3
              </a>
              <button
                onClick={handleAddToVideo}
                disabled={isAdded}
                className="flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-coral-400 px-3 py-1.5 text-xs font-semibold text-cream hover:bg-coral-300 disabled:opacity-60"
              >
                {isAdded ? <Check className="h-3.5 w-3.5" /> : <Plus className="h-3.5 w-3.5" />}
                {isAdded ? "Added" : "Add to video"}
              </button>
            </div>
          </div>
        )}

        {/* On the timeline */}
        {audio.voiceoverUrl && (
          <div className="space-y-3 rounded-xl border border-coral-500/30 bg-coral-500/5 p-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-paper">On the video: {audio.voiceoverName || "Voice-over"}</span>
              <button onClick={handleRemove} title="Remove from video" className="text-paper/60 hover:text-red-400">
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </div>
            <div>
              <div className="flex justify-between text-[11px] text-paper mb-1">
                <span>Volume</span>
                <span className="font-mono text-coral-500">{Math.round(audio.voiceoverVolume * 100)}%</span>
              </div>
              <input
                type="range"
                min="0"
                max="100"
                value={Math.round(audio.voiceoverVolume * 100)}
                onChange={(e) => {
                  updateAudio({ voiceoverVolume: parseInt(e.target.value) / 100 });
                  saveToServer();
                }}
                className="w-full h-1.5 rounded-lg bg-ink-600 cursor-pointer"
              />
            </div>
            <div className="flex items-center justify-between text-[11px] text-paper">
              <span>Starts at (seconds)</span>
              <input
                type="number"
                min={0}
                step={0.1}
                value={audio.voiceoverStart}
                onChange={(e) => {
                  updateAudio({ voiceoverStart: Math.max(0, parseFloat(e.target.value) || 0) });
                  saveToServer();
                }}
                className="w-20 rounded-lg border border-ink-600 bg-ink-900 px-2 py-1 text-right font-mono text-paper focus:border-coral-400 focus:outline-none"
              />
            </div>
            <p className="text-[10px] text-paper/50">
              Tip: lower or mute the original video sound in the Video panel so only the voice-over is heard.
            </p>
          </div>
        )}
      </div>
    </div>
  );
}
