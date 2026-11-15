"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ChevronLeft, LogOut, RefreshCw, ShieldCheck, AlertCircle, Inbox, UserCheck } from "lucide-react";

interface AccessRequest {
  id: string;
  email: string;
  name: string | null;
  kind: "ACCOUNT" | "DEVICE";
  device: string | null;
  currentDevice: string | null;
  requestedAt: string;
}

interface AllowedUser {
  id: string;
  email: string;
  name: string | null;
  approvedAt: string | null;
  deviceLabel: string | null;
  lastLoginAt: string | null;
}

const formatDate = (value: string) =>
  new Date(value).toLocaleString(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

export default function AdminPanel({ adminEmail }: { adminEmail: string }) {
  const router = useRouter();
  const [requests, setRequests] = useState<AccessRequest[]>([]);
  const [allowed, setAllowed] = useState<AllowedUser[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/admin/users", { cache: "no-store" });
      if (res.status === 403 || res.status === 401) {
        router.push("/login");
        return;
      }
      const data = await res.json();
      setRequests(data.requests || []);
      setAllowed(data.allowed || []);
      setError(null);
    } catch {
      setError("Could not load requests. Check that the server is running.");
    } finally {
      setLoading(false);
    }
  }, [router]);

  // Keep the list fresh while the page is open
  useEffect(() => {
    load();
    const timer = setInterval(load, 15000);
    return () => clearInterval(timer);
  }, [load]);

  const decide = async (request: AccessRequest, allow: boolean) => {
    setBusyId(request.id);
    setError(null);
    const action = request.kind === "ACCOUNT" ? (allow ? "approve" : "reject") : allow ? "approveDevice" : "rejectDevice";
    try {
      const res = await fetch(`/api/admin/users/${request.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || "Action failed");
      }
      await load();
    } catch (err: any) {
      setError(err.message);
    } finally {
      setBusyId(null);
    }
  };

  const handleLogout = async () => {
    await fetch("/api/auth/logout", { method: "POST" });
    router.push("/login");
  };

  return (
    <div className="min-h-screen bg-ink-900 text-paper">
      <header className="sticky top-0 z-40 border-b border-ink-600/80 bg-ink-800/90 backdrop-blur-md">
        <div className="mx-auto flex h-16 max-w-4xl items-center justify-between px-4 sm:px-6">
          <div className="flex items-center gap-3">
            <Link
              href="/dashboard"
              className="flex h-9 w-9 items-center justify-center rounded-lg border border-ink-600 bg-ink-700 text-paper/75 hover:text-paper"
              title="Back to projects"
            >
              <ChevronLeft className="h-4 w-4" />
            </Link>
            <ShieldCheck className="h-5 w-5 text-coral-500" />
            <span className="text-lg font-bold">Access requests</span>
          </div>
          <div className="flex items-center gap-2">
            <span className="hidden rounded-lg border border-ink-600 bg-ink-700 px-3 py-1.5 text-xs text-paper/75 sm:inline">
              {adminEmail}
            </span>
            <button
              onClick={() => {
                setLoading(true);
                load();
              }}
              title="Refresh"
              className="flex h-9 w-9 items-center justify-center rounded-lg border border-ink-600 bg-ink-700 text-paper/75 hover:text-paper"
            >
              <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />
            </button>
            <button
              onClick={handleLogout}
              title="Sign out"
              className="flex h-9 w-9 items-center justify-center rounded-lg border border-ink-600 bg-ink-700 text-paper/75 hover:text-red-600"
            >
              <LogOut className="h-4 w-4" />
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-4xl px-4 py-8 sm:px-6">
        <p className="mb-5 text-sm text-paper/75">
          People who sign up wait here until you allow them. Each account works on one device, so signing in from a new
          device also needs your OK.
        </p>

        {error && (
          <div className="mb-4 flex items-center gap-2 rounded-xl border border-red-500/30 bg-red-500/10 p-3 text-sm text-red-600">
            <AlertCircle className="h-4 w-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        {requests.length === 0 ? (
          <div className="flex items-center gap-2 rounded-2xl border border-dashed border-ink-500 bg-ink-800 p-6 text-sm text-paper/60">
            <Inbox className="h-4 w-4" />
            {loading ? "Loading requests..." : "No pending requests."}
          </div>
        ) : (
          <div className="space-y-3">
            {requests.map((r) => (
              <div
                key={`${r.kind}-${r.id}`}
                className="flex flex-col gap-4 rounded-2xl border border-ink-600 bg-ink-700 p-4 shadow-card sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="truncate font-semibold">{r.name || r.email}</span>
                    <span
                      className={`shrink-0 rounded-md px-2 py-0.5 text-[11px] font-semibold ${
                        r.kind === "ACCOUNT" ? "bg-coral-100 text-coral-700" : "bg-ink-400 text-cream"
                      }`}
                    >
                      {r.kind === "ACCOUNT" ? "New account" : "New device"}
                    </span>
                  </div>
                  {r.name && <div className="truncate text-sm text-paper/75">{r.email}</div>}
                  <div className="mt-1 text-xs text-paper/60">
                    {r.kind === "DEVICE" && r.currentDevice
                      ? r.currentDevice === r.device
                        ? `Another ${r.device} (different computer or browser profile)`
                        : `${r.currentDevice} → ${r.device || "Unknown device"}`
                      : r.device || "Unknown device"}{" "}
                    · {formatDate(r.requestedAt)}
                  </div>
                </div>
                <div className="flex shrink-0 gap-2">
                  <button
                    disabled={busyId === r.id}
                    onClick={() => decide(r, true)}
                    className="rounded-xl bg-coral-400 px-5 py-2 text-sm font-semibold text-cream hover:bg-coral-500 disabled:opacity-50"
                  >
                    Allow
                  </button>
                  <button
                    disabled={busyId === r.id}
                    onClick={() => decide(r, false)}
                    className="rounded-xl border border-ink-500 px-5 py-2 text-sm font-semibold text-paper hover:bg-ink-600 disabled:opacity-50"
                  >
                    Reject
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}

        {/* History of allowed accounts */}
        <h2 className="mb-3 mt-10 flex items-center gap-2 text-base font-bold">
          <UserCheck className="h-4 w-4 text-coral-500" />
          Allowed users
          <span className="rounded-full bg-ink-400 px-2 py-0.5 text-xs font-bold text-cream">{allowed.length}</span>
        </h2>
        {allowed.length === 0 ? (
          <div className="flex items-center gap-2 rounded-2xl border border-dashed border-ink-500 bg-ink-800 p-6 text-sm text-paper/60">
            <Inbox className="h-4 w-4" />
            {loading ? "Loading..." : "You haven't allowed anyone yet."}
          </div>
        ) : (
          <div className="overflow-x-auto rounded-2xl border border-ink-600 bg-ink-700 shadow-card">
            <table className="w-full min-w-[560px] text-left text-sm">
              <thead className="border-b border-ink-600 text-xs uppercase tracking-wider text-paper/60">
                <tr>
                  <th className="px-4 py-3 font-semibold">Email</th>
                  <th className="px-4 py-3 font-semibold">Allowed on</th>
                  <th className="px-4 py-3 font-semibold">Device</th>
                  <th className="px-4 py-3 font-semibold">Last sign-in</th>
                </tr>
              </thead>
              <tbody>
                {allowed.map((u) => (
                  <tr key={u.id} className="border-b border-ink-600/60 last:border-0">
                    <td className="px-4 py-3">
                      <div className="font-medium">{u.email}</div>
                      {u.name && <div className="text-xs text-paper/60">{u.name}</div>}
                    </td>
                    <td className="px-4 py-3 text-xs text-paper/75">{u.approvedAt ? formatDate(u.approvedAt) : "—"}</td>
                    <td className="px-4 py-3 text-xs text-paper/75">{u.deviceLabel || "Not signed in yet"}</td>
                    <td className="px-4 py-3 text-xs text-paper/75">{u.lastLoginAt ? formatDate(u.lastLoginAt) : "Never"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </main>
    </div>
  );
}
