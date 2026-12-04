// Promote › Brand Guidelines as a promotion kit (bqnq0hn5knZGk9HJVg4R): public/js/brand-kit.js turns the
// team-facing guidelines into sections with a sticky nav, copy-ready message blocks, do / don't examples,
// the pre-publish checklist, the retail media slide templates and the reference assets gallery. Also checks
// the real guidelines file carries the retail media additions and keeps to its own messaging rules.
//   cd backlog-tracker/test && node brand-kit.test.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  kitSlug, kitFields, kitSections, kitBodyHtml, brandKitHtml, copyBlockText, copyBlockHtml, dodontHtml, DODONT_KEYS,
  checklistHtml, assetHtml, RETAIL_MEDIA_TEMPLATES, RM_FORMATS, retailMediaSlideHtml, retailMediaGalleryHtml, templateSlots,
} from "../public/js/brand-kit.js";
import { teamFacingMd } from "../public/js/promote-section.js";

// Sections and nav.
assert.strictEqual(kitSlug("Do and don't"), "bk-do-and-don-t");
const sec = kitSections("# T\n\nIntro.\n\n## One\n\nA.\n\n```copy X\nHeadline: ## not a heading\n```\n\n## One\n\nB.");
assert.strictEqual(sec.intro, "Intro.");
assert.deepStrictEqual(sec.sections.map((s) => s.id), ["bk-one", "bk-one-2"], "duplicate headings get distinct ids; a heading inside a fence is not a section");
const page = brandKitHtml("# T\n\nIntro.\n\n## Quick start\n\n1. Pick.\n\n## Rules\n\n- No <script>.");
assert.ok(page.startsWith('<nav class="bk-nav"'), "the nav comes first");
assert.ok(page.includes('data-bk-target="bk-quick-start"') && page.includes('id="bk-rules"'), "one nav button per section");
assert.ok(!page.includes("<script>") && page.includes("&lt;script&gt;"), "text is escaped");

// Copy-ready message blocks.
const f = kitFields("Headline: Sell every screen slot, your way\nBenefit: New revenue.\nProof: A\nProof: B\nProof: C\nCTA: Try free on AWS Marketplace →");
assert.deepStrictEqual(f.proof, ["A", "B", "C"]);
assert.strictEqual(copyBlockText(f), "Sell every screen slot, your way\nNew revenue.\n· A\n· B\n· C\nTry free on AWS Marketplace →");
const cb = copyBlockHtml("Retail <media>", "Headline: H \"q\"\nBenefit: B\nProof: P\nCTA: C");
assert.ok(cb.includes('class="btn-ghost bk-copy-btn"') && cb.includes('data-copy="H &quot;q&quot;\nB\n· P\nC"') && cb.includes("Retail &lt;media&gt;"), "the Copy button carries the escaped plain text");

// Do / don't, checklist, assets.
for (const k of DODONT_KEYS) {
  const h = dodontHtml(k, "title: T\ndo: Yes\ndont: No\ndo_sample: Good\ndont_sample: Bad");
  assert.ok(h.includes("bk-do") && h.includes("bk-dont") && h.includes("Yes") && h.includes("No"), `${k}: a Do beside a Don't`);
}
assert.ok(!dodontHtml("aws", "do: a\ndont: b").includes("<svg"), "the AWS logo is never drawn: a labelled slot only");
assert.strictEqual((checklistHtml("- [ ] One\nTwo\n\n").match(/type="checkbox"/g) || []).length, 2);
const a = assetHtml("title: Deck\nurl: javascript:alert(1)\ntags: deck · retail media");
assert.ok(!a.includes("javascript:") && a.includes("<li>retail media</li>"), "only https links; tags split on · or ,");
assert.ok(kitBodyHtml("```asset\ntitle: A\n```\n\n```asset\ntitle: B\n```").match(/class="bk-assets"/g).length === 1, "neighbouring assets share one gallery");

// Retail media templates: five slides, every format and surface, named slots, brand rules.
assert.deepStrictEqual(RETAIL_MEDIA_TEMPLATES.map((t) => t.key), ["rmn", "self-service", "insights", "business-case", "outcomes"]);
assert.deepStrictEqual(RM_FORMATS.map((x) => x.key), ["deck", "hero-land", "hero-port", "linkedin"]);
for (const t of RETAIL_MEDIA_TEMPLATES) {
  assert.ok(t.fields.headline.split(/\s+/).length <= 6, `${t.key}: headline is six words at most`);
  for (const fmt of RM_FORMATS) for (const s of ["light", "dark"]) {
    const h = retailMediaSlideHtml(t, fmt.key, s);
    for (const slot of templateSlots(t, fmt.key)) assert.ok(h.includes(`data-field="${slot}"`), `${t.key} ${fmt.key} ${s}: slot ${slot}`);
    assert.ok(h.includes(s === "light" ? "ph-logo-full-color.svg" : "ph-logo-white.svg"), "the right logo for the surface");
  }
}
assert.ok(retailMediaSlideHtml(RETAIL_MEDIA_TEMPLATES[0], "deck").includes('data-field="aws_badge"') && !retailMediaSlideHtml(RETAIL_MEDIA_TEMPLATES[0], "linkedin").includes("aws_badge"), "deck slides carry the AWS Marketplace logo slot");
const g = retailMediaGalleryHtml("hero-port", "light");
assert.strictEqual((g.match(/class="rmt-slide/g) || []).length, 5);
assert.ok(g.includes('data-rm-format="hero-port" aria-pressed="true"') && g.includes('data-rm-surface="light" aria-pressed="true"'));
const insights = JSON.stringify(RETAIL_MEDIA_TEMPLATES.find((t) => t.key === "insights").fields);
assert.ok(/transaction level/i.test(insights) && /AWS account/.test(insights) && /never the customer data/.test(insights), "advertiser insights: transaction-level, data stays in the retailer's AWS account");
const allCopy = JSON.stringify(RETAIL_MEDIA_TEMPLATES);
assert.ok(!/[—–]/.test(allCopy), "no long dashes in template copy");

// The real guidelines file: the retail media additions, and the new content keeps its own rules.
const real = readFileSync(new URL("../promote/brand-guidelines.md", import.meta.url), "utf8");
const team = teamFacingMd(real);
for (const s of ["Pillar 5: Run your own retail media network", "transaction-level", "inside the retailer's AWS account", "**Retail media** (typically", "Two ways your screens pay back",
  "Outcomes, not data", "Retail media is available now", "Never name client or prospect companies", "your preferred DSPs", "No uplift percentages or revenue figures",
  "Talk to AWS", "large and clearly legible", "PH and AWS Thailand Retail Media", "```templates retail-media", "```checklist"]) assert.ok(team.includes(s), `the team view carries "${s}"`);
assert.strictEqual((team.match(/^```copy /gm) || []).length, 7, "a copy-ready block per pillar, the foundation and the business case");
// No DSP names, percentages or launch / pilot wording outside the rule that forbids it.
const outsideRule = real.split("\n").filter((l) => !l.startsWith("- **Retail media is available now.**") && !/^- (Build|Write|Set up|Fold|Add|Match|Rebuild|Decide|Tag)\b/.test(l)).join("\n");
assert.ok(!/\b(pilot|coming soon|coming-soon|launching)\b/i.test(outsideRule), "no pilot or coming-soon wording");
assert.ok(!/\d\s?%/.test(real), "no percentages");
assert.ok(!/\b(The Trade Desk|DV360|Display & Video 360|Xandr|Magnite|PubMatic|Vistar|Hivestack|Broadsign|Google Ad Manager)\b/i.test(real), "no DSP names");
assert.ok(!/\b(CP Group|CP ALL|Central Group|7-Eleven|Makro|Lotus|True Corp)\b/i.test(real), "no client or prospect names");

console.log("brand-kit.test.mjs: ok");
