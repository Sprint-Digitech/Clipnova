/**
 * Video edits (Video panel): framing, crop, trim, speed, opacity, colour key,
 * logo removal and clip audio. worker/render.py implements the same geometry
 * and timing for the FFmpeg export; keep both in sync so the export matches
 * the preview.
 *
 * Geometry model
 *   canvas  = the project frame (videoWidth x videoHeight), captions live here
 *   content = source frame -> rotate -> flip -> crop, then placed in the canvas
 *             with "fit" (contain, black bars) or "fill" (cover, edges cut off)
 *
 * Time model
 *   Captions stay on the source timeline. The export plays source
 *   [trimStart (+ snappy offset), trimEnd] at `speed`, so
 *   exportTime = (sourceTime - effectiveStart) / speed.
 */
import { SNAPPY_START_OFFSET } from "@/lib/captionLayout";

export interface NormRect {
  x: number; // 0..1
  y: number;
  w: number;
  h: number;
}

export interface VideoEditConfig {
  fit: "fit" | "fill";
  rotation: 0 | 90 | 180 | 270;
  flipH: boolean;
  flipV: boolean;
  /** Crop in the rotated/flipped frame, normalized. null = full frame. */
  crop: NormRect | null;
  cropAspect: string; // UI preset id ("free", "original", "9:16", ...)
  trimStart: number; // seconds (source)
  trimEnd: number | null; // seconds (source), null = end of video
  speed: number; // 0.25 .. 4
  opacity: number; // 0..100
  removeColor: {
    enabled: boolean;
    color: string; // #RRGGBB
    similarity: number; // 1..100
    smoothness: number; // 0..100
  };
  /** Blurs/fills a region of the canvas (normalized canvas coords). */
  logo: NormRect & { enabled: boolean };
  vocalRemover: boolean;
  noiseReduction: boolean;
  noiseStrength: "low" | "medium" | "high";
  volume: number; // 0..2 (clip audio)
  fadeIn: number; // seconds
  fadeOut: number; // seconds
}

export const MIN_SPEED = 0.25;
export const MAX_SPEED = 4;
export const MIN_CLIP_DURATION = 0.5;
export const MAX_FADE = 10;

export const defaultVideoEdit: VideoEditConfig = {
  fit: "fit",
  rotation: 0,
  flipH: false,
  flipV: false,
  crop: null,
  cropAspect: "free",
  trimStart: 0,
  trimEnd: null,
  speed: 1,
  opacity: 100,
  removeColor: { enabled: false, color: "#00FF00", similarity: 30, smoothness: 10 },
  logo: { enabled: false, x: 0.68, y: 0.04, w: 0.28, h: 0.08 },
  vocalRemover: false,
  noiseReduction: false,
  noiseStrength: "medium",
  volume: 1,
  fadeIn: 0,
  fadeOut: 0,
};

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const finite = (v: unknown, fallback: number) => (typeof v === "number" && Number.isFinite(v) ? v : fallback);

export function clampRect(r: NormRect, minSize = 0.02): NormRect {
  const w = clamp(finite(r.w, 1), minSize, 1);
  const h = clamp(finite(r.h, 1), minSize, 1);
  return {
    w,
    h,
    x: clamp(finite(r.x, 0), 0, 1 - w),
    y: clamp(finite(r.y, 0), 0, 1 - h),
  };
}

/** Merge a stored (possibly partial or old) config with defaults and sanitize it. */
export function normalizeVideoEdit(raw: any): VideoEditConfig {
  const v = raw && typeof raw === "object" ? raw : {};
  const rotation = [0, 90, 180, 270].includes(v.rotation) ? v.rotation : 0;
  const crop = v.crop && typeof v.crop === "object" ? clampRect(v.crop) : null;
  const isFullCrop = crop && crop.x <= 0.0001 && crop.y <= 0.0001 && crop.w >= 0.9999 && crop.h >= 0.9999;
  const rc = { ...defaultVideoEdit.removeColor, ...(v.removeColor || {}) };
  const logo = { ...defaultVideoEdit.logo, ...(v.logo || {}) };
  const logoRect = clampRect(logo, 0.01);
  const trimStart = Math.max(0, finite(v.trimStart, 0));
  const trimEnd = v.trimEnd == null ? null : Math.max(0, finite(v.trimEnd, 0)) || null;
  return {
    fit: v.fit === "fill" ? "fill" : "fit",
    rotation,
    flipH: Boolean(v.flipH),
    flipV: Boolean(v.flipV),
    crop: isFullCrop ? null : crop,
    cropAspect: typeof v.cropAspect === "string" ? v.cropAspect : "free",
    trimStart,
    trimEnd: trimEnd !== null && trimEnd > trimStart ? trimEnd : null,
    speed: clamp(finite(v.speed, 1), MIN_SPEED, MAX_SPEED),
    opacity: clamp(finite(v.opacity, 100), 0, 100),
    removeColor: {
      enabled: Boolean(rc.enabled),
      color: /^#[0-9a-fA-F]{6}$/.test(rc.color) ? rc.color.toUpperCase() : "#00FF00",
      similarity: clamp(finite(rc.similarity, 30), 1, 100),
      smoothness: clamp(finite(rc.smoothness, 10), 0, 100),
    },
    logo: { enabled: Boolean(logo.enabled), ...logoRect },
    vocalRemover: Boolean(v.vocalRemover),
    noiseReduction: Boolean(v.noiseReduction),
    noiseStrength: ["low", "medium", "high"].includes(v.noiseStrength) ? v.noiseStrength : "medium",
    volume: clamp(finite(v.volume, 1), 0, 2),
    fadeIn: clamp(finite(v.fadeIn, 0), 0, MAX_FADE),
    fadeOut: clamp(finite(v.fadeOut, 0), 0, MAX_FADE),
  };
}

// ---------------------------------------------------------------------------
// Time
// ---------------------------------------------------------------------------

export interface ClipTiming {
  /** Source range that plays in the editor (trim handles). */
  trimStart: number;
  trimEnd: number;
  /** Source time that becomes export time 0 (trimStart + snappy offset). */
  effectiveStart: number;
  speed: number;
  /** Length of the exported video in seconds. */
  exportDuration: number;
}

export function clipTiming(edit: VideoEditConfig, duration: number, snappyStart: boolean): ClipTiming {
  const total = Math.max(0, duration || 0);
  let trimEnd = edit.trimEnd == null ? total : Math.min(edit.trimEnd, total || edit.trimEnd);
  let trimStart = Math.min(edit.trimStart, Math.max(0, trimEnd - MIN_CLIP_DURATION));
  if (trimEnd <= trimStart) {
    trimStart = 0;
    trimEnd = total;
  }
  const offset = snappyStart ? SNAPPY_START_OFFSET : 0;
  const effectiveStart = Math.min(trimStart + offset, Math.max(trimStart, trimEnd - 0.1));
  const speed = edit.speed || 1;
  return {
    trimStart,
    trimEnd,
    effectiveStart,
    speed,
    exportDuration: Math.max(0, (trimEnd - effectiveStart) / speed),
  };
}

export function toExportTime(sourceTime: number, timing: ClipTiming): number {
  return (sourceTime - timing.effectiveStart) / timing.speed;
}

/** Clip-audio gain (volume x fades) at an export time; mirrors the export's afade filters. */
export function clipGainAt(edit: VideoEditConfig, exportTime: number, exportDuration: number): number {
  let g = edit.volume;
  if (edit.fadeIn > 0 && exportTime < edit.fadeIn) g *= clamp(exportTime / edit.fadeIn, 0, 1);
  if (edit.fadeOut > 0) {
    const fadeStart = Math.max(0, exportDuration - edit.fadeOut);
    if (exportTime > fadeStart) g *= clamp((exportDuration - exportTime) / edit.fadeOut, 0, 1);
  }
  return g;
}

/** Key identifying which processed audio (vocal remover / noise reduction) the settings need. */
export function audioFxKey(edit: VideoEditConfig): string | null {
  if (!edit.vocalRemover && !edit.noiseReduction) return null;
  return `v${edit.vocalRemover ? 1 : 0}-n${edit.noiseReduction ? edit.noiseStrength : 0}`;
}

// ---------------------------------------------------------------------------
// Geometry
// ---------------------------------------------------------------------------

export interface ContentLayout {
  /** Oriented (rotated) source size in source px. */
  orientedW: number;
  orientedH: number;
  /** Crop rect in oriented source px. */
  crop: { x: number; y: number; w: number; h: number };
  /** Source px -> canvas px scale. */
  scale: number;
  /** Content (cropped area) rect on the canvas, in canvas px; may exceed the canvas for "fill". */
  x: number;
  y: number;
  w: number;
  h: number;
}

export function orientedSize(srcW: number, srcH: number, rotation: number) {
  return rotation === 90 || rotation === 270 ? { w: srcH, h: srcW } : { w: srcW, h: srcH };
}

/**
 * Where the (rotated, flipped, cropped) content lands on a canvas of canvasW x canvasH.
 * srcW/srcH are the displayed source dimensions (the same as the project frame).
 */
export function contentLayout(
  edit: Pick<VideoEditConfig, "rotation" | "crop" | "fit">,
  srcW: number,
  srcH: number,
  canvasW: number,
  canvasH: number,
  ignoreCrop = false
): ContentLayout {
  const o = orientedSize(srcW, srcH, edit.rotation);
  const c = !ignoreCrop && edit.crop ? edit.crop : { x: 0, y: 0, w: 1, h: 1 };
  const crop = { x: c.x * o.w, y: c.y * o.h, w: Math.max(1, c.w * o.w), h: Math.max(1, c.h * o.h) };
  const sx = canvasW / crop.w;
  const sy = canvasH / crop.h;
  const scale = edit.fit === "fill" && !ignoreCrop ? Math.max(sx, sy) : Math.min(sx, sy);
  const w = crop.w * scale;
  const h = crop.h * scale;
  return {
    orientedW: o.w,
    orientedH: o.h,
    crop,
    scale,
    x: (canvasW - w) / 2,
    y: (canvasH - h) / 2,
    w,
    h,
  };
}

export const CROP_ASPECTS: { id: string; label: string; ratio: number | null }[] = [
  { id: "free", label: "Free", ratio: null },
  { id: "original", label: "Original", ratio: -1 },
  { id: "9:16", label: "9:16", ratio: 9 / 16 },
  { id: "1:1", label: "1:1", ratio: 1 },
  { id: "4:5", label: "4:5", ratio: 4 / 5 },
  { id: "16:9", label: "16:9", ratio: 16 / 9 },
];

/** Largest centered crop (normalized, oriented frame) with the given pixel aspect ratio. */
export function cropForAspect(ratio: number, orientedW: number, orientedH: number): NormRect {
  const frameRatio = orientedW / orientedH;
  if (ratio > frameRatio) {
    const h = frameRatio / ratio;
    return { x: 0, y: (1 - h) / 2, w: 1, h };
  }
  const w = ratio / frameRatio;
  return { x: (1 - w) / 2, y: 0, w, h: 1 };
}

export function hexToRgb(hex: string): [number, number, number] {
  const clean = (hex || "#000000").replace("#", "");
  return [
    parseInt(clean.substring(0, 2), 16) || 0,
    parseInt(clean.substring(2, 4), 16) || 0,
    parseInt(clean.substring(4, 6), 16) || 0,
  ];
}

export function isVideoEdited(edit: VideoEditConfig): boolean {
  return JSON.stringify(normalizeVideoEdit(edit)) !== JSON.stringify(normalizeVideoEdit(defaultVideoEdit));
}
