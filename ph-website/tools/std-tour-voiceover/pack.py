"""Packs a standard walkthrough's voiceover into the repo as base64 text, so a build session can carry it and main holds no binaries.

    python3 pack.py --ind telco --src <dir with the built *.mp3 and manifest.json> [--version v1]
    python3 pack.py --ind telco --verify
    python3 pack.py --ind telco --unpack <dir>

--src writes tour-assets/std-tour/<ind>/<version>/vo/<file>.b64 (base64, 76-character lines) for every *.mp3 in <dir>, copies <dir>/manifest.json to
vo/manifest.json (plain JSON: {step: [{file, hash, text, duration, cue}]}), removes .b64 files that no longer have a source, and writes
tour-assets/std-tour/<ind>/<version>/SHA256SUMS: the sha256 of every DECODED clip (`<sha>  vo/<file>`, sorted). tour.php serves only the files in
that list (allowlist.py copies it into TOUR_ASSETS_STD). --verify decodes every .b64 and checks it against SHA256SUMS and the manifest.
--unpack decodes the clips and the manifest into <dir>, so build_voiceover.py --out <dir> regenerates only the lines that changed.

A version folder is immutable once it is live (the site caches its clips as immutable): changed clips go in a new version (v2), and allowlist.py
and sync_tour_vo.py then pick the highest version by themselves. --version defaults to the highest existing version, or v1 for a new industry."""
import argparse, base64, hashlib, json, os, re, shutil, sys

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.join(HERE, '..', '..', 'tour-assets', 'std-tour')


def versions(ind):
    d = os.path.join(ROOT, ind)
    vs = [v for v in os.listdir(d) if re.fullmatch(r'v\d+', v)] if os.path.isdir(d) else []
    return sorted(vs, key=lambda v: int(v[1:]))


def latest(ind):
    vs = versions(ind)
    return vs[-1] if vs else 'v1'


if __name__ == '__main__':
    ap = argparse.ArgumentParser()
    ap.add_argument('--ind', required=True, help='industry key, as S.ind in tour.html (telco, pharmacy, ...)')
    ap.add_argument('--version')
    ap.add_argument('--src')
    ap.add_argument('--verify', action='store_true')
    ap.add_argument('--unpack')
    args = ap.parse_args()
    if not re.fullmatch(r'[a-z-]+', args.ind):
        sys.exit('--ind must be an industry key like telco')
    out = os.path.join(ROOT, args.ind, args.version or latest(args.ind))
    sums_path, vo = os.path.join(out, 'SHA256SUMS'), os.path.join(out, 'vo')

    if args.verify or args.unpack:
        want = dict(reversed(line.split()) for line in open(sums_path, encoding='utf-8') if line.strip())
        man = json.load(open(os.path.join(vo, 'manifest.json'), encoding='utf-8'))
        bad = []
        for name, sha in want.items():
            raw = base64.b64decode(open(os.path.join(out, name + '.b64'), encoding='ascii').read(), validate=False)
            if hashlib.sha256(raw).hexdigest() != sha:
                bad.append(name)
            elif args.unpack:
                os.makedirs(args.unpack, exist_ok=True)
                open(os.path.join(args.unpack, os.path.basename(name)), 'wb').write(raw)
        have = {'vo/' + f[:-4] for f in os.listdir(vo) if f.endswith('.b64')}
        lines = {'vo/' + l['file'] for ls in man.values() for l in ls}
        extra, unlisted = sorted(have - set(want)), sorted(lines ^ set(want))
        if args.unpack:
            shutil.copy(os.path.join(vo, 'manifest.json'), os.path.join(args.unpack, 'manifest.json'))
        print(f'{len(want)} files, {len(bad)} mismatched, {len(extra)} not in SHA256SUMS, {len(unlisted)} differ between SHA256SUMS and the manifest')
        sys.exit(1 if bad or extra or unlisted else 0)

    if not args.src:
        sys.exit('--src, --verify or --unpack is required')
    man = json.load(open(os.path.join(args.src, 'manifest.json'), encoding='utf-8'))
    need = {l['file'] for ls in man.values() for l in ls}
    os.makedirs(vo, exist_ok=True)
    rows, keep = [], set()
    for f in sorted(need):
        raw = open(os.path.join(args.src, f), 'rb').read()
        b = base64.b64encode(raw).decode('ascii')
        open(os.path.join(vo, f + '.b64'), 'w', encoding='ascii').write('\n'.join(b[i:i + 76] for i in range(0, len(b), 76)) + '\n')
        rows.append(f'{hashlib.sha256(raw).hexdigest()}  vo/{f}')
        keep.add(f + '.b64')
    for f in os.listdir(vo):
        if f.endswith('.b64') and f not in keep:
            os.remove(os.path.join(vo, f))
    shutil.copy(os.path.join(args.src, 'manifest.json'), os.path.join(vo, 'manifest.json'))
    open(sums_path, 'w', encoding='utf-8').write('\n'.join(sorted(rows, key=lambda l: l.split()[1])) + '\n')
    print(len(rows), 'clips packed into', os.path.relpath(out, os.path.join(HERE, '..', '..')))
