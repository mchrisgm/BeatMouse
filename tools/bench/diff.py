# Compares two bench runs screenshot by screenshot; writes side-by-side images of the ones that differ.
# Usage: python3 tools/bench/diff.py <run A> <run B>   (fails if any image differs past the threshold)
import json, os, sys
from PIL import Image, ImageChops

a, b = sys.argv[1], sys.argv[2]
bad = 0
for name in sorted(f for f in os.listdir(a) if f.endswith('.png')):
    A, B = Image.open(os.path.join(a, name)).convert('RGB'), Image.open(os.path.join(b, name)).convert('RGB')
    d = ImageChops.difference(A, B).convert('L').point(lambda v: 255 if v > 8 else 0)
    share = sum(d.histogram()[255:]) / (d.width * d.height)
    ok = share < 0.005
    print(f"{'ok  ' if ok else 'DIFF'} {name}: {share * 100:.2f}% pixels differ")
    if not ok:
        bad += 1
        s = Image.new('RGB', (A.width * 3, A.height))
        s.paste(A, (0, 0)); s.paste(B, (A.width, 0)); s.paste(d.convert('RGB'), (A.width * 2, 0))
        s.save(os.path.join(b, 'diff-' + name))
ra, rb = (json.load(open(os.path.join(x, 'report.json'))) for x in (a, b))
for k in ra:
    A, B = ra[k], rb.get(k, {})
    print(f"{k}: draws {A['draws']:.0f} -> {B.get('draws', 0):.0f}, JS ms/frame {A.get('cpuMs', 0):.2f} -> {B.get('cpuMs', 0):.2f}")
sys.exit(1 if bad else 0)
