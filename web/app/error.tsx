"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import * as React from "react";

// The app's generic error boundary for a failed render below the root layout. The same static frame as
// app/not-found.tsx: the title "Something went wrong", one generic sentence, a primary "Try again" and the home page
// link. It never shows the error's message, digest, stack, status, path or any other diagnostic, and it logs nothing
// itself. Try again re-requests the current route's server render (router.refresh) and resets the boundary in one
// transition, so a transient failure recovers in place. The home link never prefetches. A client boundary: it imports
// only next/link, next/navigation and React (no server module, configuration, core client or environment value).

export default function AppError({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  const router = useRouter();
  const [pending, startTransition] = React.useTransition();
  const retry = () => {
    startTransition(() => {
      router.refresh();
      reset();
    });
  };
  return (
    <main data-testid="error-frame" className="flex min-h-screen items-center justify-center bg-background px-4 py-12 text-foreground sm:px-8">
      <div className="flex w-full max-w-[480px] flex-col items-start gap-4 rounded-[18px] border border-border bg-card p-6 text-card-foreground">
        <h1 className="m-0 font-sans text-[1.875rem] leading-tight font-bold">Something went wrong</h1>
        <p className="m-0 text-[0.9375rem] text-muted-foreground">This page couldn&apos;t be shown. Try again, or go to the home page.</p>
        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={retry}
            disabled={pending}
            aria-busy={pending}
            className="inline-flex h-10 items-center justify-center rounded-full bg-primary px-5 text-sm font-semibold text-primary-foreground transition-colors hover:bg-primary/90 focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none disabled:pointer-events-none disabled:opacity-55"
          >
            Try again
          </button>
          <Link
            href="/"
            prefetch={false}
            className="inline-flex h-10 items-center justify-center rounded-full border border-border px-5 text-sm font-semibold text-foreground no-underline transition-colors hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
          >
            Go to the home page
          </Link>
        </div>
      </div>
    </main>
  );
}
