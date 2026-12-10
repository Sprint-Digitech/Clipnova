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

/** Text the brief says to speak: "VOICEOVER = ..." / "Voiceover: ..." (quoted or not). */
export function extractVoiceover(brief: string): string | null {
  const text = brief.replace(/([.!?])(?=[A-Z])/g, "$1 "); // "place.Create" -> "place. Create"
  // A brief can have a "VOICEOVER:" section of directions and the words elsewhere ("VOICEOVER=..."):
  // try every label, "=" ones first, and take the first that is followed by words to speak.
  const labels = [...text.matchAll(/\b(?:voice[\s-]?over|narration|narrator says)\s*(?:script|text)?\s*([:=–-])\s*/gi)];
  labels.sort((a, b) => Number(b[1] === "=") - Number(a[1] === "="));
  for (const m of labels) {
    let rest = text.slice((m.index || 0) + m[0].length).trim();
    const quoted = /^["“]([^"”]{10,})["”]/.exec(rest);
    if (quoted) return quoted[1].trim();
    rest = rest.split(/\n\s*\n/)[0]; // up to the end of that paragraph
    const spoken: string[] = [];
    for (const sentence of rest.match(/[^.!?]+[.!?]*/g) || []) {
      const s = sentence.trim();
      if (!s) continue;
      if (INSTRUCTION.test(s)) break; // the brief carries on with directions
      spoken.push(s);
    }
    const out = spoken.join(" ").replace(/\s+/g, " ").trim();
    if (out.length >= 10) return out;
  }
  return null;
}

/** Sentences that would make LTX draw fake UI, read text aloud or refer to other clips. */
const NOT_FOR_LTX =
  /screenshot|\bscreen\b|interface|\bUI\b|dashboard|\blabels?\b|buttons?|previous clip|next clip|final frame|first frame|starting reference|continuation|^continue\b|restart the scene|new opening|voice[\s-]?over|narrat|dialogue|subtitle|caption|watermark|logo|readable/i;
const SECTION_HEADING = /^[A-Z][A-Z &/–-]{3,}:?$/;

/**
 * The visual part of a brief for LTX: drops the voiceover and any sentence about screenshots,
 * UI, other clips or text, and asks for no speech (the narration is added afterwards).
 */
export function visualPromptForLtx(brief: string, voiceover: string | null): string {
  let text = brief
    .replace(/([.!?])(?=[A-Z])/g, "$1 ")
    // keep style sentences that only point at another clip: "same visual style as the previous clip: flat 2D..."
    .replace(/maintain (?:exactly )?the same (?:visual )?style as the previous clip\s*:?/gi, "Visual style:")
    .replace(/\s+(?:as|from|of) the (?:previous|next|last) clip/gi, "");
  if (voiceover) text = text.replace(voiceover, " ");
  text = text.replace(/\b(?:voice[\s-]?over|narration)\s*[:=–-]\s*/gi, " ");
  const kept: string[] = [];
  for (const para of text.split(/\n\s*\n|\n(?=[A-Z][A-Z &/–-]{3,}:?\n)/)) {
    const lines = para
      .split("\n")
      .map((l) => l.trim())
      .filter((l) => l && !SECTION_HEADING.test(l));
    const sentences = (lines.join(" ").match(/[^.!?]+[.!?]*/g) || [])
      .map((s) => s.trim())
      .filter((s) => s && !NOT_FOR_LTX.test(s) && !/^master continuity prompt/i.test(s));
    if (sentences.length) kept.push(sentences.join(" "));
  }
  const visual = kept.join("\n\n").trim() || brief;
  return `${visual}\n\nNo speech, no dialogue, no talking, no on-screen text. Soft, light background music only.`.slice(0, 4000);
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
    `[0:a]volume=0.12[bg];[bg][vo]amix=inputs=2:duration=first:dropout_transition=0:normalize=0[a]`;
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

/**
 * When the brief wants the screenshots on screen, read from its own words (used when the AI
 * planner does not run). Looks only at sentences or timecoded lines that talk about a screen:
 * "[5-10s] show the dashboard", "from 3 to 7 seconds", "during the final 5 seconds",
 * "for the first 4 seconds", "after 6 seconds". Returns nothing if the brief gives no timing.
 */
export function screenTimesFromBrief(brief: string, seconds: number): ScreenTime[] | undefined {
  const text = brief.replace(/([.!?])(?=[A-Z])/g, "$1 ");
  const out: ScreenTime[] = [];
  const clamp = (a: number, b: number) => {
    const start = Math.max(0, Math.min(a, seconds));
    const end = Math.max(0, Math.min(b, seconds));
    if (end - start >= 0.8) out.push({ start, end });
  };
  // Timecoded lines first ("[5-10s] ...", "5–10 s: ...", "0:05-0:10 ...")
  for (const line of text.split("\n")) {
    if (!SCREEN_WORDS.test(line)) continue;
    const tc =
      new RegExp(String.raw`^\s*\[?\s*${NUM}\s*(?:s|sec)?\s*[-–to]+\s*${NUM}\s*(?:s|sec|seconds)?\s*\]?\s*[:.)\]-]?`, "i").exec(line) ||
      /^\s*\[?\s*0?:?(\d{1,2})\s*[-–]\s*0?:?(\d{1,2})\s*\]?/.exec(line);
    if (tc) clamp(parseFloat(tc[1]), parseFloat(tc[2]));
  }
  if (out.length) return out;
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
