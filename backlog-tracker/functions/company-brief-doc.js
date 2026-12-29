"use strict";
// Support › Documentation › "The daily company brief". Written once, by the first brief that
// succeeds (company-brief.js), and never again: from then on the page is the team's to edit.
const DOC_ID = "ph-company-brief";
const CATEGORY = "sec-engineering-process";
const BODY = [
  "<p>Every morning at 5:00am Sydney time the console writes one short summary of the whole company: every project, everyone on the console and everyone's agents. It is at the top of the Dashboard, and any connected agent can read the same brief.</p>",
  "<h2>What it covers</h2>",
  "<ul><li><strong>Shipped</strong>: tickets that went live since the previous brief, by project, with how many others changed and what came of them. Completed staff tasks are counted too.</li>",
  "<li><strong>Working on now</strong>: each person's Staff Kanban tasks In Progress and the tickets their agents are building. People with neither are listed as having nothing in progress.</li>",
  "<li><strong>Waiting on the account owner</strong>: decisions, tickets to test and releases to deploy, then what is blocked elsewhere.</li>",
  "<li><strong>Staff backlog over 7 days</strong>: tasks that have sat in the Backlog column for more than 7 days, by person.</li>",
  "<li><strong>Release</strong>: the current release, what is done and what is outstanding.</li>",
  "<li><strong>Leads</strong>: new leads, leads that changed stage, and open leads with no activity for 14 days.</li>",
  "<li><strong>Concepts</strong>: those with new activity.</li></ul>",
  "<h2>How it is put together</h2>",
  "<p>It is composed from the board's own records. No AI model writes it, so every line is something a record says. Each ticket is counted once, by what came of it. Comments left by the automation and by build sessions are ignored: a ticket with nothing else is not in the brief. Counts are always complete; names are added while the brief stays under a minute's reading.</p>",
  "<h2>Who sees what</h2>",
  "<p>Each reader gets the sections their role may view and, unless they are an admin, only the projects, tickets and concepts they can open. The counts are worked out for each reader.</p>",
  "<h2>Earlier days, and a day that failed</h2>",
  "<p>Every brief is kept and never changed. Pick a day at the top of the panel. If a morning's brief fails, the previous one stays with a notice saying when it failed. It is tried again every 10 minutes, and an admin can choose Try again now. The next brief covers the whole time since the last good one, so nothing is missed. It can appear a few minutes after 5:00am; the time shown is when it was written.</p>",
  "<h2>Reading it from an agent</h2>",
  "<p>Ask for the company brief. The agent calls <code>get_insight</code> with <code>company_brief</code>, or <code>get_company_brief</code>, and can give a <code>date</code> (YYYY-MM-DD) for an earlier day.</p>",
].join("\n");

async function publishOnce(db, at) {
  const ref = db.collection("docArticles").doc(DOC_ID);
  if ((await ref.get()).exists) return false;
  if (!(await db.collection("docCategories").doc(CATEGORY).get()).exists) return false;
  const siblings = await db.collection("docArticles").where("categoryId", "==", CATEGORY).select("order").get();
  await ref.create({
    title: "The daily company brief", slug: "company-brief", categoryId: CATEGORY, docType: "reference", status: "published", needsReview: false,
    summary: "What the 5:00am company brief covers, how it is put together, who sees what, and how to read earlier days.",
    keywords: ["company brief", "daily brief", "dashboard", "5am", "MCP"], bodyMd: BODY,
    order: siblings.docs.reduce((m, d) => Math.max(m, Number(d.data().order) || 0), 0) + 1, createdAt: at, updatedAt: at,
  });
  return true;
}
module.exports = { DOC_ID, CATEGORY, BODY, publishOnce };
