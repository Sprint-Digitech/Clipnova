"use client";

import { useRef, useEffect, useState, useCallback } from "react";
import { useShallow } from "zustand/react/shallow";
import { useEditorStore } from "@/stores/useEditorStore";
import { captionEditText, applyCaptionEdit } from "@/lib/captionEdit";
import { uploadVideoInChunks } from "@/lib/uploadClient";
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
  applyTextCase,
  captionFontWeight,
  hookAnimationState,
  styleUnit,
} from "@/lib/captionLayout";
import {
  CROP_ASPECTS,
  NormRect,
  clipGainAt,
  clipTiming,
  contentLayout,
  toExportTime,
} from "@/lib/videoEdit";
import ChromaKeyCanvas from "./ChromaKeyCanvas";
import EditBox from "./EditBox";

/** Clip timing for the current store state (read inside loops/handlers to avoid stale closures). */
function currentTiming(mediaDuration?: number) {
  const s = useEditorStore.getState();
  return clipTiming(s.video, mediaDuration || s.duration, s.hook.snappyStart);
}

export default function VideoPreview() {
  const videoRef = useRef<HTMLVideoElement>(null);
  const musicRef = useRef<HTMLAudioElement>(null);
  const fxAudioRef = useRef<HTMLAudioElement>(null);
  const voiceRef = useRef<HTMLAudioElement>(null);
  const voicePlayPendingRef = useRef(false);
  const stageRef = useRef<HTMLDivElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const gainNodesRef = useRef(new WeakMap<HTMLMediaElement, GainNode>());
  const lastGainRef = useRef(new WeakMap<HTMLMediaElement, number>());
  const fxPlayPendingRef = useRef(false);
  const [videoEl, setVideoEl] = useState<HTMLVideoElement | null>(null);
  const attachVideo = useCallback((el: HTMLVideoElement | null) => {
    videoRef.current = el;
    setVideoEl(el);
  }, []);

  const {
    projectId, projectTitle, videoUrl, videoWidth, videoHeight, duration, currentTime, setCurrentTime, isPlaying, setIsPlaying, isPreviewMode, setIsPreviewMode, segments, activeSegmentId, activeWordId, style, hook, audio, updateStyle, updateSegmentStyle, setSegments, saveToServer, video, videoTool, audioFx, updateVideo,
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
      updateSegmentStyle: s.updateSegmentStyle,
      setSegments: s.setSegments,
      saveToServer: s.saveToServer,
      video: s.video,
      videoTool: s.videoTool,
      audioFx: s.audioFx,
      updateVideo: s.updateVideo,
    }))
  );

  const [isMuted, setIsMuted] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  // Editing a caption's text right on the video (double-click); Enter starts a new line there
  const [editingCaption, setEditingCaption] = useState<{ segmentId: string; text: string } | null>(null);
  const captionEditDone = useRef(false); // set once the edit is saved or cancelled (blur can follow Esc)
  const [isResizing, setIsResizing] = useState(false);
  const [frameSize, setFrameSize] = useState({ width: 0, height: 0 });
  const [isUploading, setIsUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);

  const fxActive = Boolean(audioFx.status === "ready" && audioFx.url);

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
    const exportTime = Math.max(0, toExportTime(video.currentTime, currentTiming(video.duration)));
    if (music.duration) music.currentTime = exportTime % music.duration;
    if (play) music.play().catch(() => {});
    else music.pause();
  };

  /**
   * Route clip audio through Web Audio so volume can go above 100% and fades
   * match the export. Created on the first play (needs a user gesture).
   */
  const ensureAudioGraph = () => {
    if (!audioCtxRef.current) {
      const Ctx = window.AudioContext || (window as any).webkitAudioContext;
      if (!Ctx) return null;
      try {
        audioCtxRef.current = new Ctx();
      } catch {
        return null;
      }
    }
    const ctx = audioCtxRef.current!;
    if (ctx.state === "suspended") ctx.resume().catch(() => {});
    for (const el of [videoRef.current, fxAudioRef.current]) {
      if (!el || gainNodesRef.current.has(el)) continue;
      try {
        const source = ctx.createMediaElementSource(el);
        const gain = ctx.createGain();
        source.connect(gain);
        gain.connect(ctx.destination);
        gainNodesRef.current.set(el, gain);
        lastGainRef.current.delete(el); // re-apply the current gain on the new node
        el.volume = 1;
      } catch (err) {
        console.warn("Web Audio routing unavailable:", err);
      }
    }
    return ctx;
  };

  const setClipGain = (el: HTMLMediaElement | null, gain: number) => {
    if (!el) return;
    // Called every frame: only touch the audio graph when the value changes
    if (Math.abs((lastGainRef.current.get(el) ?? -1) - gain) < 0.001) return;
    lastGainRef.current.set(el, gain);
    const node = gainNodesRef.current.get(el);
    if (node && audioCtxRef.current) {
      node.gain.setTargetAtTime(gain, audioCtxRef.current.currentTime, 0.015);
    } else {
      el.volume = Math.max(0, Math.min(1, gain));
    }
  };

  // Sync video element with play/pause state
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    if (isPlaying) {
      ensureAudioGraph();
      // Playback stays inside the trimmed range
      const timing = currentTiming(video.duration);
      const pastEnd = timing.trimEnd > 0 && video.currentTime >= timing.trimEnd - 0.05;
      if (video.currentTime < timing.trimStart - 0.05 || pastEnd) {
        video.currentTime = timing.trimStart;
        setCurrentTime(timing.trimStart);
      }
      video.playbackRate = timing.speed;
      video
        .play()
        .then(() => syncMusic(true))
        .catch(() => setIsPlaying(false));
    } else {
      video.pause();
      syncMusic(false);
    }
  }, [isPlaying]);

  useEffect(() => {
    if (videoRef.current) videoRef.current.playbackRate = video.speed;
  }, [video.speed]);

  // A newly mounted processed-audio element joins the audio graph if it exists
  useEffect(() => {
    if (audioCtxRef.current) ensureAudioGraph();
  }, [audioFx.url]);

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
      const v = videoRef.current;
      if (v) {
        const state = useEditorStore.getState();
        const timing = currentTiming(v.duration);

        if (!v.paused) {
          // Stop at the trim end, like the exported clip
          if (timing.trimEnd > 0 && v.currentTime >= timing.trimEnd - 0.01) {
            v.pause();
            v.currentTime = timing.trimEnd;
            state.setIsPlaying(false);
          }
          setCurrentTime(v.currentTime);
        }

        // Clip volume + fades (export time based)
        const gain = clipGainAt(state.video, toExportTime(v.currentTime, timing), timing.exportDuration);
        const fx = fxAudioRef.current;
        const useFx = Boolean(fx && state.audioFx.status === "ready" && state.audioFx.url);
        setClipGain(v, useFx ? 0 : gain);

        // Processed audio (vocal remover / noise reduction) follows the video
        if (fx) {
          setClipGain(fx, useFx ? gain : 0);
          if (fx.playbackRate !== timing.speed) fx.playbackRate = timing.speed;
          if (!useFx || v.paused) {
            if (!fx.paused) fx.pause();
          } else {
            if (Math.abs(fx.currentTime - v.currentTime) > 0.2) fx.currentTime = v.currentTime;
            if (fx.paused && !fxPlayPendingRef.current) {
              fxPlayPendingRef.current = true;
              fx.play()
                .catch(() => {})
                .finally(() => {
                  fxPlayPendingRef.current = false;
                });
            }
          }
        }

        // Voice-over sits on the export timeline, starting voiceoverStart seconds in
        const vo = voiceRef.current;
        if (vo) {
          const cfg = state.audio;
          const t = toExportTime(v.currentTime, timing) - (cfg.voiceoverStart || 0);
          const volume = Math.max(0, Math.min(1, cfg.voiceoverVolume ?? 1));
          if (Math.abs(vo.volume - volume) > 0.001) vo.volume = volume;
          const inRange = t >= 0 && (!vo.duration || t < vo.duration);
          if (v.paused || !inRange) {
            if (!vo.paused) vo.pause();
          } else {
            if (Math.abs(vo.currentTime - t) > 0.25) vo.currentTime = t;
            if (vo.paused && !voicePlayPendingRef.current) {
              voicePlayPendingRef.current = true;
              vo.play()
                .catch(() => {})
                .finally(() => {
                  voicePlayPendingRef.current = false;
                });
            }
          }
        }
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
      await uploadVideoInChunks(projectId, file);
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

  // Drag to place a caption. It moves only the caption on screen, so each line of text can sit
  // in its own spot for its own time (left, right, top...). Shift+drag moves every caption.
  const startCaptionEdit = (e: React.MouseEvent) => {
    if (!canEditCaption || !activeSegment) return;
    e.preventDefault();
    e.stopPropagation();
    setIsPlaying(false);
    captionEditDone.current = false;
    setEditingCaption({ segmentId: activeSegment.id, text: captionEditText(activeSegment) });
  };

  const commitCaptionEdit = () => {
    const edit = editingCaption;
    if (captionEditDone.current || !edit) return;
    captionEditDone.current = true;
    setEditingCaption(null);
    const all = useEditorStore.getState().segments;
    const seg = all.find((x) => x.id === edit.segmentId);
    const next = seg && applyCaptionEdit(seg, edit.text);
    if (!next) return;
    setSegments(all.map((x) => (x.id === next.id ? next : x)));
    saveToServer();
  };

  const handleMouseDownCaption = (e: React.MouseEvent) => {
    if (!canEditCaption || !activeSegment || editingCaption) return;
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(true);

    const segmentId = activeSegment.id;
    const moveAll = e.shiftKey;
    const startX = e.clientX;
    const startY = e.clientY;
    const startPosX = effectiveStyle.positionX ?? 50;
    const startPosY = effectiveStyle.positionY ?? 75;
    const box = (e.currentTarget as HTMLElement).getBoundingClientRect();

    const handleMouseMove = (moveEvent: MouseEvent) => {
      if (!containerRef.current) return;
      const rect = containerRef.current.getBoundingClientRect();
      const deltaXPercent = ((moveEvent.clientX - startX) / rect.width) * 100;
      const deltaYPercent = ((moveEvent.clientY - startY) / rect.height) * 100;
      // anywhere in the frame, as long as the whole caption stays inside it
      const halfW = Math.min(49, (box.width / 2 / rect.width) * 100);
      const halfH = Math.min(49, (box.height / 2 / rect.height) * 100);
      const newPosX = Math.min(100 - halfW - 1, Math.max(halfW + 1, Math.round(startPosX + deltaXPercent)));
      const newPosY = Math.min(100 - halfH - 1, Math.max(halfH + 1, Math.round(startPosY + deltaYPercent)));
      if (moveAll) updateStyle({ positionX: newPosX, positionY: newPosY });
      else updateSegmentStyle(segmentId, { positionX: newPosX, positionY: newPosY });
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
  const timing = clipTiming(video, mediaDuration, hook.snappyStart);
  const hookTime = toExportTime(currentTime, timing);
  const hookText = hook.text.trim();
  const showHook = hook.enabled && hookText.length > 0 && hookTime >= 0 && hookTime < HOOK_DURATION;
  const hookColors = HOOK_COLORS[hook.style] || HOOK_COLORS.knockout;
  const hookAnim = hookAnimationState(hook.style, Math.max(0, hookTime), hookText);

  const visibleWords = activeSegment ? activeSegment.words.filter((w) => w.enabled !== false && w.word.trim()) : [];
  const boxOpacity = (effectiveStyle.bgBoxOpacity ?? 0) / 100;
  const fontPx = ((effectiveStyle.fontSize || 72) * (effectiveStyle.overallSize || 85)) / 100;

  // Video edits: where the rotated/flipped/cropped content sits in the frame.
  // The crop tool shows the whole frame (fit) so the crop box can be moved anywhere.
  const tool = isPreviewMode ? null : videoTool;
  const isCropping = tool === "crop";
  const layout = contentLayout(video, videoWidth, videoHeight, frameSize.width, frameSize.height, isCropping);
  const flipX = video.flipH ? -1 : 1;
  const flipY = video.flipV ? -1 : 1;
  const mediaTransform = `translate(-50%, -50%) scale(${flipX}, ${flipY}) rotate(${video.rotation}deg)`;
  const mediaStyle: React.CSSProperties = {
    position: "absolute",
    left: "50%",
    top: "50%",
    width: videoWidth * layout.scale,
    height: videoHeight * layout.scale,
    maxWidth: "none",
    transform: mediaTransform,
  };
  const chromaOn = video.removeColor.enabled;

  const cropAspectRatio = (() => {
    const preset = CROP_ASPECTS.find((a) => a.id === video.cropAspect);
    if (!preset || preset.ratio === null) return null;
    return preset.ratio === -1 ? videoWidth / videoHeight : preset.ratio;
  })();
  const cropRect: NormRect = video.crop || { x: 0, y: 0, w: 1, h: 1 };
  // Remove logo preview: a light blur with feathered edges so it melts into the video
  // instead of looking like a blurred box. The box is grown by the feather so the
  // marked area itself stays fully covered.
  const logoW = video.logo.w * frameSize.width;
  const logoH = video.logo.h * frameSize.height;
  const logoBlurPx = Math.max(2, Math.min(10, Math.min(logoW, logoH) * 0.12));
  const logoFeather = Math.max(4, Math.min(logoW, logoH) * 0.25);
  const featherMask = (dir: string) =>
    `linear-gradient(${dir}, transparent 0, #000 ${logoFeather}px, #000 calc(100% - ${logoFeather}px), transparent 100%)`;
  const logoMask = `${featherMask("to right")}, ${featherMask("to bottom")}`;

  return (
    <div
      className={
        isPreviewMode
          ? "fixed inset-0 z-50 flex flex-col bg-ink-950 px-6 pb-4 pt-3 select-none"
          : "relative flex min-h-0 flex-1 flex-col bg-ink-950 px-4 pb-2 pt-4 select-none overflow-hidden"
      }
    >
      {isPreviewMode && (
        <div className="mb-3 flex shrink-0 items-center justify-between text-sm">
          <div className="flex items-center gap-2 text-paper">
            <span className="font-semibold text-paper">Preview</span>
            <span className="text-paper/60">· {projectTitle}</span>
            <span className="hidden text-xs text-paper/60 sm:inline">
              — captions, hook and music as they will appear in the export
            </span>
          </div>
          <button
            onClick={() => setIsPreviewMode(false)}
            title="Close preview (Esc)"
            className="flex items-center gap-1.5 rounded-lg border border-ink-500 px-3 py-1.5 text-xs text-paper hover:bg-ink-600 hover:text-paper"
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
          className="relative overflow-hidden rounded-2xl border border-ink-600 bg-black shadow-2xl"
          style={{ width: frameSize.width, height: frameSize.height }}
        >
          {videoUrl ? (
            <div className="absolute inset-0 cursor-pointer" onClick={tool ? undefined : togglePlay}>
              {/* Content box = cropped area placed with fit/fill; clips everything outside the crop */}
              <div
                className="absolute overflow-hidden"
                style={{
                  left: layout.x,
                  top: layout.y,
                  width: layout.w,
                  height: layout.h,
                  opacity: video.opacity / 100,
                }}
              >
                {/* Full rotated frame, shifted so the crop's top-left sits at the box origin */}
                <div
                  className="absolute"
                  style={{
                    left: -layout.crop.x * layout.scale,
                    top: -layout.crop.y * layout.scale,
                    width: layout.orientedW * layout.scale,
                    height: layout.orientedH * layout.scale,
                  }}
                >
                  <video
                    ref={attachVideo}
                    src={videoUrl}
                    playsInline
                    muted={isMuted}
                    onTimeUpdate={handleTimeUpdate}
                    onEnded={() => setIsPlaying(false)}
                    className="object-contain"
                    style={{ ...mediaStyle, opacity: chromaOn ? 0 : 1 }}
                  />
                  {chromaOn && (
                    <ChromaKeyCanvas
                      video={videoEl}
                      color={video.removeColor.color}
                      similarity={video.removeColor.similarity}
                      smoothness={video.removeColor.smoothness}
                      style={mediaStyle}
                    />
                  )}
                </div>
              </div>
            </div>
          ) : (
            <div className="flex h-full w-full flex-col items-center justify-center gap-3 p-6 text-center text-xs text-paper/75">
              <span>No video uploaded for this project yet.</span>
              <label className="flex cursor-pointer items-center gap-2 rounded-xl bg-coral-400 px-4 py-2 font-semibold text-cream hover:bg-coral-300">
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
              {uploadError && <span className="text-red-600">{uploadError}</span>}
            </div>
          )}

          {audio.musicUrl && <audio ref={musicRef} src={audio.musicUrl} loop muted={isMuted} preload="auto" />}
          {fxActive && <audio ref={fxAudioRef} src={audioFx.url!} muted={isMuted} preload="auto" />}
          {audio.voiceoverUrl && <audio ref={voiceRef} src={audio.voiceoverUrl} muted={isMuted} preload="auto" />}

          {/* Remove logo: blurred region (the export fills it from the surrounding pixels) */}
          {videoUrl && video.logo.enabled && !isCropping && (
            <div
              className="pointer-events-none absolute z-10"
              style={{
                left: video.logo.x * frameSize.width - logoFeather,
                top: video.logo.y * frameSize.height - logoFeather,
                width: logoW + 2 * logoFeather,
                height: logoH + 2 * logoFeather,
                backdropFilter: `blur(${logoBlurPx}px)`,
                WebkitBackdropFilter: `blur(${logoBlurPx}px)`,
                maskImage: logoMask,
                WebkitMaskImage: logoMask,
                maskComposite: "intersect",
                WebkitMaskComposite: "source-in",
              }}
            />
          )}

          {/* On-preview tools */}
          {videoUrl && isCropping && frameSize.width > 0 && (
            <EditBox
              bounds={{ x: layout.x, y: layout.y, w: layout.w, h: layout.h }}
              rect={cropRect}
              aspect={cropAspectRatio}
              dimOutside
              label="Crop"
              onChange={(r) => updateVideo({ crop: r })}
              onCommit={saveToServer}
            />
          )}
          {videoUrl && tool === "logo" && video.logo.enabled && frameSize.width > 0 && (
            <EditBox
              bounds={{ x: 0, y: 0, w: frameSize.width, h: frameSize.height }}
              rect={video.logo}
              aspect={null}
              minSize={0.02}
              onChange={(r) => updateVideo({ logo: { ...video.logo, ...r } })}
              onCommit={saveToServer}
            />
          )}

          {/* Hook Opener Overlay (same geometry and animation as the export) */}
          {showHook && px > 0 && !isCropping && (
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
          {activeSegment && visibleWords.length > 0 && px > 0 && !isCropping && (
            <div
              onMouseDown={handleMouseDownCaption}
              onDoubleClick={startCaptionEdit}
              title={
                canEditCaption && !editingCaption
                  ? "Double-click: edit text · Drag: move this caption · Shift+drag: move all captions"
                  : undefined
              }
              className={`group absolute z-20 ${
                !canEditCaption
                  ? "pointer-events-none"
                  : isDragging || isResizing
                  ? "cursor-grabbing ring-2 ring-coral-400 ring-offset-2 ring-offset-black"
                  : "cursor-grab hover:ring-1 hover:ring-coral-400/60"
              }`}
              style={{
                left: `${effectiveStyle.positionX ?? 50}%`,
                top: `${effectiveStyle.positionY ?? 75}%`,
                transform: "translate(-50%, -50%)",
                width: "max-content",
                maxWidth: `${100 - 2 * CAPTION_MARGIN_PCT}%`,
              }}
            >
              {editingCaption && editingCaption.segmentId === activeSegment.id ? (
                <div className="flex flex-col items-center gap-1">
                  <textarea
                    autoFocus
                    value={editingCaption.text}
                    onChange={(e) => setEditingCaption({ ...editingCaption, text: e.target.value })}
                    onBlur={commitCaptionEdit}
                    onMouseDown={(e) => e.stopPropagation()}
                    onDoubleClick={(e) => e.stopPropagation()}
                    onFocus={(e) => e.currentTarget.select()}
                    onKeyDown={(e) => {
                      e.stopPropagation();
                      if (e.key === "Escape") {
                        captionEditDone.current = true;
                        setEditingCaption(null);
                      }
                      if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) e.currentTarget.blur();
                    }}
                    rows={Math.max(1, editingCaption.text.split("\n").length)}
                    spellCheck={false}
                    className="resize-none rounded-lg bg-black/55 text-center outline-none ring-2 ring-coral-400"
                    style={{
                      fontFamily: effectiveStyle.fontFamily,
                      fontWeight: captionFontWeight(effectiveStyle.fontFamily),
                      fontSize: `${fontPx * px}px`,
                      lineHeight: 1.2,
                      color: effectiveStyle.textColor,
                      width: `${Math.max(4, ...editingCaption.text.split("\n").map((l) => l.length)) + 2}ch`,
                      maxWidth: "100%",
                      padding: `${4 * px}px ${8 * px}px`,
                    }}
                  />
                  <span className="rounded-md bg-black/70 px-2 py-0.5 text-[11px] font-medium text-white">
                    Enter: new line · Ctrl+Enter or click outside: save · Esc: cancel
                  </span>
                </div>
              ) : (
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
                      {wIdx > 0 && (visibleWords[wIdx - 1].lineBreak ? <br /> : " ")}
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
              )}

              {/* Corner Scale/Resize Handle */}
              {canEditCaption && !editingCaption && (
                <div
                  onMouseDown={handleMouseDownResize}
                  title="Drag to resize captions"
                  className="absolute -bottom-2 -right-2 h-4 w-4 rounded-full bg-coral-400 border-2 border-ink-950 cursor-nwse-resize opacity-0 group-hover:opacity-100 transition-opacity shadow-glow"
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
            className="h-full rounded-full bg-coral-400 shadow-glow"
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
            <span className="whitespace-nowrap font-mono text-[11px] text-paper">
              {formatTimecode(currentTime)} / {formatTimecode(mediaDuration)}
            </span>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              onClick={() => setIsMuted(!isMuted)}
              title={isMuted ? "Unmute" : "Mute"}
              className="flex h-7 w-7 items-center justify-center rounded-lg bg-paper/10 hover:bg-paper/20 transition-colors text-paper"
            >
              {isMuted ? <VolumeX className="h-3.5 w-3.5" /> : <Volume2 className="h-3.5 w-3.5" />}
            </button>
            {!isPreviewMode && (
              <button
                onClick={() => setIsPreviewMode(true)}
                disabled={!videoUrl}
                title="Full-screen preview"
                className="flex h-7 w-7 items-center justify-center rounded-lg bg-paper/10 hover:bg-paper/20 transition-colors text-paper disabled:opacity-40"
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
