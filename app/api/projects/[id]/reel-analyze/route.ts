import { NextRequest, NextResponse } from "next/server";
import { spawn } from "child_process";
import path from "path";
import fs from "fs/promises";
import prisma from "@/lib/db";
import { getSession } from "@/lib/auth";
import { ALLOWED_VIDEO_TYPES, MAX_FILE_SIZE } from "@/lib/storage";
import { findShotClips, readShotTrims, removeShotClips } from "@/lib/reelClips";

interface Params {
  params: Promise<{ id: string }>;
}

const PYTHON_PATH = process.env.PYTHON_PATH || "python";
const PROJECT_ROOT = path.resolve(".");
const SCRIPT_PATH = path.join(PROJECT_ROOT, "worker", "reel_analyze.py");
const TEMP_DIR = path.resolve(process.env.TEMP_DIR || "./temp");

// Analyses saved by an older analyzer (different clip detection) are not restored;
// must match ANALYSIS_VERSION in worker/reel_analyze.py
const ANALYSIS_VERSION = 2;

// A job that has not reported progress for this long was interrupted (server restart)
const STALE_JOB_MS = 10 * 60 * 1000;

function parsePayload(raw: string | null): any {
  if (!raw) return {};
  try {
    return JSON.parse(raw);
  } catch {
    return {};
  }
}

/** Mark a PROCESSING job whose worker is gone as failed so the panel does not wait forever. */
async function settleStale<T extends { id: string; status: string; updatedAt: Date; error: string | null }>(job: T): Promise<T> {
  if (job.status !== "PROCESSING" || Date.now() - job.updatedAt.getTime() < STALE_JOB_MS) return job;
  const error = "Processing was interrupted. Please run it again.";
  await prisma.job.updateMany({ where: { id: job.id, status: "PROCESSING" }, data: { status: "FAILED", error } });
  return { ...job, status: "FAILED", error };
}

/**
 * Current Reel session of this project: the latest reference analysis (if its files
 * still exist) and the latest shot replacement made from it. Lets the panel restore
 * itself after switching tabs or reloading the page. `clips` lists the shots that
 * already have the user's own clip and `trims` where each of those clips starts.
 */
export async function GET(_req: NextRequest, { params }: Params) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { id: projectId } = await params;
  const project = await prisma.project.findUnique({ where: { id: projectId }, select: { userId: true } });
  if (!project) return NextResponse.json({ error: "Project not found" }, { status: 404 });
  if (project.userId !== session.userId) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  try {
    const latest = await prisma.job.findFirst({
      where: { projectId, type: "REEL_ANALYZE" },
      orderBy: { createdAt: "desc" },
    });
    if (!latest) return NextResponse.json({ analysis: null, render: null, clips: [], trims: {} });

    const analysisJob = await settleStale(latest);
    if (analysisJob.status === "COMPLETED") {
      const safeId = path.basename(analysisJob.id);
      const filesExist = await Promise.all([
        fs.access(path.join(TEMP_DIR, `reel_ref_${safeId}.mp4`)),
        fs.access(path.join(TEMP_DIR, `reel_${safeId}.json`)),
      ]).then(() => true, () => false);
      if (!filesExist) return NextResponse.json({ analysis: null, render: null, clips: [], trims: {} });
      let version = 1;
      try {
        version = Number(JSON.parse(await fs.readFile(path.join(TEMP_DIR, `reel_${safeId}.json`), "utf-8")).version) || 1;
      } catch {
        version = 1;
      }
      if (version < ANALYSIS_VERSION) {
        return NextResponse.json({ analysis: null, render: null, clips: [], trims: {}, outdated: true });
      }
    }

    let render = null;
    if (analysisJob.status === "COMPLETED") {
      const renders = await prisma.job.findMany({
        where: { projectId, type: "REEL_RENDER", createdAt: { gte: analysisJob.createdAt } },
        orderBy: { createdAt: "desc" },
        take: 10,
      });
      const match = renders.find((r) => parsePayload(r.payload).analysisJobId === analysisJob.id);
      if (match) {
        const settled = await settleStale(match);
        render = {
          id: settled.id,
          status: settled.status,
          progress: settled.progress,
          error: settled.error,
          outputPath: settled.outputPath,
          payload: parsePayload(settled.payload),
        };
      }
    }

    const clips = analysisJob.status === "COMPLETED"
      ? [...(await findShotClips(analysisJob.id)).keys()].sort((a, b) => a - b)
      : [];
    const trims = analysisJob.status === "COMPLETED" ? await readShotTrims(analysisJob.id) : {};

    return NextResponse.json({
      clips,
      trims,
      analysis: {
        id: analysisJob.id,
        status: analysisJob.status,
        progress: analysisJob.progress,
        error: analysisJob.error,
        payload: parsePayload(analysisJob.payload),
      },
      render,
    });
  } catch (error: any) {
    console.error("Reel session lookup error:", error);
    return NextResponse.json({ error: "Could not load the Reel session." }, { status: 500 });
  }
}

/** Analyze a reference reel and return individually replaceable shot slots. */
export async function POST(req: NextRequest, { params }: Params) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { id: projectId } = await params;
  const project = await prisma.project.findUnique({ where: { id: projectId } });
  if (!project) return NextResponse.json({ error: "Project not found" }, { status: 404 });
  if (project.userId !== session.userId) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  let jobId: string | null = null;
  let referencePath: string | null = null;
  let analysisPath: string | null = null;
  let spritePath: string | null = null;
  try {
    const form = await req.formData();
    const reference = form.get("reference");
    if (!reference || typeof reference === "string" || reference.size === 0) {
      return NextResponse.json({ error: "Choose a reference reel first." }, { status: 400 });
    }
    if (reference.size > MAX_FILE_SIZE) {
      return NextResponse.json({ error: "Reference reel exceeds the 500MB limit." }, { status: 413 });
    }
    const mimeType = reference.type || "video/mp4";
    if (!ALLOWED_VIDEO_TYPES.includes(mimeType)) {
      return NextResponse.json({ error: "Choose an MP4, MOV, WebM, or MKV reel." }, { status: 400 });
    }

    await fs.mkdir(TEMP_DIR, { recursive: true });

    // A fresh reference replaces the last unfinished Reel session for this project.
    const oldJobs = await prisma.job.findMany({
      where: { projectId, type: "REEL_ANALYZE", status: { in: ["COMPLETED", "FAILED", "CANCELLED"] } },
      orderBy: { createdAt: "desc" },
      take: 10,
      select: { id: true },
    });
    for (const old of oldJobs) {
      if (old.id === jobId) continue;
      await Promise.all([
        fs.unlink(path.join(TEMP_DIR, `reel_ref_${old.id}.mp4`)).catch(() => {}),
        fs.unlink(path.join(TEMP_DIR, `reel_${old.id}.json`)).catch(() => {}),
        fs.unlink(path.join(TEMP_DIR, `reel_${old.id}.jpg`)).catch(() => {}),
        removeShotClips(old.id),
      ]);
    }

    const job = await prisma.job.create({
      data: {
        projectId,
        type: "REEL_ANALYZE",
        status: "PROCESSING",
        progress: 1,
        payload: JSON.stringify({ stage: "Analyzing reference shots" }),
      },
    });
    jobId = job.id;
    referencePath = path.join(TEMP_DIR, `reel_ref_${job.id}.mp4`);
    analysisPath = path.join(TEMP_DIR, `reel_${job.id}.json`);
    spritePath = path.join(TEMP_DIR, `reel_${job.id}.jpg`);
    await fs.writeFile(referencePath, Buffer.from(await reference.arrayBuffer()), { flag: "wx" });

    const child = spawn(PYTHON_PATH, [SCRIPT_PATH, "--video-path", referencePath, "--output", analysisPath], {
      cwd: PROJECT_ROOT,
      env: { ...process.env, PYTHONIOENCODING: "utf-8", PYTHONUNBUFFERED: "1" },
    });
    let stdoutBuffer = "";
    let stderrTail = "";
    let progressQueue = Promise.resolve();
    let lastProgress = 1;
    let finished = false;

    const cleanInputs = async () => {
      if (referencePath) await fs.unlink(referencePath).catch(() => {});
      if (analysisPath) await fs.unlink(analysisPath).catch(() => {});
      if (spritePath) await fs.unlink(spritePath).catch(() => {});
    };
    const finish = async (ok: boolean, message = "") => {
      if (finished) return;
      finished = true;
      await progressQueue;
      if (ok) {
        try {
          const analysis = JSON.parse(await fs.readFile(analysisPath!, "utf-8"));
          const payload = {
            shotCount: analysis.shots?.length ?? ((analysis.cuts?.length || 0) + 1),
            shots: analysis.shots || [],
            cuts: analysis.cuts?.length || 0,
            dissolves: analysis.transitions?.length || 0,
            overlays: analysis.overlay?.length || 0,
            width: analysis.width,
            height: analysis.height,
            fps: analysis.fps,
            duration: analysis.duration,
          };
          await prisma.job.update({
            where: { id: job.id },
            data: { status: "COMPLETED", progress: 100, payload: JSON.stringify(payload) },
          });
          if (spritePath) await fs.unlink(spritePath).catch(() => {});
        } catch (err: any) {
          await prisma.job.updateMany({
            where: { id: job.id, status: "PROCESSING" },
            data: { status: "FAILED", error: `Could not load shot analysis: ${err.message}` },
          });
          await cleanInputs();
        }
      } else {
        await prisma.job.updateMany({
          where: { id: job.id, status: "PROCESSING" },
          data: { status: "FAILED", error: message || "Reel analysis failed." },
        });
        await cleanInputs();
      }
    };

    child.stdout.on("data", (data: Buffer) => {
      stdoutBuffer += data.toString();
      const lines = stdoutBuffer.split(/\r?\n/);
      stdoutBuffer = lines.pop() || "";
      for (const line of lines) {
        if (!line.startsWith("PROGRESS:")) continue;
        const [_, rawPercent, ...messageParts] = line.split(":");
        lastProgress = Math.max(lastProgress, Math.min(99, Number(rawPercent) || 1));
        const message = messageParts.join(":").slice(0, 160);
        progressQueue = progressQueue.then(() => prisma.job.updateMany({
          where: { id: job.id, status: "PROCESSING" },
          data: { progress: lastProgress, payload: JSON.stringify({ stage: message }) },
        })).then(() => undefined).catch((err) => console.error("Reel analysis progress update failed:", err));
      }
    });
    child.stderr.on("data", (data: Buffer) => {
      const text = data.toString();
      stderrTail = (stderrTail + text).slice(-4000);
      console.error(`[REEL_ANALYZE ${job.id}]`, text);
    });
    child.on("error", (err) => void finish(false, `Could not start analyzer (${PYTHON_PATH}): ${err.message}`));
    child.on("close", (code, signal) => {
      if (code === 0) return void finish(true);
      const reason = signal ? `stopped by ${signal}` : `exit code ${code}`;
      const details = stderrTail.trim().split(/\r?\n/).slice(-3).join(" | ");
      void finish(false, `Reel analyzer failed (${reason})${details ? `: ${details}` : ""}`);
    });

    return NextResponse.json({ jobId: job.id });
  } catch (error: any) {
    if (referencePath) await fs.unlink(referencePath).catch(() => {});
    if (analysisPath) await fs.unlink(analysisPath).catch(() => {});
    if (spritePath) await fs.unlink(spritePath).catch(() => {});
    if (jobId) {
      await prisma.job.updateMany({
        where: { id: jobId, status: "PROCESSING" },
        data: { status: "FAILED", error: error.message || "Failed to start shot analysis." },
      }).catch(() => {});
    }
    console.error("Reel analysis error:", error);
    return NextResponse.json({ error: error.message || "Failed to start Reel Analyze." }, { status: 500 });
  }
}
