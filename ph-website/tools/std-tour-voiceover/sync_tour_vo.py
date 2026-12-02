"""Copies a standard walkthrough's voiceover manifest into tour.html: the line `CLIPS_STD["<ind>"] = {"v": ..., "clips": {...}};`, replaced in place
or added just above `/* CLIPS_STD: end */`. Reads tour-assets/std-tour/<ind>/<highest version>/vo/manifest.json (written there by pack.py).

    python3 sync_tour_vo.py --ind telco [--check]

Then regenerate tour-page.php (node tools/build-tour.mjs) and update TOUR_PAGE_SHA256 in tour.php, as for any tour.html change."""
import argparse, json, os, re, sys

from pack import ROOT, latest

HERE = os.path.dirname(os.path.abspath(__file__))
TOUR = os.path.join(HERE, '..', '..', 'snippets', 'ph-industry-enhancements', 'tour', 'tour.html')
ap = argparse.ArgumentParser(); ap.add_argument('--ind', required=True); ap.add_argument('--check', action='store_true'); args = ap.parse_args()
if not re.fullmatch(r'[a-z-]+', args.ind):
    sys.exit('--ind must be an industry key like telco')
v = latest(args.ind)
man = json.load(open(os.path.join(ROOT, args.ind, v, 'vo', 'manifest.json'), encoding='utf-8'))
clips = {k: [{'file': l['file'], 'text': l['text'], 'duration': l['duration'], 'cue': l.get('cue')} for l in ls] for k, ls in man.items()}
line = f'CLIPS_STD[{json.dumps(args.ind)}] = ' + json.dumps({'v': v, 'clips': clips}, ensure_ascii=False) + ';'
html = open(TOUR, encoding='utf-8').read()
pat = re.compile(r'^CLIPS_STD\[' + re.escape(json.dumps(args.ind)) + r'\] = .*;$', re.M)
if pat.search(html):
    new = pat.sub(lambda m: line, html, count=1)
else:
    assert html.count('/* CLIPS_STD: end */') == 1, 'CLIPS_STD end marker not found in tour.html'
    new = html.replace('/* CLIPS_STD: end */', line + '\n/* CLIPS_STD: end */')
if args.check:
    print('CLIPS_STD[' + args.ind + '] is current' if new == html else 'CLIPS_STD[' + args.ind + '] is stale: run python3 sync_tour_vo.py --ind ' + args.ind); sys.exit(0 if new == html else 1)
open(TOUR, 'w', encoding='utf-8').write(new)
print(f'CLIPS_STD[{args.ind}] ({v}) updated:', sum(len(x) for x in clips.values()), 'lines in', len(clips), 'steps')
