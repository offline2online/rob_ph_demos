// functions/visibility-core.js is a CommonJS copy of public/js/visibility-core.js (Cloud
// Functions deploy only functions/, so the MCP tools can't import the page's
// module). This builds the copy from the source; test/visibility.test.mjs fails
// when the two differ. Regenerate with:  node test/visibility-core-copy.mjs --write
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const SRC = path.join(root, "public", "js", "visibility-core.js");
const OUT = path.join(root, "functions", "visibility-core.js");

export function buildCopy(src) {
  const names = [];
  const body = src.replace(/^export (async function|function|const) ([A-Za-z0-9_]+)/gm, (_, kind, name) => { names.push(name); return `${kind} ${name}`; });
  return `// GENERATED from public/js/visibility-core.js by test/visibility-core-copy.mjs.\n// Do not edit: change the source and run  node test/visibility-core-copy.mjs --write\n"use strict";\n${body}\nmodule.exports = { ${names.join(", ")} };\n`;
}

const want = buildCopy(fs.readFileSync(SRC, "utf8"));
if (process.argv.includes("--write")) { fs.writeFileSync(OUT, want); console.log("wrote", path.relative(root, OUT)); }
else {
  const have = fs.existsSync(OUT) ? fs.readFileSync(OUT, "utf8") : "";
  if (have !== want) { console.error("functions/visibility-core.js is out of date: run  node test/visibility-core-copy.mjs --write"); process.exit(1); }
  console.log("ok  functions/visibility-core.js matches public/js/visibility-core.js");
}
