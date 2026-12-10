"use client";

import { useEffect, useRef, useState } from "react";
import {
  ArrowLeft,
  ChevronDown,
  ChevronUp,
  Download,
  Heart,
  History,
  Maximize,
  MoreVertical,
  Pause,
  Play,
  Plus,
  Repeat,
  Share2,
  SkipBack,
  SkipForward,
  SquarePen,
  Trash2,
  Volume2,
  VolumeX,
  Wand2,
  ZoomIn,
  ZoomOut,
  CornerDownLeft,
} from "lucide-react";

export interface PreviewItem {
  id: string;
  title: string;
  thumbnailUrl: string | null;
  sourceVideo: string | null;
  duration?: number;
}

interface Props {
  item: PreviewItem;
  /** The prompt the clip was made from, if known. */
  prompt: string | null;
  /** Photos that were attached when the clip was made (only known right after generating). */
  refImages: string[];
  onBack: () => void;
  onDelete: (id: string) => Promise<void> | void;
  onOpenEditor: (id: string) => void;
  onReusePrompt: (prompt: string) => void;
  onNew: () => void;
}

const FRAME_COUNT = 10;
const BASE_PX_PER_SEC = 96;

/** 00:00:00 as minutes:seconds:frames (24 fps), like the Flow player. */
function timecode(t: number) {
  const safe = Math.max(0, t || 0);
  const m = Math.floor(safe / 60);
  const s = Math.floor(safe % 60);
  const f = Math.floor((safe % 1) * 24);
  return [m, s, f].map((n) => String(n).padStart(2, "0")).join(":");
}

/** Grab evenly spaced frames from a video for the timeline strip. */
function useFrames(src: string | null) {
  const [frames, setFrames] = useState<string[]>([]);
  useEffect(() => {
    setFrames([]);
    if (!src) return;
    let cancelled = false;
    const video = document.createElement("video");
    video.muted = true;
    video.preload = "auto";
    video.crossOrigin = "anonymous";
    video.src = src;
    const canvas = document.createElement("canvas");

    const seek = (t: number) =>
      new Promise<void>((resolve) => {
        const done = () => {
          video.removeEventListener("seeked", done);
          resolve();
        };
        video.addEventListener("seeked", done);
        video.currentTime = t;
      });

    video.addEventListener(
      "loadedmetadata",
      async () => {
        const d = video.duration;
        if (!d || !isFinite(d)) return;
        canvas.height = 90;
        canvas.width = Math.round((video.videoWidth / Math.max(1, video.videoHeight)) * 90) || 160;
        const ctx = canvas.getContext("2d");
        if (!ctx) return;
        const out: string[] = [];
        try {
          for (let i = 0; i < FRAME_COUNT && !cancelled; i++) {
            await seek(Math.min(d - 0.05, (d * (i + 0.5)) / FRAME_COUNT));
            ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
            out.push(canvas.toDataURL("image/jpeg", 0.7));
          }
          if (!cancelled) setFrames(out);
        } catch {
          /* frames are decorative; the thumbnail is used instead */
        }
      },
      { once: true }
    );
    return () => {
      cancelled = true;
      video.removeAttribute("src");
      video.load();
    };
  }, [src]);
  return frames;
}

/** Flow-style result page: player, timeline and history for one generated clip. */
export default function PreviewScreen({
  item,
  prompt,
  refImages,
  onBack,
  onDelete,
  onOpenEditor,
  onReusePrompt,
  onNew,
}: Props) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const timelineRef = useRef<HTMLDivElement>(null);
  const [playing, setPlaying] = useState(false);
  const [muted, setMuted] = useState(false);
  const [loop, setLoop] = useState(false);
  const [time, setTime] = useState(0);
  const [duration, setDuration] = useState(item.duration || 0);
  const [zoom, setZoom] = useState(1);
  const [showHistory, setShowHistory] = useState(true);
  const [promptOpen, setPromptOpen] = useState(false);
  const [liked, setLiked] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);
  const frames = useFrames(item.sourceVideo);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 2200);
    return () => clearTimeout(t);
  }, [toast]);

  const pxPerSec = BASE_PX_PER_SEC * zoom;
  const clipSeconds = Math.max(duration, 1);
  const rulerSeconds = Math.ceil(clipSeconds) + 5;

  function togglePlay() {
    const v = videoRef.current;
    if (!v) return;
    if (v.paused) void v.play();
    else v.pause();
  }

  function seekTo(t: number) {
    const v = videoRef.current;
    if (!v) return;
    v.currentTime = Math.min(Math.max(0, t), clipSeconds);
    setTime(v.currentTime);
  }

  function seekFromPointer(clientX: number) {
    const el = timelineRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    seekTo((clientX - rect.left + el.scrollLeft - 24) / pxPerSec);
  }

  async function share() {
    if (!item.sourceVideo) return;
    const url = new URL(item.sourceVideo, window.location.origin).toString();
    try {
      if (navigator.share) {
        await navigator.share({ title: item.title, url });
        return;
      }
      await navigator.clipboard.writeText(url);
      setToast("Link copied");
    } catch {
      /* share sheet dismissed */
    }
  }

  async function remove() {
    if (!confirm("Delete this video? This cannot be undone.")) return;
    setDeleting(true);
    try {
      await onDelete(item.id);
    } finally {
      setDeleting(false);
    }
  }

  const iconBtn =
    "flex h-10 w-10 items-center justify-center rounded-full text-paper transition-colors hover:bg-ink-600/60 hover:text-coral-500 disabled:opacity-40";

  return (
    <div className="absolute inset-0 z-30 flex flex-col bg-ink-900 text-paper">
      {/* Top bar */}
      <header className="flex items-center gap-4 border-b border-ink-600 bg-ink-800 px-5 py-3">
        <button type="button" onClick={onBack} title="Back" className={iconBtn}>
          <ArrowLeft className="h-5 w-5" />
        </button>
        <h2 className="min-w-0 max-w-[30%] truncate font-display text-lg font-semibold">{item.title}</h2>

        <div className="mx-auto hidden items-center gap-1.5 md:flex">
          {item.thumbnailUrl && (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={item.thumbnailUrl} alt="" className="h-9 w-9 rounded-lg border-2 border-coral-400 object-cover" />
          )}
          {refImages.slice(0, 4).map((src, i) => (
            // eslint-disable-next-line @next/next/no-img-element
            <img key={i} src={src} alt="" className="h-9 w-9 rounded-lg border border-ink-600 object-cover" />
          ))}
        </div>

        <div className="ml-auto flex items-center gap-1">
          <button
            type="button"
            onClick={() => setLiked((v) => !v)}
            title="Favorite"
            className={`${iconBtn} ${liked ? "text-coral-500" : ""}`}
          >
            <Heart className={`h-5 w-5 ${liked ? "fill-current" : ""}`} />
          </button>
          <button type="button" onClick={share} disabled={!item.sourceVideo} title="Share" className={iconBtn}>
            <Share2 className="h-5 w-5" />
          </button>
          {item.sourceVideo ? (
            <a href={item.sourceVideo} download={`${item.title || "ai-video"}.mp4`} title="Download" className={iconBtn}>
              <Download className="h-5 w-5" />
            </a>
          ) : (
            <span className={`${iconBtn} opacity-40`}>
              <Download className="h-5 w-5" />
            </span>
          )}
          <button type="button" onClick={remove} disabled={deleting} title="Delete" className={iconBtn}>
            <Trash2 className="h-5 w-5" />
          </button>
          <button
            type="button"
            onClick={() => setShowHistory((v) => !v)}
            className="ml-1 hidden items-center gap-2 rounded-full border border-ink-600 bg-ink-700 px-4 py-2 text-sm font-medium hover:border-coral-400/60 sm:flex"
          >
            <History className="h-4 w-4" />
            {showHistory ? "Hide history" : "Show history"}
          </button>
          <div className="relative">
            <button type="button" onClick={() => setMenuOpen((v) => !v)} title="More" className={iconBtn}>
              <MoreVertical className="h-5 w-5" />
            </button>
            {menuOpen && (
              <div
                className="absolute right-0 top-12 z-40 w-56 overflow-hidden rounded-2xl border border-ink-600 bg-ink-800 py-1.5 shadow-card"
                onMouseLeave={() => setMenuOpen(false)}
              >
                <button
                  type="button"
                  onClick={() => onOpenEditor(item.id)}
                  className="flex w-full items-center gap-3 px-4 py-2.5 text-sm hover:bg-ink-600/60"
                >
                  <SquarePen className="h-4 w-4" /> Open in editor
                </button>
                {prompt && (
                  <button
                    type="button"
                    onClick={() => onReusePrompt(prompt)}
                    className="flex w-full items-center gap-3 px-4 py-2.5 text-sm hover:bg-ink-600/60"
                  >
                    <CornerDownLeft className="h-4 w-4" /> Reuse prompt
                  </button>
                )}
              </div>
            )}
          </div>
          <button
            type="button"
            onClick={onBack}
            className="ml-2 rounded-full bg-coral-400 px-5 py-2 text-sm font-semibold text-cream shadow-glow hover:bg-coral-300"
          >
            Done
          </button>
        </div>
      </header>

      {/* Player + history */}
      <div className="flex min-h-0 flex-1 gap-6 px-6 pt-6">
        <div className="flex min-w-0 flex-1 flex-col items-center">
          <div
            ref={stageRef}
            className="flex w-full max-w-[720px] flex-1 items-center justify-center overflow-hidden rounded-2xl border border-ink-600 bg-ink-950 shadow-card"
          >
            {item.sourceVideo ? (
              <video
                ref={videoRef}
                src={item.sourceVideo}
                poster={item.thumbnailUrl || undefined}
                muted={muted}
                loop={loop}
                playsInline
                onClick={togglePlay}
                onPlay={() => setPlaying(true)}
                onPause={() => setPlaying(false)}
                onTimeUpdate={(e) => setTime(e.currentTarget.currentTime)}
                onLoadedMetadata={(e) => setDuration(e.currentTarget.duration || item.duration || 0)}
                className="h-full max-h-[46vh] w-full cursor-pointer object-contain"
              />
            ) : (
              <p className="py-24 text-sm text-paper/60">This video is not available.</p>
            )}
          </div>

          {/* Player controls */}
          <div className="mt-4 flex items-center gap-4 text-sm">
            <button type="button" onClick={() => setMuted((v) => !v)} title={muted ? "Unmute" : "Mute"} className={iconBtn}>
              {muted ? <VolumeX className="h-5 w-5" /> : <Volume2 className="h-5 w-5" />}
            </button>
            <span className="w-20 text-center font-mono tabular-nums">{timecode(time)}</span>
            <button type="button" onClick={() => seekTo(0)} title="Go to start" className={iconBtn}>
              <SkipBack className="h-5 w-5 fill-current" />
            </button>
            <button
              type="button"
              onClick={togglePlay}
              title={playing ? "Pause" : "Play"}
              className="flex h-12 w-12 items-center justify-center rounded-full bg-coral-400 text-cream shadow-glow hover:bg-coral-300"
            >
              {playing ? <Pause className="h-5 w-5 fill-current" /> : <Play className="ml-0.5 h-5 w-5 fill-current" />}
            </button>
            <button type="button" onClick={() => seekTo(clipSeconds)} title="Go to end" className={iconBtn}>
              <SkipForward className="h-5 w-5 fill-current" />
            </button>
            <span className="w-20 text-center font-mono tabular-nums text-paper/70">{timecode(duration)}</span>
            <button
              type="button"
              onClick={() => stageRef.current?.requestFullscreen?.()}
              title="Full screen"
              className={iconBtn}
            >
              <Maximize className="h-5 w-5" />
            </button>
            <button
              type="button"
              onClick={() => setLoop((v) => !v)}
              title={loop ? "Loop on" : "Loop off"}
              className={`${iconBtn} ${loop ? "bg-coral-400/15 text-coral-500" : ""}`}
            >
              <Repeat className="h-5 w-5" />
            </button>
          </div>
        </div>

        {showHistory && (
          <aside className="hidden w-[300px] shrink-0 flex-col gap-3 overflow-y-auto pb-4 lg:flex">
            <button
              type="button"
              onClick={() => seekTo(0)}
              className="overflow-hidden rounded-2xl border-2 border-coral-400 bg-ink-950 shadow-card"
            >
              {item.thumbnailUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={item.thumbnailUrl} alt={item.title} className="aspect-video w-full object-cover" />
              ) : (
                <div className="aspect-video w-full" />
              )}
            </button>
            {refImages.length > 0 && (
              <div className="flex flex-wrap gap-2">
                {refImages.map((src, i) => (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img key={i} src={src} alt="" className="h-12 w-12 rounded-xl border border-ink-600 object-cover" />
                ))}
              </div>
            )}
            {prompt && (
              <button
                type="button"
                onClick={() => setPromptOpen((v) => !v)}
                className="flex items-start gap-2 text-left text-sm leading-relaxed"
              >
                <span className={`flex-1 whitespace-pre-wrap ${promptOpen ? "" : "line-clamp-3"}`}>{prompt}</span>
                {promptOpen ? (
                  <ChevronUp className="mt-1 h-4 w-4 shrink-0 text-paper/60" />
                ) : (
                  <ChevronDown className="mt-1 h-4 w-4 shrink-0 text-paper/60" />
                )}
              </button>
            )}
          </aside>
        )}
      </div>

      {/* Zoom */}
      <div className="flex justify-end gap-1 px-6 pb-1">
        <button type="button" onClick={() => setZoom((z) => Math.max(0.5, z / 1.25))} title="Zoom out" className={iconBtn}>
          <ZoomOut className="h-5 w-5" />
        </button>
        <button type="button" onClick={() => setZoom((z) => Math.min(4, z * 1.25))} title="Zoom in" className={iconBtn}>
          <ZoomIn className="h-5 w-5" />
        </button>
      </div>

      {/* Timeline */}
      <div
        ref={timelineRef}
        className="relative shrink-0 cursor-pointer overflow-x-auto border-y border-ink-600 bg-ink-950 select-none"
        onPointerDown={(e) => {
          if ((e.target as HTMLElement).closest("[data-no-seek]")) return;
          seekFromPointer(e.clientX);
          const move = (ev: PointerEvent) => seekFromPointer(ev.clientX);
          const up = () => {
            window.removeEventListener("pointermove", move);
            window.removeEventListener("pointerup", up);
          };
          window.addEventListener("pointermove", move);
          window.addEventListener("pointerup", up);
        }}
      >
        <div className="relative" style={{ width: Math.max(24 + rulerSeconds * pxPerSec, 0), minWidth: "100%" }}>
          {/* Ruler */}
          <div className="relative h-9 border-b border-ink-600">
            {Array.from({ length: rulerSeconds + 1 }, (_, s) => (
              <div
                key={s}
                className="absolute top-0 h-full border-l border-ink-600 pl-1.5 pt-1.5 text-xs font-medium text-paper/70"
                style={{ left: 24 + s * pxPerSec }}
              >
                {String(s).padStart(2, "0")}
              </div>
            ))}
          </div>
          {/* Clip strip */}
          <div className="relative h-[120px]">
            {Array.from({ length: rulerSeconds + 1 }, (_, s) => (
              <div key={s} className="absolute inset-y-0 border-l border-ink-600/60" style={{ left: 24 + s * pxPerSec }} />
            ))}
            <div
              className="absolute top-4 flex h-[76px] overflow-hidden rounded-xl border-[3px] border-cream bg-ink-700 shadow-card ring-1 ring-ink-500"
              style={{ left: 24, width: clipSeconds * pxPerSec }}
            >
              {(frames.length ? frames : item.thumbnailUrl ? Array(FRAME_COUNT).fill(item.thumbnailUrl) : []).map(
                (src: string, i: number) => (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img key={i} src={src} alt="" draggable={false} className="h-full min-w-0 flex-1 object-cover" />
                )
              )}
            </div>
            <button
              type="button"
              data-no-seek
              onClick={onNew}
              title="Create another clip"
              className="absolute top-[38px] flex h-8 w-8 items-center justify-center rounded-lg bg-cream text-paper shadow-card ring-1 ring-ink-500 hover:text-coral-500"
              style={{ left: 24 + clipSeconds * pxPerSec + 10 }}
            >
              <Plus className="h-5 w-5" />
            </button>
          </div>
          {/* Playhead */}
          <div className="pointer-events-none absolute inset-y-0 w-0.5 bg-coral-500" style={{ left: 24 + time * pxPerSec }}>
            <div className="absolute -left-[5px] -top-0.5 h-3 w-3 rounded-full bg-coral-500" />
          </div>
        </div>
      </div>

      {/* Edit prompt (editing a clip with a prompt is not available yet) */}
      <div className="flex justify-center px-4 py-5">
        <div
          className="w-full max-w-[750px] rounded-[28px] border border-ink-600 bg-ink-700/95 px-5 pb-3 pt-4 shadow-card"
          title="Editing a video with a prompt is coming soon"
        >
          <input
            disabled
            placeholder="Describe how to edit this video... (coming soon)"
            className="w-full cursor-not-allowed bg-transparent text-[15px] text-paper placeholder-paper/45 focus:outline-none"
          />
          <div className="mt-3 flex items-center justify-between">
            <button
              type="button"
              onClick={onNew}
              title="Create another clip"
              className="flex h-9 w-9 items-center justify-center rounded-full border border-ink-600 bg-ink-800 hover:border-coral-400 hover:text-coral-500"
            >
              <Plus className="h-5 w-5" />
            </button>
            <span className="flex items-center gap-2 rounded-full border border-ink-600 bg-ink-800 px-3.5 py-1.5 text-sm font-medium">
              <Wand2 className="h-4 w-4 text-coral-500" /> AI Studio
            </span>
          </div>
        </div>
      </div>

      {toast && (
        <div className="absolute bottom-28 left-1/2 -translate-x-1/2 rounded-full bg-paper px-4 py-2 text-sm font-medium text-cream shadow-card">
          {toast}
        </div>
      )}
    </div>
  );
}
