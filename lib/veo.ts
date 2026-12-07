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
  /** Optional photo to animate or use as a reference (base64, no data: prefix). */
  image?: { data: string; mimeType: "image/jpeg" | "image/png" };
}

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
      payload: JSON.stringify({ ...options, image: options.image ? options.image.mimeType : undefined, model: VIDEO_MODEL }),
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
  const promptText = options.negativePrompt
    ? `${options.prompt}\n\nAvoid: ${options.negativePrompt}`
    : options.prompt;
  // With a photo, the input is a list of parts: the image first, then the prompt.
  const input = options.image
    ? [
        { type: "image", data: options.image.data, mime_type: options.image.mimeType },
        { type: "text", text: promptText },
      ]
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
      `[AI VIDEO ${jobId}] generating with ${VIDEO_MODEL} (${options.durationSeconds}s ${options.resolution} ${options.aspectRatio}${options.image ? ", with photo" : ""})`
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
