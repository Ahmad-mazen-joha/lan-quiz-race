"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";

export default function LoginForm() {
  const router = useRouter();
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError(null);
    if (!password.trim()) {
      setError("Enter the admin passcode.");
      return;
    }
    setSubmitting(true);
    try {
      const res = await fetch("/api/admin/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        cache: "no-store",
        body: JSON.stringify({ password }),
      });
      const data = (await res.json().catch(() => null)) as {
        error?: string;
      } | null;
      if (!res.ok) {
        setError(data?.error ?? "Could not unlock the admin page.");
        return;
      }
      router.replace("/admin");
      router.refresh();
    } catch {
      setError("Could not reach the server. Check the Wi-Fi and try again.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <main className="relative flex min-h-[100dvh] w-full items-center justify-center overflow-hidden bg-[#070b18] px-5 text-slate-100">
      <div aria-hidden="true" className="pointer-events-none absolute inset-0">
        <div className="absolute -left-24 -top-32 h-80 w-80 rounded-full bg-indigo-600/30 blur-3xl" />
        <div className="absolute -right-24 top-1/3 h-80 w-80 rounded-full bg-fuchsia-600/20 blur-3xl" />
        <div className="absolute -bottom-32 left-1/4 h-80 w-80 rounded-full bg-cyan-500/15 blur-3xl" />
      </div>

      <section className="animate-rise relative z-10 w-full max-w-sm rounded-3xl border border-white/10 bg-white/[0.06] p-6 shadow-2xl shadow-black/40 backdrop-blur-xl">
        <div className="mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-2xl bg-linear-to-br from-amber-400 to-orange-500 text-2xl font-black text-slate-950 shadow-lg shadow-orange-500/30">
          Q
        </div>
        <h1 className="text-center text-2xl font-extrabold tracking-tight text-white">
          Admin Passcode
        </h1>
        <p className="mt-1 text-center text-sm text-slate-400">
          Enter the host code to open the dashboard.
        </p>

        <form onSubmit={handleSubmit} className="mt-6 grid gap-3">
          <label
            htmlFor="admin-passcode"
            className="text-xs font-semibold text-slate-300"
          >
            Passcode
          </label>
          <input
            id="admin-passcode"
            type="password"
            inputMode="numeric"
            autoComplete="current-password"
            autoFocus
            maxLength={4}
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            disabled={submitting}
            placeholder="••••"
            className="h-14 w-full rounded-2xl border-2 border-white/10 bg-slate-950/60 px-4 text-center text-2xl font-black tracking-[0.5em] text-white outline-none transition placeholder:tracking-normal placeholder:text-slate-600 focus:border-amber-400 focus:bg-slate-950 focus:ring-4 focus:ring-amber-400/20 disabled:opacity-60"
          />

          {error && (
            <p
              role="alert"
              className="animate-fade-in rounded-xl border border-rose-400/20 bg-rose-500/10 px-3 py-2 text-sm font-medium text-rose-200"
            >
              {error}
            </p>
          )}

          <button
            type="submit"
            disabled={submitting}
            className="mt-2 flex h-14 w-full touch-manipulation select-none items-center justify-center rounded-2xl bg-linear-to-r from-amber-400 to-orange-500 text-base font-extrabold text-slate-950 shadow-lg shadow-orange-500/30 transition-all duration-150 hover:from-amber-300 hover:to-orange-400 active:scale-95 disabled:cursor-not-allowed disabled:opacity-50 disabled:active:scale-100"
          >
            {submitting ? "Checking..." : "Unlock Admin"}
          </button>
        </form>

        <p className="mt-4 text-center text-xs text-slate-500">
          Player view: <a href="/" className="text-indigo-300 hover:text-indigo-200">open the quiz</a>
        </p>
      </section>
    </main>
  );
}
