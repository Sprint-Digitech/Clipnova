import { spawn, ChildProcess } from "child_process";
import path from "path";
import fs from "fs/promises";
import prisma from "@/lib/db";
import StorageService from "@/lib/storage";

const PYTHON_PATH = process.env.PYTHON_PATH || "python";
const TRANSCRIBE_SCRIPT = path.resolve("./worker/transcribe.py");
const RENDER_SCRIPT = path.resolve("./worker/render.py");
const TEMP_DIR = path.resolve(process.env.TEMP_DIR || "./temp");

// Keep track of active processes for safe cancellation
const activeJobs = new Map<string, ChildProcess>();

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
    activeJobs.delete(jobId);
    try {
      if (ok) await handlers.onSuccess();
      else await handlers.onFailure(message);
    } catch (err) {
      console.error(`[${label} ${jobId}] completion handler failed:`, err);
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
          const segments = Array.isArray(result.segments) ? result.segments : [];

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
        await prisma.job.updateMany({
          where: { id: job.id, status: "PROCESSING" },
          data: { status: "FAILED", error: message },
        });
        await prisma.project.update({ where: { id: projectId }, data: { status: "ERROR" } });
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

    let editorStateObj: any = {};
    if (project.editorState) {
      try {
        editorStateObj = JSON.parse(project.editorState);
      } catch {
        editorStateObj = {};
      }
    }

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
