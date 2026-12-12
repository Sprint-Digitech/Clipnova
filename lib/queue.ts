import { spawn, ChildProcess } from "child_process";
import path from "path";
import fs from "fs/promises";
import prisma from "@/lib/db";
import StorageService from "@/lib/storage";
import { audioFxKey, normalizeVideoEdit } from "@/lib/videoEdit";
import { fixCaptionSpelling } from "@/lib/captionSpelling";

const PYTHON_PATH = process.env.PYTHON_PATH || "python";
const TRANSCRIBE_SCRIPT = path.resolve("./worker/transcribe.py");
const RENDER_SCRIPT = path.resolve("./worker/render.py");
const AUDIO_FX_SCRIPT = path.resolve("./worker/audio_fx.py");
const TEMP_DIR = path.resolve(process.env.TEMP_DIR || "./temp");

// Keep track of active processes for safe cancellation. Kept on globalThis so every
// route (and dev hot reloads) sees the same map.
// A running job is a worker process or anything else that can be stopped (e.g. a Veo request)
type Stoppable = { kill: (signal?: NodeJS.Signals) => unknown };
const globalJobs = globalThis as unknown as { __activeJobs?: Map<string, Stoppable> };
const activeJobs = (globalJobs.__activeJobs ??= new Map<string, Stoppable>());

/** Track a job that runs inside this server process instead of a Python worker. */
export function trackJob(jobId: string, stop: () => void) {
  activeJobs.set(jobId, { kill: () => stop() });
}

export function untrackJob(jobId: string) {
  activeJobs.delete(jobId);
}

interface WorkerHandlers {
  onSuccess: () => Promise<void>;
  onFailure: (message: string) => Promise<void>;
}

/**
 * Spawn a Python worker, stream its PROGRESS lines into the Job row and
 * report success/failure exactly once (including when python cannot start).
 */
function runWorker(jobId: string, label: string, args: string[], handlers: WorkerHandlers) {
  const child = spawn(PYTHON_PATH, args, {
    env: { ...process.env, PYTHONIOENCODING: "utf-8", PYTHONUNBUFFERED: "1" },
  });
  activeJobs.set(jobId, child);

  let stdoutBuffer = "";
  let stderrTail = "";
  let lastProgress = 0;
  let finished = false;

  const finish = async (ok: boolean, message = "") => {
    if (finished) return;
    finished = true;
    try {
      if (ok) await handlers.onSuccess();
      else await handlers.onFailure(message);
    } catch (err) {
      console.error(`[${label} ${jobId}] completion handler failed:`, err);
    } finally {
      // Only after the result is stored, so a PROCESSING job is always either
      // running here or orphaned (server restarted)
      activeJobs.delete(jobId);
    }
  };

  child.stdout.on("data", (data) => {
    stdoutBuffer += data.toString();
    const lines = stdoutBuffer.split(/\r?\n/);
    stdoutBuffer = lines.pop() ?? "";
    for (const line of lines) {
      if (!line.startsWith("PROGRESS:")) continue;
      const percent = parseInt(line.split(":")[1], 10);
      // Never move backwards and leave 100% for the completion handler
      if (isNaN(percent) || percent <= lastProgress || percent >= 100) continue;
      lastProgress = percent;
      prisma.job
        .updateMany({ where: { id: jobId, status: "PROCESSING" }, data: { progress: percent } })
        .catch(console.error);
    }
  });

  child.stderr.on("data", (data) => {
    const text = data.toString();
    stderrTail = (stderrTail + text).slice(-4000);
    console.error(`[${label} STDERR ${jobId}]`, text);
  });

  child.on("error", (err) => {
    finish(false, `Could not start worker (${PYTHON_PATH}): ${err.message}`);
  });

  child.on("close", (code, signal) => {
    if (code === 0) {
      finish(true);
      return;
    }
    const lastLines = stderrTail.trim().split(/\r?\n/).slice(-3).join(" | ");
    const reason = signal ? `killed by ${signal}` : `exit code ${code}`;
    finish(false, `${label} worker failed (${reason})${lastLines ? `: ${lastLines}` : ""}`);
  });
}

function sourceVideoPath(sourceVideo: string): string {
  return StorageService.getUploadPath(sourceVideo.replace(/^\/uploads\//, ""));
}

export interface AudioFxOptions {
  vocalRemover: boolean;
  noiseReduction: boolean;
  noiseStrength: "low" | "medium" | "high";
}

/** Thrown when an export needs processed audio that is not ready yet. */
export class AudioFxNotReadyError extends Error {}

async function fileExists(p: string | null): Promise<boolean> {
  if (!p) return false;
  try {
    await fs.access(p);
    return true;
  } catch {
    return false;
  }
}

/**
 * Latest AUDIO_FX job for this project, settings key and source video
 * (a re-uploaded video must not reuse audio processed from the old one).
 */
async function findAudioFxJob(projectId: string, key: string, sourceVideo: string, status?: string) {
  const jobs = await prisma.job.findMany({
    where: { projectId, type: "AUDIO_FX", ...(status ? { status } : {}) },
    orderBy: { createdAt: "desc" },
    take: 30,
  });
  for (const job of jobs) {
    const payload = parseJson<any>(job.payload, {});
    if (payload.key === key && payload.sourceVideo === sourceVideo) return job;
  }
  return null;
}

export const JobService = {
  /**
   * Start a speech transcription job for a project.
   */
  async startTranscription(
    projectId: string,
    options: {
      modelSize?: string;
      wordsPerLine?: number;
      language?: string | null;
      showInEnglishLetters?: boolean;
    } = {}
  ): Promise<string> {
    const project = await prisma.project.findUnique({
      where: { id: projectId },
    });

    if (!project || !project.sourceVideo) {
      throw new Error("Project or video source not found.");
    }

    const videoAbsolutePath = sourceVideoPath(project.sourceVideo);

    const job = await prisma.job.create({
      data: {
        projectId,
        type: "TRANSCRIPTION",
        status: "PROCESSING",
        progress: 5,
      },
    });

    await prisma.project.update({
      where: { id: projectId },
      data: { status: "TRANSCRIBING" },
    });

    await fs.mkdir(TEMP_DIR, { recursive: true });
    const outputJsonPath = path.join(TEMP_DIR, `transcription_${job.id}.json`);

    const args = [
      TRANSCRIBE_SCRIPT,
      "--video-path", videoAbsolutePath,
      "--output-json", outputJsonPath,
      "--model-size", options.modelSize || "auto",
      "--words-per-line", String(options.wordsPerLine || 4),
    ];

    if (options.language) {
      args.push("--language", options.language);
    }
    if (options.showInEnglishLetters) {
      args.push("--show-in-english-letters");
    }

    runWorker(job.id, "TRANSCRIBE", args, {
      onSuccess: async () => {
        try {
          const rawResult = await fs.readFile(outputJsonPath, "utf-8");
          const result = JSON.parse(rawResult);
          // Correct misspelt words (same words, same timings); unchanged if it cannot run
          const segments = await fixCaptionSpelling(Array.isArray(result.segments) ? result.segments : [], {
            language: result.language,
            romanHindi: !!options.showInEnglishLetters,
          });

          // Replace previous captions atomically
          await prisma.$transaction([
            prisma.captionSegment.deleteMany({ where: { projectId } }),
            prisma.captionSegment.createMany({
              data: segments.map((seg: any, idx: number) => ({
                projectId,
                index: idx,
                startTime: Number(seg.startTime) || 0,
                endTime: Number(seg.endTime) || 0,
                text: String(seg.text || ""),
                enabled: seg.enabled ?? true,
                wordsJson: JSON.stringify(seg.words || []),
                styleId: "default",
              })),
            }),
          ]);

          await prisma.job.update({
            where: { id: job.id },
            data: { status: "COMPLETED", progress: 100 },
          });
          await prisma.project.update({
            where: { id: projectId },
            data: { status: "READY" },
          });
        } catch (err: any) {
          console.error("Failed to import transcription output:", err);
          await prisma.job.update({
            where: { id: job.id },
            data: { status: "FAILED", error: `Could not read transcription result: ${err.message}` },
          });
          await prisma.project.update({ where: { id: projectId }, data: { status: "ERROR" } });
        } finally {
          await fs.unlink(outputJsonPath).catch(() => {});
        }
      },
      onFailure: async (message) => {
        const failed = await prisma.job.updateMany({
          where: { id: job.id, status: "PROCESSING" },
          data: { status: "FAILED", error: message },
        });
        // A cancelled job was already marked CANCELLED; leave the project as is
        if (failed.count > 0) {
          await prisma.project.update({ where: { id: projectId }, data: { status: "ERROR" } });
        }
        await fs.unlink(outputJsonPath).catch(() => {});
      },
    });

    return job.id;
  },

  /**
   * Start a video render export job.
   */
  async startRender(
    projectId: string,
    exportOptions: { resolution?: string; fps?: number } = {}
  ): Promise<string> {
    const project = await prisma.project.findUnique({
      where: { id: projectId },
      include: {
        captions: { orderBy: { index: "asc" } },
      },
    });

    if (!project || !project.sourceVideo) {
      throw new Error("Project or video source not found.");
    }

    const videoAbsolutePath = sourceVideoPath(project.sourceVideo);

    let editorStateObj: any = {};
    if (project.editorState) {
      try {
        editorStateObj = JSON.parse(project.editorState);
      } catch {
        editorStateObj = {};
      }
    }

    // Vocal remover / noise reduction: the export mixes the processed audio
    const videoEdit = normalizeVideoEdit(editorStateObj.video);
    const fxKey = audioFxKey(videoEdit);
    let processedAudio: string | null = null;
    if (fxKey) {
      const fxJob = await findAudioFxJob(projectId, fxKey, project.sourceVideo, "COMPLETED");
      processedAudio = StorageService.resolvePublicUrl(fxJob?.outputPath);
      if (!(await fileExists(processedAudio))) {
        throw new AudioFxNotReadyError(
          "Vocal remover / noise reduction is still processing. Wait until it shows Ready in the Video panel, then export."
        );
      }
    }

    // Voice-over (Voice panel): only an MP3 this project generated itself
    let voiceoverAudio: string | null = null;
    const voiceoverUrl = editorStateObj.audio?.voiceoverUrl;
    if (typeof voiceoverUrl === "string" && voiceoverUrl) {
      const voJob = await prisma.job.findFirst({
        where: { projectId, type: "VOICEOVER", status: "COMPLETED", outputPath: voiceoverUrl },
        select: { id: true },
      });
      const voPath = voJob ? StorageService.resolvePublicUrl(voiceoverUrl) : null;
      if (await fileExists(voPath)) voiceoverAudio = voPath;
      else console.warn(`[RENDER] Voice-over ${voiceoverUrl} is missing; exporting without it.`);
    }

    const job = await prisma.job.create({
      data: {
        projectId,
        type: "RENDER",
        status: "PROCESSING",
        progress: 5,
      },
    });

    await prisma.project.update({
      where: { id: projectId },
      data: { status: "RENDERING" },
    });

    const outputMp4Filename = `rendered_${Date.now()}_${job.id}.mp4`;
    const outputMp4Path = StorageService.getExportPath(outputMp4Filename);
    await fs.mkdir(TEMP_DIR, { recursive: true });
    const captionsJsonPath = path.join(TEMP_DIR, `render_payload_${job.id}.json`);

    const renderPayload = {
      segments: project.captions.map((c) => ({
        id: c.id,
        index: c.index,
        startTime: c.startTime,
        endTime: c.endTime,
        text: c.text,
        enabled: c.enabled,
        words: parseJson(c.wordsJson, []),
        styleOverrides: parseStyleOverrides(c),
      })),
      style: editorStateObj.style || {},
      hook: editorStateObj.hook || {},
      audio: editorStateObj.audio || {},
      video: videoEdit,
      processedAudio,
      voiceoverAudio,
    };

    await fs.writeFile(captionsJsonPath, JSON.stringify(renderPayload, null, 2));

    const resolution = exportOptions.resolution === "720p" ? "720p" : "1080p";
    const fps = exportOptions.fps === 60 ? 60 : 30;

    const args = [
      RENDER_SCRIPT,
      "--video-path", videoAbsolutePath,
      "--captions-json", captionsJsonPath,
      "--output-mp4", outputMp4Path,
      "--resolution", resolution,
      "--fps", String(fps),
    ];

    runWorker(job.id, "RENDER", args, {
      onSuccess: async () => {
        await prisma.job.update({
          where: { id: job.id },
          data: {
            status: "COMPLETED",
            progress: 100,
            outputPath: `/exports/${outputMp4Filename}`,
          },
        });
        await prisma.project.update({ where: { id: projectId }, data: { status: "COMPLETED" } });
        await fs.unlink(captionsJsonPath).catch(() => {});
      },
      onFailure: async (message) => {
        await prisma.job.updateMany({
          where: { id: job.id, status: "PROCESSING" },
          data: { status: "FAILED", error: message },
        });
        await prisma.project.update({ where: { id: projectId }, data: { status: "READY" } });
        await fs.unlink(captionsJsonPath).catch(() => {});
        await fs.unlink(outputMp4Path).catch(() => {});
      },
    });

    return job.id;
  },

  /**
   * Return the processed-audio job for these settings, starting one if needed.
   * Reuses a finished result (if its file still exists) or a job still running.
   */
  async startAudioFx(projectId: string, options: AudioFxOptions) {
    const project = await prisma.project.findUnique({ where: { id: projectId } });
    if (!project || !project.sourceVideo) {
      throw new Error("Project or video source not found.");
    }
    const key = audioFxKey(normalizeVideoEdit(options));
    if (!key) throw new Error("Enable vocal remover or noise reduction first.");
    const sourceVideo = project.sourceVideo;

    const done = await findAudioFxJob(projectId, key, sourceVideo, "COMPLETED");
    if (done && (await fileExists(StorageService.resolvePublicUrl(done.outputPath)))) return done;

    const running = await findAudioFxJob(projectId, key, sourceVideo, "PROCESSING");
    if (running && activeJobs.has(running.id)) return running;

    const job = await prisma.job.create({
      data: {
        projectId,
        type: "AUDIO_FX",
        status: "PROCESSING",
        progress: 2,
        payload: JSON.stringify({ key, sourceVideo, ...options }),
      },
    });

    const outputFilename = `audiofx_${Date.now()}_${job.id}.m4a`;
    const outputPath = StorageService.getUploadPath(outputFilename);
    const args = [
      AUDIO_FX_SCRIPT,
      "--video-path", sourceVideoPath(sourceVideo),
      "--output", outputPath,
      "--noise-strength", options.noiseStrength,
    ];
    if (options.vocalRemover) args.push("--vocal-remover");
    if (options.noiseReduction) args.push("--noise-reduction");

    runWorker(job.id, "AUDIO_FX", args, {
      onSuccess: async () => {
        await prisma.job.update({
          where: { id: job.id },
          data: { status: "COMPLETED", progress: 100, outputPath: `/uploads/${outputFilename}` },
        });
      },
      onFailure: async (message) => {
        await prisma.job.updateMany({
          where: { id: job.id, status: "PROCESSING" },
          data: { status: "FAILED", error: message.replace(/^AUDIO_FX worker failed \([^)]*\): ?/, "") || message },
        });
        await fs.unlink(outputPath).catch(() => {});
      },
    });

    return job;
  },

  /** True while this server process is still running the job's worker. */
  isJobRunning(jobId: string): boolean {
    return activeJobs.has(jobId);
  },

  /**
   * Cancel an active background job safely.
   */
  async cancelJob(jobId: string): Promise<boolean> {
    const child = activeJobs.get(jobId);
    if (child) {
      await prisma.job.update({
        where: { id: jobId },
        data: { status: "CANCELLED" },
      });
      child.kill("SIGTERM");
      activeJobs.delete(jobId);
      return true;
    }
    return false;
  },
};

function parseJson<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

/**
 * Per-segment style overrides live in the styleOverrides column; older rows stored
 * the JSON in styleId, so read that as a fallback.
 */
export function parseStyleOverrides(seg: { styleOverrides?: string | null; styleId?: string | null }) {
  if (seg.styleOverrides) return parseJson(seg.styleOverrides, undefined);
  if (seg.styleId && seg.styleId.startsWith("{")) return parseJson(seg.styleId, undefined);
  return undefined;
}

export default JobService;
