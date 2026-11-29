"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Video, Lock, Mail, User, ArrowRight, AlertCircle, Clock } from "lucide-react";

export default function RegisterPage() {
  const router = useRouter();
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);

    try {
      const res = await fetch("/api/auth/register", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, email, password }),
      });

      const data = await res.json();

      if (!res.ok) {
        throw new Error(data.error || "Failed to register");
      }

      if (data.pending) {
        setNotice(data.message);
        setPassword("");
        return;
      }

      // Users see the introduction first, then go Home from there
      router.push(data.user?.role === "ADMIN" ? "/admin" : "/");
      router.refresh();
    } catch (err: any) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center p-4 bg-ink-900">
      <div className="w-full max-w-md rounded-2xl border border-ink-600 bg-ink-800/90 p-8 shadow-2xl backdrop-blur-xl">
        {/* Brand header */}
        <div className="mb-8 text-center">
          <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-xl bg-coral-500/10 border border-coral-500/30 text-coral-500">
            <Video className="h-6 w-6" />
          </div>
          <h1 className="text-2xl font-bold tracking-tight text-paper flex items-center justify-center gap-2">
            Create Account
          </h1>
          <p className="mt-1 text-sm text-paper/75">Deploy your self-hosted AI video creator</p>
        </div>

        {notice && (
          <div className="mb-6 flex items-start gap-2 rounded-lg border border-coral-300 bg-coral-50 p-3 text-sm text-coral-700">
            <Clock className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{notice}</span>
          </div>
        )}

        {error && (
          <div className="mb-6 flex items-center gap-2 rounded-lg border border-red-500/30 bg-red-500/10 p-3 text-sm text-red-600">
            <AlertCircle className="h-4 w-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label className="block text-xs font-medium uppercase tracking-wider text-paper/75 mb-1.5">
              Full Name
            </label>
            <div className="relative">
              <User className="absolute left-3 top-3 h-4 w-4 text-paper/60" />
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Alex Mercer"
                className="w-full rounded-xl border border-ink-600 bg-ink-900 py-2.5 pl-10 pr-4 text-sm text-paper placeholder-paper/40 focus:border-coral-500 focus:outline-none focus:ring-1 focus:ring-coral-500 transition-colors"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium uppercase tracking-wider text-paper/75 mb-1.5">
              Email Address
            </label>
            <div className="relative">
              <Mail className="absolute left-3 top-3 h-4 w-4 text-paper/60" />
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="creator@example.com"
                className="w-full rounded-xl border border-ink-600 bg-ink-900 py-2.5 pl-10 pr-4 text-sm text-paper placeholder-paper/40 focus:border-coral-500 focus:outline-none focus:ring-1 focus:ring-coral-500 transition-colors"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium uppercase tracking-wider text-paper/75 mb-1.5">
              Password (min. 6 characters)
            </label>
            <div className="relative">
              <Lock className="absolute left-3 top-3 h-4 w-4 text-paper/60" />
              <input
                type="password"
                required
                minLength={6}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••"
                className="w-full rounded-xl border border-ink-600 bg-ink-900 py-2.5 pl-10 pr-4 text-sm text-paper placeholder-paper/40 focus:border-coral-500 focus:outline-none focus:ring-1 focus:ring-coral-500 transition-colors"
              />
            </div>
          </div>

          <button
            type="submit"
            disabled={loading}
            className="w-full mt-2 flex items-center justify-center gap-2 rounded-xl bg-coral-400 py-3 text-sm font-semibold text-cream hover:bg-coral-300 disabled:opacity-50 transition-all shadow-glow active:scale-[0.99]"
          >
            {loading ? "Creating Studio Account..." : "Create Account"}
            <ArrowRight className="h-4 w-4" />
          </button>
        </form>

        <div className="mt-6 text-center text-sm text-paper/60">
          Already have an account?{" "}
          <Link href="/login" className="font-medium text-coral-500 hover:text-coral-600">
            Sign in
          </Link>
        </div>
      </div>
    </div>
  );
}
