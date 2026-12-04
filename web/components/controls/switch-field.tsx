"use client";

import * as React from "react";

import { cn } from "@/lib/utils";

import { switchSubmission } from "./switch-field-model";

// OS005 (Plan r5; DESIGN R21): the on/off Switch. One native POST form per switch: the closed hidden fields the host's
// existing route already takes (csrf_token, group_id, ...) and one submit button with role="switch", aria-checked for
// the current state and name="enabled" carrying the opposite value (switch-field-model.ts), so exactly one enabled field
// posts. Without script the press submits the form and the route's response replaces the page; with script the same
// submission runs (the route stays the one authority), the button reports aria-disabled and a polite pending line, and a
// second press is blocked until the page settles. The label is visible text that names the switch; an optional
// description is linked by aria-describedby. The switch grants nothing: the route re-reads and re-decides.

export type SwitchFieldProps = {
  checked: boolean;
  label: string;
  description?: string;
  action: `/${string}`;
  // The host route's closed hidden fields, rendered in order (never the enabled field, which the switch owns).
  hidden: Readonly<Record<string, string>>;
  pendingLabel?: string;
  disabled?: boolean;
  testId?: string;
  className?: string;
};

export function SwitchField({ checked, label, description, action, hidden, pendingLabel = "Saving…", disabled = false, testId, className }: SwitchFieldProps) {
  const id = React.useId();
  const labelId = `${id}-label`;
  const descriptionId = `${id}-description`;
  const submitted = React.useRef(false);
  const [pending, setPending] = React.useState(false);
  const submission = switchSubmission(checked);

  React.useEffect(() => {
    const onPageShow = (event: PageTransitionEvent) => {
      if (!event.persisted) return;
      submitted.current = false;
      setPending(false);
    };
    window.addEventListener("pageshow", onPageShow);
    return () => window.removeEventListener("pageshow", onPageShow);
  }, []);

  return (
    <form
      method="post"
      action={action}
      data-slot="switch-field"
      data-testid={testId}
      className={cn("flex min-w-0 items-center justify-between gap-4", className)}
      onSubmit={(event) => {
        if (submitted.current || disabled) {
          event.preventDefault();
          return;
        }
        submitted.current = true;
        setPending(true);
      }}
    >
      {Object.entries(hidden).map(([name, value]) =>
        name === submission.name ? null : <input key={name} type="hidden" name={name} value={value} />,
      )}
      <span className="grid min-w-0 gap-0.5">
        <span id={labelId} className="font-sans text-sm font-medium text-foreground [overflow-wrap:anywhere]">
          {label}
        </span>
        {description === undefined ? null : (
          <span id={descriptionId} className="font-sans text-xs text-muted-foreground [overflow-wrap:anywhere]">
            {description}
          </span>
        )}
      </span>
      <button
        type="submit"
        role="switch"
        name={submission.name}
        value={submission.value}
        aria-checked={submission.ariaChecked}
        aria-labelledby={labelId}
        aria-describedby={description === undefined ? undefined : descriptionId}
        aria-disabled={pending || disabled ? true : undefined}
        data-state={checked ? "checked" : "unchecked"}
        data-testid={testId === undefined ? undefined : `${testId}-switch`}
        className={cn(
          // A 44x24 track with a 20px thumb; the 44px-tall hit area extends above and below only.
          "group/switch relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border border-transparent p-0.5 transition-colors motion-reduce:transition-none",
          "after:absolute after:inset-x-0 after:-inset-y-2.5 after:content-['']",
          "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring focus-visible:outline-solid",
          "aria-disabled:cursor-not-allowed aria-disabled:opacity-70",
          checked ? "bg-primary" : "border-border bg-muted",
        )}
      >
        <span
          aria-hidden="true"
          className={cn(
            "block size-5 rounded-full bg-background shadow-sm transition-transform motion-reduce:transition-none",
            checked ? "translate-x-5" : "translate-x-0",
          )}
        />
      </button>
      <span role="status" className="sr-only">
        {pending ? pendingLabel : ""}
      </span>
    </form>
  );
}
