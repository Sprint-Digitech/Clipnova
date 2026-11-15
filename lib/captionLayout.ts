/**
 * Caption layout constants shared by the editor preview. worker/render.py holds
 * the same values for the FFmpeg/libass export; keep the two in sync so the
 * exported video matches the preview.
 */

/** Style sizes (font size, outline, spacing) are authored for a 1080px short side. */
export const REFERENCE_SHORT_SIDE = 1080;
/** Left/right wrap margin as % of frame width (captions wrap inside the remaining 92%). */
export const CAPTION_MARGIN_PCT = 4;
export const SHADOW_OFFSET = 3;
export const SHADOW_ALPHA = 0.6;
export const BOX_PADDING = 12;

export const HOOK_DURATION = 2.0;
export const HOOK_FONT = "Outfit";
export const HOOK_FONT_SIZE = 80;
export const HOOK_PADDING = 28;
export const HOOK_COLORS: Record<string, { box: string; text: string }> = {
  knockout: { box: "#FACC15", text: "#0F172A" },
  prompt: { box: "#FACC15", text: "#0F172A" },
  flicker: { box: "#FACC15", text: "#0F172A" },
  press: { box: "#F43F5E", text: "#FFFFFF" },
};
export const HOOK_PROMPT_CHAR_SEC = 0.05;
export const HOOK_FLICKER_STEPS_MS = [80, 160, 240, 320];

/** Seconds trimmed from the start of the export when "Snappy start" is on. */
export const SNAPPY_START_OFFSET = 0.3;

/**
 * Bundled caption fonts (fonts/*.ttf). The preview must use the same weight as
 * the bundled file: single-weight display fonts render at 400, the rest at 700.
 */
export const CAPTION_FONT_WEIGHTS: Record<string, number> = {
  Anton: 400,
  "Bebas Neue": 400,
  Inter: 700,
  Montserrat: 700,
  Outfit: 700,
  "Permanent Marker": 400,
  Poppins: 700,
  Kanit: 700,
  Hind: 700,
  "Archivo Black": 400,
  Bangers: 400,
  "Luckiest Guy": 400,
  Bungee: 400,
  Righteous: 400,
  "Black Ops One": 400,
  "Titan One": 400,
  "Alfa Slab One": 400,
  Pacifico: 400,
  Lobster: 400,
  "Press Start 2P": 400,
};

export function captionFontWeight(family: string): number {
  return CAPTION_FONT_WEIGHTS[family] ?? 700;
}

/** Style px -> source video px. */
export function styleUnit(videoWidth: number, videoHeight: number): number {
  return Math.min(videoWidth, videoHeight) / REFERENCE_SHORT_SIDE;
}

export function applyTextCase(text: string, textCase: string, isFirst: boolean): string {
  switch (textCase) {
    case "uppercase":
      return text.toUpperCase();
    case "lowercase":
      return text.toLowerCase();
    case "title":
      return text.charAt(0).toUpperCase() + text.slice(1).toLowerCase();
    case "sentence":
      return isFirst ? text.charAt(0).toUpperCase() + text.slice(1).toLowerCase() : text.toLowerCase();
    default:
      return text;
  }
}

/** Visual state of the hook opener at hook-local time t (seconds since it appeared). */
export function hookAnimationState(style: string, t: number, text: string) {
  const ms = t * 1000;
  let scale = 1;
  let opacity = 1;
  let visibleChars = text.length;

  if (style === "knockout") {
    scale = 0.6 + 0.4 * Math.min(1, ms / 180);
  } else if (style === "press") {
    scale = 1.2 - 0.2 * Math.min(1, ms / 150);
  } else if (style === "flicker") {
    const toggles = HOOK_FLICKER_STEPS_MS.filter((step) => ms >= step).length;
    opacity = toggles % 2 === 0 ? 1 : 0;
  } else if (style === "prompt") {
    visibleChars = Math.min(text.length, Math.floor(t / HOOK_PROMPT_CHAR_SEC) + 1);
  }

  return { scale, opacity, visibleChars };
}
