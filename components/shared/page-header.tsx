import type { ReactNode } from "react";
import { Inbox } from "lucide-react";
import { Button } from "@/components/ui/button";
import { PageHelp } from "@/components/shared/page-help";

export function EmptyState({ title, body, action }: { title: string; body: string; action?: { label: string; onClick?: () => void; href?: string } }) {
  return (
    <div className="flex flex-col items-center justify-center gap-3 px-6 py-16 text-center">
      <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-brand text-brand-ink shadow-card">
        <Inbox className="h-5 w-5" />
      </div>
      <div>
        <p className="font-medium">{title}</p>
        <p className="mt-1 max-w-md text-sm text-muted-foreground">{body}</p>
      </div>
      {action?.href ? (
        <Button asChild variant="outline"><a href={action.href}>{action.label}</a></Button>
      ) : action?.onClick ? (
        <Button variant="outline" onClick={action.onClick}>{action.label}</Button>
      ) : null}
    </div>
  );
}

export function ErrorState({ title = "This view didn't load", body = "The data service returned an error. Retry the request.", onRetry }: { title?: string; body?: string; onRetry?: () => void }) {
  return (
    <div className="surface-card flex flex-col items-start gap-3 p-6" role="alert">
      <p className="font-medium text-risk">{title}</p>
      <p className="max-w-lg text-sm text-muted-foreground">{body}</p>
      {onRetry ? <Button variant="outline" onClick={onRetry}>Retry</Button> : null}
    </div>
  );
}

export function PageHeader({ eyebrow, title, description, actions }: { eyebrow?: string; title: string; description?: string; actions?: ReactNode }) {
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
      <div>
        {eyebrow ? <p className="text-[11px] font-medium uppercase tracking-[0.16em] text-accent">{eyebrow}</p> : null}
        <h1 className="mt-1 text-2xl font-semibold tracking-tight sm:text-3xl">{title}</h1>
        {description ? <p className="mt-1 max-w-2xl text-sm text-muted-foreground">{description}</p> : null}
        <PageHelp />
      </div>
      {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
    </div>
  );
}
