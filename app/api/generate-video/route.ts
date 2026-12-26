import { NextRequest, NextResponse } from "next/server";
import prisma from "@/lib/db";
import { getSession } from "@/lib/auth";
import JobService from "@/lib/queue";
import { startVeoGeneration, veoConfigured, VEO_DURATIONS, VeoOptions, IMAGE_ROLES, ImageRole } from "@/lib/veo";
import { gpuVideoConfigured } from "@/lib/gpuVideo";

const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const MAX_IMAGES = 6;

/** Is AI video generation available on this server? */
export async function GET() {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const gpu = gpuVideoConfigured();
  const gemini = veoConfigured();
  return NextResponse.json({ enabled: gpu || gemini, gpu, gemini });
}

/**
 * Generate a video from a text prompt with Gemini Omni.
 * Body: { prompt, negativePrompt?, title?, aspectRatio: "16:9"|"9:16", durationSeconds: 4|6|8|10|15|30 (30 = two 15 s parts),
 *         resolution?: "360p"|"720p"|"1080p" (360p Gemini only), images?: ["data:image/jpeg;base64,...", ...] (max 6),
 *         imageRoles?: ("start"|"end"|"ref"|"screen")[] (one per image),
 *         enhance?: boolean (Gemini only, default true: rewrite the prompt first) }
 *       The older form { startFrame? | image?: dataURL, references?: dataURL[] } is also accepted.
 * Creates a project and a VIDEO_GENERATION job; poll /api/jobs/<job.id> until COMPLETED.
 */
export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const body = await req.json().catch(() => ({}));
  // "gpu" = free (LTX-2.5 on our own GPU), "gemini" = paid API. Default: gpu when it is running.
  const provider: "gpu" | "gemini" =
    body.provider === "gemini" || body.provider === "gpu" ? body.provider : gpuVideoConfigured() ? "gpu" : "gemini";
  if (provider === "gpu" ? !gpuVideoConfigured() : !veoConfigured()) {
    return NextResponse.json(
      { error: provider === "gpu" ? "The free GPU video server is not running right now." : "Gemini video generation is not set up on this server." },
      { status: 503 }
    );
  }
  const prompt = String(body.prompt || "").trim();
  if (prompt.length < 5) {
    return NextResponse.json({ error: "Describe the video you want (at least a few words)." }, { status: 400 });
  }
  if (prompt.length > 20000) {
    return NextResponse.json({ error: "The prompt is too long (20000 characters max)." }, { status: 400 });
  }

  const aspectRatio = body.aspectRatio === "16:9" ? "16:9" : "9:16";
  const durationSeconds = VEO_DURATIONS.includes(Number(body.durationSeconds) as any)
    ? (Number(body.durationSeconds) as VeoOptions["durationSeconds"])
    : 8;
  // 360p (cheap drafts) is Gemini only; the GPU makes 720p then
  const resolution =
    body.resolution === "1080p" ? "1080p" : body.resolution === "360p" && provider === "gemini" ? "360p" : "720p";
  const negativePrompt = String(body.negativePrompt || "").trim().slice(0, 1000) || undefined;

  // Optional photos, sent as data URLs (the browser resizes them to JPEG first).
  // `images` is a list with `imageRoles`. The older { startFrame | image, references[] } form is also accepted.
  let rawImages: unknown[];
  let rawRoles: unknown[];
  if (Array.isArray(body.images)) {
    rawImages = body.images;
    rawRoles = Array.isArray(body.imageRoles) ? body.imageRoles : [];
  } else {
    const start = body.startFrame || body.image;
    const refs: unknown[] = Array.isArray(body.references) ? body.references : [];
    rawImages = [...(start ? [start] : []), ...refs];
    rawRoles = [...(start ? ["start"] : []), ...refs.map(() => "ref")];
  }
  if (rawImages.length > MAX_IMAGES) {
    return NextResponse.json({ error: `Attach at most ${MAX_IMAGES} images.` }, { status: 400 });
  }
  // Optional roles, one per image: "start" (first frame), "end" (last frame), "ref" (logo, product,
  // person or style to copy). Missing or invalid roles: the first image is the start, the rest refs.
  const images: NonNullable<VeoOptions["images"]> = [];
  for (const [index, raw] of rawImages.entries()) {
    const match = /^data:(image\/(?:jpeg|png));base64,([A-Za-z0-9+/=]+)$/.exec(String(raw));
    if (!match) {
      return NextResponse.json({ error: "Images must be JPEG or PNG." }, { status: 400 });
    }
    if ((match[2].length * 3) / 4 > MAX_IMAGE_BYTES) {
      return NextResponse.json({ error: "An image is too large (10 MB max each)." }, { status: 400 });
    }
    const role = IMAGE_ROLES.includes(rawRoles[index] as ImageRole)
      ? (rawRoles[index] as ImageRole)
      : index === 0
        ? "start"
        : "ref";
    images.push({ mimeType: match[1] as "image/jpeg" | "image/png", data: match[2], role });
  }
  // At most one first frame and one last frame; extra ones become references.
  for (const role of ["start", "end"] as const) {
    images.filter((img) => img.role === role).slice(1).forEach((img) => (img.role = "ref"));
  }
  // The model allows 10 s at most per call with two or more images. 30 s is made in 10 s parts.
  if (provider === "gemini" && images.length >= 2 && durationSeconds === 15) {
    return NextResponse.json(
      { error: "With two or more images pick 10 seconds or less, or 30 seconds." },
      { status: 400 }
    );
  }
  const enhance = body.enhance !== false;

  // One generation at a time on this server (each one costs money and takes minutes)
  const running = await prisma.job.findMany({
    where: { type: "VIDEO_GENERATION", status: "PROCESSING" },
    select: { id: true },
  });
  if (running.some((j) => JobService.isJobRunning(j.id))) {
    return NextResponse.json(
      { error: "Another AI video is being generated right now. Please wait for it to finish." },
      { status: 409 }
    );
  }

  const title = String(body.title || "").trim().slice(0, 120) || `AI: ${prompt.slice(0, 60)}`;
  // The AI Studio project (folder) the video is made in, if it is the user's
  let studioProjectId: string | null = null;
  if (typeof body.studioProjectId === "string" && body.studioProjectId) {
    const folder = await prisma.studioProject.findUnique({ where: { id: body.studioProjectId } });
    if (folder && folder.userId === session.userId) {
      studioProjectId = folder.id;
      await prisma.studioProject.update({ where: { id: folder.id }, data: { updatedAt: new Date() } });
    }
  }
  const project = await prisma.project.create({
    data: { userId: session.userId, title, aspectRatio, status: "DRAFT", studioProjectId },
  });

  try {
    const job = await startVeoGeneration(project.id, {
      provider,
      prompt,
      negativePrompt,
      aspectRatio,
      durationSeconds,
      resolution,
      images: images.length ? images : undefined,
      enhance,
    });
    return NextResponse.json({ project, job }, { status: 202 });
  } catch (error: any) {
    console.error("Start video generation error:", error);
    await prisma.project.delete({ where: { id: project.id } }).catch(() => {});
    return NextResponse.json({ error: "Could not start video generation." }, { status: 500 });
  }
}
