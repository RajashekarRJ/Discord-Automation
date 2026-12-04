"use client";
import { Switch } from "@/components/ui/switch";

export function SettingsSection({ title, description, children }: { title: string; description?: string; children: React.ReactNode }) {
  return (
    <section className="border-b border-line/70 pb-8 pt-1 [&+&]:pt-8 last:border-b-0">
      <h2 className="text-[15px] font-semibold tracking-[-0.005em]">{title}</h2>
      {description && <p className="mt-1 text-sm leading-relaxed text-muted">{description}</p>}
      <div className="mt-5">{children}</div>
    </section>
  );
}

export function ToggleRow({ label, description, checked, onChange }: { label: string; description?: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <div className="flex items-center justify-between gap-6 border-b border-line/60 py-3.5 first:pt-0 last:border-0 last:pb-0">
      <div className="min-w-0"><div className="text-sm">{label}</div>{description && <div className="mt-0.5 text-[13px] leading-snug text-muted">{description}</div>}</div>
      <Switch checked={checked} onCheckedChange={onChange} label={label} />
    </div>
  );
}
