// Map sheets: the page each level of the atlas opens on, the United States (home.ts), a state (landing.ts)
// and a region (core/web/pages/index.html, built by Vite). Every level has the same parts, written here:
// - the head: a back link to the level above (none on the United States), the title, its line, a scale
//   bar and the light / dark switch
// - a map in a double-ruled frame, with a tile (or a state) per place one level down
// and the same theme (core/web/src/look.js) and styles (core/web/css/sheet.css). The US and state sheets
// are whole pages from core/web/sheet/page.html, a shaded-relief map (sheet/relief.css) and their own
// extras; a region's sheet takes just the head (vite-plugin.ts), as it's part of the region's app. Sources
// and credits will have pages of their own, so the sheets have no foot, except the home page's one quiet
// line: the version deployed (version.ts).
import * as fs from "node:fs";
import * as path from "node:path";
import type { Relief } from "../config.ts";
import { coreDir } from "./site.ts";
import { fillTemplate, lookScript } from "./vite-plugin.ts";

export const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
export const round = (v: number, d: number) => String(Math.round(v * 10 ** d) / 10 ** d);

/** The level above: where the back link goes and what it says ("All states", "All Utah regions") */
export interface Up { href: string; label: string }

/** The tagline under each sheet's title */
export const TAGLINE = "Snowfall forecasts, avalanche conditions & backcountry terrain";

const CHEVRON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 18l-6-6 6-6"/></svg>';

/** A sheet's head: back link, title, line, scale bar and the light / dark switch, with any other buttons
 *  (HTML) beside the switch */
export function sheetHead(title: string, sub: string, up?: Up, tools = ""): string {
  const back = up ? `\n    <a class="up" href="${esc(up.href)}" data-up>${CHEVRON}<span class="up-arrow" aria-hidden="true">← </span>${esc(up.label)}</a>` : "";
  return `  <header class="sheet-head">${back}${tools ? `\n    ${tools}` : ""}
    <button class="look" data-theme-toggle aria-label="Dark mode"></button>
    <h1>${esc(title)}</h1>
    <p class="sub">${esc(sub)}</p>
    <span class="scale" aria-hidden="true"></span>
  </header>`;
}

export interface ReliefSheet {
  /** the title (h1, <title>, link previews), and the place its map shows (the preview image's description) */
  title: string; place: string;
  /** the page's address, no trailing slash (link previews): https://skieratlas.com/colorado */
  url: string;
  description: string;
  /** the line under the title */
  sub: string;
  up?: Up;
  /** the domain, for the theme's cookie */
  domain: string;
  relief: Relief;
  /** where the relief image is fetched from: relative on a state's sheet, from the root on the home page */
  reliefSrc: string;
  phoneFocusX: number;
  /** the part of the map's width a cropped map always shows (LandingConfig.keepInView): replaces phoneFocusX */
  keepInView?: [number, number];
  /** a class for <body>, for the page's own styles */
  bodyClass: string;
  /** what the map's links lead to: "Regions", "States" */
  navLabel: string;
  /** the map: the relief and what's drawn on it (HTML) */
  map: string;
  /** core/web/sheet/<name>: the page's own styles and script, if it has them */
  css?: string; script?: string;
  /** styles written for this page alone (after the shared ones) */
  extraCss?: string;
  /** buttons beside the light / dark switch (HTML) */
  tools?: string;
  /** a quiet line under the map (HTML): the home page's version */
  foot?: string;
}

const read = (...p: string[]) => fs.readFileSync(path.join(coreDir, "web", ...p), "utf8");

/** A whole sheet with a shaded-relief map: the United States or a state */
export function reliefSheetHtml(s: ReliefSheet): string {
  const css = [read("css", "sheet.css"), read("sheet", "relief.css"), ...(s.css ? [read("sheet", s.css)] : []), ...(s.extraCss ? [s.extraCss] : [])].join("\n");
  const raw: Record<string, string> = {
    LOOK: lookScript(s.domain, true),
    CSS: css,
    HEAD: sheetHead(s.title, s.sub, s.up, s.tools),
    MAP: s.map,
    FOOT: s.foot ? `  <footer class="sheet-foot">${s.foot}</footer>` : "",
    SCRIPT: s.script ? `<script>\n${read("sheet", s.script)}</script>` : "",
  };
  const html = fillTemplate(read("sheet", "page.html"), {
    TITLE: s.title,
    PLACE: s.place,
    URL: s.url,
    DESCRIPTION: s.description,
    RELIEF_IMAGE: s.reliefSrc,
    RELIEF_RATIO: round(s.relief.height / s.relief.width, 5),
    // keepInView: the crop is centred so the span stays in view however wide the map's view is (relief.css
    // .keep: the map is no taller than shows just the span, and the span's west edge sits at focus × the
    // hidden width)
    PHONE_FOCUS_X: String(s.keepInView ? round(s.keepInView[0] / Math.max(1e-6, 1 - (s.keepInView[1] - s.keepInView[0])), 5) : s.phoneFocusX),
    KEEP_SPAN: s.keepInView ? String(round(s.keepInView[1] - s.keepInView[0], 5)) : "1",
    BODY_CLASS: s.bodyClass + (s.keepInView ? " keep" : ""),
    NAV_LABEL: s.navLabel,
  }, {});
  // the raw parts go in last, so nothing in them is read as a {{TOKEN}}
  return html.replace(/@@([A-Z]+)@@/g, (m, k: string) => k in raw ? raw[k] : m);
}
