import { NextRequest, NextResponse } from "next/server";
import path from "path";
import prisma from "@/lib/db";
import { getSession } from "@/lib/auth";
import StorageService from "@/lib/storage";
import MediaService from "@/lib/media";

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

    const formData = await req.formData();
    const file = formData.get("file") as File | null;

    if (!file) {
      return NextResponse.json({ error: "No video file provided" }, { status: 400 });
    }

    // Convert file to Node Buffer
    const arrayBuffer = await file.arrayBuffer();
    const buffer = Buffer.from(arrayBuffer);

    // Securely save uploaded file
    const stored = await StorageService.saveUpload(buffer, file.name, file.type || "video/mp4");

    // Probe video metadata using local ffprobe
    const metadata = await MediaService.probeVideo(stored.absolutePath);

    // Generate video thumbnail
    const thumbFilename = `thumb_${path.parse(stored.filename).name}.jpg`;
    const thumbAbsolutePath = StorageService.getUploadPath(thumbFilename);
    const thumbSeek = metadata.duration > 2 ? 1.0 : 0.0;
    
    await MediaService.generateThumbnail(stored.absolutePath, thumbAbsolutePath, thumbSeek);
    const thumbUrl = `/uploads/${thumbFilename}`;

    // Update project with real video metadata
    const updated = await prisma.project.update({
      where: { id },
      data: {
        sourceVideo: stored.publicUrl,
        thumbnailUrl: thumbUrl,
        duration: metadata.duration,
        videoWidth: metadata.width,
        videoHeight: metadata.height,
        aspectRatio: metadata.aspectRatio,
        fps: metadata.fps,
        status: "READY",
      },
    });

    return NextResponse.json({
      project: updated,
      metadata,
      file: stored,
    });
  } catch (error: any) {
    console.error("Upload video error:", error);
    return NextResponse.json({ error: error.message || "Failed to process video upload" }, { status: 500 });
  }
}
