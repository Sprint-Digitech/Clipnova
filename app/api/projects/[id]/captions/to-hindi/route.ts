import { NextRequest, NextResponse } from "next/server";
import prisma from "@/lib/db";
import { getSession } from "@/lib/auth";
import { convertCaptionsToHindi } from "@/lib/captionSpelling";

interface Params {
  params: Promise<{ id: string }>;
}

/** Turns the editor's current captions into Hindi (Devanagari), word for word; timings stay the same. */
export async function POST(req: NextRequest, { params }: Params) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { id } = await params;
  const project = await prisma.project.findUnique({ where: { id }, select: { userId: true } });
  if (!project) return NextResponse.json({ error: "Project not found" }, { status: 404 });
  if (project.userId !== session.userId) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  if (!process.env.GEMINI_API_KEY) {
    return NextResponse.json({ error: "Hindi conversion is not set up on this server (GEMINI_API_KEY is missing)." }, { status: 503 });
  }

  const body = await req.json().catch(() => ({}));
  const segments: { id: string; words: { word: string }[] }[] = Array.isArray(body.segments)
    ? body.segments
        .filter((s: any) => s && typeof s.id === "string" && Array.isArray(s.words))
        .map((s: any) => ({ id: s.id, words: s.words.map((w: any) => ({ word: String(w?.word ?? "") })) }))
    : [];
  if (!segments.length) return NextResponse.json({ segments: [], failed: 0 });

  try {
    const out = await convertCaptionsToHindi(segments);
    return NextResponse.json({
      segments: out.segments.map((s) => ({ id: s.id, words: s.words!.map((w) => w.word) })),
      failed: out.failed,
    });
  } catch (err: any) {
    return NextResponse.json({ error: err?.message || "Hindi conversion failed" }, { status: 500 });
  }
}
