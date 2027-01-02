// node ph-website/tests/features-competitors.test.mjs : no feature or industry page names a competitor (ticket q7L6Cy5Gm5tngSw6Ri1B, 29 Dec 2026;
// tools/features-competitors.mjs). Repo files and pure functions, no network. Run from tests/run.php and backlog-tracker/test/ph-website.test.js.
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { FILES, INDUSTRIES, LINK_LINE, PAGES, fileProblems, questionProblems, servedProblems } from "../tools/features-competitors.mjs";
import { repoQuestions } from "../tools/features-industry-questions.mjs";
import { content } from "../tools/signage-answers-pages.mjs";
import { RIVAL_PAGES } from "../../backlog-tracker/public/js/site-questions-core.js";

const here = path.dirname(fileURLToPath(import.meta.url));
let fails = 0;
let count = 0;
const ok = (c, m) => {
  count++;
  if (!c) {
    fails++;
    console.error("FAIL: " + m);
  }
};

/* ---------- the repo ---------- */
const bad = [...FILES.flatMap((f) => fileProblems(f)), ...questionProblems(repoQuestions())];
ok(bad.length === 0, "a feature or industry page names a competitor:\n  " + bad.join("\n  "));
const menu = ["/digital-signage/", "/retail-queue-management/", "/retail-appointment-bookings/", "/white-label-retail-media-platform/", "/ai-agents/", "/store-sites/", "/personalisation/", "/localisation-geo-targeting/", "/connected-retail-experiences/"];
ok(menu.every((p) => PAGES.includes(p)) && INDUSTRIES.length === 9 && INDUSTRIES.every((p) => PAGES.includes(p)), "the nine Features menu pages and the nine industry pages are all checked");
ok(fileProblems("x.php", "'cols' => array( 'Compare', 'Fusion Signage: digital signage CMS' )").length === 1 && fileProblems("x.php", "'links' => array( 'More' => '/fusion-signage-alternative/' )").length === 0, "a table column that names one fails; a link's address does not");
const q = (question, text = "It depends.") => questionProblems([{ page: "/digital-signage/", where: "t", question, text }]);
ok(q("Is Fusion Signage enough?")[0].includes("/fusion-signage-alternative/") && q("Which one?", "Not OptiSigns.")[0].includes("/optisigns-alternatives/") && q("Which one?").length === 0, "a question or answer that names one fails, with the page it belongs on");

/* ---------- each competitor's page exists in the snippets (a planned one is not built yet) ---------- */
const src = ["comparison.php", "alternatives.php", "omni-platforms.php", "signage-platforms.php", "queue-alternatives.php"].map((f) => fs.readFileSync(path.join(here, "..", "snippets", "ph-industry-enhancements", f), "utf8")).join("\n");
for (const v of RIVAL_PAGES.filter((x) => !x.planned)) ok(src.includes(v.page.slice(1, -1)), `${v.name}: ${v.page} is one of the site's comparison pages`);

/* ---------- a served page ---------- */
const row = "<table><tr><th>Fusion Signage: digital signage CMS</th></tr></table>";
ok(servedProblems("/digital-signage/", "<p>Our screens.</p>", "Our screens.", "- [Digital Signage](https://personalisationhub.com/digital-signage/?format=md): screens").length === 0, "a clean page passes");
ok(servedProblems("/digital-signage/", row).length === 1 && servedProblems("/digital-signage/", "", "| Fusion Signage |").length === 1, "a table that names one fails, on the page and in the twin");
ok(servedProblems("/digital-signage/", "<!-- Source: https://fusionsignage.com.au/features -->").length === 1, "a source address in a comment fails");
ok(servedProblems("/digital-signage/", "", "", "- [Digital Signage](https://personalisationhub.com/digital-signage/?format=md): vs Yodeck\n- [Yodeck alternatives](https://personalisationhub.com/yodeck-alternatives/): x").length === 1, "the page's own /llms.txt line fails, another page's does not");
const line = '<p>Comparing platforms? See <a href="/broadsign-alternative/">Personalisation Hub vs Broadsign</a> and <a href="/engagis-alternative/">Personalisation Hub vs Engagis</a>.</p>';
ok(servedProblems(LINK_LINE[2], line).length === 0 && servedProblems("/digital-signage/", line).length === 1 && servedProblems(LINK_LINE[2], line + row).length === 1, "the line of links passes on its own pages only, and hides nothing after it");
ok(servedProblems("/localisation-geo-targeting/", "<p>Feed results back into Salesforce.</p>").length === 0, "a system the platform connects to may be named");

/* ---------- /digital-signage/ and the page the comparison belongs on ---------- */
const { sections, gone } = content();
ok(!sections.some((s) => s.vs_src || s.cols?.length > 2) && "ph-ds-compare" in gone, "/digital-signage/ has no comparison with a vendor");
const fusion = JSON.parse(execFileSync("php", ["-r", `namespace AngieSnippets\\PhIndustryEnhancements_10063;define('ABSPATH','/');define('PH_CMP_TEST',1);require ${JSON.stringify(path.join(here, "..", "snippets", "ph-industry-enhancements", "comparison.php"))};echo json_encode(cmp_fusion_content());`], { encoding: "utf8" }));
ok(fusion.rows.length === 10 && JSON.stringify(fusion).includes("You only need to schedule your own store content, with no advertising sales."), "/fusion-signage-alternative/ has the table, and says when a plain CMS is enough");

console.log(fails ? `features-competitors: ${fails} of ${count} FAILED` : `features-competitors: all ${count} checks passed`);
process.exit(fails ? 1 : 0);
