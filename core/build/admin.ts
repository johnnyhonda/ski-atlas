// /admin/: the owner's usage page. Unique visitors (the daily check-in: core/web/src/checkin.js) and how
// much of each limit the site uses (the CloudFront plan, the Lambda's free tier and cap, Open-Meteo's daily
// ceiling, CloudWatch's free alarms and metrics, Ski Atlas's budget). The page itself is public and holds
// nothing; its data comes from /api/admin/<key> (core/infra/admin.mjs), and the key is in the address's
// #fragment, which browsers never send to the server. `yarn admin-link` prints the address. Built with the
// home page (home.ts); not linked from anywhere, and not indexed.
import * as fs from "node:fs";
import * as path from "node:path";
import { esc } from "./sheet.ts";
import { type HomeSite, coreDir } from "./site.ts";
import { lookScript } from "./vite-plugin.ts";

const read = (...p: string[]) => fs.readFileSync(path.join(coreDir, "web", ...p), "utf8");

export function adminHtml(site: HomeSite): string {
  const { domain } = site;
  const title = `Usage · ${domain.name}`;
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>${esc(title)}</title>
<meta name="robots" content="noindex, nofollow">
<meta name="referrer" content="no-referrer">
<meta name="theme-color" content="#f3e8cc">
<link rel="icon" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'%3E%3Crect width='32' height='32' rx='6' fill='%23f3e8cc'/%3E%3Cpath d='M3 26 12 10l5 8 4-5 8 13z' fill='%23a5481e'/%3E%3Cpath d='M12 10l2.6 4.2-2.6-1-2.4 1.4z' fill='%23fff6dc'/%3E%3C/svg%3E">
<script>${lookScript(domain.domain, true)}</script>
<style>
${read("css", "app.css")}
${read("sheet", "admin.css")}
</style>
</head>
<body class="page admin">
  <header class="topbar">
    <a href="/" class="icon-btn" aria-label="Home"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 18l-6-6 6-6"/></svg></a>
    <div class="topbar-title"><div><h1>Usage</h1><p class="sub" id="status">Loading…</p></div></div>
    <div class="topbar-actions">
      <button class="icon-btn" id="reload" aria-label="Reload" title="Reload"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12a9 9 0 1 1-3-6.7L21 8"/><path d="M21 3v5h-5"/></svg></button>
      <button class="icon-btn" data-theme-toggle aria-label="Dark mode"></button>
    </div>
  </header>
  <main class="page-main" id="main">
    <noscript><p>This page needs JavaScript.</p></noscript>
  </main>
<script>
${read("sheet", "admin.js")}</script>
</body>
</html>
`;
}
