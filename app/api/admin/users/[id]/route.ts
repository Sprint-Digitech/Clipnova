import { NextRequest, NextResponse } from "next/server";
import prisma from "@/lib/db";
import { getAdminSession } from "@/lib/auth";

interface Params {
  params: Promise<{ id: string }>;
}

const CLEAR_PENDING_DEVICE = { pendingDeviceId: null, pendingDeviceLabel: null, pendingDeviceAt: null };

/** Allow or reject an access request (new account or new device). */
export async function PATCH(req: NextRequest, { params }: Params) {
  const admin = await getAdminSession();
  if (!admin) {
    return NextResponse.json({ error: "Admin access required" }, { status: 403 });
  }

  const { id } = await params;
  const { action } = await req.json().catch(() => ({}));

  const user = await prisma.user.findUnique({ where: { id } });
  if (!user) {
    return NextResponse.json({ error: "User not found" }, { status: 404 });
  }

  let data: Record<string, unknown>;
  switch (action) {
    case "approve":
      data = { status: "APPROVED", approvedAt: new Date() };
      break;
    case "reject":
      if (user.role === "ADMIN") {
        return NextResponse.json({ error: "Admin accounts can't be rejected." }, { status: 400 });
      }
      data = { status: "REJECTED", activeSessionId: null, ...CLEAR_PENDING_DEVICE };
      break;
    case "approveDevice":
      if (!user.pendingDeviceId) {
        return NextResponse.json({ error: "There is no device request for this user." }, { status: 400 });
      }
      // Switch to the new device; the old device is signed out
      data = {
        deviceId: user.pendingDeviceId,
        deviceLabel: user.pendingDeviceLabel,
        activeSessionId: null,
        ...CLEAR_PENDING_DEVICE,
      };
      break;
    case "rejectDevice":
      data = { ...CLEAR_PENDING_DEVICE };
      break;
    default:
      return NextResponse.json({ error: "Unknown action" }, { status: 400 });
  }

  await prisma.user.update({ where: { id }, data });
  return NextResponse.json({ success: true });
}
