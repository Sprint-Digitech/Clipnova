"use client";

import { useEffect, useState } from "react";
import { useShallow } from "zustand/react/shallow";
import { useEditorStore } from "@/stores/useEditorStore";
import {
  AudioLines,
  Camera,
  ChevronLeft,
  ChevronRight,
  CircleDashed,
  Crop,
  FastForward,
  FlipHorizontal2,
  FlipVertical2,
  Gauge,
  LoaderCircle,
  MicOff,
  Pipette,
  RefreshCw,
  RotateCw,
  Scissors,
  Stamp,
  Volume2,
} from "lucide-react";
import {
  CROP_ASPECTS,
  MAX_FADE,
  MAX_SPEED,
  MIN_CLIP_DURATION,
  MIN_SPEED,
  VideoEditConfig,
  clipTiming,
  cropForAspect,
  defaultVideoEdit,
  orientedSize,
} from "@/lib/videoEdit";

const HOOK_STYLES = [
  { id: "knockout", name: "Knockout", preview: "KNOCKOUT", desc: "Punchy zoom pop" },
  { id: "press", name: "Press", preview: "EXCEL", desc: "Solid 3D block press" },
  { id: "prompt", name: "Prompt", preview: "PROMPT", desc: "Typing terminal opener" },
  { id: "flicker", name: "Flicker", preview: "FLICKER", desc: "Strobe flash entrance" },
];

const SPEED_PRESETS = [0.5, 0.75, 1, 1.25, 1.5, 2, 3];
const KEY_SWATCHES = ["#00FF00", "#00B140", "#0047BB", "#FFFFFF", "#000000"];

type Tab = "video" | "audio" | "hook";
type View = null | "crop" | "trim" | "speed" | "opacity" | "removeColor" | "vocal" | "noise" | "logo";

const fmt = (t: number) => {
  const safe = Math.max(0, t || 0);
  const m = Math.floor(safe / 60);
  const s = safe - m * 60;
  return `${m}:${s.toFixed(1).padStart(4, "0")}`;
};

/* ------------------------------------------------------------------------ */
/* Small UI pieces                                                           */
/* ------------------------------------------------------------------------ */

function Toggle({ on, onChange, size = "md" }: { on: boolean; onChange: () => void; size?: "sm" | "md" }) {
  const sm = size === "sm";
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      onClick={onChange}
      className={`relative inline-flex shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out ${
        sm ? "h-5 w-9" : "h-6 w-11"
      } ${on ? "bg-coral-400" : "bg-ink-500"}`}
    >
      <span
        className={`pointer-events-none inline-block transform rounded-full bg-cream shadow ring-0 transition duration-200 ease-in-out ${
          sm ? "h-4 w-4" : "h-5 w-5"
        } ${on ? (sm ? "translate-x-4" : "translate-x-5") : "translate-x-0"}`}
      />
    </button>
  );
}

function Slider({
  label,
  value,
  min,
  max,
  step = 1,
  display,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  display: string;
  onChange: (v: number) => void;
}) {
  return (
    <div>
      <div className="mb-1.5 flex justify-between text-xs font-medium text-paper">
        <span>{label}</span>
        <span className="font-mono text-coral-500">{display}</span>
      </div>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(parseFloat(e.target.value))}
        className="h-1.5 w-full cursor-pointer rounded-lg bg-ink-600"
      />
    </div>
  );
}

function ToolRow({
  icon: Icon,
  label,
  active,
  onClick,
}: {
  icon: React.ComponentType<{ className?: string }>;
  label: string;
  active?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="group flex w-full items-center gap-3.5 rounded-xl border border-ink-600 bg-ink-900 px-4 py-3.5 text-left text-sm text-paper transition-colors hover:border-ink-500 hover:bg-ink-700"
    >
      <Icon className="h-[18px] w-[18px] text-paper/75 group-hover:text-paper" />
      <span className="flex-1 font-medium">{label}</span>
      {active && <span className="h-2 w-2 rounded-full bg-coral-400 shadow-glow" title="On" />}
      <ChevronRight className="h-4 w-4 text-paper/40 group-hover:text-paper/70" />
    </button>
  );
}

function QuickButton({
  title,
  active,
  onClick,
  children,
}: {
  title: string;
  active?: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      title={title}
      aria-label={title}
      onClick={onClick}
      className={`flex aspect-square items-center justify-center rounded-xl border transition-colors ${
        active
          ? "border-coral-400 bg-coral-500/15 text-coral-500"
          : "border-ink-600 bg-ink-900 text-paper/80 hover:border-ink-500 hover:text-paper"
      }`}
    >
      {children}
    </button>
  );
}

function FitIcon({ fill }: { fill: boolean }) {
  return (
    <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="1.6">
      <rect x="3" y="5" width="18" height="14" rx="1.5" />
      {fill ? (
        <rect x="3" y="5" width="18" height="14" rx="1.5" fill="currentColor" opacity="0.35" />
      ) : (
        <rect x="7" y="8" width="10" height="8" fill="currentColor" opacity="0.35" stroke="none" />
      )}
    </svg>
  );
}

function SubHeader({ title, onBack, onReset }: { title: string; onBack: () => void; onReset?: () => void }) {
  return (
    <div className="mb-4 flex items-center gap-2">
      <button
        type="button"
        onClick={onBack}
        className="flex h-8 w-8 items-center justify-center rounded-lg border border-ink-600 bg-ink-900 text-paper/75 hover:text-paper"
        aria-label="Back"
      >
        <ChevronLeft className="h-4 w-4" />
      </button>
      <span className="flex-1 text-sm font-bold text-paper">{title}</span>
      {onReset && (
        <button
          type="button"
          onClick={onReset}
          className="rounded-lg border border-ink-600 px-2.5 py-1 text-[11px] font-semibold text-paper/75 hover:text-paper"
        >
          Reset
        </button>
      )}
    </div>
  );
}

function AudioFxStatus({ enabled }: { enabled: boolean }) {
  const { audioFx, syncAudioFx } = useEditorStore(
    useShallow((s) => ({ audioFx: s.audioFx, syncAudioFx: s.syncAudioFx }))
  );
  if (!enabled) return null;
  if (audioFx.status === "processing") {
    return (
      <div className="rounded-xl border border-ink-600 bg-ink-900 p-3">
        <div className="mb-2 flex items-center gap-2 text-xs text-paper">
          <LoaderCircle className="h-3.5 w-3.5 animate-spin text-coral-500" />
          Processing audio… {audioFx.progress}%
        </div>
        <div className="h-1.5 w-full overflow-hidden rounded-full bg-ink-600">
          <div className="h-full bg-coral-400 transition-all" style={{ width: `${audioFx.progress}%` }} />
        </div>
        <p className="mt-2 text-[10px] text-paper/60">
          The preview plays the original sound until this finishes. Export waits for it.
        </p>
      </div>
    );
  }
  if (audioFx.status === "ready") {
    return (
      <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-3 text-xs text-emerald-400">
        Ready — the preview and export use the processed audio.
      </div>
    );
  }
  if (audioFx.status === "error") {
    return (
      <div className="rounded-xl border border-red-500/30 bg-red-500/10 p-3 text-xs text-red-400">
        <div className="mb-2 break-words">{audioFx.error}</div>
        <button
          type="button"
          onClick={() => syncAudioFx()}
          className="flex items-center gap-1.5 rounded-lg border border-red-500/40 px-2.5 py-1 font-semibold hover:bg-red-500/10"
        >
          <RefreshCw className="h-3 w-3" /> Try again
        </button>
      </div>
    );
  }
  return null;
}

/* ------------------------------------------------------------------------ */
/* Panel                                                                     */
/* ------------------------------------------------------------------------ */

export default function VideoPanel() {
  const {
    hook, updateHook, saveToServer, video, updateVideo, setVideoTool, duration, currentTime, videoWidth, videoHeight,
    syncAudioFx, videoUrl,
  } = useEditorStore(
    useShallow((s) => ({
      hook: s.hook,
      updateHook: s.updateHook,
      saveToServer: s.saveToServer,
      video: s.video,
      updateVideo: s.updateVideo,
      setVideoTool: s.setVideoTool,
      duration: s.duration,
      currentTime: s.currentTime,
      videoWidth: s.videoWidth,
      videoHeight: s.videoHeight,
      syncAudioFx: s.syncAudioFx,
      videoUrl: s.videoUrl,
    }))
  );
  const [tab, setTab] = useState<Tab>("video");
  const [view, setView] = useState<View>(null);

  // The crop / logo boxes are shown on the preview only while their tool is open
  useEffect(() => {
    if (tab === "video" && view === "crop") setVideoTool("crop");
    else if (tab === "video" && view === "logo" && video.logo.enabled) setVideoTool("logo");
    else setVideoTool(null);
  }, [tab, view, video.logo.enabled]);

  useEffect(() => () => setVideoTool(null), []);

  const edit = (partial: Partial<VideoEditConfig>) => {
    updateVideo(partial);
    saveToServer();
  };

  const editAudioFx = (partial: Partial<VideoEditConfig>) => {
    edit(partial);
    syncAudioFx();
  };

  const timing = clipTiming(video, duration, hook.snappyStart);
  const total = Math.max(duration, 0);
  const oriented = orientedSize(videoWidth, videoHeight, video.rotation);

  const setCropAspect = (id: string) => {
    const preset = CROP_ASPECTS.find((a) => a.id === id);
    if (!preset) return;
    if (preset.ratio === null) {
      edit({ cropAspect: id });
      return;
    }
    const ratio = preset.ratio === -1 ? videoWidth / videoHeight : preset.ratio;
    edit({ cropAspect: id, crop: cropForAspect(ratio, oriented.w, oriented.h) });
  };

  const rotate = () => {
    const next = ((video.rotation + 90) % 360) as VideoEditConfig["rotation"];
    // A crop belongs to the old orientation; clear it rather than show the wrong area
    edit({ rotation: next, crop: null, cropAspect: "free" });
  };

  const flip = (axis: "h" | "v") => {
    // The crop lives in the flipped frame: mirror it so the same picture stays selected
    const c = video.crop;
    if (axis === "h") edit({ flipH: !video.flipH, crop: c ? { ...c, x: 1 - c.x - c.w } : null });
    else edit({ flipV: !video.flipV, crop: c ? { ...c, y: 1 - c.y - c.h } : null });
  };

  /** `moved` = which handle the user changed; the other one gives way to keep a minimum length. */
  const setTrim = (start: number, end: number, moved: "start" | "end") => {
    let s = Math.max(0, Math.min(start, total));
    let e = Math.max(0, Math.min(end, total));
    if (e - s < MIN_CLIP_DURATION) {
      if (moved === "start") {
        s = Math.min(s, Math.max(0, total - MIN_CLIP_DURATION));
        e = Math.min(total, s + MIN_CLIP_DURATION);
      } else {
        e = Math.max(e, Math.min(total, MIN_CLIP_DURATION));
        s = Math.max(0, e - MIN_CLIP_DURATION);
      }
    }
    edit({ trimStart: Number(s.toFixed(2)), trimEnd: e >= total - 0.01 ? null : Number(e.toFixed(2)) });
  };

  const pickColor = async () => {
    const EyeDropper = (window as any).EyeDropper;
    if (!EyeDropper) return;
    try {
      const result = await new EyeDropper().open();
      if (result?.sRGBHex) {
        const hex = String(result.sRGBHex);
        const normalized = hex.startsWith("#")
          ? hex.toUpperCase()
          : "#" +
            (hex.match(/\d+/g) || [])
              .slice(0, 3)
              .map((n) => Number(n).toString(16).padStart(2, "0"))
              .join("")
              .toUpperCase();
        edit({ removeColor: { ...video.removeColor, color: normalized, enabled: true } });
      }
    } catch {
      // user cancelled
    }
  };
  const hasEyeDropper = typeof window !== "undefined" && "EyeDropper" in window;

  /* ---------------------------- Sub views ---------------------------- */

  const renderView = () => {
    const back = () => setView(null);
    switch (view) {
      case "crop":
        return (
          <>
            <SubHeader title="Crop" onBack={back} onReset={() => edit({ crop: null, cropAspect: "free" })} />
            <p className="mb-3 text-xs text-paper/70">Drag the box or its corners on the video.</p>
            <span className="mb-2 block text-xs font-medium uppercase tracking-wider text-paper/75">Aspect ratio</span>
            <div className="mb-4 grid grid-cols-3 gap-2">
              {CROP_ASPECTS.map((a) => (
                <button
                  key={a.id}
                  type="button"
                  onClick={() => setCropAspect(a.id)}
                  className={`rounded-lg border py-2 text-xs font-semibold transition-colors ${
                    video.cropAspect === a.id
                      ? "border-coral-400 bg-coral-500/15 text-coral-500"
                      : "border-ink-600 bg-ink-900 text-paper hover:border-ink-500"
                  }`}
                >
                  {a.label}
                </button>
              ))}
            </div>
            <div className="rounded-xl border border-ink-600 bg-ink-900 p-3 text-[11px] text-paper/70">
              The cropped area is placed in the frame using <b className="text-paper">{video.fit === "fill" ? "Fill" : "Fit"}</b>{" "}
              (top buttons): Fit keeps everything with black bars, Fill zooms to cover the frame.
            </div>
            <button
              type="button"
              onClick={back}
              className="mt-4 w-full rounded-xl bg-coral-400 py-2.5 text-xs font-semibold text-cream hover:bg-coral-300"
            >
              Done
            </button>
          </>
        );

      case "trim":
        return (
          <>
            <SubHeader title="Trim" onBack={back} onReset={() => edit({ trimStart: 0, trimEnd: null })} />
            {total <= 0 ? (
              <p className="text-xs text-paper/70">Load a video to trim it.</p>
            ) : (
              <div className="space-y-4">
                <Slider
                  label="Start"
                  value={timing.trimStart}
                  min={0}
                  max={total}
                  step={0.05}
                  display={fmt(timing.trimStart)}
                  onChange={(v) => setTrim(v, timing.trimEnd, "start")}
                />
                <Slider
                  label="End"
                  value={timing.trimEnd}
                  min={0}
                  max={total}
                  step={0.05}
                  display={fmt(timing.trimEnd)}
                  onChange={(v) => setTrim(timing.trimStart, v, "end")}
                />
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setTrim(currentTime, timing.trimEnd, "start")}
                    className="rounded-lg border border-ink-600 bg-ink-900 py-2 text-[11px] font-semibold text-paper hover:border-ink-500"
                  >
                    Start at playhead
                  </button>
                  <button
                    type="button"
                    onClick={() => setTrim(timing.trimStart, currentTime, "end")}
                    className="rounded-lg border border-ink-600 bg-ink-900 py-2 text-[11px] font-semibold text-paper hover:border-ink-500"
                  >
                    End at playhead
                  </button>
                </div>
                <div className="rounded-xl border border-ink-600 bg-ink-900 p-3 text-xs text-paper/80">
                  Kept: <b className="text-paper">{fmt(timing.trimEnd - timing.trimStart)}</b> of {fmt(total)}
                  {video.speed !== 1 && (
                    <>
                      {" "}
                      · exports as <b className="text-paper">{fmt(timing.exportDuration)}</b> at {video.speed}x
                    </>
                  )}
                  <p className="mt-1 text-[10px] text-paper/60">
                    Captions outside the kept part are left out of the export.
                  </p>
                </div>
              </div>
            )}
          </>
        );

      case "speed":
        return (
          <>
            <SubHeader title="Speed" onBack={back} onReset={() => edit({ speed: 1 })} />
            <div className="mb-4 grid grid-cols-4 gap-2">
              {SPEED_PRESETS.map((sp) => (
                <button
                  key={sp}
                  type="button"
                  onClick={() => edit({ speed: sp })}
                  className={`rounded-lg border py-2 text-xs font-semibold transition-colors ${
                    Math.abs(video.speed - sp) < 0.001
                      ? "border-coral-400 bg-coral-500/15 text-coral-500"
                      : "border-ink-600 bg-ink-900 text-paper hover:border-ink-500"
                  }`}
                >
                  {sp}x
                </button>
              ))}
            </div>
            <Slider
              label="Custom speed"
              value={video.speed}
              min={MIN_SPEED}
              max={MAX_SPEED}
              step={0.05}
              display={`${video.speed.toFixed(2)}x`}
              onChange={(v) => edit({ speed: Number(v.toFixed(2)) })}
            />
            <div className="mt-4 rounded-xl border border-ink-600 bg-ink-900 p-3 text-xs text-paper/80">
              Export length: <b className="text-paper">{fmt(timing.exportDuration)}</b>. Voice pitch is kept natural;
              captions stay in sync.
            </div>
          </>
        );

      case "opacity":
        return (
          <>
            <SubHeader title="Opacity" onBack={back} onReset={() => edit({ opacity: 100 })} />
            <Slider
              label="Video opacity"
              value={video.opacity}
              min={0}
              max={100}
              display={`${Math.round(video.opacity)}%`}
              onChange={(v) => edit({ opacity: Math.round(v) })}
            />
            <p className="mt-3 text-[11px] text-paper/60">Lower opacity fades the video toward the black background. Captions stay fully visible.</p>
          </>
        );

      case "removeColor": {
        const rc = video.removeColor;
        const setRc = (partial: Partial<typeof rc>) => edit({ removeColor: { ...rc, ...partial } });
        return (
          <>
            <SubHeader
              title="Remove color"
              onBack={back}
              onReset={() => edit({ removeColor: { ...defaultVideoEdit.removeColor } })}
            />
            <div className="mb-4 flex items-center justify-between rounded-xl border border-ink-600 bg-ink-900 p-3">
              <div>
                <span className="block text-xs font-semibold text-paper">Remove color</span>
                <span className="block text-[10px] text-paper/60">Green screen / chroma key</span>
              </div>
              <Toggle size="sm" on={rc.enabled} onChange={() => setRc({ enabled: !rc.enabled })} />
            </div>
            <span className="mb-2 block text-xs font-medium uppercase tracking-wider text-paper/75">Color to remove</span>
            <div className="mb-4 flex items-center gap-2">
              {KEY_SWATCHES.map((c) => (
                <button
                  key={c}
                  type="button"
                  title={c}
                  onClick={() => setRc({ color: c, enabled: true })}
                  className={`h-8 w-8 rounded-lg border-2 ${rc.color === c ? "border-coral-400" : "border-ink-600"}`}
                  style={{ backgroundColor: c }}
                />
              ))}
              <label
                title="Custom color"
                className="relative flex h-8 w-8 cursor-pointer items-center justify-center overflow-hidden rounded-lg border-2 border-ink-600"
                style={{ backgroundColor: rc.color }}
              >
                <input
                  type="color"
                  value={rc.color}
                  onChange={(e) => setRc({ color: e.target.value.toUpperCase(), enabled: true })}
                  className="absolute inset-0 cursor-pointer opacity-0"
                />
              </label>
              {hasEyeDropper && (
                <button
                  type="button"
                  title="Pick a color from the screen"
                  onClick={pickColor}
                  className="flex h-8 w-8 items-center justify-center rounded-lg border border-ink-600 bg-ink-900 text-paper hover:border-ink-500"
                >
                  <Pipette className="h-4 w-4" />
                </button>
              )}
            </div>
            <div className="space-y-4">
              <Slider
                label="Strength"
                value={rc.similarity}
                min={1}
                max={100}
                display={`${Math.round(rc.similarity)}`}
                onChange={(v) => setRc({ similarity: Math.round(v) })}
              />
              <Slider
                label="Edge smoothness"
                value={rc.smoothness}
                min={0}
                max={100}
                display={`${Math.round(rc.smoothness)}`}
                onChange={(v) => setRc({ smoothness: Math.round(v) })}
              />
            </div>
            <p className="mt-3 text-[11px] text-paper/60">Removed areas show the black background.</p>
          </>
        );
      }

      case "vocal":
        return (
          <>
            <SubHeader title="Vocal remover" onBack={back} />
            <div className="mb-4 flex items-center justify-between rounded-xl border border-ink-600 bg-ink-900 p-3">
              <div className="pr-3">
                <span className="block text-xs font-semibold text-paper">Remove vocals</span>
                <span className="block text-[10px] text-paper/60">
                  AI separation keeps the music and background sound, removes voices
                </span>
              </div>
              <Toggle size="sm" on={video.vocalRemover} onChange={() => editAudioFx({ vocalRemover: !video.vocalRemover })} />
            </div>
            <AudioFxStatus enabled={video.vocalRemover} />
            <p className="mt-3 text-[11px] text-paper/60">
              Runs on this computer; long videos can take a few minutes the first time. Results are cached.
            </p>
          </>
        );

      case "noise":
        return (
          <>
            <SubHeader title="Reduce noise" onBack={back} />
            <div className="mb-4 flex items-center justify-between rounded-xl border border-ink-600 bg-ink-900 p-3">
              <div className="pr-3">
                <span className="block text-xs font-semibold text-paper">Reduce background noise</span>
                <span className="block text-[10px] text-paper/60">Removes hiss, hum, fan and room noise</span>
              </div>
              <Toggle
                size="sm"
                on={video.noiseReduction}
                onChange={() => editAudioFx({ noiseReduction: !video.noiseReduction })}
              />
            </div>
            <span className="mb-2 block text-xs font-medium uppercase tracking-wider text-paper/75">Strength</span>
            <div className="mb-4 grid grid-cols-3 gap-2">
              {(["low", "medium", "high"] as const).map((lvl) => (
                <button
                  key={lvl}
                  type="button"
                  onClick={() => editAudioFx({ noiseStrength: lvl, noiseReduction: true })}
                  className={`rounded-lg border py-2 text-xs font-semibold capitalize transition-colors ${
                    video.noiseReduction && video.noiseStrength === lvl
                      ? "border-coral-400 bg-coral-500/15 text-coral-500"
                      : "border-ink-600 bg-ink-900 text-paper hover:border-ink-500"
                  }`}
                >
                  {lvl}
                </button>
              ))}
            </div>
            <AudioFxStatus enabled={video.noiseReduction} />
          </>
        );

      case "logo":
        return (
          <>
            <SubHeader
              title="Remove logo"
              onBack={back}
              onReset={() => edit({ logo: { ...defaultVideoEdit.logo, enabled: video.logo.enabled } })}
            />
            <div className="mb-4 flex items-center justify-between rounded-xl border border-ink-600 bg-ink-900 p-3">
              <div className="pr-3">
                <span className="block text-xs font-semibold text-paper">Remove logo / watermark</span>
                <span className="block text-[10px] text-paper/60">Fills the marked area from the pixels around it</span>
              </div>
              <Toggle size="sm" on={video.logo.enabled} onChange={() => edit({ logo: { ...video.logo, enabled: !video.logo.enabled } })} />
            </div>
            {video.logo.enabled ? (
              <p className="text-xs text-paper/70">
                Drag the white box on the video over the logo and resize it from the corners.
                Keep it tight around the logo for the cleanest result.
              </p>
            ) : (
              <p className="text-xs text-paper/60">Turn it on, then mark the logo on the video.</p>
            )}
          </>
        );

      default:
        return null;
    }
  };

  /* ---------------------------- Main tabs ---------------------------- */

  const renderVideoTab = () => {
    if (view) return renderView();
    return (
      <div className="space-y-2.5">
        <div className="grid grid-cols-5 gap-2 pb-1">
          <QuickButton title="Fit (show the whole video)" active={video.fit === "fit"} onClick={() => edit({ fit: "fit" })}>
            <FitIcon fill={false} />
          </QuickButton>
          <QuickButton title="Fill (zoom to cover the frame)" active={video.fit === "fill"} onClick={() => edit({ fit: "fill" })}>
            <FitIcon fill />
          </QuickButton>
          <QuickButton title={`Rotate 90° (now ${video.rotation}°)`} active={video.rotation !== 0} onClick={rotate}>
            <RotateCw className="h-5 w-5" />
          </QuickButton>
          <QuickButton title="Flip horizontal" active={video.flipH} onClick={() => flip("h")}>
            <FlipHorizontal2 className="h-5 w-5" />
          </QuickButton>
          <QuickButton title="Flip vertical" active={video.flipV} onClick={() => flip("v")}>
            <FlipVertical2 className="h-5 w-5" />
          </QuickButton>
        </div>

        <ToolRow icon={Crop} label="Crop" active={!!video.crop} onClick={() => setView("crop")} />
        <ToolRow
          icon={Scissors}
          label="Trim"
          active={video.trimStart > 0 || video.trimEnd !== null}
          onClick={() => setView("trim")}
        />
        <ToolRow icon={Gauge} label="Speed" active={video.speed !== 1} onClick={() => setView("speed")} />
        <ToolRow icon={CircleDashed} label="Opacity" active={video.opacity < 100} onClick={() => setView("opacity")} />
        <ToolRow icon={Pipette} label="Remove color" active={video.removeColor.enabled} onClick={() => setView("removeColor")} />
        <ToolRow icon={MicOff} label="Vocal remover" active={video.vocalRemover} onClick={() => setView("vocal")} />
        <ToolRow icon={AudioLines} label="Reduce noise" active={video.noiseReduction} onClick={() => setView("noise")} />
        <ToolRow icon={Stamp} label="Remove logo" active={video.logo.enabled} onClick={() => setView("logo")} />

        {/* Hook opener + shutter SFX: off by default, switch on here; style/text in the Hook tab */}
        <div className="flex items-center gap-3.5 rounded-xl border border-ink-600 bg-ink-900 px-4 py-3 text-sm text-paper">
          <Camera className="h-[18px] w-[18px] text-paper/75" />
          <button type="button" onClick={() => setTab("hook")} className="flex-1 text-left">
            <span className="block font-medium">Hook opener</span>
            <span className="block text-[10px] text-paper/60">
              {hook.enabled ? `On${hook.shutterSound ? " · with shutter sound" : ""} — tap to edit` : "Off"}
            </span>
          </button>
          <Toggle
            size="sm"
            on={hook.enabled}
            onChange={() => {
              updateHook({ enabled: !hook.enabled });
              saveToServer();
            }}
          />
        </div>
      </div>
    );
  };

  const renderAudioTab = () => (
    <div className="space-y-5">
      <div className="rounded-xl border border-ink-600 bg-ink-900 p-4 space-y-4">
        <div className="flex items-center gap-2 text-sm font-bold text-paper">
          <Volume2 className="h-4 w-4 text-coral-500" /> Clip audio
        </div>
        <Slider
          label="Volume"
          value={Math.round(video.volume * 100)}
          min={0}
          max={200}
          display={`${Math.round(video.volume * 100)}%`}
          onChange={(v) => edit({ volume: Math.round(v) / 100 })}
        />
        <Slider
          label="Fade in"
          value={video.fadeIn}
          min={0}
          max={MAX_FADE}
          step={0.1}
          display={`${video.fadeIn.toFixed(1)}s`}
          onChange={(v) => edit({ fadeIn: Number(v.toFixed(1)) })}
        />
        <Slider
          label="Fade out"
          value={video.fadeOut}
          min={0}
          max={MAX_FADE}
          step={0.1}
          display={`${video.fadeOut.toFixed(1)}s`}
          onChange={(v) => edit({ fadeOut: Number(v.toFixed(1)) })}
        />
        {(video.volume !== 1 || video.fadeIn > 0 || video.fadeOut > 0) && (
          <button
            type="button"
            onClick={() => edit({ volume: 1, fadeIn: 0, fadeOut: 0 })}
            className="rounded-lg border border-ink-600 px-2.5 py-1 text-[11px] font-semibold text-paper/75 hover:text-paper"
          >
            Reset
          </button>
        )}
      </div>

      <div className="space-y-2.5">
        <ToolRow
          icon={MicOff}
          label="Vocal remover"
          active={video.vocalRemover}
          onClick={() => {
            setTab("video");
            setView("vocal");
          }}
        />
        <ToolRow
          icon={AudioLines}
          label="Reduce noise"
          active={video.noiseReduction}
          onClick={() => {
            setTab("video");
            setView("noise");
          }}
        />
      </div>
      <p className="text-[11px] text-paper/60">Background music is in the Audio section of the left bar.</p>
    </div>
  );

  const renderHookTab = () => (
    <>
      <div className="flex items-center justify-between rounded-2xl border border-ink-600 bg-ink-900 p-4">
        <div>
          <span className="block text-sm font-bold text-paper">Hook Opener</span>
          <span className="mt-0.5 block text-xs text-paper/75">A scroll-stopping opener for the first 2 seconds</span>
        </div>
        <Toggle
          on={hook.enabled}
          onChange={() => {
            updateHook({ enabled: !hook.enabled });
            saveToServer();
          }}
        />
      </div>

      {hook.enabled && (
        <>
          <div>
            <span className="mb-2 block text-xs font-medium uppercase tracking-wider text-paper/75">Hook Animation Style</span>
            <div className="grid grid-cols-2 gap-2.5">
              {HOOK_STYLES.map((item) => {
                const isSelected = hook.style === item.id;
                return (
                  <div
                    key={item.id}
                    onClick={() => {
                      updateHook({ style: item.id as any });
                      saveToServer();
                    }}
                    className={`flex cursor-pointer flex-col items-center justify-center rounded-xl border p-3 transition-all ${
                      isSelected
                        ? "border-coral-400 bg-coral-500/10 text-coral-500 shadow-glow"
                        : "border-ink-600 bg-ink-900 text-paper hover:border-ink-500"
                    }`}
                  >
                    <span className="text-xs font-bold tracking-wider">{item.preview}</span>
                    <span className="mt-1 text-[10px] text-paper/60">{item.name}</span>
                  </div>
                );
              })}
            </div>
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-medium uppercase tracking-wider text-paper/75">Hook Headline Text</label>
            <input
              type="text"
              value={hook.text}
              onChange={(e) => {
                updateHook({ text: e.target.value });
                saveToServer();
              }}
              placeholder="e.g. STOP SCROLLING!"
              className="w-full rounded-xl border border-ink-600 bg-ink-900 px-3.5 py-2.5 text-xs font-semibold text-paper focus:border-coral-500 focus:outline-none"
            />
          </div>

          <div className="flex items-center justify-between rounded-xl border border-ink-600/80 bg-ink-900 p-3">
            <div className="flex items-center gap-2.5">
              <FastForward className="h-4 w-4 text-coral-500" />
              <div>
                <span className="block text-xs font-semibold text-paper">Snappy start</span>
                <span className="block text-[10px] text-paper/60">Skips 0.3s of warm-up silence</span>
              </div>
            </div>
            <Toggle
              size="sm"
              on={hook.snappyStart}
              onChange={() => {
                updateHook({ snappyStart: !hook.snappyStart });
                saveToServer();
              }}
            />
          </div>

          <div className="flex items-center justify-between rounded-xl border border-ink-600/80 bg-ink-900 p-3">
            <div className="flex items-center gap-2.5">
              <Camera className="h-4 w-4 text-coral-500" />
              <div>
                <span className="block text-xs font-semibold text-paper">Shutter sound</span>
                <span className="block text-[10px] text-paper/60">Plays SFX as the hook lands</span>
              </div>
            </div>
            <Toggle
              size="sm"
              on={hook.shutterSound}
              onChange={() => {
                updateHook({ shutterSound: !hook.shutterSound });
                saveToServer();
              }}
            />
          </div>
        </>
      )}
    </>
  );

  return (
    <div className="flex h-full flex-col">
      <div className="border-b border-ink-600/80 p-4">
        <h2 className="mb-3 text-base font-bold text-paper">Video</h2>
        <div className="flex rounded-xl border border-ink-600 bg-ink-900 p-1">
          {(
            [
              ["video", "Video"],
              ["audio", "Audio"],
              ["hook", "Hook"],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => {
                setTab(id);
                if (id !== "video") setView(null);
              }}
              className={`flex-1 rounded-lg py-1.5 text-xs font-semibold transition-all ${
                tab === id ? "bg-ink-600 text-paper shadow" : "text-paper/75 hover:text-paper"
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      <div className="flex-1 space-y-5 overflow-y-auto p-4">
        {!videoUrl && tab !== "hook" ? (
          <p className="py-8 text-center text-xs text-paper/60">Upload a video to use these tools.</p>
        ) : tab === "video" ? (
          renderVideoTab()
        ) : tab === "audio" ? (
          renderAudioTab()
        ) : (
          renderHookTab()
        )}
      </div>
    </div>
  );
}
