import http from "node:http";
import fs from "node:fs";
import type { VeoOptions } from "@/lib/veo";

/**
 * Free AI video on our own GPU: LTX-2.5 (picture and sound together) run by the clipnova-ltx
 * worker. The worker listens on a Unix socket in the shared data folder, so nothing is exposed
 * on the network; it pauses the HR model while a video is made and wakes it afterwards.
 */

const DIR = process.env.VIDEO_WORKER_DIR || "/data/ltx";
const SOCKET = `${DIR}/worker.sock`;
const TOKEN_FILE = `${DIR}/token`;
const MAX_WAIT_MS = 45 * 60 * 1000;

export const GPU_VIDEO_MODEL = "LTX-2.5 (own GPU)";

export function gpuVideoConfigured() {
  return fs.existsSync(SOCKET) && fs.existsSync(TOKEN_FILE);
}

export class GpuCancelledError extends Error {}

function token() {
  return fs.readFileSync(TOKEN_FILE, "utf8").trim();
}

function call(method: string, path: string, body?: object, raw = false): Promise<{ status: number; data: any }> {
  return new Promise((resolve, reject) => {
    const payload = body ? JSON.stringify(body) : undefined;
    const req = http.request(
      {
        socketPath: SOCKET,
        path,
        method,
        headers: {
          Authorization: `Bearer ${token()}`,
          ...(payload ? { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(payload) } : {}),
        },
        timeout: 120_000,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (c) => chunks.push(c));
        res.on("error", reject);
        res.on("end", () => {
          const buf = Buffer.concat(chunks);
          if (raw && res.statusCode === 200) return resolve({ status: 200, data: buf });
          let data: any = {};
          try {
            data = JSON.parse(buf.toString("utf8"));
          } catch {
            /* not JSON */
          }
          resolve({ status: res.statusCode || 0, data });
        });
      }
    );
    req.on("timeout", () => req.destroy(new Error("The video server did not answer.")));
    req.on("error", (e: any) =>
      reject(e?.code === "ENOENT" || e?.code === "ECONNREFUSED" ? new Error("The GPU video server is not running.") : e)
    );
    req.end(payload);
  });
}

/**
 * Make the whole video on the GPU (any length up to 30 s, with start / end / reference images).
 * `onProgress` gets 0-100. Returns the mp4 (with sound).
 */
export async function generateOnGpu(
  options: VeoOptions,
  signal: AbortSignal,
  onProgress: (percent: number, note?: string) => void
): Promise<Buffer> {
  // The worker takes up to 4000 characters: keep the "Avoid" part and shorten the prompt if needed
  const avoid = options.negativePrompt ? `\n\nAvoid: ${options.negativePrompt}`.slice(0, 1000) : "";
  const prompt = options.prompt.slice(0, 4000 - avoid.length) + avoid;
  const created = await call("POST", "/jobs", {
    prompt,
    durationSeconds: options.durationSeconds,
    aspectRatio: options.aspectRatio,
    resolution: options.resolution,
    images: options.images || [],
    ...(options.screenTimes?.length ? { screenTimes: options.screenTimes } : {}),
  });
  if (created.status !== 200) {
    throw new Error(created.data?.detail ? String(created.data.detail) : `The GPU video server refused the job (HTTP ${created.status}).`);
  }
  const id = created.data.id as string;

  const startedAt = Date.now();
  try {
    for (;;) {
      if (signal.aborted) throw new GpuCancelledError();
      if (Date.now() - startedAt > MAX_WAIT_MS) throw new Error("Video generation took too long. Please try again.");
      await new Promise((r) => setTimeout(r, 3000));
      const { status, data } = await call("GET", `/jobs/${id}`);
      if (status === 404) throw new Error("The GPU video server lost the job (it may have restarted). Please try again.");
      if (data.status === "done") break;
      if (data.status === "failed") throw new Error(data.error || "Video generation failed.");
      if (data.status === "cancelled") throw new GpuCancelledError();
      onProgress(data.progress || 0, data.status === "queued" && data.position ? `waiting (#${data.position})` : undefined);
    }
    const video = await call("GET", `/jobs/${id}/video`, undefined, true);
    if (video.status !== 200 || !Buffer.isBuffer(video.data)) throw new Error("Could not download the finished video.");
    return video.data;
  } finally {
    // Cancels it if still running; otherwise lets the worker delete its copy.
    call("DELETE", `/jobs/${id}`).catch(() => {});
  }
}
