"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { Eye, EyeOff, Info, Layers, Search, ShieldAlert, Sparkles } from "lucide-react";
import { Logo } from "@/components/layout/logo";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/api";

const features = [
  { icon: Layers, title: "Multi-account management", text: "Keep every connected community account, its servers, and its sessions in one place." },
  { icon: Search, title: "Channel monitoring", text: "Index accessible channels and read recent conversations without switching accounts." },
  { icon: ShieldAlert, title: "Scam detection", text: "Surface suspicious patterns as review signals, so a person always makes the call." },
  { icon: Sparkles, title: "AI assistance", text: "Draft thoughtful replies you can edit and send yourself. Nothing is posted automatically." },
];

export default function LoginPage() {
  const router = useRouter();
  const [id, setId] = useState("");
  const [pw, setPw] = useState("");
  const [show, setShow] = useState(false);
  const [remember, setRemember] = useState(true);
  const [errors, setErrors] = useState<{ id?: string; pw?: string; form?: string }>({});
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const next: typeof errors = {};
    if (!id.trim()) next.id = "Enter your ID.";
    if (pw.length < 1) next.pw = "Enter your password.";
    setErrors(next);
    if (next.id || next.pw) return;
    setBusy(true);
    const res = await api.login(id, pw, remember);
    if (res.ok) {
      const pages: Record<string, string> = { Accounts: "/accounts", "Auto Scan": "/auto-scan", "Scam Watch": "/scam-watch" };
      try { router.push(pages[(await api.getSettings()).data.defaultPage] ?? "/"); } catch { router.push("/"); }
    }
    else { setBusy(false); setErrors({ form: res.error }); }
  }

  return (
    <div className="min-h-[100dvh] bg-bg">
      <div className="grid min-h-[100dvh] lg:grid-cols-[1.1fr_1fr]">
        <section className="flex w-full max-w-[760px] flex-col justify-center justify-self-end px-6 pb-6 pt-12 sm:px-10 lg:px-16 lg:py-16">
          <div className="flex flex-col items-start gap-5">
            <Logo size={128} wordmark={false} />
            <div>
              <div className="text-[26px] font-semibold leading-tight tracking-[-0.02em] text-fg">OrbitSentry</div>
              <div className="mt-1 text-sm text-subtle">Multi-Account Community Assistant</div>
            </div>
          </div>
          <h1 className="mt-10 max-w-xl font-serif text-[34px] font-normal leading-[1.15] tracking-[-0.015em] text-fg sm:text-[40px]">
            Calm, careful oversight for every community you manage.
          </h1>
          <p className="mt-4 max-w-lg text-[15px] leading-relaxed text-muted">
            Monitor your communities, read accessible channels, review suspicious activity, and draft replies with AI assistance — all from one private workspace.
          </p>
          <ul className="mt-10 hidden max-w-2xl gap-x-10 gap-y-6 sm:grid sm:grid-cols-2">
            {features.map(({ icon: Icon, title, text }) => (
              <li key={title} className="flex gap-3">
                <Icon className="mt-0.5 h-[18px] w-[18px] shrink-0 text-brand" strokeWidth={1.75} />
                <div>
                  <div className="text-sm font-medium text-fg">{title}</div>
                  <p className="mt-1 text-[13px] leading-relaxed text-muted">{text}</p>
                </div>
              </li>
            ))}
          </ul>
        </section>

        <section className="flex items-center justify-center px-4 pb-12 pt-6 sm:px-6 lg:border-l lg:border-line/70 lg:bg-sidebar/60 lg:py-12">
          <form onSubmit={submit} noValidate aria-busy={busy} className="w-full max-w-[420px] rounded-2xl border border-line bg-card p-7 shadow-pop sm:p-9">
            <h2 className="font-serif text-[26px] font-normal tracking-[-0.01em]">Sign in</h2>
            <p className="mt-1 text-sm text-muted">Use your administrator credentials to continue.</p>

            {errors.form && <div role="alert" className="mt-6 rounded-lg border border-danger/25 bg-danger/[0.06] px-3.5 py-2.5 text-sm text-danger">{errors.form}</div>}

            <label className="mt-7 block text-[13px] font-medium" htmlFor="id">Administrator ID</label>
            {/* suppressHydrationWarning: password managers and extensions add attributes (e.g. data-sharkid) before hydration. */}
            <input id="id" suppressHydrationWarning autoComplete="username" className="field mt-1.5 h-11 text-[15px]" placeholder="Enter your ID" value={id} onChange={(e) => { setId(e.target.value); if (errors.id) setErrors({ ...errors, id: undefined }); }} aria-invalid={!!errors.id} aria-describedby={errors.id ? "id-error" : undefined} disabled={busy} />
            {errors.id && <p id="id-error" role="alert" className="mt-1.5 text-xs text-danger">{errors.id}</p>}

            <label className="mt-5 block text-[13px] font-medium" htmlFor="pw">Password</label>
            <div className="relative mt-1.5">
              <input id="pw" suppressHydrationWarning type={show ? "text" : "password"} autoComplete="current-password" className="field h-11 pr-11 text-[15px]" placeholder="Enter your password" value={pw} onChange={(e) => { setPw(e.target.value); if (errors.pw) setErrors({ ...errors, pw: undefined }); }} aria-invalid={!!errors.pw} aria-describedby={errors.pw ? "pw-error" : undefined} disabled={busy} />
              <button type="button" aria-label={show ? "Hide password" : "Show password"} aria-pressed={show} onClick={() => setShow(!show)} className="absolute right-1.5 top-1/2 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-md text-subtle transition-colors hover:bg-hover hover:text-fg">
                {show ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            </div>
            {errors.pw && <p id="pw-error" role="alert" className="mt-1.5 text-xs text-danger">{errors.pw}</p>}

            <label className="mt-5 flex w-fit cursor-pointer items-center gap-2.5 text-sm text-muted"><input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} />Remember this device</label>

            <Button type="submit" variant="primary" size="lg" className="mt-7 h-11 w-full text-[15px]" loading={busy}>{busy ? "Signing in…" : "Log In"}</Button>

            <div className="mt-7 flex gap-2.5 border-t border-line/70 pt-5 text-[13px] leading-relaxed text-muted">
              <Info className="mt-0.5 h-4 w-4 shrink-0 text-subtle" />
              <p>There is no public registration. If you forgot your password, contact the workspace owner — credentials are created during initial system setup.</p>
            </div>
          </form>
        </section>
      </div>
    </div>
  );
}
