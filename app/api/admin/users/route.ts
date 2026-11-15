import { NextResponse } from "next/server";
import prisma from "@/lib/db";
import { getAdminSession } from "@/lib/auth";

/** Pending access requests: new accounts and sign-ins from a new device. */
export async function GET() {
  const admin = await getAdminSession();
  if (!admin) {
    return NextResponse.json({ error: "Admin access required" }, { status: 403 });
  }

  const users = await prisma.user.findMany({
    where: {
      OR: [{ status: "PENDING" }, { status: "APPROVED", pendingDeviceId: { not: null } }],
    },
    orderBy: { createdAt: "desc" },
    select: {
      id: true,
      email: true,
      name: true,
      status: true,
      deviceLabel: true,
      pendingDeviceLabel: true,
      pendingDeviceAt: true,
      createdAt: true,
    },
  });

  const requests = users.map((u) =>
    u.status === "PENDING"
      ? {
          id: u.id,
          email: u.email,
          name: u.name,
          kind: "ACCOUNT" as const,
          device: u.deviceLabel,
          currentDevice: null,
          requestedAt: u.createdAt,
        }
      : {
          id: u.id,
          email: u.email,
          name: u.name,
          kind: "DEVICE" as const,
          device: u.pendingDeviceLabel,
          currentDevice: u.deviceLabel,
          requestedAt: u.pendingDeviceAt ?? u.createdAt,
        }
  );

  // History: everyone the admin has allowed, most recent first
  const allowed = await prisma.user.findMany({
    where: { status: "APPROVED", role: "USER" },
    orderBy: [{ approvedAt: "desc" }, { createdAt: "desc" }],
    select: { id: true, email: true, name: true, approvedAt: true, deviceLabel: true, lastLoginAt: true },
  });

  return NextResponse.json({ requests, allowed });
}
