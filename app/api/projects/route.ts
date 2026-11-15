import { NextRequest, NextResponse } from "next/server";
import prisma from "@/lib/db";
import { getSession } from "@/lib/auth";

export async function GET() {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const projects = await prisma.project.findMany({
      where: { userId: session.userId },
      orderBy: { updatedAt: "desc" },
      include: {
        _count: {
          select: { captions: true, jobs: true },
        },
      },
    });

    return NextResponse.json({ projects });
  } catch (error: any) {
    console.error("List projects error:", error);
    return NextResponse.json({ error: "Failed to fetch projects." }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const body = await req.json().catch(() => ({}));
    const { title = "Untitled Project", aspectRatio = "9:16" } = body;

    const project = await prisma.project.create({
      data: {
        userId: session.userId,
        title: String(title).trim() || "Untitled Project",
        aspectRatio: ["9:16", "16:9", "1:1"].includes(aspectRatio) ? aspectRatio : "9:16",
        status: "DRAFT",
      },
    });

    return NextResponse.json({ project }, { status: 201 });
  } catch (error: any) {
    console.error("Create project error:", error);
    return NextResponse.json({ error: "Failed to create project." }, { status: 500 });
  }
}
