#!/usr/bin/env python3
"""Store display images with a small QR panel (2 Jan 2027, ticket aSN5E9OeoDPPLlsQ0NdY).

Only the screen inside each original photo is redrawn: a full-screen campaign, with a small QR panel in its bottom right corner.
Everything outside the screen is the original picture, at the original size.

  python3 compose.py <dir with the four originals from uploads/2026/11/> <output dir> [font.otf]

The campaigns are cut from displays in two of the site's own blog hero images (no brand or client on them). The QR is a drawing
(21 x 21 modules, like the smallest real code): at this size it is a picture of a code, not one to scan.
"""
import os
import sys
import random
from PIL import Image, ImageDraw, ImageFilter, ImageFont

SRC, OUT = sys.argv[1], sys.argv[2]
FONT = sys.argv[3] if len(sys.argv) > 3 else '/usr/share/fonts/opentype/inter/Inter-Bold.otf'
SS = 4  # supersampling

# Corners of each screen in its photo: top left, top right, bottom right, bottom left.
WALL = [(345.3, 54.5), (616, 117), (614, 786.5), (355.2, 879)]
KIOSK = [(626, 46), (940.5, 46), (954.5, 244.5), (619.5, 244.5)]
# The campaigns, in the photos they are cut from.
SUNRISE = [(271, 133), (565, 174), (565, 745), (271, 806)]
COLOUR = [(1174, 108), (1500, 40), (1500, 808), (1174, 742)]


def coeffs(dst, src):
    """PIL perspective coefficients that map each dst point back to its src point."""
    m = []
    for (x, y), (u, v) in zip(dst, src):
        m.append([x, y, 1, 0, 0, 0, -u * x, -u * y, u])
        m.append([0, 0, 0, x, y, 1, -v * x, -v * y, v])
    for i in range(8):
        p = max(range(i, 8), key=lambda r: abs(m[r][i]))
        m[i], m[p] = m[p], m[i]
        m[i] = [a / m[i][i] for a in m[i]]
        for r in range(8):
            if r != i:
                f = m[r][i]
                m[r] = [a - f * b for a, b in zip(m[r], m[i])]
    return [r[8] for r in m]


def box(w, h):
    return [(0, 0), (w, 0), (w, h), (0, h)]


def cut(path, quad, w, h):
    return Image.open(path).convert('RGB').transform((w, h), Image.PERSPECTIVE, coeffs(box(w, h), quad), Image.BICUBIC)


def qr(size):
    n = 21
    rnd = random.Random(7)
    g = [[rnd.random() < 0.5 for _ in range(n)] for _ in range(n)]
    for ox, oy in ((0, 0), (n - 7, 0), (0, n - 7)):
        for y in range(-1, 8):
            for x in range(-1, 8):
                if 0 <= ox + x < n and 0 <= oy + y < n:
                    ring = max(abs(x - 3), abs(y - 3))
                    g[oy + y][ox + x] = ring in (0, 1, 3)
    im = Image.new('RGB', (n * 10, n * 10), 'white')
    d = ImageDraw.Draw(im)
    for y in range(n):
        for x in range(n):
            if g[y][x]:
                d.rectangle((x * 10, y * 10, x * 10 + 9, y * 10 + 9), fill='#11161b')
    return im.resize((size, size), Image.LANCZOS)


def panel(creative, qr_w, font_px, lines):
    """The QR panel, bottom right: the code on a white card and the call to action under it."""
    W, H = creative.size
    pad = int(qr_w * 0.10)
    f = ImageFont.truetype(FONT, font_px)
    lh = int(font_px * 1.12)
    w, h = qr_w + 2 * pad, qr_w + 2 * pad + lh * len(lines) + pad // 2
    card = Image.new('RGBA', (w * 2, h * 2), (0, 0, 0, 0))
    ImageDraw.Draw(card).rounded_rectangle((0, 0, w * 2 - 1, h * 2 - 1), pad * 2, fill='white')
    card = card.resize((w, h), Image.LANCZOS)
    card.paste(qr(qr_w), (pad, pad))
    d = ImageDraw.Draw(card)
    for i, t in enumerate(lines):
        d.text((w / 2, pad + qr_w + pad // 2 + lh * (i + 0.5)), t, font=f, fill='#11161b', anchor='mm')
    m = int(W * 0.035)
    creative.paste(card, (W - m - card.width, H - m - h), card)
    return card.width / W


def place(photo, creative, quad):
    """Put the creative on the screen, antialiased, and leave every other pixel alone."""
    x0, y0 = int(min(p[0] for p in quad)) - 2, int(min(p[1] for p in quad)) - 2
    x1, y1 = int(max(p[0] for p in quad)) + 3, int(max(p[1] for p in quad)) + 3
    w, h = (x1 - x0), (y1 - y0)
    q = [((x - x0) * SS, (y - y0) * SS) for x, y in quad]
    warped = creative.transform((w * SS, h * SS), Image.PERSPECTIVE, coeffs(q, box(*creative.size)), Image.BICUBIC).resize((w, h), Image.LANCZOS)
    mask = Image.new('L', (w * SS, h * SS), 0)
    ImageDraw.Draw(mask).polygon(q, fill=255)
    photo.paste(warped, (x0, y0), mask.resize((w, h), Image.LANCZOS))


def gradient_left(im, strength):
    g = Image.new('L', im.size, 0)
    d = ImageDraw.Draw(g)
    for x in range(im.width):
        d.line((x, 0, x, im.height), fill=int(strength * max(0, 1 - x / (im.width * 0.7))))
    im.paste(Image.new('RGB', im.size, '#3b1030'), (0, 0), g)


def wall(name, lines):
    full = cut(os.path.join(SRC, 'ph-blog-hero-digital-signage-after-the-playlist.jpg'), SUNRISE, 1200, 2133)
    c = full.crop((10, 10, 1000, 1770)).resize((1080, 1920), Image.LANCZOS)
    share = panel(c, 120, 33, lines)
    im = Image.open(os.path.join(SRC, 'ph-blog-hero-6622.jpg'))
    icc = im.info.get('icc_profile')
    im = im.convert('RGB')
    place(im, c, WALL)
    im.save(os.path.join(OUT, name), quality=92, icc_profile=icc, progressive=True, optimize=True)
    print(name, im.size, f'QR panel {share:.1%} of the screen width')


def kiosk(name, lines):
    full = cut(os.path.join(SRC, 'ph-blog-hero-own-or-outsource-in-store-media.jpg'), COLOUR, 1600, 2844)
    c = full.crop((10, 760, 1590, 1748)).resize((1920, 1200), Image.LANCZOS)
    gradient_left(c, 150)
    f = ImageFont.truetype(FONT, 150)
    for i, t in enumerate(('New season', 'colours')):
        ImageDraw.Draw(c).text((110, 130 + i * 165), t, font=f, fill='white')
    share = panel(c, 190, 44, lines)
    im = Image.open(os.path.join(SRC, '8.webp'))
    icc = im.info.get('icc_profile')
    im = im.convert('RGBA')
    alpha = im.getchannel('A')
    rgb = im.convert('RGB')
    place(rgb, c, KIOSK)
    rgb.putalpha(alpha)
    rgb.save(os.path.join(OUT, name), quality=94, method=6, icc_profile=icc)
    print(name, rgb.size, f'QR panel {share:.1%} of the screen width')


os.makedirs(OUT, exist_ok=True)
wall('store-display-campaign-scan-to-join-queue-qr.jpg', ['Scan to', 'join the', 'queue'])
wall('store-display-campaign-scan-to-check-in-qr.jpg', ['Scan to', 'check in'])
kiosk('store-kiosk-campaign-scan-to-join-queue-qr.webp', ['Scan to', 'join the', 'queue'])
