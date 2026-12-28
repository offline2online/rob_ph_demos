// node ph-website/tests/ai-model-wording.test.mjs : the AI model wording on four pages (ticket jmvbW9v9PN8X4ans730C;
// ph-website/tools/ai-model-wording.mjs). Pure functions on fixture pages shaped like the live ones, no network:
//   - each page's sentence becomes the ticket's New text, word for word, and the old one is gone;
//   - nothing else on the page changes: the text around the sentence, every other element and every other setting;
//   - the four provider names are OpenAI, Anthropic, Google Gemini and LTX, in that order, and nothing says which model does which
//     job, a version number or a capability;
//   - a page holding " - " or an entity where the ticket has an en dash is still matched;
//   - applying twice changes nothing more, and a sentence someone has reworded since is left alone and reported;
//   - the served-page check reads HTML and markdown the way a visitor does.
import { EDITS, PROVIDERS, RETIRED, applyEdits, isApplied, retiredIn, copyOf, count, pattern, plain, servedProblems } from "../tools/ai-model-wording.mjs";

let fails = 0;
let checks = 0;
const ok = (c, m) => {
  checks++;
  if (!c) {
    fails++;
    console.error("FAIL: " + m);
  }
};
const find = (els, id) => {
  for (const e of els || []) {
    if (e.id === id) return e;
    const hit = find(e.elements, id);
    if (hit) return hit;
  }
  return null;
};

// The ticket's New text, typed out here on purpose: the tool builds its sentences from shared parts, and this pins every word.
const NEW = {
  2389: "The platform transforms the campaign creation workflow with a model-agnostic AI agent harness that takes every campaign from brief through to creative. The default models come from OpenAI, Anthropic, Google Gemini and LTX. These are examples of the defaults – any of them can be changed to any other model, including your own, through the AI agent harness.",
  6254: "A model-agnostic AI agent harness takes each campaign from brief to creative. The default models come from OpenAI, Anthropic, Google Gemini and LTX. These are examples of the defaults; any of them can be changed to any other model, including your own, through the AI agent harness.",
  8877: "A model-agnostic AI agent harness takes every campaign from brief through to creative. The default models come from OpenAI, Anthropic, Google Gemini and LTX. These are examples of the defaults; any of them can be changed to any other model, including your own, through the AI agent harness.",
  7020: "The platform analyses how every campaign performs and optimises its next version to drive more revenue – through a model-agnostic AI agent harness. The default models come from OpenAI, Anthropic, Google Gemini and LTX. These are examples of the defaults; any of them can be changed to any other model, including your own, through the AI agent harness.",
};
// The ticket's Current text (what each live page held on 23 Dec 2026).
const OLD = {
  2389: "The platform transforms the campaign creation workflow with a model-agnostic AI harness that uses the best available models to take every campaign from brief through to creative. Leading providers are simply the defaults it is first optimised for – switch to any model, including your own, as models evolve.",
  6254: "A model-agnostic harness uses the best available models from brief to creative. Leading providers are only the defaults; use any model, including your own.",
  8877: "A model-agnostic harness uses the best available model at every stage, from brief through to creative. Amazon Bedrock and other leading models are the defaults; switch to any model, including your own, as models evolve.",
  7020: "The platform analyses how every campaign performs and optimises its next version to drive more revenue – through a model-agnostic AI harness. Leading models are the defaults; switch to any model, including your own, as models evolve.",
};
// The text around each sentence on the live page, with %S where the sentence is.
const AROUND = {
  2389: '<p><span style="font-weight: 400;">Build one campaign - then seamlessly launch it everywhere: your website, mobile app and on digital signage in-store.</span></p><p><span style="font-weight: 400;">%S</span></p><p><span style="font-weight: 400;">Personalisation Hub runs on the retailer\'s own domain, data, agents, models and security controls - with zero vendor lock-in and full data sovereignty.</span></p>',
  6254: "%S\n→ Retailers can leverage the best AI tools for recommendation, content generation, and optimisation, ensuring flexibility and future-proofing.",
  8877: "The platform transforms how enterprise marketing teams work. \n<br><br>\n%S",
  7020: "<p>%S </p><p><strong>No lock-in at the model layer, either.</strong></p>",
};

/** A page like the live one: a hero, the band holding the sentence, the partner logo carousel and a FAQ answer this ticket leaves alone. */
function fixture(id, sentence = OLD[id]) {
  const e = EDITS[id];
  const widget = e.setting === "editor" ? "text-editor" : "image-box";
  return [
    { id: "hero01", elType: "container", settings: {}, elements: [{ id: "cbd2dbf", elType: "widget", widgetType: "heading", settings: { title: e.name }, elements: [] }] },
    {
      id: "band01",
      elType: "container",
      settings: { _title: "AI" },
      elements: [
        { id: e.element, elType: "widget", widgetType: widget, settings: { title_text: "AI / Model-Agnostic", [e.setting]: AROUND[id].replace("%S", sentence), link: { url: "https://personalisationhub.com/ai-agents/" } }, elements: [] },
        { id: "logos01", elType: "widget", widgetType: "image-carousel", settings: { carousel: [{ id: 10598, url: "https://personalisationhub.com/wp-content/uploads/2026/11/OpenAI-logo.png" }, { id: 10599, url: "https://personalisationhub.com/wp-content/uploads/2026/11/Anthropic-logo.png" }, { id: 10600, url: "https://personalisationhub.com/wp-content/uploads/2026/11/Google-Gemini-logo.png" }] }, elements: [] },
      ],
    },
    { id: "faq01", elType: "widget", widgetType: "text-editor", settings: { editor: "<p>A set of microservices on Amazon EKS, with managed AWS services for data, analytics, generative AI (Amazon Bedrock), email and SMS.</p>" }, elements: [] },
  ];
}

const ids = Object.keys(EDITS).map(Number);
ok(ids.length === 4 && [2389, 6254, 8877, 7020].every((id) => ids.includes(id)), "the four pages are home 2389, /ai-agents/ 6254, /amazon-signage/ 8877 and /digital-signage/ 7020");
ok(PROVIDERS === "OpenAI, Anthropic, Google Gemini and LTX", "the provider names, in the product owner's order");
ok(EDITS[8877].twin === false && EDITS[2389].twin && EDITS[6254].twin && EDITS[7020].twin, "only /amazon-signage/ has no markdown twin");

for (const id of ids) {
  const e = EDITS[id];
  const tag = `${id} ${e.name}: `;
  ok(e.replace === NEW[id], tag + "the new sentence is the ticket's New text, word for word");
  ok(e.find === OLD[id], tag + "the sentence it replaces is the ticket's Current text, word for word");
  ok(e.replace.includes("The default models come from OpenAI, Anthropic, Google Gemini and LTX. These are examples of the defaults"), tag + "names the four providers as examples of the defaults");
  ok(e.replace.endsWith("any of them can be changed to any other model, including your own, through the AI agent harness."), tag + "any default can be changed through the AI agent harness");
  ok(!/Bedrock|Gen AI|GPT|Claude|Veo|\d/.test(e.replace), tag + "no other vendor, model name or version number");
  ok(!RETIRED.some((p) => e.replace.includes(p)), tag + "the new sentence holds no retired phrase");
  ok(RETIRED.some((p) => e.find.includes(p)), tag + "the old sentence holds a retired phrase");

  const before = fixture(id);
  const frozen = JSON.stringify(before);
  ok(!isApplied(id, before) && retiredIn(before).length > 0, tag + "the fixture starts with the old wording");
  const { data, changes, problems } = applyEdits(id, before);
  ok(JSON.stringify(before) === frozen, tag + "the input is not modified");
  ok(problems.length === 0 && changes.length === 1, tag + "one change, no problem: " + problems.join("; "));
  const text = find(data, e.element).settings[e.setting];
  ok(text === AROUND[id].replace("%S", NEW[id]), tag + "the setting is the same text with only the sentence swapped");
  ok(count(text, e.find) === 0 && count(text, e.replace) === 1, tag + "old sentence gone, new one there once");
  ok(retiredIn(data).length === 0, tag + "no retired phrase left on the page: " + retiredIn(data).join(", "));
  ok(isApplied(id, data), tag + "isApplied after the edit");

  // Nothing else moved: the same elements in the same order, and every other setting byte for byte.
  const a = copyOf(before);
  const b = copyOf(data);
  ok(a.length === b.length, tag + "same number of settings");
  const differ = a.filter((row, i) => row[0] !== b[i][0] || row[1] !== b[i][1] || row[2] !== b[i][2]);
  ok(differ.length === 1 && differ[0][0] === e.element && differ[0][1] === e.setting, tag + "exactly one setting differs: " + differ.map((r) => r[0] + "." + r[1]).join(", "));
  ok(JSON.stringify(find(data, "logos01")) === JSON.stringify(find(before, "logos01")), tag + "the partner logo carousel is untouched");
  ok(find(data, "faq01").settings.editor.includes("generative AI (Amazon Bedrock)"), tag + "the FAQ answer naming Amazon Bedrock is not this ticket's and is untouched");

  // Idempotent.
  const again = applyEdits(id, data);
  ok(JSON.stringify(again.data) === JSON.stringify(data) && again.problems.length === 0, tag + "a second run changes nothing");
  ok(again.changes.length === 1 && /already/.test(again.changes[0]), tag + "a second run says the wording is already there");

  // A reworded sentence is left alone and reported.
  const reworded = fixture(id, OLD[id].replace("model-agnostic", "flexible"));
  const r = applyEdits(id, reworded);
  ok(r.problems.length === 1 && JSON.stringify(r.data) === JSON.stringify(reworded), tag + "a reworded sentence is left as it is, with a problem");
  ok(!isApplied(id, r.data), tag + "and the page does not count as done");

  // The element gone (the widget was rebuilt): reported, nothing changed.
  const gone = fixture(id).filter((el) => el.id !== "band01");
  const g = applyEdits(id, gone);
  ok(g.problems.length === 1 && /not found/.test(g.problems[0]) && JSON.stringify(g.data) === JSON.stringify(gone), tag + "a missing element is reported");

  // The sentence twice in one widget: ambiguous, left alone.
  const twice = fixture(id, OLD[id] + " " + OLD[id]);
  ok(applyEdits(id, twice).problems.length === 1, tag + "the old sentence twice is left alone");

  // What a visitor is served.
  ok(servedProblems(id, `<div><p><span style="font-weight: 400;">${NEW[id].replace("–", "&#8211;")}</span></p></div>`).length === 0, tag + "served HTML with the new sentence passes");
  ok(servedProblems(id, `# ${e.name}\n\n${NEW[id]}\n`).length === 0, tag + "a markdown twin with the new sentence passes");
  ok(servedProblems(id, `<p>${OLD[id]}</p>`).length >= 2, tag + "served HTML with the old sentence fails twice over (new missing, retired phrase)");
  ok(servedProblems(id, `<p>${NEW[id]}</p><p>Leading providers are only the defaults.</p>`).length === 1, tag + "a retired phrase elsewhere on the served page fails");
}

// Typography: WordPress stores " - " in places where it renders an en dash, or an entity.
for (const dash of ["-", "--", "&#8211;", "&ndash;", "—"]) {
  for (const id of [2389, 7020]) {
    const stored = fixture(id, OLD[id].replace("–", dash));
    const { data, problems } = applyEdits(id, stored);
    ok(problems.length === 0 && isApplied(id, data), `${id}: the old sentence stored with "${dash}" for its dash is matched`);
    ok(find(data, EDITS[id].element).settings[EDITS[id].setting].includes(NEW[id]), `${id}: and the new sentence keeps the ticket's en dash`);
  }
}
ok(count("a model&nbsp;agnostic\nharness", "model agnostic harness") === 1, "a non-breaking space or a line break between words still matches");
ok(count("first-party data", "first–party data") === 0 && count("first-party", "first-party") === 1, "a hyphen inside a word stays a hyphen");
ok(pattern("a.b (c)").test("a.b (c)") && !pattern("a.b").test("axb"), "punctuation in the text is literal");
ok(plain("<style>.x{}</style><p>a&nbsp;b &amp; c</p><script>var d;</script>") === " a b & c ", "plain() drops tags, styles and scripts and decodes entities");

// A dollar sign in a replacement must never be read as a pattern reference.
ok(Object.values(EDITS).every((e) => !e.replace.includes("$")), "no $ in a new sentence");

// Unknown page.
let threw = false;
try {
  applyEdits(1, []);
} catch (e) {
  threw = true;
}
ok(threw, "an unknown page id throws");

if (fails) {
  console.error(`ai-model-wording.test.mjs: ${fails} of ${checks} checks failed`);
  process.exit(1);
}
console.log(`ai-model-wording.test.mjs: ${checks} checks passed`);
