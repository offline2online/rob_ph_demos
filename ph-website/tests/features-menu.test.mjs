// node ph-website/tests/features-menu.test.mjs : the check that reads the header's Features menu off a served page, and that its order is the
// migration's (tools/features-menu.mjs, snippets/ph-industry-enhancements/features-menu.php; ticket cMypD18FkGaFv2rhqgQB). No network.
import fs from "node:fs";
import { ORDER, LAST, menuOf, menuProblems, previewElement } from "../tools/features-menu.mjs";

let fails = 0;
let count = 0;
const ok = (c, m) => {
  count++;
  if (!c) {
    fails++;
    console.error("FAIL: " + m);
  }
};
const php = fs.readFileSync(new URL("../snippets/ph-industry-enhancements/features-menu.php", import.meta.url), "utf8");
const main = fs.readFileSync(new URL("../snippets/ph-industry-enhancements/main.php", import.meta.url), "utf8");
const want = ORDER.map((o) => o.path);
ok([...php.matchAll(/'path' => '([^']+)'/g)].map((m) => m[1]).join() === want.join(), "the check and the migration hold the same order");
ok(/const FEATURES_MENU_MODE\s*= 'apply';/.test(php) && main.includes("/features-menu.php'") && main.indexOf("legacy-copy-v2.php") < main.indexOf("features-menu.php"), "main.php loads the migration, set to apply, after the file whose cache clear it uses");

// The markup the site serves (29 Dec 2026), cut down: ElementsKit's list closes no <li>, and the popup holds a menu of its own.
const site = "https://personalisationhub.com";
const tile = (o, icon = "i.png") => `<div class="elementor-element elementor-element-x ekit-equal-height-disable elementor-widget elementor-widget-elementskit-image-box" data-id="x"><a href="${site}${o.path}"><img alt="a" src="${site}/${icon}"></a><h3 class="elementskit-info-box-title">\n ${o.label}\n </h3></div>`;
const page = (tiles, desktop, mobile) => `<ul id="menu-mega-menu-desktop"><li id="menu-item-3208"><a role="button">Features</a>
<ul class="elementskit-dropdown elementskit-submenu-panel" id="ekit-submenu-3208">${desktop.map((p) => `<li><a href="${site}${p}" class=" dropdown-item">x</a>`).join("")}</ul>
<div class="elementskit-megamenu-panel" id="ekit-megamenu-panel-3208">${tiles.join("")}</div></li>
<li id="menu-item-4815"><a>Industry</a><ul><li><a href="${site}/industries/">All</a></ul></li></ul>
<footer><a href="${site}/digital-signage/">Digital Signage</a></footer>
<ul id="menu-2-17fc666c"><li class="menu-item menu-item-3726"><a href="/">Features</a><ul class="sub-menu">${mobile.map((p) => `<li><a href="${site}${p}">x</a></li>`).join("")}</ul></li><li class="menu-item menu-item-4799"><a>Industry</a><ul><li><a href="${site}/industries/">All</a></li></ul></li></ul>`;
const all = [...want, LAST];
const good = page(ORDER.map((o) => tile(o)), all, all);
ok(menuProblems(good).length === 0, "the new order passes: " + menuProblems(good).join("; "));
ok(menuOf(good).panel.length === 8 && menuOf(good).desktop.length === 9 && menuOf(good).mobile.length === 9, "neither Industry nor the footer is read as a feature");

const old = [0, 1, 3, 5, 7, 4, 6, 2].map((i) => ORDER[i]); // the panel until 29 Dec 2026.
const fail = (html, re, m) => ok(menuProblems(html).length === 1 && re.test(menuProblems(html)[0]), `${m}: ${menuProblems(html).join("; ") || "passed"}`);
fail(page(old.map((o) => tile(o)), all, all), /^desktop panel: /, "the old panel order fails");
fail(page(ORDER.map((o) => tile(o)), [...old.map((o) => o.path), LAST], all), /^desktop list: /, "the old list order fails");
fail(page(ORDER.map((o) => tile(o)), all, [LAST, ...want]), /^phone menu: /, "Connected Retail Experiences first on the phone fails");
fail(page(ORDER.map((o) => tile(o)), all, want), /^phone menu: /, "Connected Retail Experiences missing fails");
fail(page(ORDER.slice(0, 7).map((o) => tile(o)), all, all), /^desktop panel: /, "a missing tile fails");
fail(page(ORDER.map((o, i) => tile(i ? o : { ...o, label: "Personalisation Hub" })), all, all), /labelled "Personalisation Hub"/, "a changed label fails");
fail(page(ORDER.map((o, i) => tile(o, i ? "i.png" : "").replace(i ? "\0" : /<img[^>]*>/, "")), all, all), /has no icon/, "a missing icon fails");
ok(menuProblems("<html></html>").length === 3, "a page without the header fails in all three places");
ok(previewElement().elements[0].settings.html.includes(JSON.stringify(want)) && !php.includes("<script"), "the preview script carries the same order and is not in the snippet");

console.log(fails ? `features-menu check: ${fails} of ${count} failed` : `features-menu check: ${count} passed`);
process.exit(fails ? 1 : 0);
