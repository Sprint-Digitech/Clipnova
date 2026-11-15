import path from "path";
import type { Project } from "@prisma/client";
import prisma from "@/lib/db";
import StorageService, { StoredFile } from "@/lib/storage";
import MediaService from "@/lib/media";

export type ProcessResult =
  | { ok: true; project: Project; metadata: Awaited<ReturnType<typeof MediaService.probeVideo>>; file: StoredFile }
  | { ok: false; status: number; error: string };

/**
 * Validate a stored upload with ffprobe, make it stream-friendly, create the
 * thumbnail and attach it to the project (replacing any previous video).
 * Unusable files are deleted.
 */
export async function processUploadedVideo(project: Project, stored: StoredFile): Promise<ProcessResult> {
  const thumbFilename = `thumb_${path.parse(stored.filename).name}.jpg`;
  const thumbAbsolutePath = StorageService.getUploadPath(thumbFilename);

  let metadata;
  try {
    metadata = await MediaService.probeVideo(stored.absolutePath);
    if (!metadata.duration || metadata.duration <= 0) {
      throw new Error("Could not read the video duration. The file may be corrupt.");
    }

    // Make large files start and seek quickly in the browser
    await MediaService.optimizeForStreaming(stored.absolutePath);

    const thumbSeek = metadata.duration > 2 ? 1.0 : 0.0;
    await MediaService.generateThumbnail(stored.absolutePath, thumbAbsolutePath, thumbSeek);
  } catch (err: any) {
    await StorageService.deleteFile(stored.absolutePath);
    await StorageService.deleteFile(thumbAbsolutePath);
    const message = err?.message?.includes("No video stream") ? err.message : "The uploaded file is not a readable video.";
    return { ok: false, status: 400, error: message };
  }

  // Replacing the video invalidates the old captions and media files
  const previousFiles = [project.sourceVideo, project.thumbnailUrl]
    .map((url) => StorageService.resolvePublicUrl(url))
    .filter((p): p is string => Boolean(p));

  const [, updated] = await prisma.$transaction([
    prisma.captionSegment.deleteMany({ where: { projectId: project.id } }),
    prisma.project.update({
      where: { id: project.id },
      data: {
        sourceVideo: stored.publicUrl,
        thumbnailUrl: `/uploads/${thumbFilename}`,
        duration: metadata.duration,
        videoWidth: metadata.width,
        videoHeight: metadata.height,
        aspectRatio: metadata.aspectRatio,
        fps: metadata.fps,
        status: "READY",
      },
    }),
  ]);

  for (const oldPath of previousFiles) {
    await StorageService.deleteFile(oldPath);
  }

  return { ok: true, project: updated, metadata, file: stored };
}
