import Link from "next/link";

// The framework's boundary for notFound() (a refused or malformed read, an unknown route), rendered inside
// app/layout.tsx with status 404. One static frame for every cause: the title "Page not found", one generic sentence and
// one primary link to the home page, in semantic tokens only. No path, id, record name, status reason or diagnostic is
// shown, so an unknown, a foreign and a revoked address are indistinguishable. Static and read-free: no request, cookie,
// header, configuration or core read and no server-only import; the same frame shape as app/error.tsx. The home link
// never prefetches, so the frame starts no read.

export default function NotFound() {
  return (
    <>
      <title>404: This page could not be found.</title>
      <main data-testid="not-found-frame" className="flex min-h-screen items-center justify-center bg-background px-4 py-12 text-foreground sm:px-8">
        <div className="flex w-full max-w-[480px] flex-col items-start gap-4 rounded-[18px] border border-border bg-card p-6 text-card-foreground">
          <h1 className="m-0 font-sans text-[1.875rem] leading-tight font-bold">Page not found</h1>
          <p className="m-0 text-[0.9375rem] text-muted-foreground">This page could not be found.</p>
          <Link
            href="/"
            prefetch={false}
            className="inline-flex h-10 items-center justify-center rounded-full bg-primary px-5 text-sm font-semibold text-primary-foreground no-underline transition-colors hover:bg-primary/90 focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
          >
            Go to the home page
          </Link>
        </div>
      </main>
    </>
  );
}
