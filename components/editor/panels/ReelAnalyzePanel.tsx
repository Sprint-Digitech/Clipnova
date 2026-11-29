"use client";

import { useEffect, useRef, useState } from "react";
import { AlertCircle, CheckCircle2, Download, Film, Loader2, Pause, Play, RefreshCw, Scissors, Sparkles, Upload, X } from "lucide-react";

interface ReelAnalyzePanelProps {
  projectId: string;
  sourceVideo: string | null;
}

interface ReelShot {
  index: number;
  startTime: number;
  endTime: number;
  duration: number;
  transitionIn: string;
  effects?: string[];
  thumbnail?: string | null;
}

interface AnalysisSummary {
  shotCount?: number;
  shots?: ReelShot[];
  cuts?: number;
  dissolves?: number;
  overlays?: number;
  width?: number;
  height?: number;
  duration?: number;
}

const IDLE_STAGE = "Choose a reference reel to see its individual shots.";
const PICK_STAGE = "Click Replace on a clip and choose your own video for it.";

function formatTime(seconds: number) {
  const minutes = Math.floor(seconds / 60);
  const remainder = (seconds % 60).toFixed(1).padStart(4, "0");
  return `${minutes}:${remainder}`;
}

interface ShotClip {
  name?: string;
  previewUrl?: string;
  /** Seconds into the user's video where this shot starts playing */
  trimStart?: number;
}

/**
 * Choose which part of the user's video plays in a shot. The shot length is fixed by
 * the reference reel, so the user slides a window of that length along their video.
 */
function TrimEditor({
  src,
  shotIndex,
  shotDuration,
  initialStart,
  saving,
  onSave,
  onCancel,
}: {
  src: string;
  shotIndex: number;
  shotDuration: number;
  initialStart: number;
  saving: boolean;
  onSave: (start: number) => void;
  onCancel: () => void;
}) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [duration, setDuration] = useState(0);
  const [start, setStart] = useState(initialStart);
  const [playing, setPlaying] = useState(false);
  const maxStart = Math.max(0, duration - shotDuration);
  const canTrim = duration > 0 && maxStart > 0.05;

  const seek = (time: number) => {
    const video = videoRef.current;
    if (!video) return;
    video.pause();
    setPlaying(false);
    video.currentTime = time;
  };

  const changeStart = (value: number) => {
    const next = Math.min(Math.max(0, value), maxStart);
    setStart(next);
    seek(next);
  };

  const togglePlay = () => {
    const video = videoRef.current;
    if (!video) return;
    if (playing) {
      video.pause();
      setPlaying(false);
      return;
    }
    if (video.currentTime < start || video.currentTime >= start + shotDuration - 0.05) video.currentTime = start;
    void video.play().then(() => setPlaying(true)).catch(() => setPlaying(false));
  };

  const endTime = Math.min(start + shotDuration, duration || start + shotDuration);
  const left = duration > 0 ? (start / duration) * 100 : 0;
  const width = duration > 0 ? Math.min(100 - left, (shotDuration / duration) * 100) : 100;

  return (
    <div className="mt-3 rounded-xl border border-coral-400/60 bg-ink-900 p-3">
      <div className="mb-2 flex items-center justify-between">
        <span className="flex items-center gap-1.5 text-xs font-bold">
          <Scissors className="h-3.5 w-3.5 text-coral-500" /> Trim clip {shotIndex}
        </span>
        <span className="font-mono text-[10px] text-paper/60">needs {shotDuration.toFixed(1)}s</span>
      </div>
      <div className="relative mx-auto aspect-[9/16] max-h-56 overflow-hidden rounded-lg bg-black">
        <video
          ref={videoRef}
          src={src}
          className="h-full w-full object-contain"
          muted
          playsInline
          preload="auto"
          onLoadedMetadata={(event) => {
            const total = event.currentTarget.duration;
            if (!Number.isFinite(total)) return;
            setDuration(total);
            const clamped = Math.min(Math.max(0, initialStart), Math.max(0, total - shotDuration));
            setStart(clamped);
            event.currentTarget.currentTime = clamped;
          }}
          onTimeUpdate={(event) => {
            const video = event.currentTarget;
            if (playing && video.currentTime >= start + shotDuration) {
              video.pause();
              video.currentTime = start;
              setPlaying(false);
            }
          }}
          onEnded={() => setPlaying(false)}
        />
        <button
          type="button"
          onClick={togglePlay}
          disabled={duration === 0}
          className="absolute bottom-2 left-1/2 flex -translate-x-1/2 items-center gap-1 rounded-full bg-black/70 px-3 py-1.5 text-[10px] font-bold text-white hover:bg-black disabled:opacity-50"
        >
          {playing ? <Pause className="h-3 w-3" /> : <Play className="h-3 w-3" />}
          {playing ? "Pause" : "Play selection"}
        </button>
      </div>

      {duration === 0 ? (
        <div className="mt-3 flex items-center gap-2 text-[10px] text-paper/60">
          <Loader2 className="h-3 w-3 animate-spin" /> Loading your video...
        </div>
      ) : canTrim ? (
        <>
          <div className="relative mt-3 h-6 overflow-hidden rounded-md bg-ink-700">
            <div
              className="absolute inset-y-0 rounded-md border-2 border-coral-400 bg-coral-400/30"
              style={{ left: `${left}%`, width: `${width}%` }}
            />
          </div>
          <input
            type="range"
            min={0}
            max={maxStart}
            step={0.05}
            value={start}
            onChange={(event) => changeStart(Number(event.target.value))}
            className="mt-1 w-full accent-coral-400"
            aria-label="Start of the part of your video used in this clip"
          />
          <div className="flex items-center justify-between font-mono text-[10px] text-paper/65">
            <button type="button" onClick={() => changeStart(start - 0.1)} className="rounded border border-ink-600 px-1.5 hover:border-coral-400/60">
              -0.1s
            </button>
            <span>
              Uses {formatTime(start)}–{formatTime(endTime)} of {formatTime(duration)}
            </span>
            <button type="button" onClick={() => changeStart(start + 0.1)} className="rounded border border-ink-600 px-1.5 hover:border-coral-400/60">
              +0.1s
            </button>
          </div>
        </>
      ) : (
        <p className="mt-3 text-[10px] leading-4 text-paper/60">
          Your video is {duration.toFixed(1)}s, not longer than this clip ({shotDuration.toFixed(1)}s), so all of it is used
          and it repeats to fill the clip. There is nothing to trim.
        </p>
      )}

      <div className="mt-3 flex gap-2">
        <button
          type="button"
          onClick={onCancel}
          disabled={saving}
          className="flex-1 rounded-lg border border-ink-600 py-2 text-[11px] font-semibold hover:border-coral-400/60 disabled:opacity-50"
        >
          Cancel
        </button>
        <button
          type="button"
          onClick={() => onSave(canTrim ? start : 0)}
          disabled={saving || duration === 0}
          className="flex flex-1 items-center justify-center gap-1 rounded-lg bg-coral-400 py-2 text-[11px] font-bold text-cream hover:bg-coral-300 disabled:opacity-50"
        >
          {saving && <Loader2 className="h-3 w-3 animate-spin" />} Save trim
        </button>
      </div>
    </div>
  );
}

/** Upload one video for one reference shot, reporting upload progress (0-100). */
function uploadShotClip(projectId: string, analysisJobId: string, shot: number, file: File, onProgress: (p: number) => void) {
  return new Promise<void>((resolve, reject) => {
    const form = new FormData();
    form.append("analysisJobId", analysisJobId);
    form.append("shot", String(shot));
    form.append("clip", file);
    const xhr = new XMLHttpRequest();
    xhr.open("POST", `/api/projects/${projectId}/reel-analyze/clip`);
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable) onProgress(Math.round((event.loaded / event.total) * 100));
    };
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) return resolve();
      let message = "Could not upload this video.";
      try {
        message = JSON.parse(xhr.responseText).error || message;
      } catch {
        // keep the default message
      }
      reject(new Error(message));
    };
    xhr.onerror = () => reject(new Error("Upload failed. Check your connection and try again."));
    xhr.send(form);
  });
}

export default function ReelAnalyzePanel({ projectId }: ReelAnalyzePanelProps) {
  const [reference, setReference] = useState<File | null>(null);
  const [analysisJobId, setAnalysisJobId] = useState<string | null>(null);
  const [activeJobId, setActiveJobId] = useState<string | null>(null);
  const [activeJobKind, setActiveJobKind] = useState<"analysis" | "render" | null>(null);
  const [summary, setSummary] = useState<AnalysisSummary | null>(null);
  // Shots that have the user's own clip, and uploads in progress (shot -> percent)
  const [clips, setClips] = useState<Map<number, ShotClip>>(new Map());
  const [uploading, setUploading] = useState<Record<number, number>>({});
  const [trimShot, setTrimShot] = useState<number | null>(null);
  const [savingTrim, setSavingTrim] = useState(false);
  const [progress, setProgress] = useState(0);
  const [stage, setStage] = useState(IDLE_STAGE);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [outputUrl, setOutputUrl] = useState<string | null>(null);
  const [restoring, setRestoring] = useState(true);
  const fileInput = useRef<HTMLInputElement>(null);
  const clipInput = useRef<HTMLInputElement>(null);
  const pickShotRef = useRef<number | null>(null);
  const previewUrlsRef = useRef<Set<string>>(new Set());
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);
  // Set once the user starts something, so a late session restore never overwrites it
  const userActedRef = useRef(false);

  useEffect(() => () => {
    if (pollRef.current) clearInterval(pollRef.current);
    previewUrlsRef.current.forEach((url) => URL.revokeObjectURL(url));
  }, []);

  const releasePreview = (clip?: ShotClip) => {
    if (clip?.previewUrl) {
      URL.revokeObjectURL(clip.previewUrl);
      previewUrlsRef.current.delete(clip.previewUrl);
    }
  };

  const clearClips = () => {
    setClips((current) => {
      current.forEach((clip) => releasePreview(clip));
      return new Map();
    });
    setUploading({});
    setTrimShot(null);
  };

  // Restore the last Reel session (analysis, running job, finished result) after a tab switch or reload
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const response = await fetch(`/api/projects/${projectId}/reel-analyze`);
        if (!response.ok) return;
        const { analysis, render, clips: savedClips, trims: savedTrims, outdated } = await response.json();
        if (cancelled || userActedRef.current) return;
        if (outdated) {
          setNotice("Clip detection has been improved. Choose your reference reel again so it shows only its real clips.");
          return;
        }
        if (!analysis) return;
        if (analysis.status === "PROCESSING") {
          setProgress(analysis.progress || 0);
          setStage(analysis.payload?.stage || "Analyzing reference shots...");
          setActiveJobKind("analysis");
          setActiveJobId(analysis.id);
          return;
        }
        if (analysis.status !== "COMPLETED" || !Array.isArray(analysis.payload?.shots) || analysis.payload.shots.length === 0) {
          return;
        }
        setAnalysisJobId(analysis.id);
        setSummary(analysis.payload);
        setStage(PICK_STAGE);
        if (Array.isArray(savedClips)) {
          setClips(new Map(savedClips.map((shot: number) => [
            Number(shot),
            { trimStart: Number(savedTrims?.[String(shot)]) || 0 },
          ] as [number, ShotClip])));
        }
        if (render) {
          if (render.status === "PROCESSING") {
            setProgress(render.progress || 0);
            setStage(render.payload?.stage || "Replacing the selected reference shots...");
            setActiveJobKind("render");
            setActiveJobId(render.id);
          } else if (render.status === "COMPLETED" && render.outputPath) {
            setOutputUrl(render.outputPath);
            setStage("Your clips have been placed into the reel.");
          }
        }
      } catch {
        // Nothing to restore; the panel starts fresh
      } finally {
        if (!cancelled) setRestoring(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [projectId]);

  useEffect(() => {
    if (!activeJobId || !activeJobKind) return;
    let stopped = false;
    if (pollRef.current) clearInterval(pollRef.current);
    const poll = async () => {
      try {
        const response = await fetch(`/api/jobs/${activeJobId}`);
        if (!response.ok) return;
        const { job } = await response.json();
        if (stopped) return;
        setProgress(job.progress || 0);
        let payload: any = {};
        try {
          payload = typeof job.payload === "string" ? JSON.parse(job.payload || "{}") : {};
        } catch {
          payload = {};
        }
        if (job.status === "COMPLETED") {
          if (pollRef.current) clearInterval(pollRef.current);
          if (activeJobKind === "analysis") {
            if (!Array.isArray(payload.shots) || payload.shots.length === 0) {
              setError("No replaceable shots were found in that reel.");
              setStage(IDLE_STAGE);
            } else {
              setAnalysisJobId(job.id);
              setSummary(payload);
              clearClips();
              setOutputUrl(null);
              setStage(PICK_STAGE);
            }
          } else {
            setOutputUrl(job.outputPath);
            setStage("Your clips have been placed into the reel.");
          }
          setActiveJobId(null);
          setActiveJobKind(null);
        } else if (job.status === "FAILED" || job.status === "CANCELLED") {
          if (pollRef.current) clearInterval(pollRef.current);
          setError(job.error || "Reel processing failed.");
          setStage(activeJobKind === "analysis" ? IDLE_STAGE : PICK_STAGE);
          setActiveJobId(null);
          setActiveJobKind(null);
        } else if (payload.stage) {
          setStage(payload.stage);
        }
      } catch {
        // Keep polling through brief local-server or network hiccups.
      }
    };
    void poll();
    pollRef.current = setInterval(poll, 1100);
    return () => {
      stopped = true;
      if (pollRef.current) clearInterval(pollRef.current);
    };
  }, [activeJobId, activeJobKind]);

  const busy = Boolean(activeJobId);
  const uploadingCount = Object.keys(uploading).length;
  const shots = summary?.shots || [];

  const reset = () => {
    userActedRef.current = true;
    setReference(null);
    setAnalysisJobId(null);
    setActiveJobId(null);
    setActiveJobKind(null);
    setSummary(null);
    clearClips();
    setProgress(0);
    setError(null);
    setOutputUrl(null);
    setStage(IDLE_STAGE);
    if (pollRef.current) clearInterval(pollRef.current);
    if (fileInput.current) fileInput.current.value = "";
  };

  const analyzeReference = async () => {
    if (!reference || busy) return;
    userActedRef.current = true;
    setNotice(null);
    setError(null);
    setSummary(null);
    clearClips();
    setOutputUrl(null);
    setProgress(1);
    setStage("Uploading reference reel...");
    const form = new FormData();
    form.append("reference", reference);
    try {
      const response = await fetch(`/api/projects/${projectId}/reel-analyze`, { method: "POST", body: form });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || "Could not analyze the reference reel.");
      setActiveJobKind("analysis");
      setActiveJobId(data.jobId);
    } catch (err: any) {
      setError(err.message || "Could not analyze the reference reel.");
      setStage(IDLE_STAGE);
    }
  };

  const pickClip = (shot: number) => {
    if (busy || uploading[shot] !== undefined) return;
    pickShotRef.current = shot;
    if (clipInput.current) {
      clipInput.current.value = "";
      clipInput.current.click();
    }
  };

  const addClip = async (shot: number, file: File) => {
    if (!analysisJobId) return;
    userActedRef.current = true;
    setError(null);
    setOutputUrl(null);
    setUploading((current) => ({ ...current, [shot]: 0 }));
    try {
      await uploadShotClip(projectId, analysisJobId, shot, file, (percent) =>
        setUploading((current) => (current[shot] === undefined ? current : { ...current, [shot]: percent })),
      );
      const previewUrl = URL.createObjectURL(file);
      previewUrlsRef.current.add(previewUrl);
      setClips((current) => {
        const next = new Map(current);
        releasePreview(next.get(shot));
        next.set(shot, { name: file.name, previewUrl, trimStart: 0 });
        return next;
      });
      // Open Trim right away so the user can pick the part of the video to use
      setTrimShot(shot);
    } catch (err: any) {
      setError(`Clip ${shot}: ${err.message || "Could not upload this video."}`);
    } finally {
      setUploading((current) => {
        const next = { ...current };
        delete next[shot];
        return next;
      });
    }
  };

  const removeClip = async (shot: number) => {
    if (!analysisJobId || busy) return;
    userActedRef.current = true;
    setError(null);
    setOutputUrl(null);
    try {
      const response = await fetch(
        `/api/projects/${projectId}/reel-analyze/clip?analysisJobId=${encodeURIComponent(analysisJobId)}&shot=${shot}`,
        { method: "DELETE" },
      );
      if (!response.ok) {
        const data = await response.json().catch(() => ({}));
        throw new Error(data.error || "Could not remove this clip.");
      }
      setClips((current) => {
        const next = new Map(current);
        releasePreview(next.get(shot));
        next.delete(shot);
        return next;
      });
      setTrimShot((current) => (current === shot ? null : current));
    } catch (err: any) {
      setError(`Clip ${shot}: ${err.message || "Could not remove this clip."}`);
    }
  };

  const clipSrc = (shot: number, clip: ShotClip) =>
    clip.previewUrl ||
    `/api/projects/${projectId}/reel-analyze/clip?analysisJobId=${encodeURIComponent(analysisJobId || "")}&shot=${shot}`;

  const saveTrim = async (shot: number, start: number) => {
    if (!analysisJobId) return;
    userActedRef.current = true;
    setSavingTrim(true);
    setError(null);
    try {
      const response = await fetch(`/api/projects/${projectId}/reel-analyze/clip`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ analysisJobId, shot, start }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || "Could not save the trim.");
      setClips((current) => {
        const next = new Map(current);
        const clip = next.get(shot);
        if (clip) next.set(shot, { ...clip, trimStart: start });
        return next;
      });
      setOutputUrl(null);
      setTrimShot(null);
    } catch (err: any) {
      setError(`Clip ${shot}: ${err.message || "Could not save the trim."}`);
    } finally {
      setSavingTrim(false);
    }
  };

  const createVideo = async () => {
    if (!analysisJobId || clips.size === 0 || busy || uploadingCount > 0 || trimShot !== null) return;
    userActedRef.current = true;
    setError(null);
    setOutputUrl(null);
    setProgress(1);
    setStage("Placing your clips into the reel...");
    try {
      const response = await fetch(`/api/projects/${projectId}/reel-analyze/render`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ analysisJobId, selectedShots: [...clips.keys()].sort((a, b) => a - b) }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || "Could not create the video.");
      setActiveJobKind("render");
      setActiveJobId(data.jobId);
    } catch (err: any) {
      setError(err.message || "Could not create the video.");
      setStage(PICK_STAGE);
    }
  };

  return (
    <div className="flex h-full min-h-0 flex-col overflow-y-auto bg-ink-800 p-4 text-paper">
      <div className="mb-3 flex items-center gap-2">
        <Film className="h-4 w-4 text-coral-500" />
        <h2 className="text-sm font-bold">Reel Analyze</h2>
      </div>
      <p className="mb-4 text-xs leading-5 text-paper/70">
        Upload an edited reel, then click Replace on any clip and choose your own video from your computer. Clips you
        don&apos;t replace stay from the original reel. Timing, music, zoom/pan/shake/rotate motion, flashes, fades and
        dissolves are copied onto your videos.
      </p>

      {restoring && !busy && !summary && (
        <div className="mb-3 flex items-center gap-2 text-xs text-paper/60">
          <Loader2 className="h-3.5 w-3.5 animate-spin" /> Loading last Reel session...
        </div>
      )}

      {notice && !analysisJobId && !busy && (
        <div className="mb-3 rounded-xl border border-amber-500/40 bg-amber-100 p-3 text-xs leading-5 text-amber-800">{notice}</div>
      )}

      {!analysisJobId && !(busy && activeJobKind === "analysis") && (
        <>
          <input
            ref={fileInput}
            type="file"
            accept="video/mp4,video/quicktime,video/webm,video/x-matroska"
            className="hidden"
            onChange={(event) => {
              const file = event.target.files?.[0] || null;
              reset();
              setReference(file);
            }}
          />
          <button
            type="button"
            onClick={() => fileInput.current?.click()}
            disabled={busy}
            className="flex min-h-20 flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-ink-500 bg-ink-900 px-3 text-center hover:border-coral-400/60 disabled:opacity-50"
          >
            <Upload className="h-4 w-4 text-coral-500" />
            <span className="break-all text-xs font-semibold">{reference ? reference.name : "Choose reference reel"}</span>
            {!reference && <span className="text-[10px] text-paper/55">MP4, MOV, WebM or MKV</span>}
          </button>
          <button
            type="button"
            onClick={analyzeReference}
            disabled={!reference || busy}
            className="mt-3 flex w-full items-center justify-center gap-2 rounded-xl bg-coral-400 py-2.5 text-xs font-bold text-cream shadow-glow hover:bg-coral-300 disabled:cursor-not-allowed disabled:opacity-40"
          >
            <Sparkles className="h-4 w-4" />
            Analyze reference shots
          </button>
        </>
      )}

      {busy && (
        <div className="mt-4 rounded-xl border border-ink-600 bg-ink-900 p-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2">
              <Loader2 className="h-4 w-4 shrink-0 animate-spin text-coral-500" />
              <span className="truncate text-xs font-semibold">{stage}</span>
            </div>
            <span className="text-[11px] font-mono text-coral-500">{progress}%</span>
          </div>
          <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-ink-600">
            <div className="h-full bg-coral-400 transition-all" style={{ width: `${progress}%` }} />
          </div>
        </div>
      )}

      {error && (
        <div className="mt-4 rounded-xl border border-red-500/30 bg-red-500/10 p-3 text-xs text-red-700">
          <div className="flex items-start gap-2"><AlertCircle className="mt-0.5 h-4 w-4 shrink-0" /><span>{error}</span></div>
        </div>
      )}

      {analysisJobId && summary && (
        <div className="mt-4">
          <div className="mb-2 flex items-center justify-between">
            <span className="text-xs font-bold">Reference clips ({summary.shotCount || shots.length})</span>
            <button type="button" onClick={reset} disabled={busy} className="text-[10px] font-semibold text-paper/55 hover:text-paper disabled:opacity-40">
              Choose another reel
            </button>
          </div>
          <p className="mb-2 text-[10px] leading-4 text-paper/55">
            Click <span className="font-bold text-paper/80">Replace</span> on a clip to put your own video in it.
          </p>
          <input
            ref={clipInput}
            type="file"
            accept="video/mp4,video/quicktime,video/webm,video/x-matroska"
            className="hidden"
            onChange={(event) => {
              const file = event.target.files?.[0];
              const shot = pickShotRef.current;
              pickShotRef.current = null;
              if (file && shot !== null) void addClip(shot, file);
            }}
          />
          <div className="grid grid-cols-2 gap-2">
            {shots.map((shot) => {
              const clip = clips.get(shot.index);
              const uploadPercent = uploading[shot.index];
              const isUploading = uploadPercent !== undefined;
              const effects = [
                ...(shot.transitionIn === "dissolve" ? ["Dissolve"] : []),
                ...(Array.isArray(shot.effects) ? shot.effects : []),
              ];
              return (
                <div
                  key={shot.index}
                  className={`rounded-xl border p-2 ${clip ? "border-coral-400 bg-coral-500/10" : "border-ink-600 bg-ink-900"}`}
                >
                  <div className="relative mb-1 aspect-[9/16] max-h-40 w-full overflow-hidden rounded-md bg-black">
                    {clip ? (
                      <video
                        key={`${clipSrc(shot.index, clip)}#${clip.trimStart || 0}`}
                        src={`${clipSrc(shot.index, clip)}#t=${(clip.trimStart || 0).toFixed(2)}`}
                        className="h-full w-full object-cover"
                        muted
                        playsInline
                        preload="metadata"
                      />
                    ) : shot.thumbnail ? (
                      <img src={shot.thumbnail} alt={`Clip ${shot.index}`} className="h-full w-full object-cover" />
                    ) : (
                      <div className="h-full w-full bg-ink-700" />
                    )}
                    <span className="absolute left-1 top-1 rounded bg-black/70 px-1.5 py-0.5 font-mono text-[9px] font-bold text-white">
                      {shot.duration.toFixed(1)}s
                    </span>
                    {clip && (
                      <span className="absolute bottom-1 left-1 rounded bg-coral-400 px-1.5 py-0.5 text-[8px] font-bold text-cream">
                        YOUR CLIP
                      </span>
                    )}
                    {clip && !busy && !isUploading && (
                      <button
                        type="button"
                        onClick={() => void removeClip(shot.index)}
                        title="Use the original clip again"
                        className="absolute right-1 top-1 rounded-full bg-black/70 p-1 text-white hover:bg-black"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    )}
                    {isUploading && (
                      <div className="absolute inset-0 flex flex-col items-center justify-center gap-1 bg-black/60 text-white">
                        <Loader2 className="h-4 w-4 animate-spin" />
                        <span className="font-mono text-[10px]">{uploadPercent}%</span>
                      </div>
                    )}
                  </div>
                  <span className="block truncate text-[11px] font-bold">Clip {shot.index}</span>
                  <span className="mt-0.5 block whitespace-nowrap font-mono text-[9px] text-paper/65">
                    {formatTime(shot.startTime)}–{formatTime(shot.endTime)}
                  </span>
                  {clip?.name && <span className="mt-0.5 block truncate text-[9px] text-paper/55" title={clip.name}>{clip.name}</span>}
                  {clip && (clip.trimStart || 0) > 0 && (
                    <span className="mt-0.5 block font-mono text-[9px] text-coral-500">from {formatTime(clip.trimStart || 0)}</span>
                  )}
                  <div className="mt-1 flex min-h-[14px] flex-wrap gap-0.5">
                    {effects.length === 0 ? (
                      <span className="text-[9px] text-paper/45">{shot.transitionIn === "start" ? "Start" : "Cut"}</span>
                    ) : (
                      effects.map((effect) => (
                        <span key={effect} className="rounded bg-ink-700 px-1 py-px text-[8px] font-semibold text-paper/75">
                          {effect}
                        </span>
                      ))
                    )}
                  </div>
                  <div className="mt-1.5 flex gap-1">
                    <button
                      type="button"
                      onClick={() => pickClip(shot.index)}
                      disabled={busy || isUploading}
                      className={`flex flex-1 items-center justify-center gap-1 rounded-md py-1.5 text-[10px] font-bold disabled:cursor-not-allowed disabled:opacity-50 ${
                        clip ? "border border-coral-400/60 text-coral-500 hover:bg-coral-500/10" : "bg-coral-400 text-cream hover:bg-coral-300"
                      }`}
                    >
                      {clip ? <RefreshCw className="h-3 w-3" /> : <Upload className="h-3 w-3" />}
                      {isUploading ? "Uploading..." : clip ? "Change" : "Replace"}
                    </button>
                    {clip && !isUploading && (
                      <button
                        type="button"
                        onClick={() => setTrimShot(trimShot === shot.index ? null : shot.index)}
                        disabled={busy}
                        className={`flex flex-1 items-center justify-center gap-1 rounded-md py-1.5 text-[10px] font-bold disabled:cursor-not-allowed disabled:opacity-50 ${
                          trimShot === shot.index ? "bg-coral-400 text-cream" : "border border-coral-400/60 text-coral-500 hover:bg-coral-500/10"
                        }`}
                      >
                        <Scissors className="h-3 w-3" /> Trim
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          {trimShot !== null && clips.get(trimShot) && (() => {
            const shot = shots.find((s) => s.index === trimShot);
            const clip = clips.get(trimShot)!;
            if (!shot) return null;
            return (
              <TrimEditor
                key={`${trimShot}-${clipSrc(trimShot, clip)}`}
                src={clipSrc(trimShot, clip)}
                shotIndex={trimShot}
                shotDuration={Number(shot.duration) || 0.1}
                initialStart={clip.trimStart || 0}
                saving={savingTrim}
                onSave={(start) => void saveTrim(trimShot, start)}
                onCancel={() => setTrimShot(null)}
              />
            );
          })()}

          <p className="mt-2 text-[10px] leading-4 text-paper/55">
            {clips.size === 0
              ? "No clip replaced yet."
              : `${clips.size} of ${shots.length} clip${shots.length === 1 ? "" : "s"} replaced. Use Trim to choose which part of your video plays; if it is shorter than the clip, it repeats.`}
          </p>

          <button
            type="button"
            onClick={createVideo}
            disabled={clips.size === 0 || busy || uploadingCount > 0 || trimShot !== null}
            className="mt-3 flex w-full items-center justify-center gap-2 rounded-xl bg-coral-400 py-2.5 text-xs font-bold text-cream shadow-glow hover:bg-coral-300 disabled:cursor-not-allowed disabled:opacity-40"
          >
            {busy && activeJobKind === "render" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Film className="h-4 w-4" />}
            {busy && activeJobKind === "render"
              ? "Creating video..."
              : uploadingCount > 0
                ? "Waiting for uploads..."
                : trimShot !== null
                  ? "Save or cancel the trim first"
                  : "Create video"}
          </button>

          {outputUrl && (
            <div className="mt-4 border-t border-ink-600 pt-3">
              <div className="mb-2 flex items-center gap-2 text-xs font-semibold text-emerald-700">
                <CheckCircle2 className="h-4 w-4" /> Your edited reel is ready
              </div>
              <video
                key={outputUrl}
                className="max-h-[30vh] w-full rounded-xl bg-black object-contain"
                style={{ aspectRatio: `${summary.width || 9} / ${summary.height || 16}` }}
                src={outputUrl}
                controls
                playsInline
              />
              <a href={outputUrl} download className="mt-2 flex w-full items-center justify-center gap-2 rounded-xl border border-ink-500 bg-ink-900 py-2.5 text-xs font-semibold text-paper hover:border-coral-400/60">
                <Download className="h-4 w-4" /> Download edited reel
              </a>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
