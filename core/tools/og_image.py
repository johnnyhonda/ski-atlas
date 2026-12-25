"""Link-preview image (Open Graph / Twitter card, 1200x630): a crop of the topo map with the site's
title in a cartouche, in the style of the atlas landing page.
usage: yarn tool <site> og_image.py <map image> <out.jpg> --title "..." --subtitle "..." --url host [--focus 0.5,0.5] [--zoom 1]
Fonts are macOS system serifs (Palatino); the output is committed, so only regenerating needs them.
"""
import argparse
from PIL import Image, ImageDraw, ImageFont, ImageFilter

ap = argparse.ArgumentParser()
ap.add_argument('src'); ap.add_argument('out')
ap.add_argument('--title', required=True); ap.add_argument('--subtitle', default=''); ap.add_argument('--url', default='')
ap.add_argument('--focus', default='0.5,0.5', help='centre of the crop, as fractions of the map width,height')
ap.add_argument('--zoom', type=float, default=1.0, help='how far in from the map filling the image (2: half its width)')
a = ap.parse_args()

W, H = 1200, 630
INK, PAPER, RULE = (59, 36, 18), (247, 238, 214), (90, 58, 32)
src = Image.open(a.src).convert('RGB')
fx, fy = (float(v) for v in a.focus.split(','))
s = max(W / src.width, H / src.height) * a.zoom
img = src.resize((round(src.width * s), round(src.height * s)), Image.LANCZOS)
x0 = min(max(0, round(fx * img.width - W / 2)), img.width - W)
y0 = min(max(0, round(fy * img.height - H / 2)), img.height - H)
img = img.crop((x0, y0, x0 + W, y0 + H))

def font(size, italic=False):
    for path, idx in ((f'/System/Library/Fonts/Palatino.ttc', 1 if italic else 0),
                      (f'/System/Library/Fonts/Supplemental/Georgia{" Italic" if italic else ""}.ttf', 0)):
        try: return ImageFont.truetype(path, size, index=idx)
        except OSError: pass
    return ImageFont.load_default(size)

def spaced(draw, text, f, track):
    """width of text drawn with letter-spacing `track` px"""
    return sum(draw.textlength(c, font=f) for c in text) + track * (len(text) - 1)

d = ImageDraw.Draw(img)
title = a.title.upper()
tf, sf, uf = font(54), font(26, italic=True), font(19)
track = 9
tw = spaced(d, title, tf, track)
while tw > W - 200:
    tf = font(tf.size - 4); track = max(4, track - 1); tw = spaced(d, title, tf, track)
# the subtitle wraps at its " · " (or spaces) to at most two lines, smaller if it must, to fit the panel
def wrap(text, f, width):
    sep = ' · ' if ' · ' in text else ' '
    lines, cur = [], ''
    for w in text.split(sep):
        t = cur + sep + w if cur else w
        if cur and d.textlength(t, font=f) > width: lines.append(cur + (sep.rstrip() if sep != ' ' else '')); cur = w
        else: cur = t
    return lines + [cur] if cur else lines
sub_lines = []
if a.subtitle:
    while True:
        sub_lines = wrap(a.subtitle, sf, W - 200)
        if len(sub_lines) <= 2 and all(d.textlength(l, font=sf) <= W - 200 for l in sub_lines) or sf.size <= 18: break
        sf = font(sf.size - 2, italic=True)
sw = max((d.textlength(l, font=sf) for l in sub_lines), default=0)
uw = spaced(d, a.url.upper(), uf, 4) if a.url else 0
bw = round(max(tw, sw, uw) + 90)
bh = 50 + tf.size + (len(sub_lines) * (sf.size + 8) + 10 if sub_lines else 0) + (uf.size + 18 if a.url else 0) + 34
bx, by = (W - bw) // 2, H - bh - 64   # low on the sheet, so the map shows above

# soft shadow, panel, double rule
sh = Image.new('L', (W, H), 0)
ImageDraw.Draw(sh).rectangle((bx, by + 10, bx + bw, by + bh + 10), fill=150)
img.paste(Image.new('RGB', (W, H), (60, 30, 10)), mask=sh.filter(ImageFilter.GaussianBlur(18)))
panel = Image.new('RGBA', (W, H), (0, 0, 0, 0))
pd = ImageDraw.Draw(panel)
pd.rectangle((bx, by, bx + bw, by + bh), fill=PAPER + (238,))
img.paste(panel, mask=panel)
d = ImageDraw.Draw(img)
d.rectangle((bx, by, bx + bw, by + bh), outline=RULE, width=2)
d.rectangle((bx + 7, by + 7, bx + bw - 7, by + bh - 7), outline=RULE + (0,), width=1)

def draw_spaced(y, text, f, track, fill):
    x = (W - spaced(d, text, f, track)) / 2
    for c in text:
        d.text((x, y), c, font=f, fill=fill); x += d.textlength(c, font=f) + track

y = by + 36
draw_spaced(y, title, tf, track, INK); y += tf.size + 18
for l in sub_lines:
    d.text(((W - d.textlength(l, font=sf)) / 2, y), l, font=sf, fill=(107, 74, 44)); y += sf.size + 8
if sub_lines: y += 10
if a.url:
    draw_spaced(y, a.url.upper(), uf, 4, (138, 59, 23))

# neat line round the sheet, as on the landing page
d.rectangle((0, 0, W - 1, H - 1), outline=RULE, width=6)
d.rectangle((12, 12, W - 13, H - 13), outline=RULE, width=1)
img.save(a.out, quality=86, optimize=True, progressive=True)
print(f'{a.out}: {W}x{H}')
