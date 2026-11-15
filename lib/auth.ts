import bcrypt from "bcryptjs";
import crypto from "crypto";
import jwt from "jsonwebtoken";
import { cookies } from "next/headers";
import type { NextResponse } from "next/server";
import prisma from "@/lib/db";

const DEV_FALLBACK_SECRET = "clipcaption-ai-editor-dev-only-secret";

/**
 * The signing secret must come from the environment in production: this repository
 * is public, so a built-in fallback would let anyone forge session tokens.
 */
function jwtSecret(): string {
  const secret = process.env.JWT_SECRET;
  if (secret && secret.length >= 16) return secret;
  if (process.env.NODE_ENV === "production") {
    throw new Error("JWT_SECRET is not set (or shorter than 16 characters). Add it to the environment variables.");
  }
  return DEV_FALLBACK_SECRET;
}
const COOKIE_NAME = "clipcaption_session";
const DEVICE_COOKIE_NAME = "clipcaption_device";

export interface UserSession {
  userId: string;
  email: string;
  name: string | null;
  role: "USER" | "ADMIN";
}

interface TokenPayload {
  userId: string;
  email: string;
  name: string | null;
  sid: string;
}

export async function hashPassword(password: string): Promise<string> {
  return bcrypt.hash(password, 12);
}

export async function verifyPassword(password: string, hash: string): Promise<boolean> {
  return bcrypt.compare(password, hash);
}

/** Emails listed in ADMIN_EMAILS (comma separated) are always approved admins. */
export function isAdminEmail(email: string): boolean {
  const admins = (process.env.ADMIN_EMAILS || "")
    .split(",")
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
  return admins.includes(email.trim().toLowerCase());
}

export function signToken(user: { id: string; email: string; name?: string | null }, sessionId: string): string {
  const payload: TokenPayload = {
    userId: user.id,
    email: user.email,
    name: user.name ?? null,
    sid: sessionId,
  };
  return jwt.sign(payload, jwtSecret(), { expiresIn: "7d" });
}

export function verifyToken(token: string): TokenPayload | null {
  try {
    return jwt.verify(token, jwtSecret()) as TokenPayload;
  } catch {
    return null;
  }
}

export function newSessionId(): string {
  return crypto.randomBytes(24).toString("hex");
}

/** Read this browser's device id, or create one (the caller must set it on the response). */
export async function getOrCreateDeviceId(): Promise<{ deviceId: string; isNew: boolean }> {
  const cookieStore = await cookies();
  const existing = cookieStore.get(DEVICE_COOKIE_NAME)?.value;
  if (existing && /^[a-f0-9]{48}$/.test(existing)) return { deviceId: existing, isNew: false };
  return { deviceId: crypto.randomBytes(24).toString("hex"), isNew: true };
}

export function setDeviceCookie(response: NextResponse, deviceId: string) {
  response.cookies.set({
    name: DEVICE_COOKIE_NAME,
    value: deviceId,
    httpOnly: true,
    secure: process.env.COOKIE_SECURE === "true",
    sameSite: "lax",
    maxAge: 60 * 60 * 24 * 365 * 2, // 2 years
    path: "/",
  });
}

export function setSessionCookie(response: NextResponse, token: string) {
  response.cookies.set({
    name: COOKIE_NAME,
    value: token,
    httpOnly: true,
    secure: process.env.COOKIE_SECURE === "true", // set to "true" when served over HTTPS
    sameSite: "lax",
    maxAge: 60 * 60 * 24 * 7, // 7 days
    path: "/",
  });
}

/** Short human-readable device description from the User-Agent header. */
export function describeDevice(userAgent: string | null): string {
  const ua = userAgent || "";
  const browser = /Edg\//.test(ua)
    ? "Edge"
    : /OPR\//.test(ua)
    ? "Opera"
    : /Chrome\//.test(ua)
    ? "Chrome"
    : /Firefox\//.test(ua)
    ? "Firefox"
    : /Safari\//.test(ua)
    ? "Safari"
    : "Browser";
  const os = /Windows/.test(ua)
    ? "Windows"
    : /Android/.test(ua)
    ? "Android"
    : /iPhone|iPad/.test(ua)
    ? "iOS"
    : /Mac OS X/.test(ua)
    ? "macOS"
    : /Linux/.test(ua)
    ? "Linux"
    : "Unknown OS";
  return `${browser} on ${os}`;
}

/**
 * Retrieve the authenticated user session from Next.js server context.
 * A session is valid only if the account is approved and the token belongs to
 * the account's single active sign-in (signing in elsewhere ends older sessions).
 */
export async function getSession(): Promise<UserSession | null> {
  try {
    const cookieStore = await cookies();
    const token = cookieStore.get(COOKIE_NAME)?.value;
    if (!token) return null;

    const payload = verifyToken(token);
    if (!payload?.userId || !payload.sid) return null;

    const user = await prisma.user.findUnique({
      where: { id: payload.userId },
      select: { id: true, email: true, name: true, role: true, status: true, activeSessionId: true },
    });

    if (!user || user.status !== "APPROVED") return null;
    if (user.activeSessionId !== payload.sid) return null;

    return {
      userId: user.id,
      email: user.email,
      name: user.name,
      role: user.role === "ADMIN" ? "ADMIN" : "USER",
    };
  } catch {
    return null;
  }
}

export async function getAdminSession(): Promise<UserSession | null> {
  const session = await getSession();
  return session?.role === "ADMIN" ? session : null;
}

export const AUTH_COOKIE_NAME = COOKIE_NAME;
