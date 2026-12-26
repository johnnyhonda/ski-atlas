"""Make a served image from its original, by profile, so every image of a kind comes out the same way.

The originals live in the private assets bucket (assets.json, core/infra/assets.ts); this is the one step
between an original and the file a build serves. Lossless only (CLAUDE.md: images stay full quality): no
lossy re-encoding, and nothing is ever scaled up.

Profiles (add one here and name it in assets.json "profiles"; bump its version to remake every file of it):
  logo   a resort's or center's mark for the white badge tiles (36-44 CSS px, so 192 px covers 4x screens):
         transparent margins trimmed, centred on a transparent square, scaled down (Lanczos) to at most
         192 px, PNG with no metadata, recompressed losslessly with oxipng
  image  any other PNG (a tile's seal): metadata stripped, recompressed losslessly with oxipng
  photo  a supplied photo (webp, jpg): served as it is (EXIF is stripped before it's added)

Run: python -I core/tools/normalize_image.py <profile> <original> <out>
Prints one line: what was done.
"""
import io, shutil, sys

import oxipng
from PIL import Image

PROFILES = {
    'logo': {'version': 1, 'max_px': 192},
    'image': {'version': 1},
    'photo': {'version': 1},
}


def logo(src, out, max_px):
    im = Image.open(src)
    im.load()
    w0, h0 = im.size
    im = im.convert('RGBA')
    box = im.getchannel('A').getbbox()          # None: fully transparent
    if box:
        im = im.crop(box)
    n = max(im.size)
    square = Image.new('RGBA', (n, n), (0, 0, 0, 0))
    square.paste(im, ((n - im.width) // 2, (n - im.height) // 2))
    if n > max_px:
        square = square.resize((max_px, max_px), Image.Resampling.LANCZOS)
    buf = io.BytesIO()
    square.save(buf, 'PNG')
    data = oxipng.optimize_from_memory(buf.getvalue(), level=6, strip=oxipng.StripChunks.all())
    with open(out, 'wb') as f:
        f.write(data)
    return f'logo {w0}x{h0} -> {square.width}x{square.height}' + (' (low resolution)' if square.width < 96 else '')


def image(src, out):
    with open(src, 'rb') as f:
        data = oxipng.optimize_from_memory(f.read(), level=6, strip=oxipng.StripChunks.all())
    with open(out, 'wb') as f:
        f.write(data)
    return 'image: lossless recompression'


def photo(src, out):
    shutil.copyfile(src, out)
    return 'photo: as supplied'


def main():
    if len(sys.argv) == 2 and sys.argv[1] == '--versions':
        print(' '.join(f'{k}={v["version"]}' for k, v in PROFILES.items()))
        return
    if len(sys.argv) != 4 or sys.argv[1] not in PROFILES:
        sys.exit(f'usage: normalize_image.py <{"|".join(PROFILES)}> <original> <out>')
    profile, src, out = sys.argv[1:]
    if profile == 'logo':
        print(logo(src, out, PROFILES['logo']['max_px']))
    elif profile == 'image':
        print(image(src, out))
    else:
        print(photo(src, out))


if __name__ == '__main__':
    main()
