"use client";

import { useRef, useState } from "react";
import { useEditorStore } from "@/stores/useEditorStore";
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
} from "lucide-react";

export default function Timeline() {
  const containerRef = useRef<HTMLDivElement>(null);

  const {
    duration,
    currentTime,
    setCurrentTime,
    isPlaying,
    setIsPlaying,
    segments,
    activeSegmentId,
    hook,
    audio,
  } = useEditorStore();

  const [zoomLevel, setZoomLevel] = useState(100); // pixels per second

  const totalDuration = Math.max(duration || 10, 10);
  const timelineWidth = Math.max(totalDuration * (zoomLevel / 10), 800);

  const handleTimelineClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!containerRef.current) return;
    const rect = containerRef.current.getBoundingClientRect();
    const clickX = e.clientX - rect.left + containerRef.current.scrollLeft;
    const targetTime = (clickX / timelineWidth) * totalDuration;
    setCurrentTime(Math.min(totalDuration, Math.max(0, targetTime)));
  };

  // Generate seconds marks for ruler
  const rulerMarks = [];
  const step = zoomLevel > 80 ? 1 : 2;
  for (let s = 0; s <= Math.ceil(totalDuration); s += step) {
    const leftPercent = (s / totalDuration) * 100;
    rulerMarks.push({
      second: s,
      leftPercent,
      label: `${Math.floor(s / 60)}:${(s % 60).toString().padStart(2, "0")}`,
    });
  }

  const playheadPercent = (currentTime / totalDuration) * 100;

  return (
    <div className="flex h-56 shrink-0 flex-col border-t border-slate-800/80 bg-[#0B0F17] select-none">
      {/* Timeline Controls Header */}
      <div className="flex h-10 shrink-0 items-center justify-between border-b border-slate-800/80 bg-[#101622] px-4 text-xs">
        <div className="flex items-center gap-3">
          <button
            onClick={() => setIsPlaying(!isPlaying)}
            className="flex h-7 w-7 items-center justify-center rounded-lg bg-cyan-400 text-slate-950 hover:bg-cyan-300 font-bold shadow-glow"
          >
            {isPlaying ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5 fill-slate-950" />}
          </button>

          <span className="font-mono text-slate-300 font-medium">
            {Math.floor(currentTime / 60)}:{(Math.floor(currentTime) % 60).toString().padStart(2, "0")} /{" "}
            {Math.floor(totalDuration / 60)}:{(Math.floor(totalDuration) % 60).toString().padStart(2, "0")}
          </span>
        </div>

        <div className="flex items-center gap-2">
          <button
            onClick={() => setZoomLevel((z) => Math.max(40, z - 20))}
            title="Zoom Out"
            className="flex h-7 w-7 items-center justify-center rounded-lg border border-slate-800 bg-[#0B0F17] text-slate-400 hover:text-white"
          >
            <ZoomOut className="h-3.5 w-3.5" />
          </button>
          <span className="text-[10px] text-slate-500 font-mono">{zoomLevel}%</span>
          <button
            onClick={() => setZoomLevel((z) => Math.min(200, z + 20))}
            title="Zoom In"
            className="flex h-7 w-7 items-center justify-center rounded-lg border border-slate-800 bg-[#0B0F17] text-slate-400 hover:text-white"
          >
            <ZoomIn className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Main Track Workspace */}
      <div className="flex flex-1 overflow-hidden">
        {/* Track Labels Left Bar */}
        <div className="w-28 shrink-0 border-r border-slate-800/80 bg-[#101622] text-[11px] font-medium text-slate-400">
          <div className="h-6 border-b border-slate-800/60 px-3 flex items-center text-[10px] text-slate-500">
            TRACKS
          </div>
          <div className="h-12 border-b border-slate-800/60 px-3 flex items-center justify-between">
            <span className="flex items-center gap-1.5 text-slate-200">
              <Sparkles className="h-3 w-3 text-cyan-400" />
              Captions
            </span>
            <Eye className="h-3 w-3 text-slate-500 hover:text-white cursor-pointer" />
          </div>
          <div className="h-10 border-b border-slate-800/60 px-3 flex items-center text-slate-300">
            <span>SFX</span>
          </div>
          <div className="h-10 border-b border-slate-800/60 px-3 flex items-center justify-between text-slate-300">
            <span className="flex items-center gap-1.5">
              <Music className="h-3 w-3 text-cyan-400" />
              Music
            </span>
          </div>
        </div>

        {/* Scrollable Timeline Area */}
        <div
          ref={containerRef}
          onClick={handleTimelineClick}
          className="relative flex-1 overflow-x-auto overflow-y-hidden bg-[#070A0F] cursor-pointer"
        >
          <div className="relative h-full" style={{ width: `${timelineWidth}px` }}>
            {/* Time Ruler */}
            <div className="h-6 border-b border-slate-800/80 bg-[#0B0F17] relative">
              {rulerMarks.map((mark) => (
                <div
                  key={mark.second}
                  className="absolute top-0 bottom-0 flex flex-col justify-between"
                  style={{ left: `${mark.leftPercent}%` }}
                >
                  <span className="text-[9px] font-mono text-slate-500 pl-1">
                    {mark.label}
                  </span>
                  <div className="h-1.5 w-px bg-slate-700" />
                </div>
              ))}
            </div>

            {/* Track 1: Captions */}
            <div className="h-12 border-b border-slate-800/60 relative p-1">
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
                    }}
                    className={`absolute top-1 bottom-1 rounded-xl px-2.5 flex items-center overflow-hidden border transition-all ${
                      isActive
                        ? "border-cyan-400 bg-cyan-500/25 shadow-glow"
                        : "border-cyan-500/30 bg-cyan-950/40 hover:bg-cyan-900/40"
                    }`}
                    style={{
                      left: `${left}%`,
                      width: `${Math.max(width, 4)}%`,
                    }}
                  >
                    <div className="flex items-center gap-1.5 truncate">
                      {seg.words.map((w) => (
                        <span
                          key={w.id}
                          className="rounded px-1 text-[10px] font-bold text-cyan-200 bg-cyan-900/50"
                        >
                          {w.word}
                        </span>
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Track 2: SFX (Hook Shutter) */}
            <div className="h-10 border-b border-slate-800/60 relative p-1">
              {hook.enabled && hook.shutterSound && (
                <div
                  className="absolute top-1 bottom-1 rounded-lg bg-amber-500/20 border border-amber-500/40 px-2 flex items-center text-[10px] font-bold text-amber-300"
                  style={{ left: "0%", width: "8%" }}
                >
                  📸 Shutter SFX
                </div>
              )}
            </div>

            {/* Track 3: Background Music */}
            <div className="h-10 border-b border-slate-800/60 relative p-1">
              {audio.musicUrl ? (
                <div
                  className="absolute top-1 bottom-1 rounded-lg bg-purple-500/20 border border-purple-500/40 px-2 flex items-center text-[10px] font-bold text-purple-300"
                  style={{ left: "0%", width: "100%" }}
                >
                  <Music className="h-3 w-3 mr-1" />
                  {audio.musicName || "Background Music"} ({Math.round(audio.musicVolume * 100)}%)
                </div>
              ) : (
                <div className="flex items-center h-full text-[10px] text-slate-600 pl-2">
                  + Add background music
                </div>
              )}
            </div>

            {/* Scrubbing Playhead Red/Cyan Line */}
            <div
              className="pointer-events-none absolute top-0 bottom-0 z-30 w-px bg-cyan-400 shadow-glow"
              style={{ left: `${playheadPercent}%` }}
            >
              <div className="h-3 w-3 -translate-x-[5.5px] rounded-full bg-cyan-400 shadow-glow" />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
