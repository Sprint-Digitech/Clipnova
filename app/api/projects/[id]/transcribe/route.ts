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
    const {
      modelSize = "auto",
      wordsPerLine = 4,
      language = null,
      showInEnglishLetters = false,
    } = body;

    // "auto" lets the worker pick its default (large-v3-turbo, GPU when available)
    const allowedModels = ["auto", "tiny", "base", "small", "medium", "large-v3", "large-v3-turbo"];
    const safeLanguage =
      typeof language === "string" && /^[a-z]{2,3}$/.test(language) ? language : null;

    // Start background transcription job
    const jobId = await JobService.startTranscription(id, {
      modelSize: allowedModels.includes(modelSize) ? modelSize : "auto",
      wordsPerLine: Math.min(8, Math.max(1, parseInt(wordsPerLine, 10) || 4)),
      language: safeLanguage,
      showInEnglishLetters: showInEnglishLetters === true,
    });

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
