import { NextRequest, NextResponse } from "next/server";
import prisma from "@/lib/db";
import { getSession } from "@/lib/auth";

interface Params {
  params: Promise<{ id: string }>;
}

async function owned(id: string) {
  const session = await getSession();
  if (!session) return { error: NextResponse.json({ error: "Unauthorized" }, { status: 401 }) };
  const p = await prisma.studioProject.findUnique({ where: { id } });
  if (!p || p.userId !== session.userId) return { error: NextResponse.json({ error: "Project not found" }, { status: 404 }) };
  return { project: p, userId: session.userId };
}

/** Rename: { name } */
export async function PATCH(req: NextRequest, { params }: Params) {
  const { id } = await params;
  const r = await owned(id);
  if (r.error) return r.error;
  const body = await req.json().catch(() => ({}));
  const name = String(body.name || "").trim().slice(0, 80);
  if (!name) return NextResponse.json({ error: "Give the project a name." }, { status: 400 });
  const p = await prisma.studioProject.update({ where: { id }, data: { name } });
  return NextResponse.json({ project: { id: p.id, name: p.name } });
}

/** Deletes the project only: its videos are kept and show in All media again. */
export async function DELETE(_req: NextRequest, { params }: Params) {
  const { id } = await params;
  const r = await owned(id);
  if (r.error) return r.error;
  await prisma.$transaction([
    prisma.project.updateMany({ where: { studioProjectId: id, userId: r.userId }, data: { studioProjectId: null } }),
    prisma.studioProject.delete({ where: { id } }),
  ]);
  return NextResponse.json({ ok: true });
}
