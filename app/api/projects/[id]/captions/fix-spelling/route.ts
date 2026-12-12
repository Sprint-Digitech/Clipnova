import { NextRequest, NextResponse } from "next/server";
import prisma from "@/lib/db";
import { getSession } from "@/lib/auth";
import { fixCaptionSpelling } from "@/lib/captionSpelling";

interface Params {
  params: Promise<{ id: string }>;
}

/** Hindi words in Roman letters: the captions are Hinglish. */
const HINGLISH = /\b(?:hai|hain|mein|nahi|aur|ka|ki|ke|ko|se|kya|karte|karo|hota|hoti|jaata|yeh|ye|wo|bhi|toh|pe|par)\b/gi;

/** Corrects the spelling of the editor's current captions (same words, same timings). */
export async function POST(req: NextRequest, { params }: Params) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { id } = await params;
  const project = await prisma.project.findUnique({ where: { id }, select: { userId: true } });
  if (!project) return NextResponse.json({ error: "Project not found" }, { status: 404 });
  if (project.userId !== session.userId) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  if (!process.env.GEMINI_API_KEY) {
    return NextResponse.json({ error: "Spelling fix is not set up on this server (GEMINI_API_KEY is missing)." }, { status: 503 });
  }

  const body = await req.json().catch(() => ({}));
  const segments: { id: string; words: { word: string }[] }[] = Array.isArray(body.segments)
    ? body.segments
        .filter((s: any) => s && typeof s.id === "string" && Array.isArray(s.words))
        .map((s: any) => ({ id: s.id, words: s.words.map((w: any) => ({ word: String(w?.word ?? "") })) }))
    : [];
  if (!segments.length) return NextResponse.json({ segments: [] });

  const allText = segments.map((s) => s.words.map((w) => w.word).join(" ")).join(" ");
  const romanHindi = !/[ऀ-ॿ]/.test(allText) && (allText.match(HINGLISH)?.length || 0) >= 3;
  const fixed = await fixCaptionSpelling(segments, { romanHindi, language: typeof body.language === "string" ? body.language : undefined });
  return NextResponse.json({ segments: fixed.map((s) => ({ id: s.id, words: s.words!.map((w) => w.word) })) });
}
