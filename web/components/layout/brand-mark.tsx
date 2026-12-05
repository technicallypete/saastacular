// G017 (Plan r0 §1.5–1.6): the tenant header's identity. The Organization's current logo, served by this host's own
// /branding/logo route at its current version, beside the visible label (or the configured product name); otherwise the
// label or product name as text alone. The image box is bounded (max-h-10, w-auto, at most 120px wide) so the mark never
// pushes the header past a 320 px viewport.
// OS005 (Plan r5 §3.1, restyled by diff): with a logo the visible name is still drawn next to it, so the name is the
// mark's one accessible name and the image is decorative (alt=""), never announced twice. The row may wrap: a wide logo
// keeps its own line and the name drops below it instead of being squeezed away. Face "sans" is an opt-in for an entry
// frame's text wordmark (body sans, bold, upper case at 22px; on a phone 17px semibold); every other caller omits it and
// keeps the condensed heading face.
// OS002 (Plan r1 S6, F4): mark is the default product mark's URL (lib/product-mark.ts) when the text is the configured
// product name and the mark file exists, else null; the shell decides (components/layout/app-shell.tsx). It is drawn only
// in the no-logo label, as before.
const SANS_FACE = "font-sans text-[22px] leading-[1.5] font-bold tracking-normal uppercase max-sm:text-[17px] max-sm:font-semibold max-sm:normal-case";
const HEADING_FACE = "font-heading text-[22px] leading-[1.5] font-bold tracking-[0.5px] uppercase";

export function BrandMark({
  name,
  logoVersion,
  mark = null,
  face,
}: {
  name: string;
  logoVersion: string | null;
  mark?: string | null;
  face?: "sans";
}) {
  const label = (productMark: string | null) => (
    <p data-testid="brand-label" className={`m-0 max-w-full min-w-0 ${face === "sans" ? SANS_FACE : HEADING_FACE} [overflow-wrap:anywhere]`}>
      {productMark === null ? null : <ProductMarkImage src={productMark} />}
      {name}
    </p>
  );
  if (logoVersion === null) return label(mark);
  return (
    <div data-testid="brand-mark" className="flex max-w-full min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
      {/* A plain img: the bytes are this host's own versioned, already-normalized logo; the Next image optimizer would add
          a second fetch path and cache outside the reviewed contract (Plan r2 §5.5). Decorative: the label names the brand. */}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={`/branding/logo?v=${logoVersion}`}
        alt=""
        height={40}
        data-testid="brand-logo"
        className="block h-10 max-h-10 w-auto max-w-[120px] shrink-0 object-contain object-left"
      />
      {label(null)}
    </div>
  );
}

// OS002 (Plan r1 S6, F4): the default product mark, decorative (alt="": the product name beside it is the text), inside
// the identity paragraph before the name, so the header's identity is still exactly one paragraph whose text is the
// name. 28px and top-aligned in the label's line box, so the header keeps its 320 px reflow. A plain img: a fixed
// same-origin static file, no optimizer route.
export function ProductMarkImage({ src }: { src: string }) {
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={src} alt="" width={28} height={28} data-testid="product-mark" className="mr-3 inline-block size-7 align-top" />
  );
}
