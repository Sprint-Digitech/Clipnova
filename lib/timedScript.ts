/**
 * Timed script: one spoken line per entry with its exact start / end in the video.
 *
 * Text format (what Full Script copies / downloads as .txt):
 *   [00:03.20 - 00:06.85] (3.6s) Aaj hum baat karenge...
 * SRT is understood too:
 *   1
 *   00:00:03,200 --> 00:00:06,850
 *   Aaj hum baat karenge...
 */

export interface TimedLine {
  start: number;
  end: number;
  text: string;
}

/** 75.3 -> "01:15.30" (or "1:01:15.30" past an hour) */
export function formatClock(sec: number): string {
  const total = Math.max(0, sec);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const mm = String(m).padStart(2, "0");
  const ss = s.toFixed(2).padStart(5, "0");
  return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}

/** 75.3 -> "00:01:15,300" (SRT timestamp) */
export function formatSrt(sec: number): string {
  const ms = Math.round(Math.max(0, sec) * 1000);
  const h = Math.floor(ms / 3600000);
  const m = Math.floor((ms % 3600000) / 60000);
  const s = Math.floor((ms % 60000) / 1000);
  const pad = (n: number, w = 2) => String(n).padStart(w, "0");
  return `${pad(h)}:${pad(m)}:${pad(s)},${pad(ms % 1000, 3)}`;
}

export function timedText(lines: TimedLine[]): string {
  return lines
    .filter((l) => l.text.trim())
    .map((l) => `[${formatClock(l.start)} - ${formatClock(l.end)}] (${(l.end - l.start).toFixed(1)}s) ${l.text.trim()}`)
    .join("\n");
}

export function srtText(lines: TimedLine[]): string {
  return lines
    .filter((l) => l.text.trim())
    .map((l, i) => `${i + 1}\n${formatSrt(l.start)} --> ${formatSrt(l.end)}\n${l.text.trim()}\n`)
    .join("\n");
}

// "1:02:03.45", "02:03.45", "02:03,450", "00:02:03,450"
const TIME = String.raw`(\d{1,2}(?::\d{1,2}){1,2}(?:[.,]\d{1,3})?)`;
const BRACKET_LINE = new RegExp(String.raw`^\s*\[\s*${TIME}\s*-+>?\s*${TIME}\s*\]\s*(?:\(\s*[\d.]+\s*s\s*\)\s*)?(.*)$`);
const SRT_LINE = new RegExp(String.raw`^\s*${TIME}\s*-->\s*${TIME}\s*$`);

function parseTime(value: string): number {
  const parts = value.replace(",", ".").split(":").map(Number);
  return parts.reduce((acc, n) => acc * 60 + n, 0);
}

/**
 * Returns the timed lines when the script carries timestamps, otherwise null
 * (plain script). Text after a timestamp until the next one belongs to that line.
 */
export function parseTimedScript(script: string): TimedLine[] | null {
  const lines: TimedLine[] = [];
  let current: TimedLine | null = null;
  let srtIndexPending = false;

  for (const raw of script.split(/\r?\n/)) {
    const bracket = raw.match(BRACKET_LINE);
    const srt = bracket ? null : raw.match(SRT_LINE);
    const match = bracket || srt;
    if (match) {
      // A bare number right before an SRT time line is the cue index, not speech
      if (srt && current && srtIndexPending) {
        current.text = current.text.replace(/\s*\d+\s*$/, "");
      }
      current = { start: parseTime(match[1]), end: parseTime(match[2]), text: (bracket?.[3] || "").trim() };
      lines.push(current);
      srtIndexPending = false;
      continue;
    }
    const line = raw.trim();
    srtIndexPending = /^\d+$/.test(line);
    if (!line || !current) continue;
    current.text = current.text ? `${current.text} ${line}` : line;
  }

  if (lines.length === 0) return null;
  const cleaned = lines
    .map((l) => ({ ...l, end: Math.max(l.end, l.start), text: l.text.trim() }))
    .filter((l) => l.text && isFinite(l.start) && isFinite(l.end));
  cleaned.sort((a, b) => a.start - b.start);
  return cleaned.length ? cleaned : null;
}
