// The styled presentation of /auth/logout-return only (Plan r5 §3.7). It draws the confirmation after a provider sign-out
// in the look of the signed-out sign-in page (brand header, kicker, display heading, toned note, lede, the one Sign in
// action) as a fixed document: one page-scoped <style> element and ONE fixed inline appearance script (APPEARANCE_SCRIPT);
// no external stylesheet, script or image, fonts from the app's own same-origin /fonts. The script is a constant. It takes
// no request or outcome input, makes no network call and touches no cookie; it only reads and writes the browser's own
// "appearance-mode" preference (lib/appearance.ts: the same key, Dark/Light/System modes and Dark default as the app's
// Appearance control) and puts the resolved light or dark class on <html>. Dark is the document's default (no script, no
// stored choice, a refused storage).
//
// Palette: a Route Handler cannot address the app's compiled stylesheet, so the page declares the resolved value of each
// canonical rule it follows. The :root rule carries the Dark values: the kit's (src/styles/theme.css
// `.dark, [data-theme="dark"]`, the primary resolved from the kit blue and the ring and the gold from the kit gold), the
// app's Dark panel and note tones (app/globals.css, its one exact-mock dark rule) and the kit `:root` font stacks. The
// html.light rule carries the Light values: the kit's (that file's `:root, .light, [data-theme="light"]`, aliases resolved
// the same way; the panel is the kit card and the bad note the kit destructive), the kit blue and green, and the app's
// Light ok and info note expressions (app/globals.css, its status-colour group rule), which use them. No other colour is
// declared; every rule below reads these names. The three @font-face rules are app/globals.css's Oswald, Barlow Condensed
// 600 and Geist rules. The harness's signed-out palette and font checks verify each copy against its canonical rule.
//
// Every text is fixed by the route from a closed set and escaped; nothing from the request reaches the markup or the
// script. The response headers are exactly lib/session.ts statusPage's (no-store, nosniff, no-referrer, HTML), with the
// route's Set-Cookie values appended in order. lib/session.ts statusPage itself is unchanged and serves every other route.

export type SignedOutTone = "ok" | "info" | "bad";

const HEADERS: Readonly<Record<string, string>> = {
  "Cache-Control": "no-store",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
  "Content-Type": "text/html; charset=utf-8",
};

const ICON_ATTRS = `class="icon" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"`;

// The status note tone icons (lucide CircleCheck, Info, CircleAlert), drawn inline.
const ICON: Readonly<Record<SignedOutTone, string>> = {
  ok: `<svg ${ICON_ATTRS}><circle cx="12" cy="12" r="10"/><path d="m9 12 2 2 4-4"/></svg>`,
  info: `<svg ${ICON_ATTRS}><circle cx="12" cy="12" r="10"/><path d="M12 16v-4"/><path d="M12 8h.01"/></svg>`,
  bad: `<svg ${ICON_ATTRS}><circle cx="12" cy="12" r="10"/><line x1="12" x2="12" y1="8" y2="12"/><line x1="12" x2="12.01" y1="16" y2="16"/></svg>`,
};

const STYLE = [
  // app/globals.css @font-face rules (Oswald, Barlow Condensed 600, Geist).
  `@font-face{font-family:"Oswald";src:url("/fonts/oswald/oswald-wght.ttf") format("truetype");font-weight:200 700;font-style:normal;font-display:swap}`,
  `@font-face{font-family:"Barlow Condensed";src:url("/fonts/barlow-condensed/barlow-condensed-600.ttf") format("truetype");font-weight:600;font-style:normal;font-display:swap}`,
  `@font-face{font-family:"Geist";src:url("/fonts/geist/geist-wght.ttf") format("truetype");font-weight:100 900;font-style:normal;font-display:swap}`,
  // Dark: the kit's values (src/styles/theme.css `.dark, [data-theme="dark"]`, aliases resolved), the app's Dark panel and
  // note tones (app/globals.css, its exact-mock dark rule), the kit font stacks (its `:root` font rule) and the page's two
  // layout lengths.
  `:root{color-scheme:dark;--background:oklch(0.147 0.004 49.3);--foreground:oklch(0.986 0.002 67.8);--muted-foreground:oklch(0.714 0.014 41.2);` +
    `--border:oklch(1 0 0 / 10%);--primary:#0075ff;--primary-foreground:#ffffff;--ring:#f8ce8a;--gold:#f8ce8a;--panel:#16120f;` +
    `--note-ok:#86efac;--note-info:#93c5fd;--note-bad:#fca5a5;--radius:0.625rem;` +
    `--font-sans:"Geist", ui-sans-serif, system-ui, sans-serif;--font-heading:"Oswald", "Arial Narrow", sans-serif;--font-label:"Barlow Condensed", "Arial Narrow", sans-serif;` +
    `--gutter:clamp(20px,4vw,40px);--section-y:88px}`,
  // Light: the kit's values (src/styles/theme.css `:root, .light, [data-theme="light"]`, aliases resolved; the panel is the
  // kit card, the bad note the kit destructive), the kit blue and green, and the app's Light ok and info note expressions
  // (app/globals.css, its status-colour group rule), applied on html.light by the fixed appearance script.
  `html.light{color-scheme:light;--background:oklch(1 0 0);--foreground:oklch(0.147 0.004 49.3);--muted-foreground:oklch(0.547 0.021 43.1);` +
    `--border:oklch(0.922 0.005 34.3);--primary:#0075ff;--primary-foreground:#ffffff;--ring:#8a5a00;--gold:#8a5a00;--panel:oklch(1 0 0);` +
    `--vx-blue:#0075ff;--vx-green:#66892f;--note-ok:color-mix(in oklab, var(--vx-green) 70%, var(--foreground));` +
    `--note-info:color-mix(in oklab, var(--vx-blue) 80%, var(--foreground));--note-bad:oklch(0.577 0.245 27.325)}`,
  `*,*::before,*::after{box-sizing:border-box}`,
  `html{background:var(--background)}`,
  `body{margin:0;min-height:100vh;background:var(--background);color:var(--foreground);font-family:var(--font-sans);line-height:1.5;-webkit-font-smoothing:antialiased;-moz-osx-font-smoothing:grayscale}`,
  `main{display:block}`,
  `.section{position:relative;border-bottom:1px solid var(--border);background:var(--background)}`,
  `.container{margin:0 auto;max-width:1360px;padding:var(--section-y) var(--gutter)}`,
  `.kicker{font-family:var(--font-label);font-size:1rem;font-weight:600;line-height:1.25;letter-spacing:2.5px;text-transform:uppercase;color:var(--gold)}`,
  `h1{margin:1.5rem 0 0;font-family:var(--font-heading);font-size:clamp(2.6rem,5.6vw,5rem);font-weight:700;line-height:1;letter-spacing:-1px;text-transform:uppercase;color:var(--foreground);overflow-wrap:anywhere}`,
  `.note{margin-top:2.5rem;display:grid;grid-template-columns:auto minmax(0,1fr);column-gap:0.625rem;align-items:start;max-width:62ch;border:1px solid var(--border);border-radius:14px;background:var(--panel);padding:0.75rem 0.875rem;font-size:0.875rem;line-height:1.43;color:var(--foreground)}`,
  `.note .icon{margin-top:0.125rem}`,
  `.note p{margin:0;overflow-wrap:anywhere}`,
  `.note[data-tone="ok"]{border-color:color-mix(in srgb,var(--note-ok) 40%,transparent)}.note[data-tone="ok"] .icon{color:var(--note-ok)}`,
  `.note[data-tone="info"]{border-color:color-mix(in srgb,var(--note-info) 35%,transparent)}.note[data-tone="info"] .icon{color:var(--note-info)}`,
  `.note[data-tone="bad"]{border-color:color-mix(in srgb,var(--note-bad) 45%,transparent)}.note[data-tone="bad"] .icon{color:var(--note-bad)}`,
  // The signed-out sign-in screen's header (brand column at the left, the brand text in the heading face) and body (lede,
  // then the one primary Sign in action as the same POST form to /auth/login).
  `.bar{margin:0 auto;display:flex;align-items:center;justify-content:space-between;gap:1rem;min-height:72px;max-width:1360px;padding:0.75rem var(--gutter)}`,
  `.brand{display:flex;flex-wrap:wrap;align-items:center;gap:0.25rem 0.75rem;min-width:0;max-width:100%}`,
  `.brand img{display:block;flex-shrink:0;height:2.5rem;max-height:2.5rem;width:auto;max-width:120px;object-fit:contain;object-position:left}`,
  `.brand p{margin:0;min-width:0;max-width:100%;font-family:var(--font-heading);font-size:22px;line-height:1.5;font-weight:700;letter-spacing:0.5px;text-transform:uppercase;overflow-wrap:anywhere}`,
  `.lede{margin:2.5rem 0 0;max-width:62ch;font-size:1.125rem;line-height:1.7;color:var(--muted-foreground)}`,
  `.actions{margin:2.5rem 0 0}`,
  `.button{display:inline-flex;align-items:center;justify-content:center;height:2.75rem;padding:0 1.25rem;border:0;border-radius:var(--radius);background:var(--primary);color:var(--primary-foreground);font-family:inherit;font-size:0.9375rem;font-weight:500;text-decoration:none;cursor:pointer}`,
  `.button:hover{background:color-mix(in srgb,var(--primary) 90%,var(--background))}`,
  // The compact appearance control at the header's right end (shown only once the script runs): the trigger shows the
  // selected mode's symbol, the listbox the three modes in the app's order.
  `.appearance{position:relative;flex-shrink:0}.appearance[hidden],.list[hidden]{display:none}`,
  `.trigger{display:inline-flex;align-items:center;gap:0.375rem;height:2.25rem;padding:0 0.625rem;border:1px solid var(--border);border-radius:var(--radius);background:transparent;color:var(--foreground);font:inherit;cursor:pointer}`,
  `.trigger:hover{background:color-mix(in srgb,var(--foreground) 6%,transparent)}`,
  `.ic{display:none;width:1rem;height:1rem}.ic-dark{display:block}`,
  `html[data-appearance-mode="light"] .ic-dark,html[data-appearance-mode="system"] .ic-dark{display:none}`,
  `html[data-appearance-mode="light"] .ic-light,html[data-appearance-mode="system"] .ic-system{display:block}`,
  `.chev{width:1rem;height:1rem;opacity:0.5}`,
  `.list{position:absolute;right:0;top:calc(100% + 0.25rem);z-index:10;min-width:9rem;margin:0;padding:0.25rem;list-style:none;border:1px solid var(--border);border-radius:0.75rem;background:color-mix(in srgb,var(--foreground) 6%,var(--background))}`,
  `.opt{display:flex;align-items:center;gap:0.5rem;padding:0.5rem 0.625rem;border-radius:0.5rem;font-size:0.875rem;cursor:pointer}`,
  `.opt svg{width:1rem;height:1rem;flex-shrink:0}`,
  `.opt[data-active]{background:color-mix(in srgb,var(--foreground) 10%,transparent)}`,
  `.opt[aria-selected="true"]::after{content:"";margin-left:auto;width:0.5rem;height:0.5rem;border-radius:50%;background:var(--gold)}`,
  `a:focus-visible,button:focus-visible{outline:2px solid var(--ring);outline-offset:3px}`,
  `@media (width < 40rem){:root{--section-y:56px}}`,
  `@media (forced-colors: active){.note{border-color:CanvasText}.button{border:1px solid ButtonText}}`,
].join("");

// The appearance control's icons (lucide Sun, Moon, Monitor and ChevronDown, as the app's control draws them), fixed markup.
const symbol = (cls: string, inner: string) =>
  `<svg class="${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${inner}</svg>`;
const SUN = `<circle cx="12" cy="12" r="4"/><path d="M12 2v2"/><path d="M12 20v2"/><path d="m4.93 4.93 1.41 1.41"/><path d="m17.66 17.66 1.41 1.41"/><path d="M2 12h2"/><path d="M20 12h2"/><path d="m6.34 17.66-1.41 1.41"/><path d="m19.07 4.93-1.41 1.41"/>`;
const MOON = `<path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/>`;
const MONITOR = `<rect width="20" height="14" x="2" y="3" rx="2"/><line x1="8" x2="16" y1="21" y2="21"/><line x1="12" x2="12" y1="17" y2="21"/>`;
const CHEVRON = `<path d="m6 9 6 6 6-6"/>`;

// The fixed combobox and listbox (the select-only pattern): the trigger is named Appearance and carries data-appearance-value
// like the app's control; the list holds Dark, Light and System in the app's order. Hidden until the script runs.
const APPEARANCE_CONTROL =
  `<div class="appearance" data-appearance-control="" hidden>` +
  `<button type="button" id="appearance-trigger" class="trigger" role="combobox" aria-label="Appearance" aria-haspopup="listbox" aria-expanded="false" aria-controls="appearance-list" data-appearance-value="dark">` +
  `${symbol("ic ic-dark", MOON)}${symbol("ic ic-light", SUN)}${symbol("ic ic-system", MONITOR)}${symbol("chev", CHEVRON)}</button>` +
  `<ul id="appearance-list" class="list" role="listbox" aria-label="Appearance" hidden>` +
  `<li id="appearance-option-dark" class="opt" role="option" aria-selected="true" data-value="dark">${symbol("", MOON)}Dark</li>` +
  `<li id="appearance-option-light" class="opt" role="option" aria-selected="false" data-value="light">${symbol("", SUN)}Light</li>` +
  `<li id="appearance-option-system" class="opt" role="option" aria-selected="false" data-value="system">${symbol("", MONITOR)}System</li>` +
  `</ul></div>`;

// The one fixed script. It reads and writes only the browser's own "appearance-mode" preference (the key, the three modes
// and the Dark default of lib/appearance.ts; System follows the OS live), resolves it to the light or dark class on <html>
// and drives the control above. No request or outcome input, no network call, no cookie access, no eval, no markup built
// from data, no inline handler attribute: it runs as written, byte for byte, in every response. Every trigger click toggles
// the list, including a synthesized one (assistive technology, element.click()); the keyboard paths call preventDefault
// (Space also on keyup) so the button's own activation never toggles a second time. The lines are emitted as they are
// written here (no comments inside), so the served script reads like this source.
export const APPEARANCE_SCRIPT = [
  `(function () {`,
  `  var K = "appearance-mode";`,
  `  var H = document.documentElement;`,
  `  var T = document.getElementById("appearance-trigger");`,
  `  var L = document.getElementById("appearance-list");`,
  `  if (!T || !L) return;`,
  `  var O = Array.prototype.slice.call(L.querySelectorAll("[role=option]"));`,
  `  var Q = window.matchMedia ? window.matchMedia("(prefers-color-scheme: dark)") : null;`,
  `  var cur = "dark";`,
  `  var act = 0;`,
  `  var shown = false;`,
  ``,
  `  function read() {`,
  `    try {`,
  `      var v = window.localStorage.getItem(K);`,
  `      if (v === "light" || v === "system" || v === "dark") return v;`,
  `    } catch (e) {}`,
  `    return "dark";`,
  `  }`,
  ``,
  `  function paint() {`,
  `    var d = cur === "dark" || (cur === "system" && (!Q || Q.matches));`,
  `    H.classList.remove("light", "dark");`,
  `    H.classList.add(d ? "dark" : "light");`,
  `    H.setAttribute("data-appearance-mode", cur);`,
  `    T.setAttribute("data-appearance-value", cur);`,
  `    O.forEach(function (o) {`,
  `      o.setAttribute("aria-selected", o.getAttribute("data-value") === cur ? "true" : "false");`,
  `    });`,
  `  }`,
  ``,
  `  function mark() {`,
  `    O.forEach(function (o, i) {`,
  `      if (i === act) {`,
  `        o.setAttribute("data-active", "");`,
  `        T.setAttribute("aria-activedescendant", o.id);`,
  `      } else {`,
  `        o.removeAttribute("data-active");`,
  `      }`,
  `    });`,
  `  }`,
  ``,
  `  function show(open) {`,
  `    shown = open;`,
  `    L.hidden = !open;`,
  `    T.setAttribute("aria-expanded", open ? "true" : "false");`,
  `    if (open) {`,
  `      act = Math.max(0, O.findIndex(function (o) { return o.getAttribute("data-value") === cur; }));`,
  `      mark();`,
  `    } else {`,
  `      T.removeAttribute("aria-activedescendant");`,
  `    }`,
  `  }`,
  ``,
  `  function pick(i) {`,
  `    cur = O[i].getAttribute("data-value");`,
  `    try { window.localStorage.setItem(K, cur); } catch (e) {}`,
  `    paint();`,
  `    show(false);`,
  `    T.focus();`,
  `  }`,
  ``,
  `  T.addEventListener("click", function () {`,
  `    show(!shown);`,
  `  });`,
  ``,
  `  T.addEventListener("keydown", function (e) {`,
  `    var k = e.key;`,
  `    if (!shown) {`,
  `      if (k === "Enter" || k === " " || k === "ArrowDown" || k === "ArrowUp") {`,
  `        e.preventDefault();`,
  `        show(true);`,
  `      }`,
  `      return;`,
  `    }`,
  `    if (k === "ArrowDown") {`,
  `      e.preventDefault();`,
  `      act = (act + 1) % O.length;`,
  `      mark();`,
  `    } else if (k === "ArrowUp") {`,
  `      e.preventDefault();`,
  `      act = (act + O.length - 1) % O.length;`,
  `      mark();`,
  `    } else if (k === "Home") {`,
  `      e.preventDefault();`,
  `      act = 0;`,
  `      mark();`,
  `    } else if (k === "End") {`,
  `      e.preventDefault();`,
  `      act = O.length - 1;`,
  `      mark();`,
  `    } else if (k === "Enter" || k === " ") {`,
  `      e.preventDefault();`,
  `      pick(act);`,
  `    } else if (k === "Escape") {`,
  `      e.preventDefault();`,
  `      show(false);`,
  `    } else if (k === "Tab") {`,
  `      show(false);`,
  `    }`,
  `  });`,
  ``,
  `  T.addEventListener("keyup", function (e) {`,
  `    if (e.key === " ") e.preventDefault();`,
  `  });`,
  ``,
  `  O.forEach(function (o, i) {`,
  `    o.addEventListener("click", function () { pick(i); });`,
  `    o.addEventListener("mousemove", function () { act = i; mark(); });`,
  `  });`,
  ``,
  `  L.addEventListener("mousedown", function (e) {`,
  `    e.preventDefault();`,
  `  });`,
  ``,
  `  document.addEventListener("click", function (e) {`,
  `    if (shown && !T.parentNode.contains(e.target)) show(false);`,
  `  });`,
  ``,
  `  if (Q) {`,
  `    var f = function () { if (cur === "system") paint(); };`,
  `    if (Q.addEventListener) Q.addEventListener("change", f);`,
  `    else if (Q.addListener) Q.addListener(f);`,
  `  }`,
  ``,
  `  cur = read();`,
  `  paint();`,
  `  T.parentNode.hidden = false;`,
  `})();`,
].join("\n");

function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

// The header and lede facts of the signed-out sign-in screen: the brand text (the Organization's display label, else the
// product name), the Organization's current logo version when it has one, and the product name for the lede. Display
// text only; every value is escaped, the logo version is encoded.
export type SignedOutFrame = { name: string; logoVersion: string | null; productName: string };

// The fixed page: the caller supplies the status, the frame, the note tone and its fixed title and message; Set-Cookie values
// are appended to the response in order. The layout is the signed-out /sign-in screen: brand header, Account kicker,
// "Sign in" heading, the toned outcome note, the lede and the primary Sign in form (POST /auth/login, as /sign-in).
export function signedOutPage(status: number, frame: SignedOutFrame, tone: SignedOutTone, title: string, message: string, ...cookies: string[]): Response {
  const logo =
    frame.logoVersion === null ? "" : `<img src="/branding/logo?v=${encodeURIComponent(frame.logoVersion)}" alt="" height="40" data-testid="brand-logo">`;
  const body =
    `<!doctype html><html lang="en" class="dark"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">` +
    `<meta name="color-scheme" content="dark light"><title>${escapeHtml(title)}</title><style>${STYLE}</style></head>` +
    `<body><header data-testid="entry-brand-column"><div class="bar"><div class="brand" data-testid="brand-mark">${logo}<p data-testid="brand-label">${escapeHtml(frame.name)}</p></div>${APPEARANCE_CONTROL}</div></header>` +
    `<main id="main"><section class="section" aria-labelledby="signed-out-title"><div class="container">` +
    `<div class="kicker">Account</div><h1 id="signed-out-title">Sign in</h1>` +
    `<div class="note" role="status" data-testid="status-message" data-tone="${escapeHtml(tone)}">${ICON[tone]}<p>${escapeHtml(message)}</p></div>` +
    `<p class="lede">Sign in with your ${escapeHtml(frame.productName)} identity. You continue on the identity provider&#39;s page and come back here when you are done.</p>` +
    `<form class="actions" method="post" action="/auth/login"><button class="button" type="submit">Sign in</button></form>` +
    `</div></section></main><script>${APPEARANCE_SCRIPT}</script></body></html>`;
  const headers = new Headers(HEADERS);
  for (const cookie of cookies) headers.append("Set-Cookie", cookie);
  return new Response(body, { status, headers });
}
