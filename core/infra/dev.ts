// yarn dev <site> [--port 8787]: one site on this machine, no AWS needed.
// A region: pages and scripts through Vite (edits show on reload), the public layers as files, and
// /api/*, /photo/* and /sw.js through core/server, the same code the Lambda runs. Its store is files
// under .build/<site>/store/ instead of S3, so the scorecard starts empty until you run the nightly
// job (`curl -X POST localhost:8787/__nightly`). The forecast files (fc/<id>.json) appear after
// `curl -X POST localhost:8787/__forecasts`, under .build/<site>/fc/; until then pages ask the sources.
// yarn serve <site> [--port 8787]: the same, but serving the built files (yarn build first): what the
// bucket will serve, minified and hashed.
// The home and landing pages have no server code: their built folders are served as files.
import * as fs from "node:fs";
import * as http from "node:http";
import * as path from "node:path";
import { pathToFileURL } from "node:url";
import * as esbuild from "esbuild";
import * as mime from "mime-types";
import { createServer as viteServer } from "vite";
import { serverVirtuals, viteConfig } from "../build/build.ts";
import { type RegionSite, type Site, coreDir, repoRoot } from "../build/site.ts";

function fileStore(dir: string) {
    const keyFile = (key: string) => path.join(dir, encodeURIComponent(key));
    return {
        async get(key: string, type?: string) {
            if (!fs.existsSync(keyFile(key))) return null;
            const text = fs.readFileSync(keyFile(key), "utf8");
            return type === "json" ? JSON.parse(text) : text;
        },
        async put(key: string, value: string) {
            fs.mkdirSync(dir, { recursive: true });
            fs.writeFileSync(keyFile(key), String(value));
        },
        async list({ prefix = "" }: { prefix?: string; cursor?: string } = {}) {
            const names = fs.existsSync(dir) ? fs.readdirSync(dir).map(decodeURIComponent) : [];
            return { keys: names.filter(n => n.startsWith(prefix)).sort().map(name => ({ name })), list_complete: true };
        },
    };
}

const contentType = (file: string) => {
    if (file.endsWith(".js") || file.endsWith(".mjs")) return "text/javascript; charset=utf-8";
    if (file.endsWith(".webmanifest")) return "application/manifest+json";
    return mime.contentType(path.basename(file)) || "application/octet-stream";
};

/** A file under root for a URL path, as CloudFront's viewer-request function maps them (/x -> /x.html) */
export function staticFile(root: string, pathname: string): string | null {
    let rel = decodeURIComponent(pathname).replace(/^\/+/, "");
    if (rel === "" || rel.endsWith("/")) rel += "index.html";
    if (rel.split("/").includes("..")) return null;
    for (const candidate of [rel, `${rel}.html`]) {
        const file = path.join(root, candidate);
        if (fs.existsSync(file) && fs.statSync(file).isFile()) return file;
    }
    return null;
}

async function apiServer(site: RegionSite) {
    const bundle = path.join(repoRoot, ".build", site.id, "dev", "server.mjs");
    await esbuild.build({
        entryPoints: [path.join(coreDir, "server", "index.js")],
        outfile: bundle, bundle: true, platform: "node", format: "esm", target: "node22", logLevel: "warning",
        plugins: [serverVirtuals(site)],
    });
    const { handle, nightly, forecasts } = await import(`${pathToFileURL(bundle).href}?t=${Date.now()}`);
    const swFile = path.join(site.outDir, "sw.js");
    const fcDir = path.join(repoRoot, ".build", site.id, "fc");
    const env = {
        forecasts: { async put(name: string, body: string) { fs.mkdirSync(fcDir, { recursive: true }); fs.writeFileSync(path.join(fcDir, path.basename(name)), body); } },
        store: fileStore(path.join(repoRoot, ".build", site.id, "store")),
        cache: fileStore(path.join(repoRoot, ".build", site.id, "cache")),
        version: "dev",
        readSw: async () => fs.existsSync(swFile) ? fs.readFileSync(swFile, "utf8") : fs.readFileSync(path.join(coreDir, "web", "sw.js"), "utf8"),
    };
    return async (req: http.IncomingMessage, res: http.ServerResponse, url: URL): Promise<boolean> => {
        if (url.pathname === "/__nightly" && req.method === "POST") {
            res.writeHead(200, { "content-type": "application/json" });
            res.end(JSON.stringify(await nightly(env), null, 2));
            return true;
        }
        if (url.pathname === "/__forecasts" && req.method === "POST") {
            res.writeHead(200, { "content-type": "application/json" });
            res.end(JSON.stringify(await forecasts(env), null, 2));
            return true;
        }
        if (url.pathname.startsWith("/fc/")) {
            sendFile(req, res, staticFile(fcDir, url.pathname.slice(4)));
            return true;
        }
        if (url.pathname.startsWith("/api/") || url.pathname.startsWith("/photo/") || url.pathname === "/sw.js") {
            const r: Response = await handle(new Request(url, { method: req.method === "HEAD" ? "GET" : req.method }), env);
            res.writeHead(r.status, Object.fromEntries(r.headers));
            res.end(req.method === "HEAD" ? undefined : Buffer.from(await r.arrayBuffer()));
            return true;
        }
        return false;
    };
}

function sendFile(req: http.IncomingMessage, res: http.ServerResponse, file: string | null) {
    if (!file) { res.writeHead(404, { "content-type": "text/plain" }); res.end("Not found"); return; }
    res.writeHead(200, { "content-type": contentType(file), "cache-control": "no-cache" });
    if (req.method === "HEAD") res.end(); else fs.createReadStream(file).pipe(res);
}

/** Serve a site: from source through Vite (built = false) or its built folder (built = true) */
export async function serve(site: Site, port: number, { built = false } = {}) {
    const api = site.kind === "region" ? await apiServer(site) : null;
    const vite = site.kind === "region" && !built
        ? await viteServer({ ...viteConfig(site, { dev: true }), server: { middlewareMode: true, fs: { allow: [repoRoot] } } })
        : null;
    if (!vite && !fs.existsSync(site.outDir)) throw new Error(`${site.outDir} is missing: run yarn build ${site.id} first`);
    const pages = path.join(coreDir, "web", "pages");
    const server = http.createServer(async (req, res) => {
        try {
            const url = new URL(req.url || "/", `http://localhost:${port}`);
            if (api && await api(req, res, url)) return;
            if (!vite) return sendFile(req, res, staticFile(site.outDir, url.pathname));
            // short page addresses (/resorts) -> the page template, as CloudFront does
            const page = staticFile(pages, url.pathname);
            if (page && page.startsWith(pages)) req.url = `/${path.relative(pages, page)}${url.search}`;
            vite.middlewares(req, res, () => { res.writeHead(404, { "content-type": "text/plain" }); res.end("Not found"); });
        } catch (error) {
            console.error(error);
            res.writeHead(500, { "content-type": "text/plain" });
            res.end(String(error));
        }
    });
    await new Promise<void>(r => server.listen(port, r));
    console.log(`${site.id}: http://localhost:${port}/${vite ? " (from source)" : " (built files)"}`);
    return server;
}
