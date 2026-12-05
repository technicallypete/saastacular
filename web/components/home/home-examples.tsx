// Plan r5 §9.1: the first-use Workspace Home's "For example" block. The heading and the three example texts are a plain
// static list: no buttons, no field to fill, nothing focusable and nothing that submits, stores or sends. The examples
// are fixed illustrative copy, never data. Server-rendered (no client code).

export const HOME_EXAMPLES = Object.freeze(["Orders ship two days late", "Dispatchers re-key every order", "We can't see inventory until month end"]);

export function HomeExamples() {
  return (
    // Left-aligned under the prompt card at every width, 32px (mt-8) below it; the items sit in one wrapping row from the
    // small breakpoint up and stack on a phone.
    <section className="mt-8 grid gap-4 sm:gap-[18px]" aria-labelledby="home-examples-title" data-testid="home-examples">
      {/* The section-label treatment (the body sans, small and wide-tracked), not the condensed display face; the layout
          contract's label variables are read with the same values as fallbacks. */}
      <h2
        id="home-examples-title"
        className="m-0 font-sans text-[length:var(--app-label-size,0.8125rem)] font-semibold uppercase leading-normal tracking-[var(--app-label-tracking,0.2em)] text-muted-foreground"
      >
        For example
      </h2>
      <ul className="m-0 flex list-none flex-col items-start gap-2 p-0 sm:flex-row sm:flex-wrap">
        {HOME_EXAMPLES.map((text) => (
          <li key={text} className="rounded-full border border-border px-4 py-[7px] text-sm leading-5 text-foreground" data-testid="home-example">
            {text}
          </li>
        ))}
      </ul>
    </section>
  );
}
