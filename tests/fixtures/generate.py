"""Synthetic test fixtures: fake data only.

Writes four 12 MP "photos" of a fake certificate page and a fake ID card, each shot at a
skew on a dark background with a shadow gradient, noise, and fake EXIF/GPS (so the tests can
prove the app strips it).

usage: python3 generate.py <outdir>
"""
import random
import sys
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageFont

FONTS = [
    '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf',
    '/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf',
]


def font(size):
    for path in FONTS:
        try:
            return ImageFont.truetype(path, size)
        except OSError:
            pass
    return ImageFont.load_default(size=size)


def certificate():
    """A4 page at 300 DPI."""
    rng = random.Random(7)
    im = Image.new('RGB', (2480, 3508), (250, 248, 242))
    d = ImageDraw.Draw(im)
    d.text((200, 180), 'SPECIMEN CERTIFICATE (FAKE DATA)', fill=(20, 20, 20), font=font(90))
    d.text((200, 330), 'Name: Test Person   Roll No: 000000   Board: Example Board', fill=(30, 30, 30), font=font(55))
    words = 'lorem ipsum dolor sit amet consectetur adipiscing elit sed do eiusmod tempor incididunt ut labore'.split()
    y = 500
    while y < 3100:
        d.text((200, y), ' '.join(rng.choice(words) for _ in range(9)), fill=(25, 25, 25), font=font(48))
        y += 75
    d.rectangle((1800, 3150, 2300, 3350), outline=(30, 60, 160), width=8)
    d.text((1830, 3220), 'SEAL', fill=(30, 60, 160), font=font(70))
    return im


def id_card():
    """ID-1 card (85.6 x 54 mm) at about 300 DPI."""
    im = Image.new('RGB', (1012, 638), (235, 240, 250))
    d = ImageDraw.Draw(im)
    d.rectangle((0, 0, 1012, 110), fill=(200, 90, 40))
    d.text((30, 25), 'SAMPLE ID CARD - NOT VALID', fill='white', font=font(50))
    d.rectangle((40, 150, 300, 480), fill=(160, 160, 170))
    d.text((60, 300), 'PHOTO', fill='white', font=font(40))
    lines = ['Name: Sample Holder', 'DOB: 01/01/2000', 'ID: XXXX XXXX 0000', 'Address: 1 Example Road']
    for i, t in enumerate(lines):
        d.text((340, 170 + i * 80), t, fill=(20, 20, 20), font=font(42))
    return im


def photograph(doc, scale, seed, w=4000, h=3000):
    """Place `doc` in a 12 MP frame with perspective skew, a dark background and a shadow."""
    rng = random.Random(seed)
    bg = Image.new('RGB', (w, h), (38, 34, 32))
    noise = Image.effect_noise((w, h), 18).convert('RGB')
    bg = Image.blend(bg, noise, 0.08)
    dw = int(w * scale) if doc.width > doc.height else int(h * scale * doc.width / doc.height)
    dh = int(dw * doc.height / doc.width)
    cx, cy = w // 2, h // 2
    jitter = lambda: rng.randint(-int(w * 0.04), int(w * 0.04))
    quad = [
        (cx - dw // 2 + jitter(), cy - dh // 2 + jitter()),
        (cx + dw // 2 + jitter(), cy - dh // 2 + jitter()),
        (cx + dw // 2 + jitter(), cy + dh // 2 + jitter()),
        (cx - dw // 2 + jitter(), cy + dh // 2 + jitter()),
    ]
    # perspective coefficients mapping the output quad onto the document rectangle
    src = [(0, 0), (doc.width, 0), (doc.width, doc.height), (0, doc.height)]
    rows, rhs = [], []
    for (x, y), (X, Y) in zip(quad, src):
        rows.append([x, y, 1, 0, 0, 0, -x * X, -y * X]); rhs.append(X)
        rows.append([0, 0, 0, x, y, 1, -x * Y, -y * Y]); rhs.append(Y)
    coef = np.linalg.solve(np.array(rows, float), np.array(rhs, float))
    warped = doc.transform((w, h), Image.PERSPECTIVE, tuple(coef), Image.BICUBIC)
    mask = Image.new('L', (w, h), 0)
    ImageDraw.Draw(mask).polygon(quad, fill=255)
    bg.paste(warped, (0, 0), mask)
    shadow = Image.linear_gradient('L').rotate(-90).resize((w, h)).point(lambda v: int(v * 0.45))
    bg = Image.composite(Image.new('RGB', (w, h), (0, 0, 0)), bg, shadow)
    return bg.filter(ImageFilter.GaussianBlur(1.2))


def fake_exif():
    """Camera make/model, software and GPS: all invented."""
    ex = Image.Exif()
    ex[0x010F] = 'FakeCam'
    ex[0x0110] = 'FakeModel X'
    ex[0x0131] = 'FakeOS 1.0'
    ex[0x8825] = {1: 'N', 2: (12.0, 58.0, 10.0), 3: 'E', 4: (77.0, 35.0, 20.0)}
    return ex


def main(out):
    out = Path(out)
    out.mkdir(parents=True, exist_ok=True)
    cert, card = certificate(), id_card()
    for name, doc, scale, seed in [
        ('page1', cert, 0.62, 1),
        ('page2', cert, 0.60, 2),
        ('card-front', card, 0.55, 3),
        ('card-back', card, 0.50, 4),
    ]:
        photograph(doc, scale, seed).save(out / f'{name}.jpg', quality=90, exif=fake_exif())
        print('wrote', out / f'{name}.jpg')


if __name__ == '__main__':
    main(sys.argv[1])
