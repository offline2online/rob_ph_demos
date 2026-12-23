// functions/visibility-fixes.js is a CommonJS copy of public/js/visibility-fixes.js (Cloud Functions
// deploy only functions/). Its import of visibility-core.js becomes a require of that module's copy.
// test/visibility-fixes.test.mjs fails when the two differ. Regenerate with:
//   node test/visibility-fixes-copy.mjs --write
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const SRC = path.join(root, "public", "js", "visibility-fixes.js");
const OUT = path.join(root, "functions", "visibility-fixes.js");

function buildCopy(src) {
  const names = [];
  const body = src.replace(/^import \{([^}]+)\} from "\.\/([a-z-]+)\.js";$/gm, (_, list, mod) => `const {${list}} = require("./${mod}");`)
    .replace(/^export (async function|function|const) ([A-Za-z0-9_]+)/gm, (_, kind, name) => { names.push(name); return `${kind} ${name}`; });
  return `// GENERATED from public/js/visibility-fixes.js by test/visibility-fixes-copy.mjs.\n// Do not edit: change the source and run  node test/visibility-fixes-copy.mjs --write\n"use strict";\n${body}\nmodule.exports = { ${names.join(", ")} };\n`;
}

const want = buildCopy(fs.readFileSync(SRC, "utf8"));
if (process.argv.includes("--write")) { fs.writeFileSync(OUT, want); console.log("wrote", path.relative(root, OUT)); }
else {
  const have = fs.existsSync(OUT) ? fs.readFileSync(OUT, "utf8") : "";
  if (have !== want) { console.error("functions/visibility-fixes.js is out of date: run  node test/visibility-fixes-copy.mjs --write"); process.exit(1); }
  console.log("ok  functions/visibility-fixes.js matches public/js/visibility-fixes.js");
}
