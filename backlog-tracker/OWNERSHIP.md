# Code ownership: which project owns which path

<!-- Generated from .github/CODEOWNERS by backlog-tracker/scripts/gen-code-owners.js. Edit that file, not this one. -->

Every path in the repo has one owning project. A ticket that needs another project's file is split when it is filed: the owner's part becomes a ticket there, and the original builds after it. A build that still changes another project's file is stopped and that part is re-filed. A shared path may be changed by the projects it names; its owner stays the owner.

The list comes from `.github/CODEOWNERS`. To change it, edit that file and run `node backlog-tracker/scripts/gen-code-owners.js`. A release adds by itself the new files it created (to the project that created them) and a path a second project touched (as shared).

## Backlog Tracker & FAQs

Owns:

- `.claude/`
- `.claude-plugin/`
- `.firebaserc`
- `.github/`
- `.nojekyll`
- `.personal-email-allowlist`
- `backlog-tracker/`
- `docs/`
- `faq/`
- `firebase.json`
- `media-studio/`

Owns and shares:

| Path | Shared with |
|---|---|
| `.gitignore` | every project |
| `.mcp.json` | PH Website |
| `CLAUDE.md` | every project |
| `README.md` | every project |
| `docs/ga4-industry-attribution.md` | PH Website |
| `firestore.rules` | Pharmacy Screen Promo Template |
| `shared/` | every project |
| `tools/` | Pharmacy Screen Promo Template |
| `backlog-tracker/MCP.md` | PH Website, Staff Kanban |
| `backlog-tracker/README.md` | PH Website, Staff Kanban |
| `backlog-tracker/REQUIREMENTS.md` | PH Website, Staff Kanban |
| `backlog-tracker/ROUTINE_INSTRUCTIONS.md` | PH Website, Staff Kanban |
| `backlog-tracker/START-HERE.md` | PH Website, Pharmacy Screen Promo Template, Staff Kanban |
| `backlog-tracker/board-docs.json` | PH Website, Staff Kanban |
| `backlog-tracker/firestore.rules` | Staff Kanban |
| `backlog-tracker/storage.rules` | Staff Kanban |
| `backlog-tracker/functions/answer-*` | PH Website |
| `backlog-tracker/functions/index.js` | PH Website, Staff Kanban |
| `backlog-tracker/functions/mcp-server.js` | PH Website, Staff Kanban |
| `backlog-tracker/functions/package.json` | Staff Kanban |
| `backlog-tracker/functions/site-questions*` | PH Website |
| `backlog-tracker/functions/visibility*` | PH Website |
| `backlog-tracker/functions/weekly-*` | PH Website |
| `backlog-tracker/public/css/apple.css` | PH Website, Staff Kanban |
| `backlog-tracker/public/css/styles.css` | PH Website, Staff Kanban |
| `backlog-tracker/public/index.html` | PH Website, Staff Kanban |
| `backlog-tracker/public/js/app.js` | PH Website, Staff Kanban |
| `backlog-tracker/public/js/question-*` | PH Website |
| `backlog-tracker/public/js/site-questions-core.js` | PH Website |
| `backlog-tracker/public/js/version.js` | every project |
| `backlog-tracker/public/js/visibility-*` | PH Website |
| `backlog-tracker/public/whiteboard.html` | Staff Kanban |
| `backlog-tracker/scripts/run-backlog-automation.js` | PH Website, Staff Kanban |
| `backlog-tracker/scripts/site-questions-import.mjs` | PH Website |
| `backlog-tracker/scripts/stats-check-sweep.js` | PH Website |
| `backlog-tracker/test/package.json` | PH Website, Staff Kanban |
| `backlog-tracker/test/answer-engine-fixes.test.js` | PH Website |
| `backlog-tracker/test/mcp-server.test.js` | PH Website |
| `backlog-tracker/test/site-questions-review.test.js` | PH Website |
| `backlog-tracker/test/site-questions.test.mjs` | PH Website |
| `backlog-tracker/test/ui/console-click.test.mjs` | PH Website |
| `backlog-tracker/test/ui/firebase-stub.mjs` | Staff Kanban |
| `backlog-tracker/test/mcp-stubs.js` | Staff Kanban |

## Display Types & DSP Integration

Owns:

- `dsp-integration/`
- `.github/workflows/dsp-*`

## Live Visitor Profile & Personas

Owns:

- `visitor-profile/`

Owns and shares:

| Path | Shared with |
|---|---|
| `visitor-profile/README.md` | Display Types & DSP Integration |

## PH Website

Owns:

- `ph-website/`
- `backlog-tracker/test/ph-website.test.js`

Owns and shares:

| Path | Shared with |
|---|---|
| `ph-website/README.md` | Backlog Tracker & FAQs |
| `ph-website/snippets/ph-agent-endpoint/` | Backlog Tracker & FAQs |
| `ph-website/tests/features-competitors.test.mjs` | Backlog Tracker & FAQs |

## Pharmacy Screen Promo Template

Owns:

- `pharmacy-screen-promo-template/`
- `.github/workflows/deploy-pharmacy-screen.yml`
- `.github/workflows/pharmacy-screen-tests.yml`

## Products and Pricing Prototype

Owns:

- `menu-board-demo/`

## Retail Media Insights & Analytics Dashboards

Owns:

- `Retail-media-insights/`
- `.github/workflows/retail-media-insights-tests.yml`

## Staff Kanban

Owns:

- `kanban-staff-board/`
- `.github/workflows/kanban-staff-board-tests.yml`
- `backlog-tracker/functions/kanban*`
- `backlog-tracker/public/css/kanban.css`
- `backlog-tracker/public/js/kanban/`
- `backlog-tracker/scripts/kanban-e2e-heal.js`
- `backlog-tracker/test/kanban*`

Owns and shares:

| Path | Shared with |
|---|---|
| `kanban-staff-board/REQUIREMENTS.md` | Backlog Tracker & FAQs |
| `backlog-tracker/test/ui/staff-kanban.test.mjs` | Backlog Tracker & FAQs, PH Website |
| `backlog-tracker/test/kanban-rules.test.js` | Backlog Tracker & FAQs |

## Not owned yet (3)

The first project whose release changes one of these becomes its owner.

- `Brands-Suppliers-Assets/`
- `hello.html`
- `space-invaders/`
