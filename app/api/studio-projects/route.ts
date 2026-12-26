import { NextRequest, NextResponse } from "next/server";
import prisma from "@/lib/db";
import { getSession } from "@/lib/auth";

/** The user's AI Studio projects, newest first, with how many videos each holds and a cover frame. */
export async function GET() {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const rows = await prisma.studioProject.findMany({
    where: { userId: session.userId },
    orderBy: { updatedAt: "desc" },
    include: {
      _count: { select: { videos: true } },
      videos: { orderBy: { updatedAt: "desc" }, take: 1, select: { thumbnailUrl: true } },
    },
  });
  return NextResponse.json({
    projects: rows.map((p) => ({
      id: p.id,
      name: p.name,
      createdAt: p.createdAt,
      updatedAt: p.updatedAt,
      videoCount: p._count.videos,
      coverUrl: p.videos[0]?.thumbnailUrl || null,
    })),
  });
}

/** New project: { name } */
export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const body = await req.json().catch(() => ({}));
  const name = String(body.name || "").trim().slice(0, 80) || "Untitled project";
  const p = await prisma.studioProject.create({ data: { userId: session.userId, name } });
  return NextResponse.json(
    { project: { id: p.id, name: p.name, createdAt: p.createdAt, updatedAt: p.updatedAt, videoCount: 0, coverUrl: null } },
    { status: 201 }
  );
}
