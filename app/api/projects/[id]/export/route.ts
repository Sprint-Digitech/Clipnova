import { NextRequest, NextResponse } from "next/server";
import prisma from "@/lib/db";
import { getSession } from "@/lib/auth";
import JobService, { AudioFxNotReadyError } from "@/lib/queue";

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
      return NextResponse.json({ error: "No video found for this project." }, { status: 400 });
    }

    const body = await req.json().catch(() => ({}));
    const { resolution = "1080p", fps = 30 } = body;

    const jobId = await JobService.startRender(id, { resolution, fps });

    return NextResponse.json({
      success: true,
      jobId,
      message: "Render job dispatched",
    });
  } catch (error: any) {
    if (error instanceof AudioFxNotReadyError) {
      return NextResponse.json({ error: error.message }, { status: 409 });
    }
    console.error("Export API error:", error);
    return NextResponse.json({ error: error.message || "Failed to start render" }, { status: 500 });
  }
}
