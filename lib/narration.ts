import { spawn, execFile } from "node:child_process";
import { promisify } from "node:util";
import fs from "node:fs/promises";
import path from "node:path";
import { findVoice } from "@/lib/voices";

/**
 * Clear narration for GPU videos. LTX's own speech is often mumbled and it reads prompt
 * instructions aloud, so the voiceover is cut out of the brief, spoken by the local Kokoro
 * voice (worker/voiceover.py, same as the Voice panel) and mixed over the clip; LTX's audio
 * stays underneath as quiet ambience.
 */

const PYTHON_PATH = process.env.PYTHON_PATH || "python";
const SCRIPT_PATH = path.join(path.resolve("."), "worker", "voiceover.py");
const FFMPEG_BIN = process.env.FFMPEG_PATH || "ffmpeg";
const FFPROBE_BIN = process.env.FFPROBE_PATH || "ffprobe";
const execFileAsync = promisify(execFile);

/** Default narrator: Kokoro's clearest English voice. Override with AI_VIDEO_VOICE (a voice id from lib/voices). */
const NARRATOR = findVoice(process.env.AI_VIDEO_VOICE) || findVoice("en_f1")!;

/** Sentences that are instructions to the video tool, not words to speak. */
const INSTRUCTION =
  /^(?:create|generate|make|show|use|animate|start|begin|open|design|render|keep|maintain|do not|don't|avoid|end with|during|transition|cut to|scene|shot|camera|style|visual)\b/i;

/** Lines between a "Voiceover" heading and the words: "Bolna hai", "Script", "(calm female voice)". */
const VO_DIRECTION = /^(?:\(.*\)|\[.*\]|(?:kya )?bolna hai|bolo|bolega|bolegi|script|text|words|lines|spoken|tone\b.*|voice\b.*)\s*:?\s*$/i;
/** A short line that starts the next part of a brief ("Kaunsi screen lagegi", "Animation prompt", "Scene 2"). */
const NEXT_SECTION = /^(?:kaunsi|kaun si|screen|time\b|animation|prompt|scene|shot|clip\s*\d|on-?screen|visual|music|style|notes?)\b/i;

/**
 * Text the brief says to speak. Handles "VOICEOVER = ...", "Voiceover: ..." (quoted or not) and a
 * heading on its own line with the words below it ("Voiceover\nBolna hai\n"...words...").
 */
export function extractVoiceover(brief: string): string | null {
  const text = brief.replace(/\r/g, "").replace(/([.!?])(?=[A-Z])/g, "$1 "); // "place.Create" -> "place. Create"
  // A brief can have a "VOICEOVER:" section of directions and the words elsewhere ("VOICEOVER=..."):
  // try every label, "=" ones first, and take the first that is followed by words to speak.
  const labels = [
    ...text.matchAll(/\b(?:voice[\s-]?over|narration|narrator says)[ \t]*(?:script|text)?[ \t]*(?:([:=–-])|(?=\n))\s*/gi),
  ];
  labels.sort((a, b) => Number(b[1] === "=") - Number(a[1] === "="));
  for (const m of labels) {
    let rest = text.slice((m.index || 0) + m[0].length).trim();
    // skip direction lines under a heading ("Bolna hai", "(warm, friendly tone)")
    const lines = rest.split("\n");
    while (lines.length && (VO_DIRECTION.test(lines[0].trim()) || !lines[0].trim())) lines.shift();
    rest = lines.join("\n").trim();
    const quoted = /^["“]([^"”]{10,})["”]/.exec(rest);
    if (quoted) return quoted[1].replace(/\s+/g, " ").trim();
    // up to the end of that paragraph, or the next short heading-like line
    const para: string[] = [];
    for (const line of rest.split("\n")) {
      const l = line.trim();
      if (!l) break;
      if (para.length && (NEXT_SECTION.test(l) || (l.split(/\s+/).length <= 4 && !/[.!?,]$/.test(l)))) break;
      para.push(l);
    }
    const spoken: string[] = [];
    for (const sentence of para.join(" ").match(/[^.!?]+[.!?]*/g) || []) {
      const s = sentence.trim();
      if (!s) continue;
      if (INSTRUCTION.test(s)) break; // the brief carries on with directions
      spoken.push(s);
    }
    const out = spoken.join(" ").replace(/^["“]|["”]$/g, "").replace(/\s+/g, " ").trim();
    if (out.length >= 10) return out;
  }
  return null;
}

/** Sentences that would make LTX draw fake UI, read text aloud or refer to other clips. */
const NOT_FOR_LTX =
  /screenshot|\bscreen\b|interface|\bUI\b|dashboard|\blabels?\b|buttons?|previous clip|next clip|final frame|first frame|starting reference|continuation|^continue\b|restart the scene|new opening|voice[\s-]?over|narrat|dialogue|subtitle|caption|watermark|readable|menu path|bolna hai|kaunsi/i;
/** Leftovers of a pasted timeline table: frame file names, generation numbers, speeds, timecodes. */
const TABLE_JUNK = /\b(?:FIRST|LAST)\s*:|\.png|\.jpe?g|\bgen(?:eration)?s?\s*\d|\d(?:\.\s?\d)?x speed|\d{1,2}:\d{2}\s*[–—-]\s*\d{1,2}:\d{2}|\billustration\s*(?:\([^)]*\))?\s*:|\btimeline\b|^master prompt\b/i;
const SECTION_HEADING = /^[A-Z][A-Z &/–-]{3,}:?$/;

/**
 * Words the brief uses to keep text off screen ("no text, no logos", "without logos"). They are
 * taken out of a sentence on their own; the sentence itself (style, scene) is kept.
 */
function stripNoTextPhrases(s: string): string {
  return s
    .replace(/,?\s*\b(?:no|without(?: any)?)\s+(?:(?:on-?screen|generated|extra|added|any)\s+)?(?:text|words|letters|logos?|watermarks?|captions?|subtitles?|labels?|brand(?:ing|s)?)(?:\s*(?:,|or|and)\s*(?:no\s+)?(?:(?:on-?screen|generated|extra|added|any)\s+)?(?:text|words|letters|logos?|watermarks?|captions?|subtitles?|labels?|brand(?:ing|s)?))*\b/gi, "")
    .replace(/\(\s*([^()]*?)\s*\)/g, (_, inner: string) => (inner.trim() ? `(${inner.trim()})` : ""))
    .replace(/\s+([,.;)])/g, "$1")
    .replace(/,\s*\./g, ".")
    .replace(/\s{2,}/g, " ")
    .trim();
}

/** The brief's own animation prompt ("Animation prompt (Google Flow)\nPrompt\n..."), if it has one. */
function animationSection(text: string): string | null {
  const m = /^[ \t]*(?:animation|video|visual|scene)\s+prompt\b[^\n]*\n([\s\S]+)$/im.exec(text);
  if (!m) return null;
  const lines = m[1].split("\n");
  while (lines.length && (/^\s*prompt\s*:?\s*$/i.test(lines[0]) || !lines[0].trim())) lines.shift();
  const out: string[] = [];
  for (const line of lines) {
    const l = line.trim();
    // stop at the next part of the brief (another clip, a voiceover or screen table)
    if (/^(?:clip\s*\d|voice[\s-]?over|narration|kaunsi|on-?screen text)\b/i.test(l)) break;
    out.push(l);
  }
  const body = out.join("\n").trim();
  return body.length >= 40 ? body : null;
}

/**
 * The visual part of a brief for LTX. Uses the brief's own animation prompt if it has one;
 * otherwise drops the voiceover and any sentence about screenshots, UI or other clips. "No text,
 * no logos" style phrases are removed on their own, so the style and scene sentences stay.
 */
export function visualPromptForLtx(brief: string, voiceover: string | null): string {
  let text = brief
    .replace(/\r/g, "")
    .replace(/([.!?])(?=[A-Z])/g, "$1 ")
    // keep style sentences that only point at another clip: "same visual style as the previous clip: flat 2D..."
    .replace(/maintain (?:exactly )?the same (?:visual )?style as the previous clip\s*:?/gi, "Visual style:")
    .replace(/\s+(?:as|from|of) the (?:previous|next|last) clip/gi, "");
  if (voiceover) text = text.split(voiceover).join(" ").replace(/["“]\s*["”]/g, " ");
  // Scenes written in a timeline table ("Illustration (hook): ...") before the table is dropped
  const illustrations = [...text.matchAll(/\billustration\s*(?:\([^)]*\))?\s*:\s*([^\t\n]+?)(?=\s*\d{1,2}:\d{2}\s*[–—-]|\t|\n|$)/gi)]
    .map((m) => m[1].trim())
    .filter((t) => t.length > 15);
  const section = animationSection(text);
  if (section) text = section.replace(/\b(?:of|on|across) the screen\b/gi, (m) => m.replace(/screen/i, "frame"));
  text = text.replace(/\b(?:voice[\s-]?over|narration)\s*[:=–-]\s*/gi, " ");
  const kept: string[] = [];
  for (const para of text.split(/\n\s*\n|\n(?=[A-Z][A-Z &/–-]{3,}:?\n)/)) {
    const lines = para
      .split("\n")
      .map((l) => l.trim())
      .filter((l) => l && !SECTION_HEADING.test(l) && !/^(?:prompt|animation prompt.*)$/i.test(l));
    const sentences = (lines.join(" ").match(/[^.!?]+[.!?]*/g) || [])
      .map((s) => stripNoTextPhrases(s.trim()))
      // a sentence that is only a list of "no ..." gives LTX nothing to draw
      .filter((s) => s.length > 2 && !/^[,;\s]*(?:no|avoid|do not|don't)\b[^.]*$/i.test(s.replace(/[.!]$/, "")) || false)
      .filter((s) => (section ? true : !NOT_FOR_LTX.test(s)) && !TABLE_JUNK.test(s) && !/(?:FIRST|LAST):|png\b/.test(s) && (s.match(/[A-Za-z]{3,}/g)?.length || 0) >= 3 && !/^master continuity prompt/i.test(s));
    if (sentences.length) kept.push(sentences.join(" "));
  }
  let visual = kept.join("\n\n").trim() || stripNoTextPhrases(brief);
  if (illustrations.length && !section) visual += `\n\nScene: ${illustrations.join(" Then ")}`;
  // Very long briefs: cut at the end of a sentence so the closing line below always fits
  const room = 3880;
  if (visual.length > room) {
    const cut = visual.slice(0, room);
    const end = Math.max(cut.lastIndexOf(". "), cut.lastIndexOf(".\n"));
    visual = end > room * 0.6 ? cut.slice(0, end + 1) : cut;
  }
  // Say what we want, not what we don't: words like "speech" and "music" make LTX draw singers and talkers.
  return `${visual}\n\nClean animation without any written words. Quiet ambient sound.`;
}

async function duration(file: string): Promise<number> {
  const { stdout } = await execFileAsync(FFPROBE_BIN, [
    "-v", "error", "-show_entries", "format=duration", "-of", "default=nw=1:nk=1", file,
  ]);
  return parseFloat(stdout.trim()) || 0;
}

/** Speak `text` with Kokoro into an mp3, paced to fit roughly `seconds`. */
export async function speak(text: string, seconds: number, workDir: string): Promise<string> {
  const words = text.split(/\s+/).filter(Boolean).length;
  // Kokoro at speed 1 is about 2.6 words a second; speed up a little if the script is long
  const speed = Math.min(1.3, Math.max(0.95, words / Math.max(1, (seconds - 0.6) * 2.6)));
  const textFile = path.join(workDir, "narration.txt");
  const out = path.join(workDir, "narration.mp3");
  await fs.writeFile(textFile, text, "utf-8");
  await new Promise<void>((resolve, reject) => {
    const child = spawn(
      PYTHON_PATH,
      [SCRIPT_PATH, "--text-file", textFile, "--output", out, "--voice", NARRATOR.kokoroVoice, "--lang", NARRATOR.lang,
        "--speed", speed.toFixed(2), "--pitch", String(NARRATOR.pitch)],
      { env: { ...process.env, PYTHONIOENCODING: "utf-8", PYTHONUNBUFFERED: "1" } }
    );
    let err = "";
    child.stderr.on("data", (d) => (err = (err + d.toString()).slice(-1500)));
    child.on("error", reject);
    child.on("close", (code) => (code === 0 ? resolve() : reject(new Error(`voice worker failed: ${err.trim().split("\n").pop()}`))));
  });
  return out;
}

/**
 * Put the narration over the video: starts after a short lead-in, is sped up slightly if it
 * would run past the end, and the clip's own sound is kept quietly underneath.
 */
export async function mixNarration(video: Buffer, narration: string, workDir: string): Promise<Buffer> {
  const input = path.join(workDir, "silent-mix-in.mp4");
  const out = path.join(workDir, "narrated.mp4");
  await fs.writeFile(input, video);
  const [vDur, nDur] = await Promise.all([duration(input), duration(narration)]);
  const lead = 0.3;
  const room = Math.max(1, vDur - lead - 0.2);
  const tempo = nDur > room ? Math.min(1.25, nDur / room) : 1;
  const delayMs = Math.round(lead * 1000);
  const filter =
    `[1:a]atempo=${tempo.toFixed(3)},adelay=${delayMs}|${delayMs},loudnorm=I=-16:TP=-1.5:LRA=11[vo];` +
    `[0:a]volume=0.06[bg];[bg][vo]amix=inputs=2:duration=first:dropout_transition=0:normalize=0[a]`;
  try {
    await execFileAsync(FFMPEG_BIN, [
      "-y", "-loglevel", "error", "-i", input, "-i", narration, "-filter_complex", filter,
      "-map", "0:v", "-map", "[a]", "-c:v", "copy", "-c:a", "aac", "-b:a", "192k", "-movflags", "+faststart", out,
    ]);
  } catch {
    // the clip had no audio track: use the narration alone
    await execFileAsync(FFMPEG_BIN, [
      "-y", "-loglevel", "error", "-i", input, "-i", narration, "-filter_complex",
      `[1:a]atempo=${tempo.toFixed(3)},adelay=${delayMs}|${delayMs},loudnorm=I=-16:TP=-1.5:LRA=11,apad[a]`,
      "-map", "0:v", "-map", "[a]", "-shortest", "-c:v", "copy", "-c:a", "aac", "-b:a", "192k", "-movflags", "+faststart", out,
    ]);
  }
  return fs.readFile(out);
}

export interface ScreenTime {
  start: number;
  end: number;
  /** Which screenshot (0-based, in the order they were attached); omitted = next in order. */
  image?: number;
}

const SCREEN_WORDS = /screenshot|screen recording|\bscreen\b|dashboard|interface|\bUI\b|\bapp\b|software|website|page/i;
const NUM = String.raw`(\d+(?:\.\d+)?)`;
const SEC = String.raw`\s*(?:s\b|sec\b|secs\b|seconds?\b)`;

const STOP = new Set("the and with from that this when your have into than then them they will what which straight same ready also just only each about over under".split(" "));
const words = (s: string) => (s.toLowerCase().match(/[a-z]{4,}/g) || []).filter((w) => !STOP.has(w));
const toSec = (mm: string, ss: string) => parseInt(mm, 10) * 60 + parseInt(ss, 10);

/**
 * When a screen covers the whole clip but the brief also asks for an animation, put the screen
 * on while the voiceover talks about what that screen shows (the sentence sharing the most words
 * with its description) and leave the rest of the clip to the animation.
 */
function alignToVoiceover(window: ScreenTime, seconds: number, voiceover: string, describe: string): ScreenTime {
  let sentences = voiceover.match(/[^.!?]+[.!?]*/g)?.map((x) => x.trim()).filter(Boolean) || [];
  // one long sentence: split it into its clauses ("..., and managers see ...")
  if (sentences.length < 2) sentences = voiceover.split(/(?<=[,;])\s+(?=(?:and|so|then|while|but|or)\b)|;\s+/i).map((x) => x.trim()).filter(Boolean);
  // still one piece: the animation opens the clip and the screen takes the rest
  if (sentences.length < 2) return { ...window, start: +(seconds * 0.4).toFixed(2), end: seconds };
  const key = new Set(words(describe));
  const counts = sentences.map((x) => x.split(/\s+/).length);
  const total = counts.reduce((a, b) => a + b, 0);
  let best = -1, bestScore = 0;
  sentences.forEach((x, i) => {
    const w = words(x);
    const hits = w.filter((t) => key.has(t)).length;
    const score = hits + hits / Math.max(1, w.length);
    if (score > bestScore) (bestScore = score), (best = i);
  });
  if (best < 0) return { ...window, start: +(seconds * 0.4).toFixed(2), end: seconds };
  const lead = 0.3, room = Math.max(1, seconds - lead - 0.2);
  const before = counts.slice(0, best).reduce((a, b) => a + b, 0);
  const start = best === 0 ? 0 : lead + (before / total) * room;
  const end = best === sentences.length - 1 ? seconds : lead + ((before + counts[best]) / total) * room + 0.4;
  return end - start >= 2 ? { ...window, start: +start.toFixed(2), end: +Math.min(seconds, end).toFixed(2) } : window;
}

/**
 * When the brief wants the screenshots on screen, read from its own words (used when the AI
 * planner does not run). Looks only at sentences or timecoded lines that talk about a screen:
 * "[5-10s] show the dashboard", "from 3 to 7 seconds", "during the final 5 seconds",
 * "for the first 4 seconds", "after 6 seconds". Times like "0:30–0:45" in a brief headed
 * "Clip 3 (0:30 – 0:45)" are times in the whole video, so they are counted from the clip's start.
 * Returns nothing if the brief gives no timing.
 */
export function screenTimesFromBrief(brief: string, seconds: number, voiceover?: string | null): ScreenTime[] | undefined {
  const text = brief.replace(/\r/g, "").replace(/([.!?])(?=[A-Z])/g, "$1 ");
  const out: ScreenTime[] = [];
  const clamp = (a: number, b: number) => {
    const start = Math.max(0, Math.min(a, seconds));
    const end = Math.max(0, Math.min(b, seconds));
    if (end - start >= 0.8) out.push({ start, end });
    return end - start >= 0.8;
  };
  // "Clip 3 (0:30 – 0:45)": the clip's place in the whole video
  const clip = /\bclip\s*\d+\s*\(\s*(\d{1,2}):(\d{2})\s*[-–—to]+\s*(\d{1,2}):(\d{2})\s*\)/i.exec(text);
  const offset = clip ? toSec(clip[1], clip[2]) : 0;
  const hasScreenTable = /kaunsi screen|which screen|screen par|screens?\s*(?:to show|table)|menu path/i.test(text);
  let tableLine = "";
  // Timecoded lines first ("[5-10s] ...", "5–10 s: ...", "0:05-0:10 ...")
  for (const line of text.split("\n")) {
    if (clip && line.includes(clip[0])) continue; // the clip heading itself
    const mmss = /^\s*\[?\s*(\d{1,2}):(\d{2})\s*[-–—]+\s*(\d{1,2}):(\d{2})\s*\]?/.exec(line);
    if (mmss && (SCREEN_WORDS.test(line) || hasScreenTable)) {
      if (clamp(toSec(mmss[1], mmss[2]) - offset, toSec(mmss[3], mmss[4]) - offset)) tableLine ||= line.slice(mmss[0].length);
      continue;
    }
    if (!SCREEN_WORDS.test(line)) continue;
    const tc = new RegExp(String.raw`^\s*\[?\s*${NUM}\s*(?:s|sec)?\s*[-–to]+\s*${NUM}\s*(?:s|sec|seconds)?\s*\]?\s*[:.)\]-]?`, "i").exec(line);
    if (tc) clamp(parseFloat(tc[1]), parseFloat(tc[2]));
  }
  if (out.length) {
    // One screen for the whole clip, plus an animation to show: share the clip by the script
    const wantsAnimation = /\banimation\b|\bscene\s*:/i.test(text);
    if (out.length === 1 && voiceover && wantsAnimation && out[0].end - out[0].start >= seconds * 0.8)
      out[0] = alignToVoiceover(out[0], seconds, voiceover, tableLine + " " + text.match(/on-?screen text\s*:([^\n]*)/i)?.[1]);
    return out;
  }
  // Otherwise timing phrases inside sentences about the screen
  for (const raw of text.match(/[^.!?\n]+[.!?]?/g) || []) {
    if (!SCREEN_WORDS.test(raw)) continue;
    // "for (about) 4–6 seconds" is how long something lasts, not when the screen shows
    const sentence = raw.replace(new RegExp(String.raw`\bfor\s+(?:about|approximately|around|roughly|~)?\s*${NUM}${SEC}?\s*(?:-|–|to)\s*${NUM}${SEC}`, "gi"), " ");
    let m: RegExpExecArray | null;
    if ((m = new RegExp(String.raw`(?:from|between)\s+${NUM}${SEC}?\s*(?:to|and|-|–)\s*${NUM}${SEC}`, "i").exec(sentence)))
      clamp(parseFloat(m[1]), parseFloat(m[2]));
    else if ((m = new RegExp(String.raw`${NUM}${SEC}?\s*(?:-|–|to)\s*${NUM}${SEC}`, "i").exec(sentence)))
      clamp(parseFloat(m[1]), parseFloat(m[2]));
    else if ((m = new RegExp(String.raw`(?:final|last|closing)\s+${NUM}${SEC}`, "i").exec(sentence)))
      clamp(seconds - parseFloat(m[1]), seconds);
    else if ((m = new RegExp(String.raw`(?:first|opening)\s+${NUM}${SEC}`, "i").exec(sentence)))
      clamp(0, parseFloat(m[1]));
    else if ((m = new RegExp(String.raw`(?:after|at|from)\s+${NUM}${SEC}(?:[^.]*?\bfor\s+${NUM}${SEC})?`, "i").exec(sentence)))
      clamp(parseFloat(m[1]), m[2] ? parseFloat(m[1]) + parseFloat(m[2]) : seconds);
  }
  return out.length ? out.sort((a, b) => a.start - b.start) : undefined;
}
