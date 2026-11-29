"use client";

import { memo, useEffect, useRef, useState } from "react";
import { useShallow } from "zustand/react/shallow";
import { useEditorStore, CaptionSegment } from "@/stores/useEditorStore";
import { HOOK_DURATION } from "@/lib/captionLayout";
import { clipTiming } from "@/lib/videoEdit";
import {
  Play,
  Pause,
  ZoomIn,
  ZoomOut,
  Volume2,
  Sparkles,
  Music,
  Eye,
  Plus,
  Mic,
} from "lucide-react";

const formatClock = (t: number) => `${Math.floor(t / 60)}:${(Math.floor(t) % 60).toString().padStart(2, "0")}`;

/** Only this tiny component re-renders on every playback frame. */
function TimeReadout({ totalDuration }: { totalDuration: number }) {
  const currentTime = useEditorStore((s) => s.currentTime);
  return (
    <span className="font-mono text-paper font-medium">
      {formatClock(currentTime)} / {formatClock(totalDuration)}
    </span>
  );
}

/** Playhead line; keeps itself in view while the video plays. */
function Playhead({
  totalDuration,
  scrollRef,
}: {
  totalDuration: number;
  scrollRef: React.RefObject<HTMLDivElement | null>;
}) {
  const currentTime = useEditorStore((s) => s.currentTime);
  const isPlaying = useEditorStore((s) => s.isPlaying);
  const lineRef = useRef<HTMLDivElement>(null);
  const percent = Math.min(100, (currentTime / totalDuration) * 100);

  useEffect(() => {
    const scroller = scrollRef.current;
    const line = lineRef.current;
    if (!isPlaying || !scroller || !line) return;
    const x = line.offsetLeft;
    if (x < scroller.scrollLeft || x > scroller.scrollLeft + scroller.clientWidth - 40) {
      scroller.scrollLeft = Math.max(0, x - 80);
    }
  }, [currentTime, isPlaying, scrollRef]);

  return (
    <div
      ref={lineRef}
      className="pointer-events-none absolute top-0 bottom-0 z-30 w-px bg-coral-400 shadow-glow"
      style={{ left: `${percent}%` }}
    >
      <div className="h-3 w-3 -translate-x-[5.5px] rounded-full bg-coral-400 shadow-glow" />
    </div>
  );
}

/** Caption blocks: re-render only when captions or the active line change, not every frame. */
const CaptionTrack = memo(function CaptionTrack({
  segments,
  activeSegmentId,
  totalDuration,
}: {
  segments: CaptionSegment[];
  activeSegmentId: string | null;
  totalDuration: number;
}) {
  const setCurrentTime = useEditorStore((s) => s.setCurrentTime);
  const setActiveTab = useEditorStore((s) => s.setActiveTab);
  return (
    <div className="h-12 border-b border-ink-600/60 relative p-1">
      {segments.map((seg) => {
        if (!seg.enabled) return null;
        const left = (seg.startTime / totalDuration) * 100;
        const width = ((seg.endTime - seg.startTime) / totalDuration) * 100;
        const isActive = activeSegmentId === seg.id;

        return (
          <div
            key={seg.id}
            onClick={(e) => {
              e.stopPropagation();
              setCurrentTime(seg.startTime);
              setActiveTab("words");
            }}
            className={`absolute top-1 bottom-1 rounded-xl px-2.5 flex items-center overflow-hidden border transition-colors cursor-pointer ${
              isActive
                ? "border-coral-400 bg-coral-500/25 shadow-glow"
                : "border-coral-500/30 bg-coral-50 hover:bg-coral-100"
            }`}
            style={{
              left: `${left}%`,
              width: `${width}%`,
              minWidth: "12px",
            }}
          >
            <div className="flex items-center gap-1.5 truncate pointer-events-none">
              {seg.words.map((w) => (
                <span key={w.id} className="rounded px-1 text-[10px] font-bold text-coral-700 bg-coral-100">
                  {w.word}
                </span>
              ))}
            </div>
          </div>
        );
      })}
    </div>
  );
});

export default function Timeline() {
  const containerRef = useRef<HTMLDivElement>(null);
  const trackRef = useRef<HTMLDivElement>(null);

  const {
    duration, setCurrentTime, isPlaying, setIsPlaying, segments, activeSegmentId, hook, audio, setActiveTab, video,
  } = useEditorStore(
    useShallow((s) => ({
      duration: s.duration,
      setCurrentTime: s.setCurrentTime,
      isPlaying: s.isPlaying,
      setIsPlaying: s.setIsPlaying,
      segments: s.segments,
      activeSegmentId: s.activeSegmentId,
      hook: s.hook,
      audio: s.audio,
      setActiveTab: s.setActiveTab,
      video: s.video,
    }))
  );

  const [zoomLevel, setZoomLevel] = useState(100); // pixels per second

  const totalDuration = duration > 0 ? duration : 10;
  const timelineWidth = totalDuration * zoomLevel;
  const timing = clipTiming(video, totalDuration, hook.snappyStart);
  const trimmedStartPct = (timing.trimStart / totalDuration) * 100;
  const trimmedEndPct = (timing.trimEnd / totalDuration) * 100;

  // Smooth mouse-drag scrubbing
  const handleMouseDownTimeline = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!trackRef.current) return;

    const updateFromClientX = (clientX: number) => {
      if (!trackRef.current) return;
      // The track rect already reflects horizontal scroll and the min-width stretch
      const rect = trackRef.current.getBoundingClientRect();
      const targetTime = ((clientX - rect.left) / rect.width) * totalDuration;
      setCurrentTime(Math.min(totalDuration, Math.max(0, targetTime)));
    };

    updateFromClientX(e.clientX);

    const handleMouseMove = (moveEvent: MouseEvent) => {
      updateFromClientX(moveEvent.clientX);
    };

    const handleMouseUp = () => {
      window.removeEventListener("mousemove", handleMouseMove);
      window.removeEventListener("mouseup", handleMouseUp);
    };

    window.addEventListener("mousemove", handleMouseMove);
    window.addEventListener("mouseup", handleMouseUp);
  };

  // Generate seconds marks for ruler
  const rulerMarks = [];
  const step = zoomLevel >= 80 ? 1 : zoomLevel >= 40 ? 2 : 5;
  for (let s = 0; s <= totalDuration; s += step) {
    const leftPercent = (s / totalDuration) * 100;
    rulerMarks.push({
      second: s,
      leftPercent,
      label: `${Math.floor(s / 60)}:${(s % 60).toString().padStart(2, "0")}`,
    });
  }

  return (
    <div className="flex h-64 shrink-0 flex-col border-t border-ink-600/80 bg-ink-900 select-none">
      {/* Timeline Controls Header */}
      <div className="flex h-10 shrink-0 items-center justify-between border-b border-ink-600/80 bg-ink-800 px-4 text-xs">
        <div className="flex items-center gap-3">
          <button
            onClick={() => setIsPlaying(!isPlaying)}
            className="flex h-7 w-7 items-center justify-center rounded-lg bg-coral-400 text-cream hover:bg-coral-300 font-bold shadow-glow"
          >
            {isPlaying ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5 fill-cream" />}
          </button>

          <TimeReadout totalDuration={totalDuration} />
        </div>

        <div className="flex items-center gap-2">
          <button
            onClick={() => setZoomLevel((z) => Math.max(20, z - 20))}
            title="Zoom Out"
            className="flex h-7 w-7 items-center justify-center rounded-lg border border-ink-600 bg-ink-900 text-paper/75 hover:text-paper"
          >
            <ZoomOut className="h-3.5 w-3.5" />
          </button>
          <span className="text-[10px] text-paper/60 font-mono">{zoomLevel}px/s</span>
          <button
            onClick={() => setZoomLevel((z) => Math.min(200, z + 20))}
            title="Zoom In"
            className="flex h-7 w-7 items-center justify-center rounded-lg border border-ink-600 bg-ink-900 text-paper/75 hover:text-paper"
          >
            <ZoomIn className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Main Track Workspace */}
      <div className="flex flex-1 overflow-hidden">
        {/* Track Labels Left Bar */}
        <div className="w-28 shrink-0 border-r border-ink-600/80 bg-ink-800 text-[11px] font-medium text-paper/75">
          <div className="h-6 border-b border-ink-600/60 px-3 flex items-center text-[10px] text-paper/60">
            TRACKS
          </div>
          <div
            onClick={() => setActiveTab("words")}
            className="h-12 border-b border-ink-600/60 px-3 flex items-center justify-between cursor-pointer hover:bg-ink-600/40 transition-colors"
          >
            <span className="flex items-center gap-1.5 text-paper">
              <Sparkles className="h-3 w-3 text-coral-500" />
              Captions
            </span>
            <Eye className="h-3 w-3 text-paper/60 hover:text-paper" />
          </div>
          <div
            onClick={() => setActiveTab("video")}
            className="h-10 border-b border-ink-600/60 px-3 flex items-center justify-between text-paper cursor-pointer hover:bg-ink-600/40 transition-colors"
          >
            <span>SFX</span>
            <span className="text-[10px] text-paper/60">Hook</span>
          </div>
          <div
            onClick={() => setActiveTab("audio")}
            className="h-10 border-b border-ink-600/60 px-3 flex items-center justify-between text-paper cursor-pointer hover:bg-ink-600/40 transition-colors"
          >
            <span className="flex items-center gap-1.5">
              <Music className="h-3 w-3 text-coral-500" />
              Music
            </span>
          </div>
          <div
            onClick={() => setActiveTab("voice")}
            className="h-10 border-b border-ink-600/60 px-3 flex items-center justify-between text-paper cursor-pointer hover:bg-ink-600/40 transition-colors"
          >
            <span className="flex items-center gap-1.5">
              <Mic className="h-3 w-3 text-coral-500" />
              Voice
            </span>
          </div>
        </div>

        {/* Scrollable Timeline Area with Drag Scrubbing */}
        <div
          ref={containerRef}
          onMouseDown={handleMouseDownTimeline}
          className="relative flex-1 overflow-x-auto overflow-y-hidden bg-ink-950 cursor-pointer"
        >
          <div ref={trackRef} className="relative h-full" style={{ width: `${timelineWidth}px`, minWidth: "100%" }}>
            {/* Time Ruler */}
            <div className="h-6 border-b border-ink-600/80 bg-ink-900 relative">
              {rulerMarks.map((mark) => (
                <div
                  key={mark.second}
                  className="absolute top-0 bottom-0 flex flex-col justify-between pointer-events-none"
                  style={{ left: `${mark.leftPercent}%` }}
                >
                  <span className="text-[9px] font-mono text-paper/60 pl-1">
                    {mark.label}
                  </span>
                  <div className="h-1.5 w-px bg-ink-500" />
                </div>
              ))}
            </div>

            {/* Track 1: Captions */}
            <CaptionTrack segments={segments} activeSegmentId={activeSegmentId} totalDuration={totalDuration} />

            {/* Track 2: SFX (Hook Shutter) */}
            <div
              onClick={() => setActiveTab("video")}
              className="h-10 border-b border-ink-600/60 relative p-1 cursor-pointer hover:bg-ink-700/30"
            >
              {hook.enabled && hook.text.trim() && (
                <div
                  className="absolute top-1 bottom-1 rounded-lg bg-ink-400 border border-ink-400 px-2 flex items-center overflow-hidden whitespace-nowrap text-[10px] font-bold text-cream"
                  style={{
                    left: `${(timing.effectiveStart / totalDuration) * 100}%`,
                    width: `${(Math.min(HOOK_DURATION * timing.speed, timing.trimEnd - timing.effectiveStart) / totalDuration) * 100}%`,
                  }}
                >
                  {hook.shutterSound ? "📸 Hook + shutter" : "Hook"}
                </div>
              )}
            </div>

            {/* Track 3: Background Music */}
            <div
              onClick={() => setActiveTab("audio")}
              className="h-10 border-b border-ink-600/60 relative p-1 cursor-pointer hover:bg-ink-700/30"
            >
              {audio.musicUrl ? (
                <div
                  className="absolute top-1 bottom-1 rounded-lg bg-ink-400 border border-ink-400 px-2 flex items-center text-[10px] font-bold text-cream"
                  style={{ left: "0%", width: "100%" }}
                >
                  <Music className="h-3 w-3 mr-1" />
                  {audio.musicName || "Background Music"} ({Math.round(audio.musicVolume * 100)}%)
                </div>
              ) : (
                <div className="flex items-center h-full text-[10px] text-paper/60 hover:text-coral-500 pl-2 transition-colors">
                  + Add background music
                </div>
              )}
            </div>

            {/* Track 4: Voice-over (export time -> source time for this source-time timeline) */}
            <div
              onClick={() => setActiveTab("voice")}
              className="h-10 border-b border-ink-600/60 relative p-1 cursor-pointer hover:bg-ink-700/30"
            >
              {audio.voiceoverUrl ? (
                <div
                  className="absolute top-1 bottom-1 rounded-lg bg-coral-500/40 border border-coral-400/60 px-2 flex items-center overflow-hidden whitespace-nowrap text-[10px] font-bold text-cream"
                  style={{
                    left: `${(Math.min(timing.trimEnd, timing.effectiveStart + (audio.voiceoverStart || 0) * timing.speed) / totalDuration) * 100}%`,
                    width: `${(Math.max(0, Math.min(
                      (audio.voiceoverDuration || timing.exportDuration) * timing.speed,
                      timing.trimEnd - timing.effectiveStart - (audio.voiceoverStart || 0) * timing.speed
                    )) / totalDuration) * 100}%`,
                  }}
                >
                  <Mic className="h-3 w-3 mr-1 shrink-0" />
                  {audio.voiceoverName || "Voice-over"} ({Math.round((audio.voiceoverVolume ?? 1) * 100)}%)
                </div>
              ) : (
                <div className="flex items-center h-full text-[10px] text-paper/60 hover:text-coral-500 pl-2 transition-colors">
                  + Add voice-over
                </div>
              )}
            </div>

            {/* Trimmed-out parts of the clip (not in the export) */}
            {trimmedStartPct > 0.01 && (
              <div
                className="pointer-events-none absolute bottom-0 top-6 z-20 border-r-2 border-coral-400 bg-black/60"
                style={{ left: 0, width: `${trimmedStartPct}%` }}
                title="Trimmed"
              />
            )}
            {trimmedEndPct < 99.99 && (
              <div
                className="pointer-events-none absolute bottom-0 top-6 z-20 border-l-2 border-coral-400 bg-black/60"
                style={{ left: `${trimmedEndPct}%`, right: 0 }}
                title="Trimmed"
              />
            )}

            {/* Scrubbing Playhead Line */}
            <Playhead totalDuration={totalDuration} scrollRef={containerRef} />
          </div>
        </div>
      </div>
    </div>
  );
}
