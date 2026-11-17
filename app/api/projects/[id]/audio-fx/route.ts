import { NextRequest, NextResponse } from "next/server";
import prisma from "@/lib/db";
import { getSession } from "@/lib/auth";
import JobService from "@/lib/queue";

interface Params {
  params: Promise<{ id: string }>;
}

/**
 * Start (or reuse) processing of the clip audio for the Video panel's
 * "Vocal remover" and "Reduce noise" tools. Returns the job; poll /api/jobs/:id.
 */
export async function POST(req: NextRequest, { params }: Params) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { id } = await params;

  try {
    const project = await prisma.project.findUnique({
      where: { id },
      select: { userId: true, sourceVideo: true },
    });
    if (!project) {
      return NextResponse.json({ error: "Project not found" }, { status: 404 });
    }
    if (project.userId !== session.userId) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }
    if (!project.sourceVideo) {
      return NextResponse.json({ error: "Upload a video first." }, { status: 400 });
    }

    const body = await req.json().catch(() => ({}));
    const vocalRemover = Boolean(body.vocalRemover);
    const noiseReduction = Boolean(body.noiseReduction);
    const noiseStrength = ["low", "medium", "high"].includes(body.noiseStrength) ? body.noiseStrength : "medium";
    if (!vocalRemover && !noiseReduction) {
      return NextResponse.json({ error: "Enable vocal remover or noise reduction first." }, { status: 400 });
    }

    const job = await JobService.startAudioFx(id, { vocalRemover, noiseReduction, noiseStrength });
    return NextResponse.json({
      job: {
        id: job.id,
        status: job.status,
        progress: job.progress,
        outputPath: job.outputPath,
        error: job.error,
      },
    });
  } catch (error: any) {
    console.error("Audio FX API error:", error);
    return NextResponse.json({ error: error.message || "Failed to start audio processing" }, { status: 500 });
  }
}
