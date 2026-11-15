import { NextRequest, NextResponse } from "next/server";
import prisma from "@/lib/db";
import { describeDevice, getOrCreateDeviceId, hashPassword, isAdminEmail, setDeviceCookie } from "@/lib/auth";
import { completeSignIn } from "@/lib/signin";

export async function POST(req: NextRequest) {
  try {
    const { email, password, name } = await req.json().catch(() => ({}));

    if (typeof email !== "string" || typeof password !== "string" || !email || !password) {
      return NextResponse.json({ error: "Email and password are required." }, { status: 400 });
    }

    if (password.length < 6) {
      return NextResponse.json({ error: "Password must be at least 6 characters." }, { status: 400 });
    }

    const normalizedEmail = email.toLowerCase().trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail)) {
      return NextResponse.json({ error: "Please enter a valid email address." }, { status: 400 });
    }

    const existingUser = await prisma.user.findUnique({
      where: { email: normalizedEmail },
    });

    if (existingUser) {
      return NextResponse.json({ error: "An account with this email already exists." }, { status: 409 });
    }

    const passwordHash = await hashPassword(password);
    const admin = isAdminEmail(normalizedEmail);
    const { deviceId, isNew } = await getOrCreateDeviceId();

    const user = await prisma.user.create({
      data: {
        email: normalizedEmail,
        name: typeof name === "string" && name.trim() ? name.trim() : null,
        passwordHash,
        role: admin ? "ADMIN" : "USER",
        status: admin ? "APPROVED" : "PENDING",
        approvedAt: admin ? new Date() : null,
        // The device used to register is the one the admin approves along with the account
        deviceId: admin ? null : deviceId,
        deviceLabel: admin ? null : describeDevice(req.headers.get("user-agent")),
      },
    });

    if (admin) {
      return completeSignIn(req, user);
    }

    const response = NextResponse.json(
      {
        pending: true,
        message: "Your request has been sent to the admin. You can sign in once it is approved.",
      },
      { status: 202 }
    );
    if (isNew) setDeviceCookie(response, deviceId);
    return response;
  } catch (error: any) {
    console.error("Register error:", error);
    return NextResponse.json({ error: "Internal server error." }, { status: 500 });
  }
}
