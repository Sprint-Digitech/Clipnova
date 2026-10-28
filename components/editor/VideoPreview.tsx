"use client";

import { useRef, useEffect, useState } from "react";
import { useEditorStore } from "@/stores/useEditorStore";
import { Play, Pause, Volume2, VolumeX, Maximize2, Sparkles, X } from "lucide-react";

export default function VideoPreview() {
  const videoRef = useRef<HTMLVideoElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);

  const {
    videoUrl,
    aspectRatio,
    currentTime,
    setCurrentTime,
    isPlaying,
    setIsPlaying,
    segments,
    activeSegmentId,
    activeWordId,
    style,
    hook,
    updateStyle,
    saveToServer,
  } = useEditorStore();

  const [isMuted, setIsMuted] = useState(false);
  const [showNotification, setShowNotification] = useState(true);
  const [isDragging, setIsDragging] = useState(false);

  // Sync video element with play/pause state
  useEffect(() => {
    if (!videoRef.current) return;
    if (isPlaying) {
      videoRef.current.play().catch(() => setIsPlaying(false));
    } else {
      videoRef.current.pause();
    }
  }, [isPlaying]);

  // High-frequency animation frame loop for smooth karaoke highlight
  useEffect(() => {
    let animId: number;

    const updateLoop = () => {
      if (videoRef.current && !videoRef.current.paused) {
        setCurrentTime(videoRef.current.currentTime);
      }
      animId = requestAnimationFrame(updateLoop);
    };

    animId = requestAnimationFrame(updateLoop);
    return () => cancelAnimationFrame(animId);
  }, []);

  const handleTimeUpdate = () => {
    if (videoRef.current) {
      setCurrentTime(videoRef.current.currentTime);
    }
  };

  const togglePlay = () => {
    setIsPlaying(!isPlaying);
  };

  const handleSeek = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!videoRef.current) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const pos = (e.clientX - rect.left) / rect.width;
    const targetTime = pos * (videoRef.current.duration || 0);
    videoRef.current.currentTime = targetTime;
    setCurrentTime(targetTime);
  };

  // Find active segment
  const activeSegment = segments.find((s) => s.id === activeSegmentId && s.enabled);

  // Drag to position caption vertically
  const handleMouseDownCaption = (e: React.MouseEvent) => {
    e.preventDefault();
    setIsDragging(true);

    const startY = e.clientY;
    const startPosY = style.positionY;

    const handleMouseMove = (moveEvent: MouseEvent) => {
      if (!containerRef.current) return;
      const rect = containerRef.current.getBoundingClientRect();
      const deltaY = moveEvent.clientY - startY;
      const deltaPercent = (deltaY / rect.height) * 100;
      const newPosY = Math.min(90, Math.max(10, Math.round(startPosY + deltaPercent)));
      updateStyle({ positionY: newPosY });
    };

    const handleMouseUp = () => {
      setIsDragging(false);
      window.removeEventListener("mousemove", handleMouseMove);
      window.removeEventListener("mouseup", handleMouseUp);
      saveToServer();
    };

    window.addEventListener("mousemove", handleMouseMove);
    window.addEventListener("mouseup", handleMouseUp);
  };

  // Format text casing
  const formatWordText = (text: string) => {
    switch (style.textCase) {
      case "uppercase":
        return text.toUpperCase();
      case "lowercase":
        return text.toLowerCase();
      case "title":
        return text.charAt(0).toUpperCase() + text.slice(1).toLowerCase();
      default:
        return text;
    }
  };

  // Determine aspect ratio class
  const getAspectClass = () => {
    switch (aspectRatio) {
      case "16:9":
        return "aspect-[16/9] w-full max-w-2xl";
      case "1:1":
        return "aspect-square h-[75%] max-h-[640px]";
      default:
        return "aspect-[9/16] h-[75%] max-h-[720px]";
    }
  };

  const formatTimecode = (seconds: number) => {
    const mins = Math.floor(seconds / 60);
    const secs = Math.floor(seconds % 60);
    return `${mins}:${secs.toString().padStart(2, "0")}`;
  };

  return (
    <div className="relative flex flex-1 flex-col items-center justify-center bg-[#070A0F] p-4 select-none overflow-hidden">
      {/* Top Floating Notification Banner matching ClipCaption screenshot */}
      {showNotification && (
        <div className="absolute top-4 z-30 flex items-center gap-2 rounded-xl border border-cyan-500/30 bg-[#101622]/90 px-4 py-1.5 text-xs text-slate-200 shadow-glow backdrop-blur-md">
          <Sparkles className="h-3.5 w-3.5 text-cyan-400" />
          <span>Subject depth is ready.</span>
          <button className="font-bold text-cyan-400 hover:text-cyan-300 ml-1">
            SEE IT
          </button>
          <button
            onClick={() => setShowNotification(false)}
            className="ml-2 text-slate-500 hover:text-white"
          >
            <X className="h-3 w-3" />
          </button>
        </div>
      )}

      {/* Main Video Framed Canvas */}
      <div
        ref={containerRef}
        className={`relative ${getAspectClass()} overflow-hidden rounded-2xl border border-slate-800 bg-black shadow-2xl transition-all`}
      >
        {videoUrl ? (
          <video
            ref={videoRef}
            src={videoUrl}
            playsInline
            muted={isMuted}
            onTimeUpdate={handleTimeUpdate}
            onClick={togglePlay}
            className="h-full w-full object-contain cursor-pointer"
          />
        ) : (
          <div className="flex h-full w-full items-center justify-center text-xs text-slate-600">
            No video loaded
          </div>
        )}

        {/* Hook Opener Overlay (0.0s - 2.0s) */}
        {hook.enabled && currentTime < 2.0 && (
          <div className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center p-6 text-center">
            <div
              className={`rounded-2xl border-4 border-black bg-gradient-to-r from-yellow-400 to-amber-500 px-6 py-4 text-3xl sm:text-4xl font-extrabold text-slate-950 shadow-2xl transform transition-transform ${
                hook.style === "knockout"
                  ? "scale-110 animate-bounce"
                  : hook.style === "flicker"
                  ? "animate-pulse"
                  : "scale-105"
              }`}
              style={{
                fontFamily: "Outfit, Impact, sans-serif",
                textShadow: "0 2px 10px rgba(0,0,0,0.5)",
              }}
            >
              {hook.text}
            </div>
          </div>
        )}

        {/* Animated Word-Level Captions Overlay */}
        {activeSegment && (
          <div
            onMouseDown={handleMouseDownCaption}
            className={`absolute left-0 right-0 z-20 flex justify-center px-4 cursor-grab active:cursor-grabbing transition-opacity ${
              isDragging ? "ring-2 ring-cyan-400 ring-offset-2 ring-offset-black" : ""
            }`}
            style={{
              top: `${style.positionY}%`,
              transform: "translateY(-50%)",
            }}
          >
            <div
              className="flex flex-wrap items-center justify-center gap-x-2 gap-y-1 text-center font-extrabold max-w-[90%]"
              style={{
                fontFamily: style.fontFamily,
                fontSize: `${Math.round((style.fontSize * style.overallSize) / 100)}px`,
                lineHeight: 1.15,
                letterSpacing: "-0.02em",
              }}
            >
              {activeSegment.words.map((w) => {
                if (w.enabled === false) return null;
                const isWordSpoken = activeWordId === w.id;

                return (
                  <span
                    key={w.id}
                    className="transition-all duration-75 inline-block"
                    style={{
                      color: isWordSpoken ? style.highlightColor : style.textColor,
                      WebkitTextStroke: `${style.outlineWidth}px ${style.outlineColor}`,
                      paintOrder: "stroke fill",
                      transform: isWordSpoken ? "scale(1.08)" : "scale(1.0)",
                      textShadow: isWordSpoken
                        ? `0 0 20px ${style.highlightColor}80, 0 4px 10px rgba(0,0,0,0.8)`
                        : `0 4px 10px rgba(0,0,0,0.8)`,
                    }}
                  >
                    {formatWordText(w.word)}
                  </span>
                );
              })}
            </div>
          </div>
        )}

        {/* Floating Play/Pause Controls Bar inside video frame */}
        <div className="absolute bottom-0 left-0 right-0 z-20 bg-gradient-to-t from-black/80 via-black/40 to-transparent p-3 pt-6 flex flex-col gap-2">
          {/* Scrub bar */}
          <div
            onClick={handleSeek}
            className="group relative h-1.5 w-full cursor-pointer rounded-full bg-white/20 transition-all hover:h-2.5"
          >
            <div
              className="h-full rounded-full bg-cyan-400 shadow-glow"
              style={{
                width: `${
                  videoRef.current?.duration
                    ? (currentTime / videoRef.current.duration) * 100
                    : 0
                }%`,
              }}
            />
          </div>

          <div className="flex items-center justify-between text-xs text-white">
            <div className="flex items-center gap-3">
              <button
                onClick={togglePlay}
                className="flex h-7 w-7 items-center justify-center rounded-lg bg-white/10 hover:bg-white/20 transition-colors"
              >
                {isPlaying ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5 fill-white" />}
              </button>

              <span className="font-mono text-[11px] text-slate-300">
                {formatTimecode(currentTime)} / {formatTimecode(videoRef.current?.duration || 0)}
              </span>
            </div>

            <div className="flex items-center gap-2">
              <button
                onClick={() => setIsMuted(!isMuted)}
                className="flex h-7 w-7 items-center justify-center rounded-lg bg-white/10 hover:bg-white/20 transition-colors text-slate-300"
              >
                {isMuted ? <VolumeX className="h-3.5 w-3.5" /> : <Volume2 className="h-3.5 w-3.5" />}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
