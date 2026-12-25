// The card images (logos and shaded reliefs) from the region's packs (img/packs/<name>.pack, written by
// build/vite-plugin.ts writePack), so a Snowfall page asks for two files instead of two a point: every
// request counts against the CloudFront plan's allowance. Each image is the file itself, byte for byte,
// handed to the page as a blob: address. Anything not in a pack (or a pack that fails) keeps its own address.
const urls = new Map();   // absolute address -> blob: address

function readPack(buf) {
  const n = new DataView(buf).getUint32(0);
  const list = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 4, n)));
  return list.map(([path, type, at, len]) => [path, new Blob([buf.slice(4 + n + at, 4 + n + at + len)], { type })]);
}

/** Load the region's (base: its address, ending /) logos and this theme's reliefs. Resolves when they're
 *  in, or after `wait` ms, whichever is first (the page then draws with the plain addresses). */
export function loadMedia(base, { wait = 2500 } = {}) {
  const paper = document.documentElement.dataset.theme === 'paper';
  const all = Promise.all(['logos', paper ? 'relief-paper' : 'relief'].map(name =>
    fetch(new URL(`img/packs/${name}.pack`, base))
      .then(r => { if (!r.ok) throw new Error(r.status); return r.arrayBuffer(); })
      .then(buf => { for (const [path, blob] of readPack(buf)) urls.set(new URL(path, base).href, URL.createObjectURL(blob)); })
      .catch(() => { /* this pack's images keep their own addresses */ })));
  return Promise.race([all, new Promise(r => setTimeout(r, wait))]);
}

/** An image's address: its blob: address once its pack is in, else the address given (absolute) */
export const media = href => urls.get(href) || href;
