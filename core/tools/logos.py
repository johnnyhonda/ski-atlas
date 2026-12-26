"""Resort logos for the cards and the forecast page: each resort's own site icon, padded square.

For every point in data/resorts.json with kind "resort" and a "site", reads that page and takes, in order:
its apple-touch-icon, its largest <link rel="icon">, /apple-touch-icon.png, /favicon.ico, then its og:image
(often a photo, so the report says to look at it). Only from the resort's own site (the same host or a
subdomain of the same domain), only where its robots.txt allows, and never past bot protection: a refusal
(401/403/429/503, or a challenge page) is reported, not retried. SVG icons can't be drawn here and are
reported too.

Each logo is centred on a transparent square (never cropped or scaled up), saved as PNG with no metadata
and recompressed losslessly with oxipng: public/logos/<id>.png. logos/ is git-ignored (CLAUDE.md): the
files are never committed: `yarn assets import && yarn assets pull` then stores each as an original in the
private assets bucket and makes the served file from it (assets.json, normalize_image.py).

Run: yarn tool <region> logos.py [--force] [ids...]     (--force: replace logos already there)
"""
import html.parser, io, os, re, sys, time, urllib.error, urllib.parse, urllib.request, urllib.robotparser
import json

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))   # core/tools, which -I leaves off the path
from atlas_site import PUBLIC, UA  # noqa: E402
import oxipng  # noqa: E402
from PIL import Image  # noqa: E402

OUT = PUBLIC / 'logos'
HEADERS = {**UA, 'Accept': 'text/html,image/*;q=0.9,*/*;q=0.8'}
MIN_PX = 32           # smaller than this is a favicon too small to show
PAUSE_S = 1.0         # between requests to one site
BLOCKED = {401, 403, 429, 503}


class Refused(Exception):
    pass


def get(url):
    try:
        with urllib.request.urlopen(urllib.request.Request(url, headers=HEADERS), timeout=20) as r:
            body = r.read()
            if r.headers.get('cf-mitigated') or (b'challenge-platform' in body[:20000] and b'<html' in body[:2000].lower()):
                raise Refused(f'bot protection at {url}')
            return r.geturl(), r.headers.get('content-type', ''), body
    except urllib.error.HTTPError as e:
        if e.code in BLOCKED:
            raise Refused(f'{e.code} from {urllib.parse.urlparse(url).netloc}')
        raise


def domain(host):
    """example.com for www.example.com or shop.example.com (enough for resorts' .com/.org sites)."""
    return '.'.join(host.lower().split('.')[-2:])


class Links(html.parser.HTMLParser):
    def __init__(self):
        super().__init__()
        self.icons, self.og = [], None

    def handle_starttag(self, tag, attrs):
        a = dict(attrs)
        rel = (a.get('rel') or '').lower()
        if tag == 'link' and a.get('href') and re.search(r'\b(apple-touch-icon(-precomposed)?|icon)\b', rel):
            m = re.match(r'(\d+)x(\d+)', a.get('sizes') or '')
            self.icons.append(('apple-touch-icon' in rel, int(m.group(1)) if m else 0, a['href'], a.get('type') or ''))
        if tag == 'meta' and (a.get('property') or a.get('name') or '').lower() == 'og:image' and a.get('content'):
            self.og = self.og or a['content']


def candidates(base, page):
    p = Links()
    p.feed(page.decode('utf-8', 'replace'))
    out = [(href, typ, f'link rel=icon{" (apple-touch-icon)" if apple else ""}') for apple, _, href, typ in sorted(p.icons, reverse=True)]
    out += [('/apple-touch-icon.png', '', '/apple-touch-icon.png'), ('/favicon.ico', '', '/favicon.ico')]
    if p.og:
        out.append((p.og, '', 'og:image (check that it is a logo, not a photo)'))
    return [(urllib.parse.urljoin(base, href), typ, how) for href, typ, how in out]


def square(im):
    """The image centred on a transparent square as wide as its longer side."""
    im = im.convert('RGBA')
    n = max(im.size)
    out = Image.new('RGBA', (n, n), (0, 0, 0, 0))
    out.paste(im, ((n - im.width) // 2, (n - im.height) // 2))
    return out


def open_image(data):
    im = Image.open(io.BytesIO(data))
    if im.format == 'ICO':
        im.size = max(im.ico.sizes())   # the largest picture in the icon
    im.load()
    return im


def fetch_logo(r):
    site = r['site']
    host = urllib.parse.urlparse(site).netloc
    # robots.txt read with our own User-Agent (RobotFileParser.read would send Python's, which some sites
    # refuse, and a refusal reads as "disallow everything"); a site without one disallows nothing
    robots = urllib.robotparser.RobotFileParser()
    try:
        robots.parse(get(urllib.parse.urljoin(site, '/robots.txt'))[2].decode('utf-8', 'replace').splitlines())
    except Refused:
        raise
    except Exception:
        robots.parse([])
    allowed = lambda url: robots.can_fetch(UA['User-Agent'], url)
    pause = max(PAUSE_S, float(robots.crawl_delay(UA['User-Agent']) or 0))   # the site's Crawl-delay, if it sets one
    if not allowed(site):
        return None, f"robots.txt disallows {site}"
    time.sleep(pause)
    base, _, page = get(site)
    skipped = []
    for url, typ, how in candidates(base, page):
        u = urllib.parse.urlparse(url)
        if domain(u.netloc) != domain(host):
            skipped.append(f'{how} is on {u.netloc}, not the resort\'s own site'); continue
        if u.path.lower().endswith('.svg') or 'svg' in typ:
            skipped.append(f'{how} is an SVG ({url})'); continue
        if not allowed(url):
            skipped.append(f'robots.txt disallows {url}'); continue
        time.sleep(pause)
        try:
            _, _, data = get(url)
            im = open_image(data)
        except Refused:
            raise
        except Exception:
            continue
        if min(im.size) < MIN_PX:
            skipped.append(f'{how} is only {im.width}x{im.height}'); continue
        return (square(im), f'{im.width}x{im.height} from {url} ({how})'), None
    return None, 'no usable icon' + (f": {'; '.join(skipped)}" if skipped else '')


def main():
    args = [a for a in sys.argv[1:] if not a.startswith('--')]
    force = '--force' in sys.argv
    resorts = json.loads((PUBLIC / 'data' / 'resorts.json').read_text())['resorts']
    todo = [r for r in resorts if (r.get('kind') or 'resort') == 'resort' and r.get('site') and (not args or r['id'] in args)]
    OUT.mkdir(parents=True, exist_ok=True)
    got, missed = [], []
    for r in todo:
        path = OUT / f"{r['id']}.png"
        if path.exists() and not force:
            print(f"{r['id']}: logos/{path.name} is already there (--force to replace)")
            continue
        try:
            found, why = fetch_logo(r)
        except Refused as e:
            found, why = None, f'refused ({e}): not retried'
        except Exception as e:
            found, why = None, f'failed: {e}'
        if not found:
            missed.append((r['id'], r['site'], why))
            print(f"{r['id']}: {why}")
            continue
        im, how = found
        im.save(path, 'PNG')   # written fresh by Pillow: no EXIF or text chunks carried over
        oxipng.optimize(path, level=6, strip=oxipng.StripChunks.all())
        got.append(r['id'])
        print(f"{r['id']}: logos/{path.name}, {im.width}x{im.height} square, {how}")
        time.sleep(PAUSE_S)
    print(f"\n{len(got)} logo(s) written to {OUT}" + (f"; couldn't get {len(missed)}:" if missed else ''))
    for pid, site, why in missed:
        print(f'  {pid} ({site}): {why}')
    print('logos/ is git-ignored: publish from this copy, never commit it.')


main()
