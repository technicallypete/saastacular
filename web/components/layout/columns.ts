// The desktop content column (Plan r5): one constant 56px left inset from the rail edge, left-aligned (not centred),
// with a per-width content column. Apply a value to the kit Container (border-box, centred, 24px gutter at lg). From lg
// up, `lg:mx-0` left-aligns the column, `lg:pl-14` is the 56px inset, the right gutter stays 24px, and `lg:max-w` is the
// content width plus 80px (56px inset + 24px gutter): w880 -> 960px, w820 -> 900px, w760 -> 840px, w720 -> 800px,
// w610 -> 690px. Below lg the Container keeps its own centring and gutter. Literal strings so Tailwind's scanner sees them.
export const DESKTOP_COLUMN = {
  // Home (H-Home / H-Home-First: content starts at 374 beside the 318 rail; the populated column is 900 wide).
  w900: "lg:mx-0 lg:max-w-[980px] lg:pl-14",
  w880: "lg:mx-0 lg:max-w-[960px] lg:pl-14",
  w820: "lg:mx-0 lg:max-w-[900px] lg:pl-14",
  w760: "lg:mx-0 lg:max-w-[840px] lg:pl-14",
  w720: "lg:mx-0 lg:max-w-[800px] lg:pl-14",
  w610: "lg:mx-0 lg:max-w-[690px] lg:pl-14",
} as const;
