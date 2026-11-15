import { NextRequest, NextResponse } from "next/server";
import prisma from "@/lib/db";
import {
  describeDevice,
  getOrCreateDeviceId,
  isAdminEmail,
  newSessionId,
  setDeviceCookie,
  setSessionCookie,
  signToken,
} from "@/lib/auth";

type DbUser = NonNullable<Awaited<ReturnType<typeof prisma.user.findUnique>>>;

/**
 * Decide whether an already-authenticated (password checked) user may sign in on
 * this device, and if so start their single active session.
 *
 * - ADMIN_EMAILS accounts are approved admins and are never device-locked.
 * - Pending/rejected accounts cannot sign in.
 * - An approved account is bound to one device; a different device creates a
 *   device-change request for the admin instead of signing in.
 */
export async function completeSignIn(req: NextRequest, user: DbUser): Promise<NextResponse> {
  const { deviceId, isNew } = await getOrCreateDeviceId();
  const deviceLabel = describeDevice(req.headers.get("user-agent"));

  const respond = (body: object, status: number) => {
    const res = NextResponse.json(body, { status });
    if (isNew) setDeviceCookie(res, deviceId);
    return res;
  };

  if (isAdminEmail(user.email) && (user.role !== "ADMIN" || user.status !== "APPROVED")) {
    user = await prisma.user.update({
      where: { id: user.id },
      data: { role: "ADMIN", status: "APPROVED", approvedAt: user.approvedAt ?? new Date() },
    });
  }

  if (user.status === "PENDING") {
    return respond(
      {
        code: "PENDING_APPROVAL",
        error: "Your account is waiting for admin approval. You can sign in once it is approved.",
      },
      403
    );
  }
  if (user.status !== "APPROVED") {
    return respond({ code: "REJECTED", error: "Access to this account has been denied by the admin." }, 403);
  }

  const isAdmin = user.role === "ADMIN";
  const deviceData: Record<string, unknown> = {};

  if (!isAdmin) {
    if (!user.deviceId) {
      // First approved sign-in binds the account to this device
      deviceData.deviceId = deviceId;
      deviceData.deviceLabel = deviceLabel;
    } else if (user.deviceId !== deviceId) {
      await prisma.user.update({
        where: { id: user.id },
        data: { pendingDeviceId: deviceId, pendingDeviceLabel: deviceLabel, pendingDeviceAt: new Date() },
      });
      return respond(
        {
          code: "DEVICE_APPROVAL_REQUIRED",
          error:
            "This account is already linked to another device. A request to use this device has been sent to the admin.",
        },
        403
      );
    }
  }

  const sessionId = newSessionId();
  await prisma.user.update({
    where: { id: user.id },
    data: { ...deviceData, activeSessionId: sessionId, lastLoginAt: new Date() },
  });

  const res = respond({ user: { id: user.id, email: user.email, name: user.name, role: user.role } }, 200);
  setSessionCookie(res, signToken(user, sessionId));
  return res;
}
