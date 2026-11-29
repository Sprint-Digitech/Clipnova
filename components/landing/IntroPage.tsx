"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import {
  Video,
  ArrowRight,
  Sparkles,
  Languages,
  Type,
  Zap,
  Music,
  Mic,
  Film,
  FileText,
  UploadCloud,
  Wand2,
  Download,
  ShieldCheck,
  Play,
} from "lucide-react";

interface IntroPageProps {
  user: { name: string; isAdmin: boolean } | null;
}

// Demo caption lines for the phone mock-up (Hinglish + English)
const DEMO_LINES = [
  ["Ye", "SECRET", "koi", "nahi", "batayega"],
  ["Stop", "scrolling", "and", "WATCH", "this"],
  ["Captions", "ready", "in", "SECONDS", "🔥"],
];

const FEATURES = [
  {
    icon: Languages,
    title: "Word-perfect captions",
    text: "Hindi, Hinglish, English and more. Every word timed to the voice, karaoke style.",
  },
  {
    icon: Type,
    title: "30+ caption styles",
    text: "Bold, minimal, neon, comic. Fonts, colours, outlines and animations in one click.",
  },
  {
    icon: Zap,
    title: "Viral hook openers",
    text: "A punchy opening line and a snappy start so viewers stop scrolling.",
  },
  {
    icon: Music,
    title: "Audio clean-up",
    text: "Remove background noise or the vocals, add music with automatic ducking.",
  },
  {
    icon: Mic,
    title: "AI voice-over",
    text: "Turn a script into a natural voice-over and place it on the timeline.",
  },
  {
    icon: Film,
    title: "Reel analysis",
    text: "Find the best moments of a long video and cut them into short reels.",
  },
  {
    icon: FileText,
    title: "Full script",
    text: "Everything said in the video as one clean script, ready to copy.",
  },
  {
    icon: ShieldCheck,
    title: "Private by design",
    text: "Your videos are processed on your own server and only you can see them.",
  },
];

const STEPS = [
  { icon: UploadCloud, title: "Upload", text: "Drop in any MP4, MOV, WebM or MKV video." },
  { icon: Wand2, title: "Auto-caption", text: "AI listens and writes synced captions for you." },
  { icon: Sparkles, title: "Style it", text: "Pick a look, add emojis, a hook and music." },
  { icon: Download, title: "Export", text: "Download a ready-to-post video in HD." },
];

function CaptionPhone() {
  const [line, setLine] = useState(0);
  const [word, setWord] = useState(0);

  useEffect(() => {
    const timer = setInterval(() => {
      setWord((w) => {
        if (w + 1 < DEMO_LINES[line].length) return w + 1;
        setLine((l) => (l + 1) % DEMO_LINES.length);
        return 0;
      });
    }, 420);
    return () => clearInterval(timer);
  }, [line]);

  return (
    <div className="relative mx-auto w-[230px] sm:w-[255px]">
      {/* Glow */}
      <div className="absolute -inset-10 rounded-full bg-coral-400/25 blur-3xl" />

      <div className="relative aspect-[9/18] rounded-[2.6rem] border-[10px] border-paper bg-paper shadow-2xl">
        <div className="absolute left-1/2 top-2 z-20 h-5 w-24 -translate-x-1/2 rounded-full bg-paper" />
        <div className="relative h-full w-full overflow-hidden rounded-[1.9rem] bg-gradient-to-br from-[#2a7a73] via-[#17645F] to-[#0d3f3b]">
          {/* Fake video scene */}
          <div className="absolute -left-10 top-16 h-48 w-48 rounded-full bg-coral-400/40 blur-2xl" />
          <div className="absolute -right-8 bottom-24 h-40 w-40 rounded-full bg-cream/20 blur-2xl" />
          <div className="absolute left-1/2 top-[28%] h-28 w-28 -translate-x-1/2 rounded-full bg-cream/15 ring-1 ring-cream/30" />
          <div className="absolute left-1/2 top-[44%] h-32 w-44 -translate-x-1/2 rounded-t-[5rem] bg-cream/15 ring-1 ring-cream/30" />

          {/* Top bar */}
          <div className="absolute left-4 right-4 top-10 flex items-center justify-between text-[10px] font-semibold text-cream/90">
            <span className="rounded-full bg-black/30 px-2 py-0.5 backdrop-blur">9:16</span>
            <span className="flex items-center gap-1 rounded-full bg-coral-400 px-2 py-0.5">
              <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-cream" /> AUTO
            </span>
          </div>

          {/* Captions */}
          <div className="absolute inset-x-3 bottom-[22%] flex flex-wrap justify-center gap-x-1.5 gap-y-1 text-center font-impact text-[28px] uppercase leading-none tracking-wide">
            {DEMO_LINES[line].map((w, i) => (
              <span
                key={`${line}-${i}`}
                className={`transition-all duration-200 [text-shadow:0_3px_0_rgba(0,0,0,0.45)] ${
                  i === word
                    ? "scale-110 text-coral-300"
                    : i < word
                    ? "text-cream"
                    : "text-cream/45"
                }`}
              >
                {w}
              </span>
            ))}
          </div>

          {/* Progress bar */}
          <div className="absolute inset-x-5 bottom-8 h-1 overflow-hidden rounded-full bg-cream/25">
            <div
              className="h-full rounded-full bg-coral-400 transition-all duration-300"
              style={{ width: `${((line * 5 + word + 1) / (DEMO_LINES.length * 5)) * 100}%` }}
            />
          </div>
        </div>
      </div>

      {/* Floating chips */}
      <div className="absolute -left-14 top-24 hidden rotate-[-6deg] items-center gap-2 rounded-2xl border border-ink-600 bg-ink-700 px-3 py-2 text-xs font-semibold text-paper shadow-card sm:flex">
        <Languages className="h-4 w-4 text-coral-500" /> Hinglish
      </div>
      <div className="absolute -right-12 top-1/2 hidden rotate-[5deg] items-center gap-2 rounded-2xl border border-ink-600 bg-ink-700 px-3 py-2 text-xs font-semibold text-paper shadow-card sm:flex">
        <Zap className="h-4 w-4 text-coral-500" /> Hook added
      </div>
      <div className="absolute -left-10 bottom-16 hidden rotate-[4deg] items-center gap-2 rounded-2xl border border-ink-600 bg-ink-700 px-3 py-2 text-xs font-semibold text-paper shadow-card sm:flex">
        <Sparkles className="h-4 w-4 text-coral-500" /> 30+ styles
      </div>
    </div>
  );
}

export default function IntroPage({ user }: IntroPageProps) {
  const homeHref = user ? "/dashboard" : "/login";
  const primaryLabel = user ? "Go to Home" : "Get started";

  return (
    <div className="min-h-screen overflow-x-hidden bg-ink-900 text-paper">
      {/* Background texture */}
      <div className="pointer-events-none fixed inset-0 bg-[radial-gradient(circle_at_15%_10%,rgba(255,104,69,0.10),transparent_40%),radial-gradient(circle_at_85%_30%,rgba(23,100,95,0.10),transparent_45%)]" />

      {/* Nav */}
      <header className="sticky top-0 z-40 border-b border-ink-600/60 bg-ink-900/75 backdrop-blur-md">
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between px-5">
          <Link href="/" className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-coral-400 text-cream shadow-glow">
              <Video className="h-5 w-5" />
            </div>
            <span className="font-display text-lg font-bold tracking-tight">
              Vocalix <span className="text-coral-500">Studio</span>
            </span>
          </Link>

          <nav className="hidden items-center gap-7 text-sm font-medium text-paper/75 md:flex">
            <a href="#features" className="hover:text-paper">Features</a>
            <a href="#how" className="hover:text-paper">How it works</a>
          </nav>

          <div className="flex items-center gap-2">
            {user ? (
              <>
                {user.isAdmin && (
                  <Link
                    href="/admin"
                    className="hidden rounded-xl border border-ink-600 px-3.5 py-2 text-sm font-semibold text-paper hover:bg-ink-800 sm:block"
                  >
                    Admin
                  </Link>
                )}
                <Link
                  href={homeHref}
                  className="flex items-center gap-1.5 rounded-xl bg-coral-400 px-4 py-2 text-sm font-semibold text-cream shadow-glow hover:bg-coral-300"
                >
                  Home <ArrowRight className="h-4 w-4" />
                </Link>
              </>
            ) : (
              <>
                <Link
                  href="/login"
                  className="rounded-xl px-3.5 py-2 text-sm font-semibold text-paper hover:bg-ink-800"
                >
                  Sign in
                </Link>
                <Link
                  href="/register"
                  className="rounded-xl bg-coral-400 px-4 py-2 text-sm font-semibold text-cream shadow-glow hover:bg-coral-300"
                >
                  Create account
                </Link>
              </>
            )}
          </div>
        </div>
      </header>

      <main className="relative">
        {/* Hero */}
        <section className="mx-auto grid max-w-6xl items-center gap-10 px-5 pb-16 pt-6 md:grid-cols-[1.1fr_0.9fr] md:pt-8">
          <div>
            {user && (
              <div className="mb-5 inline-flex items-center gap-2 rounded-full border border-coral-300/60 bg-coral-50 px-3 py-1 text-xs font-semibold text-coral-700">
                👋 Welcome back, {user.name}
              </div>
            )}
            {!user && (
              <div className="mb-5 inline-flex items-center gap-2 rounded-full border border-ink-600 bg-ink-700 px-3 py-1 text-xs font-semibold text-paper/80">
                <Sparkles className="h-3.5 w-3.5 text-coral-500" /> AI video editor for short-form creators
              </div>
            )}

            <h1 className="font-display text-4xl font-extrabold leading-[1.05] tracking-tight sm:text-5xl lg:text-6xl">
              Viral captions,
              <br />
              <span className="relative inline-block text-coral-500">
                made in seconds
                <svg className="absolute -bottom-2 left-0 w-full" viewBox="0 0 300 12" fill="none" aria-hidden>
                  <path d="M2 9C80 2 220 2 298 8" stroke="currentColor" strokeWidth="4" strokeLinecap="round" />
                </svg>
              </span>
            </h1>

            <p className="mt-7 max-w-lg text-base leading-relaxed text-paper/80 sm:text-lg">
              Upload a video and Vocalix writes word-synced captions in Hindi, Hinglish or English, then helps
              you style them, add a hook, clean the audio and export a reel that is ready to post.
            </p>

            <div className="mt-9 flex flex-wrap items-center gap-3">
              <Link
                href={homeHref}
                className="group flex items-center gap-2 rounded-2xl bg-coral-400 px-6 py-3.5 text-sm font-bold text-cream shadow-glow transition-all hover:bg-coral-300 active:scale-[0.98]"
              >
                {primaryLabel}
                <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-1" />
              </Link>
              <a
                href="#how"
                className="flex items-center gap-2 rounded-2xl border border-ink-500 bg-ink-800 px-6 py-3.5 text-sm font-semibold text-paper hover:border-coral-400/60"
              >
                <Play className="h-4 w-4 text-coral-500" /> See how it works
              </a>
            </div>

            <div className="mt-10 grid max-w-md grid-cols-3 gap-4 border-t border-ink-600 pt-6">
              {[
                ["10+", "languages"],
                ["30+", "caption styles"],
                ["HD", "export"],
              ].map(([value, label]) => (
                <div key={label}>
                  <div className="font-display text-2xl font-bold text-paper">{value}</div>
                  <div className="text-xs text-paper/65">{label}</div>
                </div>
              ))}
            </div>
          </div>

          <CaptionPhone />
        </section>

        {/* Features */}
        <section id="features" className="scroll-mt-20 border-y border-ink-600/70 bg-ink-800/60 py-20">
          <div className="mx-auto max-w-6xl px-5">
            <div className="mx-auto max-w-2xl text-center">
              <p className="text-xs font-bold uppercase tracking-[0.2em] text-coral-500">Everything in one studio</p>
              <h2 className="mt-3 font-display text-3xl font-bold tracking-tight sm:text-4xl">
                From raw clip to ready reel
              </h2>
              <p className="mt-4 text-paper/75">
                All the tools a short-form creator needs, without jumping between apps.
              </p>
            </div>

            <div className="mt-12 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              {FEATURES.map(({ icon: Icon, title, text }) => (
                <div
                  key={title}
                  className="group rounded-2xl border border-ink-600 bg-ink-700 p-5 transition-all hover:-translate-y-1 hover:border-coral-400/50 hover:shadow-card"
                >
                  <div className="mb-4 flex h-11 w-11 items-center justify-center rounded-xl bg-coral-50 text-coral-500 ring-1 ring-coral-200 transition-colors group-hover:bg-coral-400 group-hover:text-cream">
                    <Icon className="h-5 w-5" />
                  </div>
                  <h3 className="font-semibold text-paper">{title}</h3>
                  <p className="mt-1.5 text-sm leading-relaxed text-paper/70">{text}</p>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* How it works */}
        <section id="how" className="scroll-mt-20 py-20">
          <div className="mx-auto max-w-6xl px-5">
            <div className="mx-auto max-w-2xl text-center">
              <p className="text-xs font-bold uppercase tracking-[0.2em] text-coral-500">How it works</p>
              <h2 className="mt-3 font-display text-3xl font-bold tracking-tight sm:text-4xl">Four steps. A few minutes.</h2>
            </div>

            <div className="relative mt-14 grid gap-8 md:grid-cols-4">
              <div className="absolute left-[12%] right-[12%] top-7 hidden h-0.5 bg-gradient-to-r from-coral-200 via-coral-400 to-coral-200 md:block" />
              {STEPS.map(({ icon: Icon, title, text }, i) => (
                <div key={title} className="relative text-center">
                  <div className="relative mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-paper text-cream shadow-card">
                    <Icon className="h-6 w-6" />
                    <span className="absolute -right-2 -top-2 flex h-6 w-6 items-center justify-center rounded-full bg-coral-400 text-[11px] font-bold text-cream ring-4 ring-ink-900">
                      {i + 1}
                    </span>
                  </div>
                  <h3 className="mt-5 font-display text-lg font-bold">{title}</h3>
                  <p className="mx-auto mt-1.5 max-w-[14rem] text-sm text-paper/70">{text}</p>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* CTA */}
        <section className="px-5 pb-20">
          <div className="relative mx-auto max-w-5xl overflow-hidden rounded-3xl bg-paper px-8 py-14 text-center text-cream shadow-2xl">
            <div className="absolute -left-16 -top-16 h-56 w-56 rounded-full bg-coral-400/40 blur-3xl" />
            <div className="absolute -bottom-20 -right-10 h-64 w-64 rounded-full bg-coral-300/25 blur-3xl" />
            <div className="relative">
              <h2 className="font-display text-3xl font-bold tracking-tight sm:text-4xl">
                {user ? "Your studio is ready" : "Ready to make your next reel?"}
              </h2>
              <p className="mx-auto mt-3 max-w-xl text-cream/80">
                {user
                  ? "Open Home to see your projects or start a new one."
                  : "Create an account, upload a video and get captions in minutes."}
              </p>
              <Link
                href={homeHref}
                className="group mt-8 inline-flex items-center gap-2 rounded-2xl bg-coral-400 px-7 py-3.5 text-sm font-bold text-cream shadow-glow transition-all hover:bg-coral-300 active:scale-[0.98]"
              >
                {primaryLabel}
                <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-1" />
              </Link>
            </div>
          </div>
        </section>
      </main>

      <footer className="border-t border-ink-600/70 py-8 text-center text-xs text-paper/60">
        © {new Date().getFullYear()} Vocalix Studio · AI captions for short-form video
      </footer>
    </div>
  );
}
