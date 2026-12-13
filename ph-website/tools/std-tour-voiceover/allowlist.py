"""Writes the standard walkthroughs' voiceover allow-list (TOUR_ASSETS_STD) in snippets/ph-industry-enhancements/tour-assets-std.php, from the SHA256SUMS of
every industry under tour-assets/std-tour/ (its highest version): industry => array( 'v' => <version>, 'assets' => array( 'vo/<file>' => array( sha256, bytes ) ) ),
sha256 and size of each DECODED clip. tour.php serves an industry's clips at /industries/<industry>/tour/assets/<version>/vo/<file> from this list only.

    python3 allowlist.py [--check]"""
import argparse, base64, os, re, sys

from pack import ROOT, latest

HERE = os.path.dirname(os.path.abspath(__file__))
PHP = os.path.join(HERE, '..', '..', 'snippets', 'ph-industry-enhancements', 'tour-assets-std.php')
ap = argparse.ArgumentParser(); ap.add_argument('--check', action='store_true'); args = ap.parse_args()
out = []
for ind in sorted(d for d in os.listdir(ROOT) if re.fullmatch(r'[a-z-]+', d) and os.path.isdir(os.path.join(ROOT, d))):
    v = latest(ind)
    base = os.path.join(ROOT, ind, v)
    rows = []
    for line in open(os.path.join(base, 'SHA256SUMS'), encoding='utf-8'):
        if not line.strip():
            continue
        sha, name = line.split()
        size = len(base64.b64decode(open(os.path.join(base, name + '.b64'), encoding='ascii').read()))
        rows.append(f"\t\t\t'{name}' => array( '{sha}', {size} ),")
    out.append(f"\t'{ind}' => array(\n\t\t'v'      => '{v}',\n\t\t'assets' => array(\n" + "\n".join(rows) + "\n\t\t),\n\t),")
block = "const TOUR_ASSETS_STD = array(\n" + "\n".join(out) + "\n);\n"
php = open(PHP, encoding='utf-8').read()
new, n = re.subn(r"const TOUR_ASSETS_STD = array\(\n.*?\n?\);\n(?=// std-tour allow-list: end)", lambda m: block, php, count=1, flags=re.S)
assert n == 1, 'TOUR_ASSETS_STD block not found in tour-assets-std.php'
if args.check:
    print('std-tour allow-list is current' if new == php else 'std-tour allow-list is stale: run python3 allowlist.py'); sys.exit(0 if new == php else 1)
open(PHP, 'w', encoding='utf-8').write(new)
print(len(out), 'industries,', block.count("=> array( '"), 'clips')
