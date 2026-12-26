import { NextRequest, NextResponse } from "next/server";
import prisma from "@/lib/db";
import { getSession } from "@/lib/auth";
import StorageService from "@/lib/storage";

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
      include: {
        captions: {
          orderBy: { index: "asc" },
        },
        audioTracks: true,
        jobs: {
          orderBy: { createdAt: "desc" },
          take: 5,
        },
      },
    });

    if (!project) {
      return NextResponse.json({ error: "Project not found" }, { status: 404 });
    }

    if (project.userId !== session.userId) {
      return NextResponse.json({ error: "Forbidden: You do not own this project" }, { status: 403 });
    }

    return NextResponse.json({ project });
  } catch (error: any) {
    console.error("Get project error:", error);
    return NextResponse.json({ error: "Failed to fetch project." }, { status: 500 });
  }
}

export async function PATCH(req: NextRequest, { params }: Params) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { id } = await params;

  try {
    const existing = await prisma.project.findUnique({
      where: { id },
      select: { userId: true },
    });

    if (!existing) {
      return NextResponse.json({ error: "Project not found" }, { status: 404 });
    }

    if (existing.userId !== session.userId) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const body = await req.json();
    const updateData: any = {};

    if (body.title !== undefined) updateData.title = String(body.title).trim() || "Untitled Project";
    if (body.aspectRatio !== undefined && ["9:16", "16:9", "1:1"].includes(body.aspectRatio)) {
      updateData.aspectRatio = body.aspectRatio;
    }
    // Move the video into an AI Studio project (or out of it with null)
    if (body.studioProjectId !== undefined) {
      if (body.studioProjectId === null) {
        updateData.studioProjectId = null;
      } else {
        const folder = await prisma.studioProject.findUnique({ where: { id: String(body.studioProjectId) } });
        if (!folder || folder.userId !== session.userId) {
          return NextResponse.json({ error: "Project not found" }, { status: 404 });
        }
        updateData.studioProjectId = folder.id;
        await prisma.studioProject.update({ where: { id: folder.id }, data: { updatedAt: new Date() } });
      }
    }
    if (body.editorState !== undefined) {
      updateData.editorState = typeof body.editorState === "string" 
        ? body.editorState 
        : JSON.stringify(body.editorState);
    }

    const updated = await prisma.project.update({
      where: { id },
      data: updateData,
    });

    return NextResponse.json({ project: updated });
  } catch (error: any) {
    console.error("Update project error:", error);
    return NextResponse.json({ error: "Failed to update project." }, { status: 500 });
  }
}

export async function DELETE(req: NextRequest, { params }: Params) {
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
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    // Clean up local media (source, thumbnail and rendered exports)
    const jobs = await prisma.job.findMany({
      where: { projectId: id, outputPath: { not: null } },
      select: { outputPath: true },
    });
    const files = [project.sourceVideo, project.thumbnailUrl, ...jobs.map((j) => j.outputPath)]
      .map((url) => StorageService.resolvePublicUrl(url))
      .filter((p): p is string => Boolean(p));
    for (const filePath of files) {
      await StorageService.deleteFile(filePath);
    }

    await prisma.project.delete({
      where: { id },
    });

    return NextResponse.json({ success: true, message: "Project deleted successfully" });
  } catch (error: any) {
    console.error("Delete project error:", error);
    return NextResponse.json({ error: "Failed to delete project." }, { status: 500 });
  }
}
