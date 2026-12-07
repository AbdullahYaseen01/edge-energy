import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

export function ChartCard({ title, description, action, children, className }: { title: string; description?: string; action?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={cn("surface-card flex flex-col p-4", className)}>
      <div className="mb-3 flex items-start justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold">{title}</h2>
          {description ? <p className="mt-0.5 text-xs text-muted-foreground">{description}</p> : null}
        </div>
        {action}
      </div>
      <div className="min-h-0 flex-1">{children}</div>
    </section>
  );
}

export function Timeline({ items }: { items: { id: string; title: string; meta?: string; body?: string; tone?: string }[] }) {
  return (
    <ol className="space-y-4">
      {items.map((item) => (
        <li key={item.id} className="relative pl-5">
          <span className="absolute left-0 top-1.5 h-2 w-2 rounded-full bg-primary" aria-hidden />
          <p className="text-sm font-medium">{item.title}</p>
          {item.meta ? <p className="text-xs text-muted-foreground">{item.meta}</p> : null}
          {item.body ? <p className="mt-1 text-sm text-muted-foreground">{item.body}</p> : null}
        </li>
      ))}
    </ol>
  );
}
