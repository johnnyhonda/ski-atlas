// The security policy put into every built page (core/build/csp.ts): the page's own inline scripts by
// hash and no other, placed before anything in <head>, and added once.
import { createHash } from "node:crypto";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { describe, expect, it } from "vitest";
import { addCsp, policy } from "../../core/build/csp.ts";

describe("security policy", () => {
  it("allows the page's inline scripts by hash, scripts only from the site, and named sources for data", () => {
    const p = policy(["console.log(1)"]);
    const hash = createHash("sha256").update("console.log(1)").digest("base64");
    expect(p).toContain(`script-src 'self' 'sha256-${hash}'`);
    expect(p).not.toMatch(/script-src[^;]*unsafe-inline/);
    expect(p).toContain("object-src 'none'");
    expect(p).toMatch(/connect-src 'self' https:\/\/api\.open-meteo\.com/);
  });
  it("goes first in <head>, once", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "csp-"));
    fs.mkdirSync(path.join(dir, "sub"));
    const page = path.join(dir, "sub", "index.html");
    fs.writeFileSync(page, `<!doctype html><html><head lang="en"><script>var a=1</script></head><body></body></html>`);
    expect(addCsp(dir)).toBe(1);
    expect(addCsp(dir)).toBe(0);
    const html = fs.readFileSync(page, "utf8");
    expect(html.indexOf("Content-Security-Policy")).toBeLessThan(html.indexOf("<script>"));
    expect(html.match(/Content-Security-Policy/g)).toHaveLength(1);
  });
});
