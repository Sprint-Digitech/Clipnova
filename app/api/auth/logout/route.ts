import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import prisma from "@/lib/db";
import { AUTH_COOKIE_NAME, verifyToken } from "@/lib/auth";

export async function POST() {
  // End this session on the server too, so the token can't be reused
  const token = (await cookies()).get(AUTH_COOKIE_NAME)?.value;
  const payload = token ? verifyToken(token) : null;
  if (payload?.userId && payload.sid) {
    await prisma.user
      .updateMany({
        where: { id: payload.userId, activeSessionId: payload.sid },
        data: { activeSessionId: null },
      })
      .catch(() => {});
  }

  const response = NextResponse.json({ success: true, message: "Logged out successfully" });
  response.cookies.delete(AUTH_COOKIE_NAME);
  return response;
}
