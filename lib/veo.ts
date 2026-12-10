import https from "node:https";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import prisma from "@/lib/db";
import StorageService from "@/lib/storage";
import { processUploadedVideo } from "@/lib/videoUpload";
import { trackJob, untrackJob } from "@/lib/queue";
import { generateOnGpu, GpuCancelledError, GPU_VIDEO_MODEL } from "@/lib/gpuVideo";
import { extractVoiceover, visualPromptForLtx, speak, mixNarration, screenTimesFromBrief, ScreenTime } from "@/lib/narration";

/**
 * AI video generation with Google Gemini Omni (gemini-omni-1.2-flash) through the
 * Gemini Interactions API. (Veo was shut down in the Gemini API in 2026.)
 * The request is synchronous: one POST that returns the finished mp4 as base64,
 * which is then attached to the project like an uploaded video.
 */

const INTERACTIONS_URL = "https://generativelanguage.googleapis.com/v1beta/interactions";
const MAX_WAIT_MS = 15 * 60 * 1000;
const EXPECTED_MS = 120_000; // typical generation time, used for the progress bar

export const VIDEO_MODEL = process.env.OMNI_VIDEO_MODEL || "gemini-omni-1.2-flash";
export const VEO_DURATIONS = [4, 6, 8, 10, 15, 30] as const;
const MAX_PART_SECONDS = 15; // longest clip the model makes in one call
const FFMPEG_BIN = process.env.FFMPEG_PATH || "ffmpeg";
const execFileAsync = promisify(execFile);
export const VEO_RESOLUTIONS = ["360p", "720p", "1080p"] as const; // 360p: Gemini only

export const VIDEO_PROVIDERS = ["gpu", "gemini"] as const;
export type VideoProvider = (typeof VIDEO_PROVIDERS)[number];

export interface VeoOptions {
  /** "gpu" = free, LTX-2.5 on our own A100; "gemini" = paid Gemini Omni API. Default gemini. */
  provider?: VideoProvider;
  prompt: string;
  negativePrompt?: string;
  aspectRatio: "16:9" | "9:16";
  durationSeconds: (typeof VEO_DURATIONS)[number];
  resolution: (typeof VEO_RESOLUTIONS)[number];
  /**
   * Optional photos (base64, no data: prefix), sent in order before the prompt. Each has a role:
   * "start" (first frame), "end" (last frame), "ref" (a logo, product, person or style to copy
   * exactly) or "screen" (an app or website screenshot to show exactly as it is). The model allows 10 s at most per call with two or more images.
   */
  images?: VeoImage[];
  /** Rewrite the prompt into a clean shot plan before generating (like Google Flow). Default true.
   *  On the GPU this needs GEMINI_API_KEY (a cheap text call); without it the prompt is sent as it is. */
  enhance?: boolean;
  /** GPU only: when each screenshot is on screen, from the script (planner or the brief's own timings). */
  screenTimes?: ScreenTime[];
}

export const IMAGE_ROLES = ["start", "end", "ref", "screen"] as const;
export type ImageRole = (typeof IMAGE_ROLES)[number];
export interface VeoImage {
  data: string;
  mimeType: "image/jpeg" | "image/png";
  role: ImageRole;
}

/** How a video of this length is split into calls: the model makes 15 s at most, 10 s with 2+ images. */
export function planParts(durationSeconds: number, images: { role: ImageRole }[] = []) {
  if (durationSeconds <= MAX_PART_SECONDS) return { parts: 1, partSeconds: durationSeconds };
  // Later parts get the previous part's last frame plus every reference (and the end frame),
  // so with any of those each part has two or more images and must be 10 s.
  const maxPart = images.some((img) => img.role !== "start") ? 10 : MAX_PART_SECONDS;
  const parts = Math.ceil(durationSeconds / maxPart);
  return { parts, partSeconds: Math.round(durationSeconds / parts) };
}

/** The model input for one part: the images in order, then a line per image saying what it is for, then the prompt. */
function buildInput(images: { data: string; mimeType: string; role: ImageRole | "prev" }[], promptText: string) {
  if (!images.length) return promptText;
  const roleText = {
    prev: "is the last frame of the previous shot. Start exactly from this frame and continue the scene seamlessly, keeping the same characters, setting, lighting, camera style and audio.",
    start: "is the first frame of the video. Start exactly from it.",
    end: "is the last frame of the video. End exactly on it.",
    ref: "is a reference image, not a frame of the video. Wherever this logo, product, person or style appears in the video, reproduce it exactly as in the image, with the same text, spelling, shape and colours.",
    screen: "is a screenshot of an app or website. Show it on a phone, laptop or monitor screen in the video exactly as it is, with the same text, layout and colours.",
  };
  const notes = images.map((img, i) => `Image ${i + 1} ${roleText[img.role]}`).join("\n");
  return [
    ...images.map((img) => ({ type: "image", data: img.data, mime_type: img.mimeType })),
    { type: "text", text: `${notes}\n\n${promptText}` },
  ];
}

export const MAX_REFERENCES = 6;
/** Text model that turns a long brief into a clean shot-by-shot video prompt. */
export const PROMPT_MODEL = process.env.PROMPT_ENHANCER_MODEL || "gemini-4-hydrogen";

export function veoConfigured() {
  return Boolean(process.env.GEMINI_API_KEY);
}

class CancelledError extends Error {}

export async function startVeoGeneration(projectId: string, options: VeoOptions) {
  const job = await prisma.job.create({
    data: {
      projectId,
      type: "VIDEO_GENERATION",
      status: "PROCESSING",
      progress: 1,
      // Keep the photos themselves out of the database; just note how many were sent.
      payload: JSON.stringify({
        ...options,
        images: options.images?.map((img) => img.role),
        model: options.provider === "gpu" ? GPU_VIDEO_MODEL : VIDEO_MODEL,
      }),
    },
  });

  const abort = new AbortController();
  trackJob(job.id, () => abort.abort());
  await prisma.project.update({ where: { id: projectId }, data: { status: "PROCESSING" } });

  runGeneration(job.id, projectId, options, abort.signal)
    .then(async () => {
      await prisma.job.update({ where: { id: job.id }, data: { status: "COMPLETED", progress: 100 } });
    })
    .catch(async (err) => {
      if (err instanceof CancelledError || err instanceof GpuCancelledError || abort.signal.aborted) {
        await prisma.job.update({ where: { id: job.id }, data: { status: "CANCELLED" } }).catch(() => {});
      } else {
        console.error(`[AI VIDEO ${job.id}] failed:`, err);
        await prisma.job
          .update({ where: { id: job.id }, data: { status: "FAILED", error: String(err?.message || err).slice(0, 500) } })
          .catch(() => {});
      }
      await prisma.project
        .updateMany({ where: { id: projectId, status: "PROCESSING" }, data: { status: "DRAFT" } })
        .catch(() => {});
    })
    .finally(() => untrackJob(job.id));

  return job;
}

async function runGeneration(jobId: string, projectId: string, options: VeoOptions, signal: AbortSignal) {
  if (options.provider === "gpu") return runGpuGeneration(jobId, projectId, options, signal);
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) throw new Error("Video generation is not set up (GEMINI_API_KEY is missing on the server).");

  // No negative-prompt parameter in this API: say it in the prompt instead.
  const userPrompt = options.negativePrompt
    ? `${options.prompt}\n\nAvoid: ${options.negativePrompt}`
    : options.prompt;

  // Like Google Flow: turn a long brief into a clean shot plan that matches the photos actually attached.
  let promptText = userPrompt;
  if (options.enhance !== false) {
    await prisma.job.update({ where: { id: jobId }, data: { progress: 3 } }).catch(() => {});
    promptText = await enhancePrompt(apiKey, userPrompt, options, signal);
    if (signal.aborted) throw new CancelledError();
  }

  // Longer videos are made in parts: each part starts from the last frame of the one before,
  // and the parts are joined at the end. References go to every part so they stay correct.
  const images = options.images || [];
  const { parts, partSeconds } = planParts(options.durationSeconds, images);
  const refs = images.filter((img) => img.role === "ref" || img.role === "screen");
  const start = images.find((img) => img.role === "start");
  const end = images.find((img) => img.role === "end");
  const workDir = await fs.mkdtemp(path.join(process.env.TEMP_DIR || os.tmpdir(), "aivideo-"));
  const startedAt = Date.now();
  try {
    const files: string[] = [];
    let lastFrame: string | null = null;
    for (let i = 0; i < parts; i++) {
      if (signal.aborted) throw new CancelledError();
      const first =
        i === 0 ? (start ? [start] : []) : lastFrame ? [{ data: lastFrame, mimeType: "image/jpeg", role: "prev" as const }] : [];
      const input = buildInput([...first, ...refs, ...(i === parts - 1 && end ? [end] : [])], promptText);
      const lo = 1 + Math.round((i / parts) * 89);
      const hi = 1 + Math.round(((i + 1) / parts) * 89);
      const label = parts > 1 ? ` part ${i + 1}/${parts}` : "";
      const buffer = await generatePart(jobId, apiKey, input, options, partSeconds, signal, lo, hi, label);
      const file = path.join(workDir, `part${i}.mp4`);
      await fs.writeFile(file, buffer);
      files.push(file);
      if (i < parts - 1) lastFrame = await lastFrameJpeg(file, workDir);
    }
    await prisma.job.update({ where: { id: jobId }, data: { progress: 95 } });

    const final = files.length > 1 ? await joinParts(files, workDir) : await fs.readFile(files[0]);
    console.log(
      `[AI VIDEO ${jobId}] done: ${(final.length / 1e6).toFixed(1)} MB in ${Math.round((Date.now() - startedAt) / 1000)}s`
    );

    if (signal.aborted) throw new CancelledError();
    const project = await prisma.project.findUnique({ where: { id: projectId } });
    if (!project) throw new CancelledError(); // project was deleted meanwhile

    const stored = await StorageService.saveUpload(final, `ai_${Date.now()}.mp4`, "video/mp4");
    const processed = await processUploadedVideo(project, stored);
    if (!processed.ok) throw new Error(processed.error);
  } finally {
    await fs.rm(workDir, { recursive: true, force: true }).catch(() => {});
  }
}

/** The whole video on our own GPU (the worker makes long clips and handles images itself). */
async function runGpuGeneration(jobId: string, projectId: string, options: VeoOptions, signal: AbortSignal) {
  // Like Google Flow: plan the clip first. LTX cannot draw real screens, so the planner writes the
  // animation and says when the real screenshots take over (the worker puts them in afterwards).
  const apiKey = process.env.GEMINI_API_KEY;
  const brief = options.prompt;
  let voiceover: string | null = null;
  let planned = false;
  // Always read and plan the brief first (like Flow), whatever the Enhance toggle says
  if (!apiKey) console.warn(`[AI VIDEO ${jobId}] GEMINI_API_KEY is not set: the brief is not planned by AI, only cleaned by rules`);
  if (apiKey) {
    await prisma.job.update({ where: { id: jobId }, data: { progress: 1 } }).catch(() => {});
    const plan = await planGpuPrompt(apiKey, options, signal);
    if (signal.aborted) throw new CancelledError();
    if (plan) {
      options = { ...options, prompt: plan.prompt, negativePrompt: undefined, screenTimes: plan.screenTimes };
      voiceover = plan.voiceover;
      planned = true;
    }
  }
  // The narration is spoken by our own clear voice afterwards, never by LTX (it mumbles and reads
  // directions aloud). Without the planner, cut the voiceover and UI/screenshot talk out of the prompt here.
  if (!planned) {
    voiceover = extractVoiceover(brief);
    const hasScreens = (options.images || []).some((i) => i.role === "screen");
    if (voiceover || hasScreens || brief.length > 600) {
      options = { ...options, prompt: visualPromptForLtx(brief, voiceover) };
      console.log(`[AI VIDEO ${jobId}] LTX prompt (cleaned):\n${options.prompt}`);
    }
  }
  // Screenshots go in where the script talks about them (not always at the end)
  if (!options.screenTimes && (options.images || []).some((i) => i.role === "screen")) {
    options = { ...options, screenTimes: screenTimesFromBrief(brief, options.durationSeconds, voiceover) };
  }
  if (options.screenTimes) console.log(`[AI VIDEO ${jobId}] screenshots at: ${JSON.stringify(options.screenTimes)}`);
  if (voiceover) console.log(`[AI VIDEO ${jobId}] narration: ${voiceover}`);
  const startedAt = Date.now();
  console.log(`[AI VIDEO ${jobId}] generating on the GPU (${options.durationSeconds}s ${options.resolution} ${options.aspectRatio}, ${options.images?.length || 0} image(s))`);
  let last = 0;
  const video = await generateOnGpu(options, signal, (percent) => {
    const progress = Math.max(1, Math.min(94, Math.round(percent * 0.94)));
    if (progress !== last) {
      last = progress;
      prisma.job.update({ where: { id: jobId }, data: { progress } }).catch(() => {});
    }
  });
  console.log(`[AI VIDEO ${jobId}] done on the GPU: ${(video.length / 1e6).toFixed(1)} MB in ${Math.round((Date.now() - startedAt) / 1000)}s`);
  await prisma.job.update({ where: { id: jobId }, data: { progress: 95 } });

  let finalVideo = video;
  if (voiceover && !signal.aborted) {
    const workDir = await fs.mkdtemp(path.join(process.env.TEMP_DIR || os.tmpdir(), "narration-"));
    try {
      const mp3 = await speak(voiceover, options.durationSeconds, workDir);
      finalVideo = await mixNarration(video, mp3, workDir);
      console.log(`[AI VIDEO ${jobId}] narration mixed in`);
    } catch (err: any) {
      console.warn(`[AI VIDEO ${jobId}] narration skipped, keeping the clip's own sound:`, err?.message || err);
    } finally {
      await fs.rm(workDir, { recursive: true, force: true }).catch(() => {});
    }
  }

  if (signal.aborted) throw new CancelledError();
  const project = await prisma.project.findUnique({ where: { id: projectId } });
  if (!project) throw new CancelledError();
  const stored = await StorageService.saveUpload(finalVideo, `ai_${Date.now()}.mp4`, "video/mp4");
  const processed = await processUploadedVideo(project, stored);
  if (!processed.ok) throw new Error(processed.error);
}

/** One call to the model; returns the mp4. Moves the progress bar from `lo` to `hi` meanwhile. */
async function generatePart(
  jobId: string,
  apiKey: string,
  input: string | object[],
  options: VeoOptions,
  partSeconds: number,
  signal: AbortSignal,
  lo: number,
  hi: number,
  label: string
): Promise<Buffer> {
  const body = JSON.stringify({
    model: VIDEO_MODEL,
    input,
    response_format: {
      type: "video",
      aspect_ratio: options.aspectRatio,
      duration: `${partSeconds}s`,
      resolution: options.resolution,
    },
  });

  // The call blocks until the video is ready; move the progress bar meanwhile.
  const startedAt = Date.now();
  const ticker = setInterval(() => {
    const progress = Math.min(hi, lo + Math.round(((Date.now() - startedAt) / EXPECTED_MS) * (hi - lo)));
    prisma.job.update({ where: { id: jobId }, data: { progress } }).catch(() => {});
  }, 5000);

  let status: number;
  let text: string;
  try {
    const imageCount = Array.isArray(input) ? input.length - 1 : 0;
    console.log(
      `[AI VIDEO ${jobId}] generating${label} with ${VIDEO_MODEL} (${partSeconds}s ${options.resolution} ${options.aspectRatio}${imageCount ? `, with ${imageCount} image(s)` : ""})`
    );
    ({ status, text } = await postJson(INTERACTIONS_URL, apiKey, body, signal));
  } finally {
    clearInterval(ticker);
  }

  let data: any = {};
  try {
    data = JSON.parse(text);
  } catch {
    /* not JSON */
  }
  const which = label ? ` (${label.trim()})` : "";
  if (status < 200 || status >= 300) {
    throw new Error(apiError(data, `Video generation failed${which} (HTTP ${status})`));
  }
  if (data.status && data.status !== "completed") {
    throw new Error(apiError(data, `Video generation${which} ended with status "${data.status}". Try rewording the prompt.`));
  }

  const video = findVideo(data);
  if (!video) {
    const said = findText(data);
    throw new Error(
      said
        ? `No video was returned${which}: ${said.slice(0, 300)}`
        : `No video was returned${which} (the prompt may have been blocked). Try rewording the prompt.`
    );
  }
  const buffer = Buffer.from(video, "base64");
  console.log(
    `[AI VIDEO ${jobId}] received${label} ${(buffer.length / 1e6).toFixed(1)} MB in ${Math.round((Date.now() - startedAt) / 1000)}s`
  );
  await prisma.job.update({ where: { id: jobId }, data: { progress: hi } }).catch(() => {});
  return buffer;
}

/** The last frame of a clip as base64 JPEG, to start the next part from. */
async function lastFrameJpeg(file: string, workDir: string): Promise<string> {
  const out = path.join(workDir, "last.jpg");
  await execFileAsync(FFMPEG_BIN, ["-y", "-v", "error", "-sseof", "-1", "-i", file, "-update", "1", "-q:v", "2", out]);
  return (await fs.readFile(out)).toString("base64");
}

/** Join clips end to end; copy the streams if they match, otherwise re-encode. */
async function joinParts(files: string[], workDir: string): Promise<Buffer> {
  const list = path.join(workDir, "list.txt");
  await fs.writeFile(list, files.map((f) => `file '${f.replace(/'/g, "'\\''")}'`).join("\n"));
  const out = path.join(workDir, "joined.mp4");
  const base = ["-y", "-v", "error", "-f", "concat", "-safe", "0", "-i", list];
  try {
    await execFileAsync(FFMPEG_BIN, [...base, "-c", "copy", "-movflags", "+faststart", out]);
  } catch {
    await execFileAsync(FFMPEG_BIN, [
      ...base,
      "-c:v", "libx264", "-preset", "veryfast", "-crf", "18", "-pix_fmt", "yuv420p",
      "-c:a", "aac", "-b:a", "192k", "-movflags", "+faststart", out,
    ]);
  }
  return fs.readFile(out);
}

/** Image parts, each preceded by a sentence saying what it is for (the API reads roles from the text). */
function buildImageParts(options: VeoOptions) {
  const parts: any[] = [];
  (options.images || []).forEach((img, i) => {
    parts.push({ type: "text", text: `IMAGE ${i + 1} is ${ROLE_NAMES[img.role]}:` });
    parts.push({ type: "image", data: img.data, mime_type: img.mimeType });
  });
  return parts;
}

/** What each attached image is for, in words the prompt planner can use. */
const ROLE_NAMES: Record<ImageRole, string> = {
  start: "the FIRST FRAME (the video starts exactly on it)",
  end: "the LAST FRAME (the video ends exactly on it)",
  ref: "a REFERENCE (a logo, product, person or style to reproduce exactly; not a frame of the video)",
  screen: "a SCREENSHOT (an app or website to show on a phone, laptop or monitor screen exactly as it is)",
};

const ENHANCER_INSTRUCTIONS = (o: VeoOptions) => `You are the prompt planner of an AI video tool, like the one inside Google Flow.
Rewrite the user's brief into ONE clear prompt for a video model that makes a ${o.durationSeconds}-second, ${o.aspectRatio} video with sound.

Attached to this request: ${o.images?.length ? `${o.images.length} image(s), each introduced by a line saying what it is for` : "no images"}. Look at them to describe them accurately. The video model gets the same images with the same roles but may number them differently, so refer to each image by what it shows (for example "the logo from the reference image"), not by its number.

Rules:
- Keep the user's style, characters, story, and any on-screen software screen exactly as they intend.
- Resolve contradictions using what is actually attached. If the brief talks about a previous clip, a final frame or a start frame but no such frame is attached, drop those instructions and treat this clip as self-contained.
- For every reference or screenshot say plainly how to use it (for example "show the app screenshot on the laptop screen in the final shot, sharp and unchanged"). Never let a reference image be the first frame or stay pasted on screen the whole time unless the brief clearly wants that.
- Write a timecoded shot plan that adds up to exactly ${o.durationSeconds} seconds, e.g. "[0-5s] ...", "[5-10s] ...". Describe action, camera and transitions concretely.
- Keep the same character design in every shot when characters appear.
- Copy any voiceover or dialogue word for word, in double quotes, and say who speaks it and in what tone. Do not shorten or rewrite it. If it is too long for ${o.durationSeconds} seconds, keep it anyway and ask for a slightly faster pace.
- Keep the user's negatives (no subtitles, no logos, no fade to black, etc.) as one short "Avoid:" line.
- Output only the final video prompt as plain text, under 2500 characters. No preamble, no markdown headings, no explanations.

USER BRIEF:
`;

/** Ask a text model to turn the brief into a shot plan. Falls back to the original prompt on any error. */
async function enhancePrompt(apiKey: string, prompt: string, options: VeoOptions, signal: AbortSignal) {
  try {
    const body = JSON.stringify({
      model: PROMPT_MODEL,
      input: [...buildImageParts(options), { type: "text", text: ENHANCER_INSTRUCTIONS(options) + prompt }],
    });
    const { status, text } = await postJson(INTERACTIONS_URL, apiKey, body, signal);
    let data: any = {};
    try {
      data = JSON.parse(text);
    } catch {
      /* not JSON */
    }
    const rewritten = findLastText(data).trim();
    if (status < 200 || status >= 300 || rewritten.length < 20) {
      console.warn(`[AI VIDEO] prompt enhancer skipped (HTTP ${status}): ${apiError(data, "no text returned")}`);
      return prompt;
    }
    console.log(`[AI VIDEO] enhanced prompt with ${PROMPT_MODEL}:\n${rewritten}`);
    return rewritten.slice(0, 4000);
  } catch (err: any) {
    if (err instanceof CancelledError) throw err;
    console.warn("[AI VIDEO] prompt enhancer failed, using the original prompt:", err?.message || err);
    return prompt;
  }
}

const GPU_PLANNER_INSTRUCTIONS = (o: VeoOptions) => {
  const screens = (o.images || []).filter((i) => i.role === "screen").length;
  return `You are the prompt planner of an AI video tool, like the one inside Google Flow.
The video model is LTX (open source). It makes one continuous ${o.durationSeconds}-second, ${o.aspectRatio} clip with sound from a text prompt. It cannot draw readable text, logos or software screens.
${
  screens
    ? `The user attached ${screens} SCREENSHOT(s) of software (numbered 1..${screens} in the order shown). They are NOT given to LTX: the tool puts each real screenshot full screen into the finished video automatically, with smooth fades, during the time windows you give in "screens". Place every window exactly where the brief or the voiceover talks about that screen - at the start, in the middle or at the end - and a screenshot may appear more than once. Follow timings the brief states (for example "during the final 5 seconds" of a 15-second clip is 10 to 15). If the brief only says what is said while the screen shows, estimate when those words are spoken (about 2.6 words a second). Windows must not overlap and should last at least 2 seconds.`
    : 'No screenshots are attached; set "screens" to [].'
}
Other attached images (first frame, last frame, references) are given to LTX as guides; they are introduced by a line saying what each is for.

Write the LTX prompt:
- One flowing paragraph in present tense, visual style first (for example "Flat 2D vector animation, clean white background, soft pastel colours..."), then the action in time order with concrete motion and camera.
- Keep the user's style, characters and story. Keep one consistent character design.
- Resolve contradictions using what is actually attached: if the brief talks about a previous clip or a final frame that is not attached, drop it and make the clip self-contained.
- Do not describe software screens, UI, text, logos, subtitles or captions. ${
    screens ? "During the screenshot windows, describe the scene calmly holding still (it will be covered by the real screen) so the cuts in and out look smooth." : ""
  }
- If the brief has its own animation / scene prompt, build on it: keep its style and scene, drop only "no text, no logos" phrases.
- Times like "0:30–0:45" in a brief headed "Clip 3 (0:30 – 0:45)" are times in the whole video: this clip runs 0 to ${o.durationSeconds} seconds, so subtract the clip's start time. If one screen is listed for the whole clip and the brief also asks for an animation, show the screen while the voiceover describes what is on it and the animation for the rest.
- Audio: the narration is recorded separately by a real voice, so the prompt must contain no speech, dialogue, voiceover text, singing, microphones or people talking to camera, and must not mention speech or music at all (LTX draws whatever words it reads); end it with "Clean animation without any written words. Quiet ambient sound."
- Put the exact words to be spoken (the voiceover / narration, copied word for word, without any directions) in "voiceover", or null if the brief has none.
- Under 1800 characters.

Answer with JSON only, no markdown: {"prompt": "...", "screens": [{"image": 1, "from": <seconds>, "to": <seconds>}], "voiceover": "..." or null}

USER BRIEF:
`;
};

/** GPU prompt planner: returns the LTX prompt and when the screenshots start, or null to send the prompt as it is. */
async function planGpuPrompt(apiKey: string, options: VeoOptions, signal: AbortSignal) {
  const brief = options.negativePrompt ? `${options.prompt}\n\nAvoid: ${options.negativePrompt}` : options.prompt;
  try {
    const body = JSON.stringify({
      model: PROMPT_MODEL,
      input: [...buildImageParts(options), { type: "text", text: GPU_PLANNER_INSTRUCTIONS(options) + brief }],
    });
    const { status, text } = await postJson(INTERACTIONS_URL, apiKey, body, signal);
    let data: any = {};
    try {
      data = JSON.parse(text);
    } catch {
      /* not JSON */
    }
    const answer = findLastText(data).trim();
    const json = answer.slice(answer.indexOf("{"), answer.lastIndexOf("}") + 1);
    const plan = JSON.parse(json || "{}");
    const prompt = String(plan.prompt || "").trim();
    if (status < 200 || status >= 300 || prompt.length < 20) {
      console.warn(`[AI VIDEO] GPU prompt planner skipped (HTTP ${status}): ${apiError(data, "no plan returned")}`);
      return null;
    }
    const screenTimes: ScreenTime[] | undefined = Array.isArray(plan.screens)
      ? plan.screens
          .map((w: any) => ({
            start: Math.max(0, Number(w?.from)),
            end: Math.min(options.durationSeconds, Number(w?.to)),
            image: Number.isFinite(Number(w?.image)) ? Math.max(0, Number(w.image) - 1) : undefined,
          }))
          .filter((w: ScreenTime) => Number.isFinite(w.start) && Number.isFinite(w.end) && w.end - w.start >= 0.8)
          .sort((x: ScreenTime, y: ScreenTime) => x.start - y.start)
      : undefined;
    const voiceover = typeof plan.voiceover === "string" && plan.voiceover.trim().length >= 5 ? plan.voiceover.trim() : null;
    console.log(`[AI VIDEO] GPU plan with ${PROMPT_MODEL} (screens ${JSON.stringify(screenTimes ?? "auto")}):\n${prompt}`);
    return { prompt: prompt.slice(0, 4000), screenTimes: screenTimes?.length ? screenTimes : undefined, voiceover };
  } catch (err: any) {
    if (err instanceof CancelledError) throw err;
    console.warn("[AI VIDEO] GPU prompt planner failed, using the original prompt:", err?.message || err);
    return null;
  }
}

/** The text of the model's final answer (skips thinking steps). */
function findLastText(data: any): string {
  if (typeof data?.output_text === "string") return data.output_text;
  const steps: any[] = data?.steps || [];
  for (let i = steps.length - 1; i >= 0; i--) {
    const step = steps[i];
    if (step?.type && !["model_output", "output", "model"].includes(step.type)) continue;
    const items = Array.isArray(step?.content) ? step.content : step?.content ? [step.content] : [];
    const text = items
      .filter((it: any) => it?.type === "text" && it.text)
      .map((it: any) => it.text)
      .join("\n");
    if (text.trim()) return text;
  }
  return findText(data);
}

/** The base64 mp4 from the interaction's output steps. */
function findVideo(data: any): string | null {
  for (const step of data?.steps || []) {
    const items = Array.isArray(step?.content) ? step.content : step?.content ? [step.content] : [];
    for (const item of items) {
      if (item?.type === "video" && typeof item.data === "string" && item.data.length) return item.data;
    }
  }
  return null;
}

/** Any text the model returned (often the reason it made no video). */
function findText(data: any): string {
  const parts: string[] = [];
  for (const step of data?.steps || []) {
    const items = Array.isArray(step?.content) ? step.content : step?.content ? [step.content] : [];
    for (const item of items) if (item?.type === "text" && item.text) parts.push(item.text);
  }
  return parts.join(" ").trim();
}

/** POST with no client-side header timeout (generation can take several minutes). */
function postJson(url: string, apiKey: string, body: string, signal: AbortSignal) {
  return new Promise<{ status: number; text: string }>((resolve, reject) => {
    if (signal.aborted) return reject(new CancelledError());
    const req = https.request(
      url,
      {
        method: "POST",
        headers: {
          "x-goog-api-key": apiKey,
          "Content-Type": "application/json",
          "Content-Length": Buffer.byteLength(body),
        },
        timeout: MAX_WAIT_MS,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (c) => chunks.push(c));
        res.on("end", () => resolve({ status: res.statusCode || 0, text: Buffer.concat(chunks).toString("utf8") }));
        res.on("error", reject);
      }
    );
    const onAbort = () => {
      req.destroy();
      reject(new CancelledError());
    };
    signal.addEventListener("abort", onAbort, { once: true });
    req.on("timeout", () => req.destroy(new Error("Video generation took too long. Please try again.")));
    req.on("error", (e) => (signal.aborted ? reject(new CancelledError()) : reject(e)));
    req.on("close", () => signal.removeEventListener("abort", onAbort));
    req.end(body);
  });
}

function apiError(body: any, fallback: string) {
  return body?.error?.message ? `${fallback}: ${body.error.message}` : fallback;
}
