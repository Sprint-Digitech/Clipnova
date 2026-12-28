import type { CaptionSegment, Word } from "@/stores/useEditorStore";

/**
 * Text of a caption for editing on the video: its shown words, with a new line where a word
 * has a line break after it.
 */
export function captionEditText(seg: CaptionSegment): string {
  const shown = seg.words.filter((w) => w.enabled !== false && w.word.trim());
  return shown.map((w, i) => w.word.trim() + (i < shown.length - 1 ? (w.lineBreak ? "\n" : " ") : "")).join("");
}

/**
 * Applies text typed on the video to a caption. A new line (Enter) breaks the caption there.
 * Same number of words: each word keeps its own timing. A different number: the caption's time
 * is shared between the new words by their length (hidden words are dropped then).
 * Returns null when nothing would change or the text is empty.
 */
export function applyCaptionEdit(seg: CaptionSegment, text: string): CaptionSegment | null {
  const tokens: { word: string; lineBreak: boolean }[] = [];
  const lines = text.replace(/\r/g, "").split("\n").map((l) => l.trim().split(/\s+/).filter(Boolean));
  lines.forEach((line, li) => {
    line.forEach((word, wi) => {
      // break after the last word of every line that has another non-empty line after it
      const last = wi === line.length - 1;
      const more = lines.slice(li + 1).some((l) => l.length);
      tokens.push({ word, lineBreak: last && more });
    });
  });
  if (!tokens.length) return null;

  const shownIdx = seg.words.map((w, i) => (w.enabled !== false && w.word.trim() ? i : -1)).filter((i) => i >= 0);
  let words: Word[];
  if (tokens.length === shownIdx.length) {
    words = seg.words.map((w) => ({ ...w }));
    shownIdx.forEach((wi, k) => {
      const { lineBreak, ...rest } = words[wi];
      words[wi] = tokens[k].lineBreak ? { ...rest, word: tokens[k].word, lineBreak: true } : { ...rest, word: tokens[k].word };
    });
  } else {
    const shown = shownIdx.map((i) => seg.words[i]);
    const start = shown.length ? shown[0].start : seg.startTime;
    const end = shown.length ? shown[shown.length - 1].end : seg.endTime;
    const span = Math.max(0.05 * tokens.length, end - start);
    const total = tokens.reduce((n, t) => n + t.word.length + 1, 0);
    let t = start;
    const stamp = Date.now().toString(36);
    words = tokens.map((tok, k) => {
      const len = (span * (tok.word.length + 1)) / total;
      const w: Word = {
        id: shown[k]?.id ?? `${seg.id}_e${stamp}_${k}`,
        word: tok.word,
        start: +t.toFixed(3),
        end: +(k === tokens.length - 1 ? start + span : t + len).toFixed(3),
        enabled: true,
      };
      if (tok.lineBreak) w.lineBreak = true;
      t += len;
      return w;
    });
  }

  const shownText = (ws: Word[]) => ws.filter((w) => w.enabled !== false && w.word.trim());
  const same =
    words.length === seg.words.length &&
    words.every((w, i) => w.word === seg.words[i].word && !!w.lineBreak === !!seg.words[i].lineBreak && w.start === seg.words[i].start);
  if (same) return null;
  return { ...seg, words, text: shownText(words).map((w) => w.word).join(" ") };
}
