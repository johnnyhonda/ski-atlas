// Packs (core/build/vite-plugin.ts writePack): many files in one, read back by sw.js and src/media.js.
// Each file must come back byte for byte, with its content type.
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { gunzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { writePack } from "../../core/build/vite-plugin.ts";

// the reader sw.js and media.js use
function readPack(buf: ArrayBuffer) {
  const n = new DataView(buf).getUint32(0);
  const list = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 4, n))) as [string, string, number, number][];
  return new Map(list.map(([p, type, at, len]) => [p, { type, bytes: Buffer.from(buf.slice(4 + n + at, 4 + n + at + len)) }]));
}
const ab = (b: Buffer) => b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;

describe("writePack", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pack-"));
  const files: Record<string, Buffer> = {
    "index.html": Buffer.from("<!doctype html><p>hi ✓</p>"),
    "logos/a.png": Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 255, 1, 2]),
    "data/x.geojson": Buffer.from('{"type":"FeatureCollection"}'),
  };
  for (const [rel, b] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true }); fs.writeFileSync(path.join(dir, rel), b); }

  it("gives every file back unchanged, with its type", () => {
    writePack(dir, Object.keys(files), "img/packs/t.pack");
    const got = readPack(ab(fs.readFileSync(path.join(dir, "img/packs/t.pack"))));
    for (const [rel, b] of Object.entries(files)) expect(got.get(rel)!.bytes.equals(b)).toBe(true);
    expect(got.get("logos/a.png")!.type).toBe("image/png");
    expect(got.get("index.html")!.type).toBe("text/html; charset=utf-8");
    expect(got.get("data/x.geojson")!.type).toBe("application/json; charset=utf-8");
  });
  it("gzips the shell pack", () => {
    writePack(dir, Object.keys(files), "assets/offline-t.pack", { gzip: true });
    const got = readPack(ab(gunzipSync(fs.readFileSync(path.join(dir, "assets/offline-t.pack")))));
    expect(got.get("index.html")!.bytes.equals(files["index.html"])).toBe(true);
  });
});
