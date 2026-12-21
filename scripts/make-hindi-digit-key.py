# Draws the Hindi digit reference image sent with every Hindi slip scan.
# Usage: python scripts/make-hindi-digit-key.py out.png  (needs Pillow and the Nirmala UI font)
import sys
from PIL import Image, ImageDraw, ImageFont
out = sys.argv[1]
FONT = 'C:/Windows/Fonts/Nirmala.ttc'
digits = '०१२३४५६७८९'
W, H = 1100, 520
img = Image.new('L', (W, H), 255)
d = ImageDraw.Draw(img)
title = ImageFont.truetype(FONT, 30, index=1)
label = ImageFont.truetype(FONT, 26, index=0)
d.text((20, 12), 'HINDI DIGITS KEY  (Devanagari digit  =  its value)', font=title, fill=0)
cell = W // 10
# three styles of each digit, value underneath
for row, idx in enumerate([0, 1, 2]):
    f = ImageFont.truetype(FONT, 62, index=idx)
    y = 60 + row * 92
    for i, ch in enumerate(digits):
        x = i * cell + cell // 2
        d.text((x, y), ch, font=f, fill=0, anchor='mt')
y = 60 + 3 * 92
for i in range(10):
    x = i * cell + cell // 2
    d.text((x, y), f'= {i}', font=label, fill=0, anchor='mt')
d.line((10, y + 40, W - 10, y + 40), fill=0, width=2)
warn = ImageFont.truetype(FONT, 26, index=1)
lines = [
    'LOOK-ALIKES:  ४ looks like English 8 but is 4.    १ looks like English 9 but is 1.',
    '७ (7) has a loop or curl.    ८ (8) is an open angle with no loop.',
    '२ (2) has a stroke along the bottom.    ९ (9) curls back to the left.',
]
for k, line in enumerate(lines):
    d.text((20, y + 55 + k * 38), line, font=warn, fill=0)
img.save(out, optimize=True)
print(img.size)
