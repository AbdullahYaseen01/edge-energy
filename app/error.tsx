"use client";

import { ErrorState } from "@/components/shared/page-header";

export default function Error({ reset }: { error: Error; reset: () => void }) {
  return (
    <div className="p-6">
      <ErrorState title="The desk hit an error" body="This page failed while reading the data service. Retry, or return to the Command Center." onRetry={reset} />
    </div>
  );
}
