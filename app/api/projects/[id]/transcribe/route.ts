import { NextRequest, NextResponse } from "next/server";
import prisma from "@/lib/db";
import { getSession } from "@/lib/auth";
import JobService from "@/lib/queue";

interface Params {
  params: Promise<{ id: string }>;
}

export async function POST(req: NextRequest, { params }: Params) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { id } = await params;

  try {
    const project = await prisma.project.findUnique({
      where: { id },
    });

    if (!project) {
      return NextResponse.json({ error: "Project not found" }, { status: 404 });
    }

    if (project.userId !== session.userId) {
      return NextResponse.json({ error: "Forbidden: Not your project" }, { status: 403 });
    }

    if (!project.sourceVideo) {
      return NextResponse.json({ error: "No video found for this project. Please upload a video first." }, { status: 400 });
    }

    const body = await req.json().catch(() => ({}));
    const { modelSize = "tiny", wordsPerLine = 4 } = body;

    // Start background transcription job
    const jobId = await JobService.startTranscription(id, { modelSize, wordsPerLine });

    return NextResponse.json({
      success: true,
      jobId,
      message: "Transcription job started",
    });
  } catch (error: any) {
    console.error("Transcribe API error:", error);
    return NextResponse.json({ error: error.message || "Failed to start transcription" }, { status: 500 });
  }
}
