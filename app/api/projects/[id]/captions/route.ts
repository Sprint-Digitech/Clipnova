import { NextRequest, NextResponse } from "next/server";
import prisma from "@/lib/db";
import { getSession } from "@/lib/auth";
import { parseStyleOverrides } from "@/lib/queue";

interface Params {
  params: Promise<{ id: string }>;
}

export async function GET(req: NextRequest, { params }: Params) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { id } = await params;

  try {
    const project = await prisma.project.findUnique({
      where: { id },
      select: { userId: true },
    });

    if (!project) {
      return NextResponse.json({ error: "Project not found" }, { status: 404 });
    }

    if (project.userId !== session.userId) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const segments = await prisma.captionSegment.findMany({
      where: { projectId: id },
      orderBy: { index: "asc" },
    });

    const parsedSegments = segments.map((seg) => {
      let words = [];
      try {
        words = JSON.parse(seg.wordsJson);
      } catch (e) {
        words = [];
      }
      return {
        ...seg,
        words,
        styleOverrides: parseStyleOverrides(seg),
      };
    });

    return NextResponse.json({ segments: parsedSegments });
  } catch (error: any) {
    console.error("Get captions error:", error);
    return NextResponse.json({ error: "Failed to fetch captions" }, { status: 500 });
  }
}

export async function PUT(req: NextRequest, { params }: Params) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { id } = await params;

  try {
    const project = await prisma.project.findUnique({
      where: { id },
      select: { userId: true },
    });

    if (!project) {
      return NextResponse.json({ error: "Project not found" }, { status: 404 });
    }

    if (project.userId !== session.userId) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const { segments } = await req.json();

    if (!Array.isArray(segments)) {
      return NextResponse.json({ error: "Segments must be an array" }, { status: 400 });
    }

    // Atomic transaction: replace existing segments with updated list
    await prisma.$transaction([
      prisma.captionSegment.deleteMany({
        where: { projectId: id },
      }),
      prisma.captionSegment.createMany({
        data: segments.map((seg: any, idx: number) => ({
          projectId: id,
          index: idx,
          startTime: Number(seg.startTime) || 0,
          endTime: Number(seg.endTime) || 0,
          text: String(seg.text || ""),
          enabled: seg.enabled !== false,
          wordsJson: typeof seg.words === "string" ? seg.words : JSON.stringify(seg.words || []),
          styleId: "default",
          styleOverrides:
            seg.styleOverrides && Object.keys(seg.styleOverrides).length > 0
              ? JSON.stringify(seg.styleOverrides)
              : null,
        })),
      }),
    ]);

    return NextResponse.json({ success: true, message: "Captions updated successfully" });
  } catch (error: any) {
    console.error("Update captions error:", error);
    return NextResponse.json({ error: "Failed to update captions" }, { status: 500 });
  }
}
