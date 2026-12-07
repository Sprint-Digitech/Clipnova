import prisma from "@/lib/db";
import StorageService from "@/lib/storage";
import { processUploadedVideo } from "@/lib/videoUpload";
import { trackJob, untrackJob } from "@/lib/queue";

/**
 * AI video generation with Google Veo through the Gemini API.
 * The request is a long-running operation: start it, poll until done, then
 * download the mp4 and attach it to the project like an uploaded video.
 */

const API_BASE = "https://generativelanguage.googleapis.com/v1beta";
const POLL_INTERVAL_MS = 10_000;
const MAX_WAIT_MS = 15 * 60 * 1000;
const EXPECTED_MS = 90_000; // typical generation time, used for the progress bar

export const VEO_MODELS = {
  fast: process.env.VEO_FAST_MODEL || "veo-3.1-fast-generate-preview",
  standard: process.env.VEO_MODEL || "veo-3.1-generate-preview",
};

export const VEO_DURATIONS = [4, 6, 8] as const;

export interface VeoOptions {
  prompt: string;
  negativePrompt?: string;
  aspectRatio: "16:9" | "9:16";
  durationSeconds: (typeof VEO_DURATIONS)[number];
  resolution: "720p" | "1080p";
  quality: "fast" | "standard";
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
      payload: JSON.stringify(options),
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
        console.error(`[VEO ${job.id}] failed:`, err);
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
  const headers = { "x-goog-api-key": apiKey, "Content-Type": "application/json" };
  const model = VEO_MODELS[options.quality];

  const parameters: Record<string, unknown> = {
    aspectRatio: options.aspectRatio,
    durationSeconds: options.durationSeconds,
    resolution: options.resolution,
  };
  if (options.negativePrompt) parameters.negativePrompt = options.negativePrompt;

  const startRes = await fetch(`${API_BASE}/models/${model}:predictLongRunning`, {
    method: "POST",
    headers,
    body: JSON.stringify({ instances: [{ prompt: options.prompt }], parameters }),
    signal,
  });
  const started = await startRes.json().catch(() => ({}));
  if (!startRes.ok || !started.name) {
    throw new Error(apiError(started, `Veo request failed (HTTP ${startRes.status})`));
  }
  console.log(`[VEO ${jobId}] started ${started.name} with ${model}`);

  // Poll the operation
  const startedAt = Date.now();
  let op: any = started;
  while (!op.done) {
    if (Date.now() - startedAt > MAX_WAIT_MS) throw new Error("Video generation took too long. Please try again.");
    await sleep(POLL_INTERVAL_MS, signal);
    const pollRes = await fetch(`${API_BASE}/${started.name}`, { headers, signal });
    op = await pollRes.json().catch(() => ({}));
    if (!pollRes.ok) throw new Error(apiError(op, `Could not check generation status (HTTP ${pollRes.status})`));
    const progress = Math.min(90, 1 + Math.round(((Date.now() - startedAt) / EXPECTED_MS) * 89));
    await prisma.job.update({ where: { id: jobId }, data: { progress } });
  }

  if (op.error) throw new Error(op.error.message || "Video generation failed.");
  const result = op.response?.generateVideoResponse;
  const uri: string | undefined = result?.generatedSamples?.[0]?.video?.uri;
  if (!uri) {
    const reasons: string[] = result?.raiMediaFilteredReasons || [];
    throw new Error(
      reasons.length
        ? `Google blocked this video: ${reasons.join(" ")} Try rewording the prompt.`
        : "Veo returned no video. Try rewording the prompt."
    );
  }

  // Download the mp4 (the file link needs the API key too)
  const fileRes = await fetch(uri, { headers: { "x-goog-api-key": apiKey }, redirect: "follow", signal });
  if (!fileRes.ok) throw new Error(`Could not download the generated video (HTTP ${fileRes.status}).`);
  const buffer = Buffer.from(await fileRes.arrayBuffer());
  await prisma.job.update({ where: { id: jobId }, data: { progress: 95 } });

  if (signal.aborted) throw new CancelledError();
  const project = await prisma.project.findUnique({ where: { id: projectId } });
  if (!project) throw new CancelledError(); // project was deleted meanwhile

  const stored = await StorageService.saveUpload(buffer, `veo_${Date.now()}.mp4`, "video/mp4");
  const processed = await processUploadedVideo(project, stored);
  if (!processed.ok) throw new Error(processed.error);
}

function apiError(body: any, fallback: string) {
  return body?.error?.message ? `${fallback}: ${body.error.message}` : fallback;
}

function sleep(ms: number, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    if (signal.aborted) return reject(new CancelledError());
    const t = setTimeout(resolve, ms);
    signal.addEventListener("abort", () => {
      clearTimeout(t);
      reject(new CancelledError());
    }, { once: true });
  });
}
