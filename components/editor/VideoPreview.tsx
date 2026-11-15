"use client";

import { useRef, useEffect, useState } from "react";
import { useShallow } from "zustand/react/shallow";
import { useEditorStore } from "@/stores/useEditorStore";
import { Play, Pause, Volume2, VolumeX, UploadCloud, X, Maximize2 } from "lucide-react";
import {
  BOX_PADDING,
  CAPTION_MARGIN_PCT,
  HOOK_COLORS,
  HOOK_DURATION,
  HOOK_FONT,
  HOOK_FONT_SIZE,
  HOOK_PADDING,
  SHADOW_ALPHA,
  SHADOW_OFFSET,
  SNAPPY_START_OFFSET,
  applyTextCase,
  captionFontWeight,
  hookAnimationState,
  styleUnit,
} from "@/lib/captionLayout";

export default function VideoPreview() {
  const videoRef = useRef<HTMLVideoElement>(null);
  const musicRef = useRef<HTMLAudioElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);

  const {
    projectId, projectTitle, videoUrl, videoWidth, videoHeight, duration, currentTime, setCurrentTime, isPlaying, setIsPlaying, isPreviewMode, setIsPreviewMode, segments, activeSegmentId, activeWordId, style, hook, audio, updateStyle, saveToServer,
  } = useEditorStore(
    useShallow((s) => ({
      projectId: s.projectId,
      projectTitle: s.projectTitle,
      videoUrl: s.videoUrl,
      videoWidth: s.videoWidth,
      videoHeight: s.videoHeight,
      duration: s.duration,
      currentTime: s.currentTime,
      setCurrentTime: s.setCurrentTime,
      isPlaying: s.isPlaying,
      setIsPlaying: s.setIsPlaying,
      isPreviewMode: s.isPreviewMode,
      setIsPreviewMode: s.setIsPreviewMode,
      segments: s.segments,
      activeSegmentId: s.activeSegmentId,
      activeWordId: s.activeWordId,
      style: s.style,
      hook: s.hook,
      audio: s.audio,
      updateStyle: s.updateStyle,
      saveToServer: s.saveToServer,
    }))
  );

  const [isMuted, setIsMuted] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const [isResizing, setIsResizing] = useState(false);
  const [frameSize, setFrameSize] = useState({ width: 0, height: 0 });
  const [isUploading, setIsUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);

  const timeOffset = hook.snappyStart ? SNAPPY_START_OFFSET : 0;

  // Fit the frame (exact video aspect ratio) inside the available stage area.
  // The same <video> element is reused for preview mode, so playback never jumps.
  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;
    const fit = () => {
      const scale = Math.min(stage.clientWidth / videoWidth, stage.clientHeight / videoHeight);
      setFrameSize({
        width: Math.max(0, Math.floor(videoWidth * scale)),
        height: Math.max(0, Math.floor(videoHeight * scale)),
      });
    };
    const observer = new ResizeObserver(fit);
    observer.observe(stage);
    fit();
    return () => observer.disconnect();
  }, [videoWidth, videoHeight]);

  // Esc closes the preview
  useEffect(() => {
    if (!isPreviewMode) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setIsPreviewMode(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [isPreviewMode]);

  const syncMusic = (play: boolean) => {
    const music = musicRef.current;
    const video = videoRef.current;
    if (!music || !video) return;
    const exportTime = Math.max(0, video.currentTime - timeOffset);
    if (music.duration) music.currentTime = exportTime % music.duration;
    if (play) music.play().catch(() => {});
    else music.pause();
  };

  // Sync video element with play/pause state
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    if (isPlaying) {
      video
        .play()
        .then(() => syncMusic(true))
        .catch(() => setIsPlaying(false));
    } else {
      video.pause();
      syncMusic(false);
    }
  }, [isPlaying]);

  // Seek the video when time changes from elsewhere (timeline, word list, hotkeys)
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    if (Math.abs(video.currentTime - currentTime) > 0.15) {
      video.currentTime = currentTime;
      syncMusic(isPlaying);
    }
  }, [currentTime]);

  useEffect(() => {
    if (musicRef.current) musicRef.current.volume = Math.max(0, Math.min(1, audio.musicVolume));
  }, [audio.musicVolume, audio.musicUrl]);

  useEffect(() => {
    if (audio.musicUrl) syncMusic(isPlaying);
  }, [audio.musicUrl]);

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

  const mediaDuration = videoRef.current?.duration || duration || 0;

  const handleSeek = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!mediaDuration) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const pos = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
    setCurrentTime(pos * mediaDuration);
  };

  const handleUpload = async (file: File) => {
    setIsUploading(true);
    setUploadError(null);
    try {
      const formData = new FormData();
      formData.append("file", file);
      const res = await fetch(`/api/projects/${projectId}/upload`, { method: "POST", body: formData });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || "Video upload failed");
      }
      window.location.reload();
    } catch (err: any) {
      setUploadError(err.message);
      setIsUploading(false);
    }
  };

  // Find active segment & compute effective style
  const activeSegment = segments.find((s) => s.id === activeSegmentId && s.enabled);
  const effectiveStyle = {
    ...style,
    ...(activeSegment?.styleOverrides || {}),
  };

  // Source px -> on-screen px, and style px -> on-screen px
  const previewScale = frameSize.height > 0 ? frameSize.height / videoHeight : 0;
  const px = styleUnit(videoWidth, videoHeight) * previewScale;
  const canEditCaption = !isPreviewMode;

  const hexToRgba = (hex: string, opacity: number) => {
    const clean = (hex || "#000000").replace("#", "");
    const r = parseInt(clean.substring(0, 2), 16) || 0;
    const g = parseInt(clean.substring(2, 4), 16) || 0;
    const b = parseInt(clean.substring(4, 6), 16) || 0;
    return `rgba(${r}, ${g}, ${b}, ${opacity})`;
  };

  // Drag to position caption both horizontally and vertically
  const handleMouseDownCaption = (e: React.MouseEvent) => {
    if (!canEditCaption) return;
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(true);

    const startX = e.clientX;
    const startY = e.clientY;
    const startPosX = effectiveStyle.positionX ?? 50;
    const startPosY = effectiveStyle.positionY ?? 75;

    const handleMouseMove = (moveEvent: MouseEvent) => {
      if (!containerRef.current) return;
      const rect = containerRef.current.getBoundingClientRect();
      const deltaXPercent = ((moveEvent.clientX - startX) / rect.width) * 100;
      const deltaYPercent = ((moveEvent.clientY - startY) / rect.height) * 100;

      const newPosX = Math.min(85, Math.max(15, Math.round(startPosX + deltaXPercent)));
      const newPosY = Math.min(90, Math.max(10, Math.round(startPosY + deltaYPercent)));
      updateStyle({ positionX: newPosX, positionY: newPosY });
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

  // Corner resize handle to dynamically scale overallSize
  const handleMouseDownResize = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsResizing(true);

    const startY = e.clientY;
    const startSize = effectiveStyle.overallSize ?? 85;

    const handleMouseMove = (moveEvent: MouseEvent) => {
      const delta = (startY - moveEvent.clientY) * 0.8;
      const newSize = Math.min(150, Math.max(40, Math.round(startSize + delta)));
      updateStyle({ overallSize: newSize });
    };

    const handleMouseUp = () => {
      setIsResizing(false);
      window.removeEventListener("mousemove", handleMouseMove);
      window.removeEventListener("mouseup", handleMouseUp);
      saveToServer();
    };

    window.addEventListener("mousemove", handleMouseMove);
    window.addEventListener("mouseup", handleMouseUp);
  };

  const formatTimecode = (seconds: number) => {
    const mins = Math.floor(seconds / 60);
    const secs = Math.floor(seconds % 60);
    return `${mins}:${secs.toString().padStart(2, "0")}`;
  };

  // Hook opener: first HOOK_DURATION seconds of the exported video
  const hookTime = currentTime - timeOffset;
  const hookText = hook.text.trim();
  const showHook = hook.enabled && hookText.length > 0 && hookTime >= 0 && hookTime < HOOK_DURATION;
  const hookColors = HOOK_COLORS[hook.style] || HOOK_COLORS.knockout;
  const hookAnim = hookAnimationState(hook.style, Math.max(0, hookTime), hookText);

  const visibleWords = activeSegment ? activeSegment.words.filter((w) => w.enabled !== false && w.word.trim()) : [];
  const boxOpacity = (effectiveStyle.bgBoxOpacity ?? 0) / 100;
  const fontPx = ((effectiveStyle.fontSize || 72) * (effectiveStyle.overallSize || 85)) / 100;

  return (
    <div
      className={
        isPreviewMode
          ? "fixed inset-0 z-50 flex flex-col bg-black px-6 pb-4 pt-3 select-none"
          : "relative flex min-h-0 flex-1 flex-col bg-ink-950 px-4 pb-2 pt-4 select-none overflow-hidden"
      }
    >
      {isPreviewMode && (
        <div className="mb-3 flex shrink-0 items-center justify-between text-sm">
          <div className="flex items-center gap-2 text-stone-300">
            <span className="font-semibold text-paper">Preview</span>
            <span className="text-stone-500">· {projectTitle}</span>
            <span className="hidden text-xs text-stone-500 sm:inline">
              — captions, hook and music as they will appear in the export
            </span>
          </div>
          <button
            onClick={() => setIsPreviewMode(false)}
            title="Close preview (Esc)"
            className="flex items-center gap-1.5 rounded-lg border border-stone-700 px-3 py-1.5 text-xs text-stone-300 hover:bg-stone-800 hover:text-paper"
          >
            <X className="h-3.5 w-3.5" />
            Close
          </button>
        </div>
      )}

      {/* Stage: the frame is sized in JS to fit here at the exact video aspect ratio */}
      <div ref={stageRef} className="flex min-h-0 flex-1 items-center justify-center">
        <div
          ref={containerRef}
          className="relative overflow-hidden rounded-2xl border border-stone-800 bg-black shadow-2xl"
          style={{ width: frameSize.width, height: frameSize.height }}
        >
          {videoUrl ? (
            <video
              ref={videoRef}
              src={videoUrl}
              playsInline
              muted={isMuted}
              onTimeUpdate={handleTimeUpdate}
              onEnded={() => setIsPlaying(false)}
              onClick={togglePlay}
              className="h-full w-full object-contain cursor-pointer"
            />
          ) : (
            <div className="flex h-full w-full flex-col items-center justify-center gap-3 p-6 text-center text-xs text-stone-400">
              <span>No video uploaded for this project yet.</span>
              <label className="flex cursor-pointer items-center gap-2 rounded-xl bg-gold-400 px-4 py-2 font-semibold text-ink-950 hover:bg-gold-300">
                <UploadCloud className="h-4 w-4" />
                {isUploading ? "Uploading & analyzing..." : "Upload video"}
                <input
                  type="file"
                  accept="video/mp4,video/quicktime,video/webm,video/x-matroska"
                  className="hidden"
                  disabled={isUploading}
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (file) handleUpload(file);
                  }}
                />
              </label>
              {uploadError && <span className="text-red-400">{uploadError}</span>}
            </div>
          )}

          {audio.musicUrl && <audio ref={musicRef} src={audio.musicUrl} loop muted={isMuted} preload="auto" />}

          {/* Hook Opener Overlay (same geometry and animation as the export) */}
          {showHook && px > 0 && (
            <div className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center">
              <div
                style={{
                  maxWidth: `${100 - 2 * CAPTION_MARGIN_PCT}%`,
                  fontFamily: HOOK_FONT,
                  fontWeight: captionFontWeight(HOOK_FONT),
                  fontSize: `${HOOK_FONT_SIZE * px}px`,
                  lineHeight: 1.2,
                  textAlign: "center",
                  color: hookColors.text,
                  backgroundColor: hookColors.box,
                  padding: `${HOOK_PADDING * px}px`,
                  transform: `scale(${hookAnim.scale})`,
                  opacity: hookAnim.opacity,
                  overflowWrap: "break-word",
                }}
              >
                {hookText.split("").map((ch, i) => (
                  <span key={i} style={i >= hookAnim.visibleChars ? { color: "transparent" } : undefined}>
                    {ch}
                  </span>
                ))}
              </div>
            </div>
          )}

          {/* Word-level caption overlay (draggable in the editor, view-only in preview) */}
          {activeSegment && visibleWords.length > 0 && px > 0 && (
            <div
              onMouseDown={handleMouseDownCaption}
              className={`group absolute z-20 ${
                !canEditCaption
                  ? "pointer-events-none"
                  : isDragging || isResizing
                  ? "cursor-grabbing ring-2 ring-gold-400 ring-offset-2 ring-offset-black"
                  : "cursor-grab hover:ring-1 hover:ring-gold-400/60"
              }`}
              style={{
                left: `${effectiveStyle.positionX ?? 50}%`,
                top: `${effectiveStyle.positionY ?? 75}%`,
                transform: "translate(-50%, -50%)",
                width: "max-content",
                maxWidth: `${100 - 2 * CAPTION_MARGIN_PCT}%`,
              }}
            >
              <div
                className="text-center"
                style={{
                  fontFamily: effectiveStyle.fontFamily,
                  fontWeight: captionFontWeight(effectiveStyle.fontFamily),
                  fontSize: `${fontPx * px}px`,
                  lineHeight: 1.2,
                  letterSpacing: `${(effectiveStyle.letterSpacing ?? 0) * px}px`,
                  overflowWrap: "break-word",
                }}
              >
                <span
                  style={{
                    backgroundColor:
                      boxOpacity > 0 ? hexToRgba(effectiveStyle.bgBoxColor || "#000000", boxOpacity) : "transparent",
                    padding: boxOpacity > 0 ? `${BOX_PADDING * px}px` : 0,
                    WebkitBoxDecorationBreak: "clone",
                    boxDecorationBreak: "clone",
                  }}
                >
                  {visibleWords.map((w, wIdx) => (
                    <span key={w.id}>
                      {wIdx > 0 && " "}
                      <span
                        style={{
                          color: activeWordId === w.id ? effectiveStyle.highlightColor : effectiveStyle.textColor,
                          WebkitTextStroke: `${(effectiveStyle.outlineWidth || 0) * px}px ${effectiveStyle.outlineColor}`,
                          paintOrder: "stroke fill",
                          textShadow: `0 ${SHADOW_OFFSET * px}px 0 rgba(0,0,0,${SHADOW_ALPHA})`,
                        }}
                      >
                        {applyTextCase(w.word.trim(), effectiveStyle.textCase, wIdx === 0)}
                      </span>
                    </span>
                  ))}
                </span>
              </div>

              {/* Corner Scale/Resize Handle */}
              {canEditCaption && (
                <div
                  onMouseDown={handleMouseDownResize}
                  title="Drag to resize captions"
                  className="absolute -bottom-2 -right-2 h-4 w-4 rounded-full bg-gold-400 border-2 border-ink-950 cursor-nwse-resize opacity-0 group-hover:opacity-100 transition-opacity shadow-glow"
                />
              )}
            </div>
          )}
        </div>
      </div>

      {/* Transport controls sit below the frame so they never cover the captions */}
      <div
        className="mx-auto mt-2 flex w-full shrink-0 flex-col gap-1.5"
        style={{ maxWidth: Math.max(frameSize.width, isPreviewMode ? 480 : 280) }}
      >
        <div
          onClick={handleSeek}
          className="group relative h-1.5 w-full cursor-pointer rounded-full bg-paper/15 transition-all hover:h-2.5"
        >
          <div
            className="h-full rounded-full bg-gold-400 shadow-glow"
            style={{ width: `${mediaDuration ? Math.min(100, (currentTime / mediaDuration) * 100) : 0}%` }}
          />
        </div>

        <div className="flex items-center justify-between text-xs text-paper">
          <div className="flex items-center gap-2">
            <button
              onClick={togglePlay}
              disabled={!videoUrl}
              title="Play / Pause (Space)"
              className="flex h-7 w-7 items-center justify-center rounded-lg bg-paper/10 hover:bg-paper/20 transition-colors disabled:opacity-40"
            >
              {isPlaying ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5 fill-paper" />}
            </button>
            <span className="whitespace-nowrap font-mono text-[11px] text-stone-300">
              {formatTimecode(currentTime)} / {formatTimecode(mediaDuration)}
            </span>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              onClick={() => setIsMuted(!isMuted)}
              title={isMuted ? "Unmute" : "Mute"}
              className="flex h-7 w-7 items-center justify-center rounded-lg bg-paper/10 hover:bg-paper/20 transition-colors text-stone-300"
            >
              {isMuted ? <VolumeX className="h-3.5 w-3.5" /> : <Volume2 className="h-3.5 w-3.5" />}
            </button>
            {!isPreviewMode && (
              <button
                onClick={() => setIsPreviewMode(true)}
                disabled={!videoUrl}
                title="Full-screen preview"
                className="flex h-7 w-7 items-center justify-center rounded-lg bg-paper/10 hover:bg-paper/20 transition-colors text-stone-300 disabled:opacity-40"
              >
                <Maximize2 className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
