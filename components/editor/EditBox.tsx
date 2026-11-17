"use client";

import { useRef } from "react";
import { NormRect } from "@/lib/videoEdit";

interface Props {
  /** Area the rect is normalized to, in px relative to the positioned parent. */
  bounds: { x: number; y: number; w: number; h: number };
  rect: NormRect;
  /** Fixed pixel aspect ratio (width / height) or null for free resize. */
  aspect: number | null;
  onChange: (rect: NormRect) => void;
  onCommit?: () => void;
  /** Darken everything outside the box (crop tool). */
  dimOutside?: boolean;
  label?: string;
  minSize?: number;
}

type Mode = "move" | "nw" | "ne" | "sw" | "se";

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** Draggable / resizable rectangle used by the crop and remove-logo tools. */
export default function EditBox({ bounds, rect, aspect, onChange, onCommit, dimOutside, label, minSize = 0.05 }: Props) {
  const dragRef = useRef<{ mode: Mode; startX: number; startY: number; start: NormRect } | null>(null);

  const begin = (mode: Mode) => (e: React.PointerEvent) => {
    e.preventDefault();
    e.stopPropagation();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    dragRef.current = { mode, startX: e.clientX, startY: e.clientY, start: { ...rect } };
  };

  const move = (e: React.PointerEvent) => {
    const drag = dragRef.current;
    if (!drag || bounds.w <= 0 || bounds.h <= 0) return;
    e.preventDefault();
    const dx = (e.clientX - drag.startX) / bounds.w;
    const dy = (e.clientY - drag.startY) / bounds.h;
    const s = drag.start;

    if (drag.mode === "move") {
      onChange({ ...s, x: clamp(s.x + dx, 0, 1 - s.w), y: clamp(s.y + dy, 0, 1 - s.h) });
      return;
    }

    const right = drag.mode === "ne" || drag.mode === "se";
    const bottom = drag.mode === "sw" || drag.mode === "se";
    // Opposite corner stays fixed
    const ax = right ? s.x : s.x + s.w;
    const ay = bottom ? s.y : s.y + s.h;
    const px = (right ? s.x + s.w : s.x) + dx;
    const py = (bottom ? s.y + s.h : s.y) + dy;
    const maxW = right ? 1 - ax : ax;
    const maxH = bottom ? 1 - ay : ay;

    let w = clamp(right ? px - ax : ax - px, minSize, maxW);
    let h = clamp(bottom ? py - ay : ay - py, minSize, maxH);

    if (aspect) {
      // Work in pixels so the ratio is the real on-screen (= output) ratio
      let wpx = w * bounds.w;
      let hpx = h * bounds.h;
      if (wpx / hpx > aspect) wpx = hpx * aspect;
      else hpx = wpx / aspect;
      const fit = Math.min(1, (maxW * bounds.w) / wpx, (maxH * bounds.h) / hpx);
      w = (wpx * fit) / bounds.w;
      h = (hpx * fit) / bounds.h;
    }

    onChange({ x: right ? ax : ax - w, y: bottom ? ay : ay - h, w, h });
  };

  const end = (e: React.PointerEvent) => {
    if (!dragRef.current) return;
    dragRef.current = null;
    try {
      (e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId);
    } catch {
      // already released
    }
    onCommit?.();
  };

  const left = bounds.x + rect.x * bounds.w;
  const top = bounds.y + rect.y * bounds.h;
  const width = rect.w * bounds.w;
  const height = rect.h * bounds.h;

  const handle = (mode: Mode, pos: string, cursor: string) => (
    <div
      onPointerDown={begin(mode)}
      onPointerMove={move}
      onPointerUp={end}
      onPointerCancel={end}
      className={`absolute h-3.5 w-3.5 rounded-sm border-2 border-white bg-coral-400 shadow ${pos}`}
      style={{ cursor, touchAction: "none" }}
    />
  );

  return (
    <div
      className="absolute z-30"
      style={{
        left,
        top,
        width,
        height,
        boxShadow: dimOutside ? "0 0 0 9999px rgba(0,0,0,0.6)" : undefined,
        outline: "2px solid rgba(255,255,255,0.95)",
        touchAction: "none",
      }}
    >
      <div
        onPointerDown={begin("move")}
        onPointerMove={move}
        onPointerUp={end}
        onPointerCancel={end}
        className="absolute inset-0 cursor-move"
        style={{ touchAction: "none" }}
      >
        {dimOutside && (
          <>
            <div className="pointer-events-none absolute inset-y-0 left-1/3 w-px bg-white/40" />
            <div className="pointer-events-none absolute inset-y-0 left-2/3 w-px bg-white/40" />
            <div className="pointer-events-none absolute inset-x-0 top-1/3 h-px bg-white/40" />
            <div className="pointer-events-none absolute inset-x-0 top-2/3 h-px bg-white/40" />
          </>
        )}
        {label && (
          <span className="pointer-events-none absolute left-1 top-1 rounded bg-black/70 px-1.5 py-0.5 text-[10px] font-semibold text-white">
            {label}
          </span>
        )}
      </div>
      {handle("nw", "-left-2 -top-2", "nwse-resize")}
      {handle("ne", "-right-2 -top-2", "nesw-resize")}
      {handle("sw", "-left-2 -bottom-2", "nesw-resize")}
      {handle("se", "-right-2 -bottom-2", "nwse-resize")}
    </div>
  );
}
