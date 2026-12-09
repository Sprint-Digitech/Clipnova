import https from "node:https";
import prisma from "@/lib/db";
import StorageService from "@/lib/storage";
import { processUploadedVideo } from "@/lib/videoUpload";
import { trackJob, untrackJob } from "@/lib/queue";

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
export const VEO_DURATIONS = [4, 6, 8, 10, 15] as const;
export const VEO_RESOLUTIONS = ["720p", "1080p"] as const;

export interface VeoOptions {
  prompt: string;
  negativePrompt?: string;
  aspectRatio: "16:9" | "9:16";
  durationSeconds: (typeof VEO_DURATIONS)[number];
  resolution: (typeof VEO_RESOLUTIONS)[number];
  /** Optional photo the video starts on ("Frames" mode). Base64, no data: prefix. */
  startFrame?: VeoImage;
  /** Optional reference photos ("Ingredients": characters, products, UI screenshots). Up to 6. */
  references?: VeoImage[];
  /** Rewrite the prompt into a clean shot plan before generating (like Google Flow). Default true. */
  enhance?: boolean;
}

export interface VeoImage {
  data: string;
  mimeType: "image/jpeg" | "image/png";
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
      // Keep the photo itself out of the database; just note that one was sent.
      payload: JSON.stringify({
        ...options,
        startFrame: options.startFrame ? options.startFrame.mimeType : undefined,
        references: options.references?.length || undefined,
        model: VIDEO_MODEL,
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
      if (err instanceof CancelledError || abort.signal.aborted) {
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

  // The API has no role field for images: each photo is introduced in plain words right before it.
  const input = buildImageParts(options).length
    ? [...buildImageParts(options), { type: "text", text: promptText }]
    : promptText;

  const body = JSON.stringify({
    model: VIDEO_MODEL,
    input,
    response_format: {
      type: "video",
      aspect_ratio: options.aspectRatio,
      duration: `${options.durationSeconds}s`,
      resolution: options.resolution,
    },
  });

  // The call blocks until the video is ready; move the progress bar meanwhile.
  const startedAt = Date.now();
  const ticker = setInterval(() => {
    const progress = Math.min(90, 1 + Math.round(((Date.now() - startedAt) / EXPECTED_MS) * 89));
    prisma.job.update({ where: { id: jobId }, data: { progress } }).catch(() => {});
  }, 5000);

  let status: number;
  let text: string;
  try {
    console.log(
      `[AI VIDEO ${jobId}] generating with ${VIDEO_MODEL} (${options.durationSeconds}s ${options.resolution} ${options.aspectRatio}${options.startFrame ? ", start frame" : ""}${options.references?.length ? `, ${options.references.length} reference(s)` : ""})`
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
  if (status < 200 || status >= 300) {
    throw new Error(apiError(data, `Video generation failed (HTTP ${status})`));
  }
  if (data.status && data.status !== "completed") {
    throw new Error(apiError(data, `Video generation ended with status "${data.status}". Try rewording the prompt.`));
  }

  const video = findVideo(data);
  if (!video) {
    const said = findText(data);
    throw new Error(
      said
        ? `No video was returned: ${said.slice(0, 300)}`
        : "No video was returned (the prompt may have been blocked). Try rewording the prompt."
    );
  }
  const buffer = Buffer.from(video, "base64");
  console.log(`[AI VIDEO ${jobId}] received ${(buffer.length / 1e6).toFixed(1)} MB in ${Math.round((Date.now() - startedAt) / 1000)}s`);
  await prisma.job.update({ where: { id: jobId }, data: { progress: 95 } });

  if (signal.aborted) throw new CancelledError();
  const project = await prisma.project.findUnique({ where: { id: projectId } });
  if (!project) throw new CancelledError(); // project was deleted meanwhile

  const stored = await StorageService.saveUpload(buffer, `ai_${Date.now()}.mp4`, "video/mp4");
  const processed = await processUploadedVideo(project, stored);
  if (!processed.ok) throw new Error(processed.error);
}

/** Image parts, each preceded by a sentence saying what it is for (the API reads roles from the text). */
function buildImageParts(options: VeoOptions) {
  const parts: any[] = [];
  if (options.startFrame) {
    parts.push({
      type: "text",
      text: "START FRAME: the next image is the exact first frame of the video. Begin on it and animate from there.",
    });
    parts.push({ type: "image", data: options.startFrame.data, mime_type: options.startFrame.mimeType });
  }
  (options.references || []).forEach((img, i) => {
    parts.push({
      type: "text",
      text:
        `REFERENCE IMAGE ${i + 1}: the next image is a reference only (a character, object, style or software screen to reuse). ` +
        "It is NOT the first frame. Do not keep it pasted on screen; show it only where the prompt asks for it.",
    });
    parts.push({ type: "image", data: img.data, mime_type: img.mimeType });
  });
  return parts;
}

const ENHANCER_INSTRUCTIONS = (o: VeoOptions) => `You are the prompt planner of an AI video tool, like the one inside Google Flow.
Rewrite the user's brief into ONE clear prompt for a video model that makes a single ${o.durationSeconds}-second, ${o.aspectRatio} clip with sound.

Attached to this request: ${o.startFrame ? "a START FRAME image" : "NO start frame"}${
  o.references?.length ? ` and ${o.references.length} REFERENCE image(s), labelled REFERENCE IMAGE 1..${o.references.length}` : " and no reference images"
}. Look at them to describe them accurately.

Rules:
- Keep the user's style, characters, story, and any on-screen software screen exactly as they intend.
- Resolve contradictions using what is actually attached. If the brief talks about a previous clip, a final frame or a start frame but no START FRAME is attached, drop those instructions and treat this clip as self-contained.
- For every reference image say plainly how to use it (for example "use REFERENCE IMAGE 1 as the real software screen in the final shot, full screen, sharp and unchanged"). Never let a reference image be the first frame or stay pasted on screen the whole time unless the brief clearly wants that.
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
