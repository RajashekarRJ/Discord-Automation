"use client";
import { useEffect, useId, useState } from "react";
import { Area, AreaChart, Bar, BarChart, CartesianGrid, Cell, Line, LineChart, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";

type Palette = { grid: string; axis: string; card: string; line: string; fg: string; hover: string; series: string[] };
const FALLBACK: Palette = { grid: "#E7E3DB", axis: "#948F86", card: "#FFFFFF", line: "#E7E3DB", fg: "#292824", hover: "#EEECE6", series: ["#C46F52", "#6A8094", "#679171", "#BE9352", "#927596", "#9E988D"] };

/** Chart colours resolved from the theme tokens. SVG attributes cannot read CSS variables, so re-read them when the theme changes. */
export function useChartColors(): Palette {
  const [palette, setPalette] = useState<Palette>(FALLBACK);
  useEffect(() => {
    const read = () => {
      const style = getComputedStyle(document.documentElement);
      const rgb = (name: string, alpha = 1) => { const value = style.getPropertyValue(`--${name}`).trim(); return value ? `rgb(${value} / ${alpha})` : ""; };
      if (!rgb("line")) return;
      setPalette({ grid: rgb("line", 0.8), axis: rgb("subtle"), card: rgb("card"), line: rgb("line"), fg: rgb("fg"), hover: rgb("hover", 0.6), series: [1, 2, 3, 4, 5, 6].map((index) => rgb(`chart-${index}`)) });
    };
    read();
    const observer = new MutationObserver(read);
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    media.addEventListener("change", read);
    return () => { observer.disconnect(); media.removeEventListener("change", read); };
  }, []);
  return palette;
}

const tooltip = (p: Palette) => ({
  contentStyle: { background: p.card, border: `1px solid ${p.line}`, borderRadius: 10, color: p.fg, fontSize: 12, padding: "8px 10px", boxShadow: "0 8px 24px -8px rgb(0 0 0 / .18)" },
  labelStyle: { color: p.axis, marginBottom: 2 },
  itemStyle: { color: p.fg, padding: 0 },
});

/** `color` selects a series slot: "1"…"6", or any CSS colour. Defaults to the accent series. */
export function ActivityChart({ data, kind = "line", color, height = 220, xKey = "day", yKey = "value", compact }: {
  data: Record<string, string | number>[]; kind?: "line" | "area"; color?: string; height?: number; xKey?: string; yKey?: string; compact?: boolean;
}) {
  const p = useChartColors();
  const id = useId().replace(/:/g, "");
  const stroke = color && /^[1-6]$/.test(color) ? p.series[Number(color) - 1] : color ?? p.series[0];
  const common = (
    <>
      <CartesianGrid stroke={p.grid} vertical={false} />
      <XAxis dataKey={xKey} stroke={p.axis} fontSize={11} tickLine={false} axisLine={false} tickMargin={8} interval={compact ? "preserveStartEnd" : 1} minTickGap={16} />
      <YAxis stroke={p.axis} fontSize={11} tickLine={false} axisLine={false} width={36} allowDecimals={false} tickFormatter={(v: number) => (v >= 1000 ? `${v / 1000}K` : String(v))} />
      <Tooltip {...tooltip(p)} cursor={{ stroke: p.axis, strokeOpacity: 0.35, strokeDasharray: "3 3" }} />
    </>
  );
  return (
    <div style={{ height }} role="img" aria-label="Activity trend chart">
      <ResponsiveContainer width="100%" height="100%">
        {kind === "area" ? (
          <AreaChart data={data} margin={{ left: -8, right: 8, top: 8, bottom: 0 }}>
            <defs>
              <linearGradient id={`fill-${id}`} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor={stroke} stopOpacity={0.18} />
                <stop offset="100%" stopColor={stroke} stopOpacity={0} />
              </linearGradient>
            </defs>
            {common}
            <Area type="monotone" isAnimationActive={false} dataKey={yKey} stroke={stroke} strokeWidth={1.75} fill={`url(#fill-${id})`} dot={false} activeDot={{ r: 4, strokeWidth: 2, stroke: p.card }} />
          </AreaChart>
        ) : (
          <LineChart data={data} margin={{ left: -8, right: 8, top: 8, bottom: 0 }}>
            {common}
            <Line type="monotone" isAnimationActive={false} dataKey={yKey} stroke={stroke} strokeWidth={1.75} dot={false} activeDot={{ r: 4, strokeWidth: 2, stroke: p.card }} />
          </LineChart>
        )}
      </ResponsiveContainer>
    </div>
  );
}

export function PatternBars({ data, height = 230 }: { data: { name: string; value: number }[]; height?: number }) {
  const p = useChartColors();
  return (
    <div style={{ height }} role="img" aria-label="Flagged pattern bar chart">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} margin={{ left: -16, right: 8, top: 20, bottom: 0 }}>
          <CartesianGrid stroke={p.grid} vertical={false} />
          <XAxis dataKey="name" stroke={p.axis} fontSize={11} tickLine={false} axisLine={false} tickMargin={8} />
          <YAxis stroke={p.axis} fontSize={11} tickLine={false} axisLine={false} allowDecimals={false} />
          <Tooltip {...tooltip(p)} cursor={{ fill: p.hover }} />
          <Bar isAnimationActive={false} dataKey="value" radius={[4, 4, 0, 0]} maxBarSize={36} label={{ position: "top", fill: p.axis, fontSize: 11 }}>
            {data.map((_, i) => <Cell key={i} fill={p.series[0]} fillOpacity={1 - i * 0.14} />)}
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

/** Legend swatches use the CSS tokens directly so they stay in sync with the donut slices. */
export const DONUT_COLORS = [1, 2, 3, 4, 5, 6].map((index) => `rgb(var(--chart-${index}))`);
export function Donut({ data, center }: { data: { name: string; value: number }[]; center: React.ReactNode }) {
  const p = useChartColors();
  return (
    <div className="relative h-[180px] w-[180px] shrink-0" role="img" aria-label="Channel types donut chart">
      <ResponsiveContainer width="100%" height="100%">
        <PieChart>
          <Pie isAnimationActive={false} data={data} dataKey="value" innerRadius={62} outerRadius={84} paddingAngle={2} stroke={p.card} strokeWidth={2}>
            {data.map((_, i) => <Cell key={i} fill={p.series[i % p.series.length]} />)}
          </Pie>
          <Tooltip {...tooltip(p)} />
        </PieChart>
      </ResponsiveContainer>
      <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center">{center}</div>
    </div>
  );
}
