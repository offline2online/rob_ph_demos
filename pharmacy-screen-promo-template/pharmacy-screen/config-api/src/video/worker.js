"use strict";

// The render step for a cloud worker (Firebase's pharmacyScreenVideoWorker, AWS's VideoWorker Lambda): Chromium
// from @sparticuz/chromium (a build made for serverless Linux; an ES module, see chromiumOf), driven by
// playwright-core, and ffmpeg from ffmpeg-static. Locally and in the tests the same renderVideo() runs with the
// machine's own Chromium and ffmpeg.

const os = require("node:os");
const path = require("node:path");
const fs = require("node:fs");
const { renderVideo } = require("./render");

/**
 * The Chromium class (executablePath(), args) out of whatever loading @sparticuz/chromium returned. The package is an
 * ES module with a default export, so require() and import() both return its namespace ({default, inflate, …}), not
 * the class: calling executablePath() on the namespace was "chromium.executablePath is not a function", which failed
 * every cloud render with "this deployment's headless browser could not start" (7 Dec 2026). A CommonJS build of the
 * package (older versions) is the class itself; both are accepted.
 */
function chromiumOf(loaded) {
  for (const c of [loaded, loaded && loaded.default, loaded && loaded.default && loaded.default.default]) {
    if (c && typeof c.executablePath === "function") return c;
  }
  throw new Error(`@sparticuz/chromium loaded without executablePath() (exports: ${Object.keys(loaded || {}).join(", ") || "none"})`);
}

// Chromium's own words when the machine lacks a system library it links (libnss3.so, libnspr4.so, …).
const MISSING_LIBRARY = /error while loading shared libraries|cannot open shared object file/i;

/**
 * Chromium's system libraries, from the package's own archive (bin/al2023.tar.br → <tmp>/al2023/lib), put first on
 * LD_LIBRARY_PATH for the browser process. The package does this by itself on AWS Lambda; anywhere else (Cloud
 * Functions) it assumes the machine has them, so this is the second try when the first launch says one is missing.
 */
async function addBundledLibraries(loaded, binDir, tmp = os.tmpdir()) {
  const inflate = loaded.inflate || (loaded.default && loaded.default.inflate);
  const setup = loaded.setupLambdaEnvironment || (loaded.default && loaded.default.setupLambdaEnvironment);
  if (typeof inflate !== "function" || typeof setup !== "function") return false;
  const archive = path.join(binDir(), "al2023.tar.br");
  if (!fs.existsSync(archive)) return false;
  await inflate(archive);
  setup(path.join(tmp, "al2023", "lib"));
  return true;
}

/**
 * How a cloud worker starts Chromium: () => Promise<Browser>. Nothing is loaded until it is called.
 * deps (tests): loadChromium() and loadPlaywright() return what loading each package returns; binDir() is the
 * Chromium package's bin folder.
 */
function cloudLaunch(deps = {}) {
  const loadChromium = deps.loadChromium || (() => import("@sparticuz/chromium"));
  const loadPlaywright = deps.loadPlaywright || (() => require("playwright-core"));
  const binDir = deps.binDir || (() => path.join(path.dirname(require.resolve("@sparticuz/chromium")), "..", "bin"));
  return async () => {
    const loaded = await loadChromium();
    const chromium = chromiumOf(loaded);
    const pw = (await loadPlaywright()).chromium;
    const launch = async () => pw.launch({ executablePath: await chromium.executablePath(), args: chromium.args, headless: true });
    try {
      return await launch();
    } catch (e) {
      if (!MISSING_LIBRARY.test(String(e && e.message)) || !(await addBundledLibraries(loaded, binDir, deps.tmp).catch(() => false))) throw e;
      return launch();
    }
  };
}

/**
 * render(job, onProgress) → {file, seconds}: the MP4 in the temp folder (removed by the caller once stored).
 * Chromium and ffmpeg are loaded when a job renders, not when this is called: a package that fails to load then
 * fails inside runVideoJob(), which writes the failure on the job, instead of leaving it "queued" until the lease ends.
 */
function cloudRender({ launch, ffmpegPath, tmp = os.tmpdir() } = {}) {
  return async (job, onProgress) => {
    const file = path.join(tmp, `video-${process.pid}-${Date.now()}.mp4`);
    try {
      const r = await renderVideo({ launch: launch || cloudLaunch(), url: job.pageUrl, orientation: job.orientation, campaign: job.campaign, template: job.template, out: file, ffmpegPath: ffmpegPath || require("ffmpeg-static"), onProgress });
      return { file, seconds: r.seconds };
    } catch (e) {
      removeFile(file);
      throw e;
    }
  };
}

const removeFile = (file) => { try { fs.unlinkSync(file); } catch { /* already gone */ } };

module.exports = { cloudRender, cloudLaunch, chromiumOf, removeFile };
