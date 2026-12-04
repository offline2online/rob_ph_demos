# Standard walkthrough voiceover: scripts, clips and tests

The standard walkthroughs (the three demos in `FLOWDEF_STD` of `snippets/ph-industry-enhancements/tour/tour.html`: Automated campaign creative, Seamless localisation & scheduling, Seamless personalisation) share the retail media voiceover: the same Kokoro voice (`af_heart`), speaker button, "Enable sound" hint, captions and cueing. It is keyed by industry (`S.ind`): an industry is narrated when `tour.html` has a `CLIPS_STD["<industry>"]` line, and silent (no speaker, no hint) otherwise. Telco was the first (2 Dec 2026); Fuel & Convenience followed (`voiceover-script.convenience.json`; its third demo plays `STEPS3C`, so that demo has its own lines). Sound is off by default (`VO_DEFAULT_ON` in `tour.html`, one constant for every walkthrough).

## What is where

| Path | What it is |
| --- | --- |
| `voiceover-script.<industry>.json` | The narration: one or more lines per step (`f<demo>-<step>`, e.g. `f2-05`), each under 10 seconds. A line with `cue` starts when the on-screen tip with exactly that title appears; a line without one starts the step or follows the line before it. |
| `../retail-media-tour/build_voiceover.py` | Builds the MP3s (Kokoro-82M through `kokoro-onnx`, mono 24 kHz 48 kbps) from any script: `--script <script> --out <dir>`. Only changed lines are regenerated. |
| `pack.py` | Packs the built clips into the repo as base64 text: `../../tour-assets/std-tour/<industry>/<v>/vo/<file>.b64`, `vo/manifest.json` and `SHA256SUMS` (decoded files). `--verify` checks a checkout; `--unpack <dir>` decodes them for the next incremental build. |
| `allowlist.py` | Writes `TOUR_ASSETS_STD` in `snippets/ph-industry-enhancements/tour.php` from every industry's `SHA256SUMS` (`--check` to verify). `tour.php` serves `/industries/<industry>/tour/assets/<v>/vo/<file>` from that list only. |
| `sync_tour_vo.py` | Writes the industry's `CLIPS_STD["<industry>"]` line in `tour.html` from its packed manifest (`--check` to verify). |
| `votest.js` | Voiceover tests in Chromium (modelled on `../retail-media-tour/votest.js`): `IND=<industry> node votest.js off|reload|nav|full 0|full 1|full 2` (`MOTION=normal` for the full runs). Serves `tour.html` on the industry's live path and the clips decoded from the repo, as `tour.php` does. |

`tests/tour-vo-std.test.mjs` runs the static checks for every narrated industry and `votest.js off`, `reload` and `nav` (`TOUR_VO_FULL=1` adds the full demos); `tests/tour.test.php` covers the asset route. Both run in `backlog-tracker/test/ph-website.test.js`.

## Narrating another industry (or changing a line)

1. Write `voiceover-script.<industry>.json` (copy telco's shape). Walk the industry's tour first to get the exact tip titles for cues. Never say the demo brand or any company name (the visitor's own company replaces the brand on screen): say "the retailer", "head office", "the store" (or the industry's own words: venue, restaurant, branch). Name only the fictional visitor and the campaigns. "personalisation" with an S. The industry's own copy rules still apply (pharmacy: no prescription, vaccine, age or medical detail).
2. `pip install kokoro-onnx soundfile`; download `kokoro-v1.0.onnx` and `voices-v1.0.bin` from https://github.com/thewh1teagle/kokoro-onnx/releases/tag/model-files-v1.0; ffmpeg with libmp3lame on the PATH.
3. For a change to an industry that already has clips, `python3 pack.py --ind <industry> --unpack <dir>` first, so unchanged lines are reused.
4. `python3 ../retail-media-tour/build_voiceover.py --script voiceover-script.<industry>.json --out <dir> --models <model dir>` (fails if a line reaches 10 s).
5. `python3 pack.py --ind <industry> --src <dir>` (a live version is immutable: changed clips go in a new version, `--version v2`), `python3 allowlist.py`, `python3 sync_tour_vo.py --ind <industry>`.
6. `node ../build-tour.mjs`, set `TOUR_PAGE_SHA256` in `tour.php` to the new `tour.html` sha256, bump the assets version in `main.php`, update `ph-website/README.md`.
7. `node ../../tests/tour-vo-std.test.mjs`, `php ../../tests/tour.test.php`, `node ../../tests/tour.test.mjs`; once, `IND=<industry> MOTION=normal node votest.js full 0` (and 1, 2) to hear every line in step.
