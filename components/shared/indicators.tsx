import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

export function ScoreRing({ score, size = 44 }: { score: number; size?: number }) {
  const stroke = size < 40 ? 3 : 4;
  const radius = (size - stroke) / 2;
  const circ = 2 * Math.PI * radius;
  const offset = circ - (Math.max(0, Math.min(100, score)) / 100) * circ;
  const color = score >= 85 ? "hsl(var(--positive))" : score >= 70 ? "hsl(var(--producing))" : score >= 55 ? "hsl(var(--pending))" : "hsl(var(--risk))";
  return (
    <span className="relative inline-flex items-center justify-center" style={{ width: size, height: size }} aria-label={`Opportunity score ${score} out of 100`}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="-rotate-90">
        <circle cx={size / 2} cy={size / 2} r={radius} fill="none" stroke="hsl(var(--muted))" strokeWidth={stroke} />
        <circle cx={size / 2} cy={size / 2} r={radius} fill="none" stroke={color} strokeWidth={stroke} strokeDasharray={circ} strokeDashoffset={offset} strokeLinecap="round" />
      </svg>
      <span className="num absolute text-[11px] font-semibold" style={{ fontSize: size < 40 ? 10 : 12 }}>{score}</span>
    </span>
  );
}

export function Sparkline({ values, positive = true }: { values: number[]; positive?: boolean }) {
  if (values.length < 2) return null;
  const width = 96;
  const height = 32;
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;
  const points = values
    .map((value, index) => {
      const x = (index / (values.length - 1)) * width;
      const y = height - ((value - min) / span) * (height - 4) - 2;
      return `${x},${y}`;
    })
    .join(" ");
  const color = positive ? "hsl(var(--producing))" : "hsl(var(--risk))";
  return (
    <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} aria-hidden className="overflow-visible">
      <polyline fill="none" stroke={color} strokeWidth="1.75" points={points} />
    </svg>
  );
}

export function StatusPill({ children, tone = "default" }: { children: ReactNode; tone?: "default" | "producing" | "permitted" | "royalty" | "positive" | "risk" | "pending" }) {
  return <span className={cn("inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-medium", toneClass(tone))}>{children}</span>;
}

function toneClass(tone: string) {
  if (tone === "producing") return "border-producing/30 bg-producing/15 text-producing";
  if (tone === "permitted") return "border-permitted/30 bg-permitted/15 text-permitted";
  if (tone === "royalty") return "border-royalty/30 bg-royalty/15 text-royalty";
  if (tone === "positive") return "border-positive/30 bg-positive/15 text-positive";
  if (tone === "risk") return "border-risk/30 bg-risk/15 text-risk";
  if (tone === "pending") return "border-pending/30 bg-pending/15 text-pending";
  return "border-border bg-muted text-muted-foreground";
}
