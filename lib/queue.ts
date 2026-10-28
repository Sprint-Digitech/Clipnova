import { spawn } from "child_process";
import path from "path";
import fs from "fs/promises";
import prisma from "@/lib/db";
import StorageService from "@/lib/storage";

const PYTHON_PATH = process.env.PYTHON_PATH || "python";
const TRANSCRIBE_SCRIPT = path.resolve("./worker/transcribe.py");
const TEMP_DIR = path.resolve(process.env.TEMP_DIR || "./temp");

// Keep track of active processes for safe cancellation
const activeJobs = new Map<string, any>();

export const JobService = {
  /**
   * Start a speech transcription job for a project.
   */
  async startTranscription(
    projectId: string,
    options: { modelSize?: string; wordsPerLine?: number } = {}
  ): Promise<string> {
    const project = await prisma.project.findUnique({
      where: { id: projectId },
    });

    if (!project || !project.sourceVideo) {
      throw new Error("Project or video source not found.");
    }

    // Convert public URL to absolute file path
    const videoFilename = project.sourceVideo.replace(/^\/uploads\//, "");
    const videoAbsolutePath = StorageService.getUploadPath(videoFilename);

    // Create database Job record
    const job = await prisma.job.create({
      data: {
        projectId,
        type: "TRANSCRIPTION",
        status: "PROCESSING",
        progress: 5,
      },
    });

    const outputJsonPath = path.join(TEMP_DIR, `transcription_${job.id}.json`);

    // Spawn Python worker asynchronously
    const args = [
      TRANSCRIBE_SCRIPT,
      "--video-path", videoAbsolutePath,
      "--output-json", outputJsonPath,
      "--model-size", options.modelSize || "tiny",
      "--words-per-line", String(options.wordsPerLine || 4),
    ];

    const child = spawn(PYTHON_PATH, args);
    activeJobs.set(job.id, child);

    child.stdout.on("data", async (data) => {
      const text = data.toString();
      const lines = text.split("\n");
      for (const line of lines) {
        if (line.startsWith("PROGRESS:")) {
          const parts = line.split(":");
          const percent = parseInt(parts[1], 10);
          if (!isNaN(percent)) {
            await prisma.job.update({
              where: { id: job.id },
              data: { progress: percent },
            }).catch(console.error);
          }
        }
      }
    });

    child.stderr.on("data", (data) => {
      console.error(`[WORKER STDERR ${job.id}]`, data.toString());
    });

    child.on("close", async (code) => {
      activeJobs.delete(job.id);

      if (code === 0) {
        try {
          // Read transcription output JSON
          const rawResult = await fs.readFile(outputJsonPath, "utf-8");
          const result = JSON.parse(rawResult);

          // Clear previous captions
          await prisma.captionSegment.deleteMany({
            where: { projectId },
          });

          // Insert newly generated caption segments into database
          if (result.segments && result.segments.length > 0) {
            await prisma.captionSegment.createMany({
              data: result.segments.map((seg: any, idx: number) => ({
                projectId,
                index: idx,
                startTime: seg.startTime,
                endTime: seg.endTime,
                text: seg.text,
                enabled: seg.enabled ?? true,
                wordsJson: JSON.stringify(seg.words || []),
                styleId: "default",
              })),
            });
          }

          // Mark job as completed and update project
          await prisma.job.update({
            where: { id: job.id },
            data: { status: "COMPLETED", progress: 100 },
          });

          await prisma.project.update({
            where: { id: projectId },
            data: { status: "READY" },
          });

          // Clean up temp json
          await fs.unlink(outputJsonPath).catch(() => {});
        } catch (err: any) {
          console.error("Failed to parse worker output:", err);
          await prisma.job.update({
            where: { id: job.id },
            data: { status: "FAILED", error: err.message },
          });
        }
      } else {
        await prisma.job.update({
          where: { id: job.id },
          data: { status: "FAILED", error: `Worker exited with error code ${code}` },
        });
      }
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

    const videoFilename = project.sourceVideo.replace(/^\/uploads\//, "");
    const videoAbsolutePath = StorageService.getUploadPath(videoFilename);

    // Create database Job record
    const job = await prisma.job.create({
      data: {
        projectId,
        type: "RENDER",
        status: "PROCESSING",
        progress: 5,
      },
    });

    const outputMp4Filename = `rendered_${Date.now()}_${job.id}.mp4`;
    const outputMp4Path = StorageService.getExportPath(outputMp4Filename);
    const captionsJsonPath = path.join(TEMP_DIR, `render_payload_${job.id}.json`);

    let editorStateObj: any = {};
    if (project.editorState) {
      try {
        editorStateObj = typeof project.editorState === "string" 
          ? JSON.parse(project.editorState) 
          : project.editorState;
      } catch (e) {
        editorStateObj = {};
      }
    }

    const renderPayload = {
      segments: project.captions.map((c) => ({
        ...c,
        words: typeof c.wordsJson === "string" ? JSON.parse(c.wordsJson) : [],
      })),
      style: editorStateObj.style || {},
      hook: editorStateObj.hook || {},
      audio: editorStateObj.audio || {},
    };

    await fs.writeFile(captionsJsonPath, JSON.stringify(renderPayload, null, 2));

    const RENDER_SCRIPT = path.resolve("./worker/render.py");
    const args = [
      RENDER_SCRIPT,
      "--video-path", videoAbsolutePath,
      "--captions-json", captionsJsonPath,
      "--output-mp4", outputMp4Path,
    ];

    const child = spawn(PYTHON_PATH, args);
    activeJobs.set(job.id, child);

    child.stdout.on("data", async (data) => {
      const text = data.toString();
      const lines = text.split("\n");
      for (const line of lines) {
        if (line.startsWith("PROGRESS:")) {
          const parts = line.split(":");
          const percent = parseInt(parts[1], 10);
          if (!isNaN(percent)) {
            await prisma.job.update({
              where: { id: job.id },
              data: { progress: percent },
            }).catch(console.error);
          }
        }
      }
    });

    child.stderr.on("data", (data) => {
      console.error(`[RENDER WORKER STDERR ${job.id}]`, data.toString());
    });

    child.on("close", async (code) => {
      activeJobs.delete(job.id);

      if (code === 0) {
        await prisma.job.update({
          where: { id: job.id },
          data: {
            status: "COMPLETED",
            progress: 100,
            outputPath: `/exports/${outputMp4Filename}`,
          },
        });
        await fs.unlink(captionsJsonPath).catch(() => {});
      } else {
        await prisma.job.update({
          where: { id: job.id },
          data: { status: "FAILED", error: `Render worker failed with code ${code}` },
        });
      }
    });

    return job.id;
  },

  /**
   * Cancel an active background job safely.
   */
  async cancelJob(jobId: string): Promise<boolean> {
    const child = activeJobs.get(jobId);
    if (child) {
      child.kill("SIGTERM");
      activeJobs.delete(jobId);
      await prisma.job.update({
        where: { id: jobId },
        data: { status: "CANCELLED" },
      });
      return true;
    }
    return false;
  },
};

export default JobService;
