import { NextRequest, NextResponse } from "next/server";
import { spawn } from "child_process";
import path from "path";
import fs from "fs/promises";
import prisma from "@/lib/db";
import { getSession } from "@/lib/auth";
import StorageService from "@/lib/storage";
import { findShotClips, readShotTrims } from "@/lib/reelClips";

interface Params {
  params: Promise<{ id: string }>;
}

const PYTHON_PATH = process.env.PYTHON_PATH || "python";
const PROJECT_ROOT = path.resolve(".");
const SCRIPT_PATH = path.join(PROJECT_ROOT, "worker", "reel_analyze.py");
const TEMP_DIR = path.resolve(process.env.TEMP_DIR || "./temp");

export async function POST(req: NextRequest, { params }: Params) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { id: projectId } = await params;
  try {
    const project = await prisma.project.findUnique({ where: { id: projectId } });
    if (!project) return NextResponse.json({ error: "Project not found" }, { status: 404 });
    if (project.userId !== session.userId) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

    const body = await req.json();
    const analysisJobId = String(body.analysisJobId || "");
    const selectedShots: number[] = Array.isArray(body.selectedShots)
      ? [...new Set<number>(body.selectedShots.map(Number).filter((n: number) => Number.isInteger(n) && n > 0))]
      : [];
    if (!analysisJobId || selectedShots.length === 0) {
      return NextResponse.json({ error: "Select one or more reference shots to replace." }, { status: 400 });
    }

    const analysisJob = await prisma.job.findUnique({ where: { id: analysisJobId } });
    if (!analysisJob || analysisJob.projectId !== projectId || analysisJob.type !== "REEL_ANALYZE" ||
        analysisJob.status !== "COMPLETED") {
      return NextResponse.json({ error: "Reference shot analysis expired. Analyze the reel again." }, { status: 404 });
    }
    const summary = JSON.parse(analysisJob.payload || "{}");
    const validShots = new Set<number>((summary.shots || []).map((shot: { index: number }) => Number(shot.index)));
    if (selectedShots.some((shot: number) => !validShots.has(shot))) {
      return NextResponse.json({ error: "One or more selected shots are invalid." }, { status: 400 });
    }

    const safeJobId = path.basename(analysisJobId);
    const referencePath = path.join(TEMP_DIR, `reel_ref_${safeJobId}.mp4`);
    const analysisPath = path.join(TEMP_DIR, `reel_${safeJobId}.json`);
    await Promise.all([fs.access(referencePath), fs.access(analysisPath)]);

    // Each selected shot uses the clip the user picked for it; shots without one use the project video
    const allClips = await findShotClips(safeJobId);
    const trims = await readShotTrims(safeJobId);
    const shotClips: Record<string, { path: string; start: number }> = {};
    for (const shot of selectedShots) {
      const clip = allClips.get(shot);
      if (clip) shotClips[String(shot)] = { path: clip, start: trims[String(shot)] || 0 };
    }
    const needsProjectVideo = selectedShots.some((shot) => !shotClips[String(shot)]);
    let replacementPath: string | null = null;
    if (needsProjectVideo) {
      if (!project.sourceVideo) {
        return NextResponse.json({ error: "Add your own clip to each shot you want to replace." }, { status: 400 });
      }
      replacementPath = StorageService.getUploadPath(project.sourceVideo.replace(/^\/uploads\//, ""));
      await fs.access(replacementPath);
    }

    const job = await prisma.job.create({
      data: {
        projectId,
        type: "REEL_RENDER",
        status: "PROCESSING",
        progress: 1,
        payload: JSON.stringify({ analysisJobId, selectedShots, stage: "Preparing selected shot replacements" }),
      },
    });
    const outputName = `reel_${Date.now()}_${job.id}.mp4`;
    const outputPath = StorageService.getExportPath(outputName);
    const args = [
      SCRIPT_PATH,
      "--video-path", referencePath,
      "--output", analysisPath,
      "--selected-shots", selectedShots.join(","),
      "--shot-clips", JSON.stringify(shotClips),
      "--render-output", outputPath,
    ];
    if (replacementPath) args.push("--replacement-clip-path", replacementPath);
    const child = spawn(PYTHON_PATH, args, {
      cwd: PROJECT_ROOT,
      env: { ...process.env, PYTHONIOENCODING: "utf-8", PYTHONUNBUFFERED: "1" },
    });

    let stdoutBuffer = "";
    let stderrTail = "";
    let progressQueue = Promise.resolve();
    let lastProgress = 1;
    let finished = false;
    const finish = async (ok: boolean, message = "") => {
      if (finished) return;
      finished = true;
      await progressQueue;
      if (ok) {
        await prisma.job.update({
          where: { id: job.id },
          data: { status: "COMPLETED", progress: 100, outputPath: `/exports/${outputName}` },
        });
      } else {
        await prisma.job.updateMany({
          where: { id: job.id, status: "PROCESSING" },
          data: { status: "FAILED", error: message || "Shot replacement failed." },
        });
        await fs.unlink(outputPath).catch(() => {});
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
          data: { progress: lastProgress, payload: JSON.stringify({ analysisJobId, selectedShots, stage: message }) },
        })).then(() => undefined).catch((err) => console.error("Shot replacement progress update failed:", err));
      }
    });
    child.stderr.on("data", (data: Buffer) => {
      const text = data.toString();
      stderrTail = (stderrTail + text).slice(-4000);
      console.error(`[REEL_RENDER ${job.id}]`, text);
    });
    child.on("error", (err) => void finish(false, `Could not start renderer (${PYTHON_PATH}): ${err.message}`));
    child.on("close", (code, signal) => {
      if (code === 0) return void finish(true);
      const reason = signal ? `stopped by ${signal}` : `exit code ${code}`;
      const details = stderrTail.trim().split(/\r?\n/).slice(-3).join(" | ");
      void finish(false, `Shot replacement failed (${reason})${details ? `: ${details}` : ""}`);
    });

    return NextResponse.json({ jobId: job.id });
  } catch (error: any) {
    console.error("Shot replacement error:", error);
    return NextResponse.json({ error: error.message || "Failed to start shot replacement." }, { status: 500 });
  }
}
