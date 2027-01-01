// backlog-tracker frontend — a real Firestore-backed board, not a
// self-publishing Claude Artifact. Every open tab gets realtime updates
// via onSnapshot(), and a NEW backlog item fires the
// notifyOnBacklogItemCreated Cloud Function automatically (see
// ../functions/index.js) — no "Notify Claude" button to click.
//
// Multi-project: projects live in their own "projects" collection;
// backlogItems each carry a projectId. Items saved before multi-project
// shipped have no projectId — they're grouped under a synthesized
// "General" project (see migrateOrphanItems/ensureGeneralProjectDoc)
// rather than silently disappearing.

import { initializeApp, getApps, getApp } from "https://www.gstatic.com/firebasejs/10.13.2/firebase-app.js";
import {
  getFirestore, initializeFirestore, persistentLocalCache, persistentMultipleTabManager, collection, collectionGroup, addDoc, updateDoc, setDoc, doc, getDoc, getDocs,
  onSnapshot, query, orderBy, where, serverTimestamp, writeBatch, arrayUnion, deleteField, runTransaction,
} from "https://www.gstatic.com/firebasejs/10.13.2/firebase-firestore.js";
import {
  getStorage, ref as storageRef, uploadBytes, getDownloadURL, deleteObject,
} from "https://www.gstatic.com/firebasejs/10.13.2/firebase-storage.js";
import {
  getAuth, GoogleAuthProvider, signInWithPopup, onAuthStateChanged, signOut, sendPasswordResetEmail,
} from "https://www.gstatic.com/firebasejs/10.13.2/firebase-auth.js";
import { firebaseConfig } from "./firebase-config.js";
import { createDeleteFlow, createReleaseGate, ticketDeleteRefusal } from "./delete-flow.js";
import { newBoardId, boardUrl } from "./whiteboard-core.js";
import { APP_VERSION } from "./version.js";
import { clearFirestoreLocalCache } from "./local-cache.js";
import { INTAKE_SECTIONS, missingSections, applyAnswers } from "./ticket-intake.js";
import { FAILED_TESTING_CHOICES, DEFAULT_FAILED_TESTING_CHOICE, sendBackFields, followUpWrites } from "./follow-up.js";
import { rejectionSummaryHTML, lastRejectionLine } from "./rejection-summary.js";
import { CAUSES, CATEGORY_CAUSES, formatMinutes } from "./rework-log.js";
import { flowReport } from "./flow-metrics.js";
import { testStepsHTML } from "./step-results-view.js";
import { ticketFlowHTML, flowTilesHTML, flowGroupsHTML, flowStagesHTML, flowTrendHTML, flowSectionTitle } from "./flow-view.js";
import { createTicketContextView, noteTag, standingHTML } from "./ticket-context-view.js";
import { roundChipHTML, sentBackLastTimeHTML, isLooping, testingLoopRows, retestedRows, weeklyReworkHTML, formatDuration, LOOP_ROUND, REPORT_DAYS } from "./test-rounds-view.js";
import { suggestModel, suggestionHint, modelChipText, reviewNeedsOpus, reviewNeedsFable, reviewedForCommit, buildsByModel } from "./model-suggest.js";
import { cardState, deployGate, deployWithheld, trainState, needsAttention, gapAttention, ownerAttention, startAttention, waitingOnMe, statusEnteredMs, ageLabel, AGE_THRESHOLDS, selfAnswering, isModelHold, personQuestion, usageLimitTag, deployInFlight, trainInFlight, deployClickPending, ALREADY_DEPLOYING, isReleaseFix, releaseFixTargets, passesTrainLock, sydneyTime } from "./card-state.js";
import { trainTestChipHTML, approvalWarningLines, APPROVAL_WARNING_TITLE, APPROVAL_WARNING_FOOTER, approvalFields, approvedByLine } from "./card-test-status.js";
import { sharedWithChipsHTML, foreignPathsChipsHTML, sharedFilesHeaderHTML, deployQueuedHintHTML } from "./train-overlap.js";
import { sliceGroupId, slicesOf, sliceGroupHeadHTML, sliceChipHTML } from "./slice-view.js";
import { ownershipRows, ownershipSummary, unownedLine, OWNERSHIP_COLUMNS, neededByChipHTML, crossQueueTitle } from "./ownership-view.js";
import { isMirror, orderProjectDocs, mirrorEditRefusal, mirrorDeleteWarning, mirrorChipHTML, openInGithubHTML, startHereChipHTML, projectDocRowHTML, interfaceActionsHTML } from "./docs-view.js";
import { initNavShell } from "./nav-shell.js";
import { laterPagesOf, docReaderInfo, isSyncedDoc, syncedSourceLine } from "./documentation-core.js";
import { initAidanChat } from "./aidan-chat.js";
import { ROUTINE_SETUP_HASH, ticketOwner, ownerFireBlock, deployOwnerBlock, groomOwnerBlock } from "./owner-fire.js";
import { SCHEDULE_TZ_LABEL, toMs as scheduleMs, toSydneyInputValue, validateNewSchedule, formatSydney, scheduleOwnerOk, scheduleChipText, scheduleWaiting, autoBuildOn, builtInRun, awaitsReadyForDev, heldAnswer, heldAnswerText, seriesOf } from "./schedule-time.js";
import { createSchedulePanel, scheduledButtonHTML, scheduledHash, scheduledRoute } from "./schedule-panel.js";
import { renderMarkdown } from "./docs-markdown.js";
import { previewLinksHTML } from "./preview-links.js";
import { promotePageFromHash, leadFromHash, promoteHash, isFunnelSubRoute, promoteDocsFor, PROMOTE_PAGES, teamFacingMd, brandHeaderHtml, promotePartnerFromHash, partnerHash, partnersFrom, brandPickerOptionsHtml, partnerLockupHtml, promoteMarketFromHash, marketHash, marketsFrom } from "./promote-section.js";
import { brandKitHtml, bindBrandKit } from "./brand-kit.js";
import { supportRoute, supportHash } from "./support-core.js";
import { questionBankRoute, questionBankHash, movedQuestionBankHash } from "./question-bank-route.js";
import { createDocsList } from "./docs-grid.js";
import { classifyAudit, auditCounts, sortedLog, reviewLogEntry, helpLabel, releaseStages, stagesHTML, seenStamps, coverageHTML, questionsHTML, approveBarHTML, approveText, AUDIT_KIND_LABELS, AUDIT_LOG_LABELS } from "./release-audit.js";
import { SETTINGS_PAGES, FALLBACK_SETTINGS_PAGE, UM_TABS, userManagementRoute, legacyUserManagementHash, settingsPageFromHash, settingsHash, projectRows, releaseRows, skillRows, bindingRows, automationRows } from "./settings-section.js";
import { avatarHTML, setAvatarMember, setAvatarSelf, setUnknownMemberHandler, getAvatarMember, normEmail, checkAvatarFile, avatarBlobFromFile, splitName } from "./avatar.js";
import { VERDICT_LABEL, LIMITS as CRITIQUE_LIMITS, roleOf as critiqueRoleOf, roleKey as critiqueRoleKey, roleSuggestions, textFingerprint, synthesise as synthesiseCritiques, critiqueStatus, applyAdjustment, cleanList as cleanCritiqueList } from "./concept-critiques.js";
import { parseEmailLines, memberFields, memberBoxes } from "./membership.js";
import { GROUP_BY_OPTIONS, NO_EPIC, NO_EPIC_LABEL, NO_RELEASE_LABEL, isEpicKey, isGroupBy, readGroupBy, writeGroupBy, epicKeyOf, kanbanKeysToResolve, epicLanes, releaseLanes, laneSelectionByProject } from "./board-grouping.js";
import { ROLE_FIELDS, normRoleEmail, canApproveItem, canDeployProject, ownDeployProjectsInGroup, membersWithRoles, routedLine } from "./approval-routing.js";
import { ENTITY_TYPES, TYPE_PLATFORM, TYPE_INTERNAL, typeOf, matchesTypeFilter, typeBadgeHTML, typeOptionsHTML } from "./entity-type.js";
import { AREA_PLATFORM, AREA_INTERNAL, projectState, projectStateLabel, projectWriting, planRelease, releaseShort, confirmText, areaOf } from "./go-live-core.js";
import { buildInternalMap, internalMapHTML, internalLegendHTML, internalTipHTML, INTERNAL_SCALE } from "./internal-map.js";
import { buildSystemMap, systemMapHTML, systemMapLegendHTML, zoomViewBox, clampViewBox, fitViewBox, layoutSystemMap, systemMapModeFor, nodeTipHTML, edgeTipHTML, ticketCounts, compareReleases, pinnedLayout, mapSnapshot, diffSystemMap, describeChanges } from "./system-map.js";
import { pickRepoFolder } from "./promote-plan.js";
import { packageBacklog, groomButtonVisible, DEFAULT_GROOM_THRESHOLD, DEFAULT_PACKAGE_BUDGET } from "./groom-packages.js";
import { clusterBacklogItems, estimateEffort, estimatePriority, splitRequirementsText } from "./build-batches.js";
import { createResultReader, useContinuousMode } from "./dictation-results.js";
import { loadQuill } from "./quill-loader.js";
import { fetchPublished, contentHashOf, articleStatus, liveUrlFor, lastSyncLabel, wpStatusBadgeHTML, WP_STATUS_LABELS } from "./wp-publish-status.js";
import { userRows, mountUsersGrid } from "./user-management.js";
import { LEVELS, LEVEL_LABELS, SECTIONS, PERMISSION_GROUPS, SECTION_HASH, effectiveLevels, canView, canEdit, canAdmin, roleLevels, isAdminRole, sectionForHash, sectionForSettingsPage, firstAllowedSection, permissionCss, storedLevel, discoverNavSections } from "./permissions.js";
import { DEFAULT_ROLES, roleRows, roleNameError, trimmedRoleName, cloneName, mountRolesGrid } from "./roles.js";
import { ATTACHMENT_ACCEPT, checkAttachmentFile, attachmentContentType, attachmentKind, kindLabel, pickRecordingType, recordingExtension } from "./item-attachments.js";
import { withReleaseGroup, trainProjectIdsOf, trainReadiness, shipsWithLine, groupEditRefusal, trainLoad, isValidGroupBranch } from "./release-groups.js";

// auth-gate.js has already initialised the app (and signed the user in)
// by the time this module is imported; reuse it rather than double-init.
const app = getApps().length ? getApp() : initializeApp(firebaseConfig);
// Long-polling, not the SDK's default streaming transport.
//
// Measured on a cold load of the live board (13 September 2026): the
// first Listen request errors after 219ms, the SDK opens a second one at
// 1.7s, and that one hangs for 45 seconds delivering nothing before it
// gives up — so the board sat on "0 items" for about a minute on every
// single load, on two different browsers, while the data itself was 200ms
// away. Long enough that it reads as broken rather than slow.
//
// experimentalAutoDetectLongPolling has been the default since v9.22 and
// does not save us here: it catches a stream that fails outright, not one
// that connects and then silently delivers nothing, which is this failure.
// Forcing the transport skips the attempt altogether — the same cold load,
// same network, first snapshot in 2.9s instead of ~60s.
//
// The cost is that updates arrive on a hanging GET rather than a live
// stream, which is a little less immediate; for a board whose realtime
// need is "a card moved column", that is a trade worth making many times
// over. initializeFirestore must be called before anything touches the
// instance, which is why it is here rather than beside the listeners.
//
// Persistent local cache (IndexedDB, shared across tabs): a reload paints
// every listener from disk at once and the server only sends what changed,
// instead of re-downloading the whole board each time. The SDK falls back to
// its memory cache by itself where IndexedDB is unavailable (private windows,
// blocked storage). Cleared on sign-out — see local-cache.js.
const db = initializeFirestore(app, {
  experimentalForceLongPolling: true,
  localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }),
});
// Backs the Edit item modal's Attachments block (screenshots/screen
// recordings — see uploadItemAttachment) — needs storage.rules deployed
// (part of the deploy workflow's --only list) and Firebase Storage enabled
// for backlog-tracker-e4ed2, same one-time manual step Cloud Functions
// needed; see README.md "Attachments (screenshots & screen recordings)".
const storage = getStorage(app);
// Shared with auth-gate.js (same Firebase app, same signed-in user).
const auth = getAuth(app);
const itemsRef = collection(db, "backlogItems");
const projectsRef = collection(db, "projects");
// ── Scoped board: project membership (IQWYNe5Izp2woiYNZyT9) ──────────────
// An admin sees every project, ticket and concept. Everyone else sees only
// the projects they are a member of (projects.memberEmails), their own
// tickets (boardOwnerEmail, or an agent ticket's ownerEmail) and the
// concepts an admin granted them (concepts.accessEmails). firestore.rules
// enforce it; rules are not filters, so a non-admin's listeners carry the
// same constraint and the whole-collection REST reads are skipped for them.
// The role is the one auth-gate.js applied before this module loaded.
const SCOPED_BOARD = (document.documentElement.dataset.consoleRole || "editor") !== "admin";
const myEmail = () => String((auth.currentUser && auth.currentUser.email) || "").trim().toLowerCase();
// A new project lists whoever made it as its owner and only member, so it is
// on their board; an admin adds the rest from the project's Docs page.
const newProjectMembership = () => (myEmail() ? { memberEmails: [myEmail()], projectOwnerEmail: myEmail() } : {});
// A concept is private to admins; one a non-admin files is granted to them.
const newConceptAccess = () => (SCOPED_BOARD && myEmail() ? { accessEmails: [myEmail()] } : {});
// ── Approval routing (5IrenAlxufZqgRYWz2Dn) ──────────────────────────────
// Approve for Deployment is the ticket's routed approver's (the project's
// product owner when it needs a product owner test, else its technical
// approver) and admins'; Deploy to Main is the project's own deployment
// owner's and admins' (in a release group, each member's owner deploys the
// shared train from their own project). firestore.rules enforce both; these
// decide what is offered.
const approvalViewer = () => ({ email: myEmail(), isAdmin: !SCOPED_BOARD || isConsoleAdmin() });
const projectDocFor = (pid) => projects.find((p) => p.id === pid) || { id: pid };
function canApproveCard(item) {
  return canApproveItem(approvalViewer(), item, projectDocFor(item.projectId || GENERAL_PROJECT_ID));
}
function canDeployHere(pid) {
  return canDeployProject(approvalViewer(), projectDocFor(pid));
}
const interfacesRef = collection(db, "interfaces");
const programsRef = collection(db, "programs");
// Releases — a named, ordered product release that a project can be
// assigned to and FAQ articles can be bound to (introducedInReleaseId /
// removedInReleaseId). See firestore.rules `match /releases/{releaseId}`
// and functions/index.js's onReleaseMarkedLive, which promotes every
// already-approved FAQ proposal for a release's projects the moment the
// release is marked live.
const releasesRef = collection(db, "releases");
const projectDocsRef = collection(db, "projectDocs");
// Organisation-wide skills library — unscoped to any project, unlike every
// ref above it (see firestore.rules `match /skills/{skillId}` and
// functions/mcp-server.js's list_skills/get_skill/upload_skill/
// update_skill/delete_skill).
const skillsRef = collection(db, "skills");
// Concept Incubator — an early-stage idea ("spitball") held separately from
// projects/backlogItems so it never shows up on the pipeline board, until
// it's promoted into a real project (see promoteConceptToProject below and
// firestore.rules `match /concepts/{conceptId}`).
const conceptsRef = collection(db, "concepts");
const conceptCritiquesRef = collection(db, "conceptCritiques");
const systemMapLayoutRef = doc(db, "systemMap", "layout");
const systemMapRevisionsRef = collection(db, "systemMapRevisions");
// What a skill write replaced — see functions/mcp-server.js's
// recordDocRevision and functions/index.js's onSkillWritten. Read-only from
// the browser (firestore.rules: `allow write: if false`); the Skills page's
// change-history view (eKFIGtskqbnUTqUTBFBl) queries this by skillId.
const docRevisionsRef = collection(db, "docRevisions");
// Pipeline health strip (YeCj7sNpHXFUZQhmAmEb) — a single doc each workflow
// (backlog-automation.yml, deploy-backlog-tracker.yml) writes at the end of
// its own run, via the same service-account credential those workflows
// already use for Firestore (see run-backlog-automation.js/
// write-system-status.js) — never written from the browser, hence no
// addDoc/updateDoc helper for it here, only the read below.
const systemStatusRef = doc(db, "systemStatus", "pipeline");

const COLUMNS = [
  { key: "backlog", label: "Backlog", headClass: "backlog" },
  { key: "ready-for-testing", label: "Ready for Testing", headClass: "testing" },
  { key: "ready-to-publish", label: "Approved for Deployment", headClass: "publish" },
  { key: "published-live", label: "Deployed (Live)", headClass: "live" },
];
const COL_KEYS = COLUMNS.map((c) => c.key);

const CATEGORIES = [
  "Pricing & Offers", "Product Assets", "HQ Admin", "Retail Admin",
  "PH Website", "Backend / Infrastructure", "Uncategorised",
];

// Per-ticket model requirement (t1CU2q6LlxGd5pFB9vwG): which Claude model
// must build and review a ticket. Unset means "standard". The same values as
// functions/model-requirement.js, which a browser module can't import.
// "fable" (YLtR6cSO9U9fwLHf3uXY): built and reviewed on Claude Fable 5.2 only,
// for video and animation work.
const MODEL_VALUES = ["standard", "advanced", "fable"];
function ticketModel(item) {
  return item && MODEL_VALUES.includes(item.model) ? item.model : "standard";
}
// "Built on claude-opus-5-5 · reviewed on … · skills: ph-designer" from what
// the sessions recorded and the skills the last build was sent (lastFire.skills).
function modelLogLine(item) {
  const parts = [];
  if (item && item.builtByModel) parts.push(`Built on ${item.builtByModel}`);
  if (item && item.reviewedByModel) parts.push(`${parts.length ? "reviewed" : "Reviewed"} on ${item.reviewedByModel}`);
  const skills = item && item.lastFire && Array.isArray(item.lastFire.skills) ? item.lastFire.skills.filter((x) => typeof x === "string") : [];
  if (skills.length) parts.push(`${parts.length ? "skills" : "Skills"}: ${skills.join(", ")}`);
  return parts.join(" · ");
}
// The Model select's value (Flow 8/9): "auto" while the model follows the
// classifier's suggestion (or nobody has set one yet), else the person's choice.
function modelChoiceOf(item) {
  if (!item || item.modelAuto === true || !MODEL_VALUES.includes(item.model)) return "auto";
  return item.model;
}
function modelSuggestionFor(fields) {
  return suggestModel(fields, { projects });
}

const GENERAL_PROJECT_ID = "general";

// Structured Failed testing / Eject from train reasons (XJoASicLGefL5c9fronl)
// — a fixed, short set of buckets alongside the existing free-text note, so
// a rejection captures a machine-readable "what kind of miss was this" in
// addition to the human explanation, written onto the item as
// lastFailureReason. run-backlog-automation.js itself never reads this (it
// only applies patches, it doesn't investigate) — it's
// ROUTINE_INSTRUCTIONS.md's "For each Backlog item found" step 2 that tells
// a re-fired Notify Claude session to check it before starting, so a
// re-patch actually targets what failed last time instead of re-guessing
// from `desc` alone.
const FAILURE_REASON_CATEGORIES = [
  "Doesn't work as described",
  "Wrong / unexpected behavior",
  "Visual or layout issue",
  "Missing a case the ticket asked for",
  "Broke something else (regression)",
  "Blocking a release, not a rebuild",
  "Other",
];

// Material Symbols names for FAQ category icons: exactly the category
// icons the website can draw. The Support Centre (and faq/js/icons.js)
// renders icons as inline SVG from a fixed set, and any other name shows
// as a "?" there (3HabqHlC4WwL137CYTv1: 18 of the 24 names this picker used
// to offer — payments, settings, campaign… — drew as "?"). Every name here
// is also in the console's icon_names font subset (index.html), or the
// heading and picker showed the bare word ("install_desktop") instead.
// test/icon-font.test.mjs keeps the three lists in step. A category's
// current icon is still included in its own dropdown (see
// faqCategoryIconOptionsHTML) even if it falls outside this list, so
// nothing silently changes on save.
const FAQ_CATEGORY_ICONS = [
  "help", "rocket_launch", "install_desktop", "manage_accounts", "storefront",
  "devices", "tv", "psychology", "smartphone", "groups",
  "event", "integration_instructions", "build", "menu_book", "table_chart",
  "description", "folder",
];

function escapeHTML(s) {
  return String(s == null ? "" : s)
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}
// Every URL that lands in an href/src came from Firestore, where any editor
// (or an agent over MCP, or a Routine session) can write it. escapeHTML
// stops it breaking out of the attribute; it does nothing about a
// `javascript:` scheme, which runs in every other member's browser on
// click. So: http(s) only, anything else renders as no link at all.
function safeHttpUrl(u) {
  try {
    const parsed = new URL(String(u || ""));
    return parsed.protocol === "https:" || parsed.protocol === "http:" ? parsed.href : "";
  } catch { return ""; }
}

// ── Generic in-app dialog — the one thing every window.confirm/window.prompt/
// window.alert call in this app now goes through. A native dialog blocks
// every script running on the page for as long as it's open — including
// whatever's driving the board programmatically — which is exactly what
// froze the tab mid-deploy on 12 September (the project's own "Approved for
// Deployment" confirm dialog), and it can't be styled, validated, or
// dismissed except through its own OK/Cancel. This one small modal (see
// #dialog-backdrop in index.html) plus four thin wrappers below cover every
// shape the old native calls did: an OK-only message, an OK/Cancel
// question, a single labeled text field, and (for the FAQ image-insert
// dialog) more than one field at once. Only one can be open at a time,
// which matches how the native versions behaved too (they were modal).
let dialogResolve = null;
const dialogBackdrop = document.getElementById("dialog-backdrop");
const dialogTitleEl = document.getElementById("dialog-title");
const dialogMessageEl = document.getElementById("dialog-message");
const dialogFieldsEl = document.getElementById("dialog-fields");
const dialogCancelBtn = document.getElementById("dialog-cancel");
const dialogOkBtn = document.getElementById("dialog-ok");

function closeDialogWith(result) {
  dialogBackdrop.hidden = true;
  dialogFieldsEl.innerHTML = "";
  dialogOkBtn.disabled = false;
  const resolve = dialogResolve;
  dialogResolve = null;
  if (resolve) resolve(result);
}

// Low-level opener all four wrappers below funnel through.
// fields: [{ id, label, value, multiline, rows, placeholder, type, options }]
// type: "checkbox" is a tick with its label beside it; it resolves to true or false.
// type: "switch" is the same as an on/off switch, with an optional `hint` line under it.
// type: "select" renders a <select> from `options` (array of plain strings,
// or {value,label} pairs) instead of an input/textarea — added for the
// structured Failed testing / Eject from train reason (see failTesting).
// Resolves with `true` (OK, no fields), `null` (cancelled/closed), or an
// object keyed by each field's `id` (OK, with fields).
// requireText: OK stays disabled until the first field holds exactly this text
// (the AWS Partner Central switch to the live catalogue needs "LIVE").
function openDialog({ title, message, fields, okLabel, cancelLabel, danger, showCancel, requireText }) {
  return new Promise((resolve) => {
    dialogResolve = resolve;
    dialogTitleEl.textContent = title || "";
    dialogMessageEl.textContent = message || "";
    dialogMessageEl.hidden = !message;
    dialogFieldsEl.innerHTML = (fields || []).map((f, i) => f.type === "checkbox" ? `
      <label class="dialog-check"><input id="dialog-field-${i}" class="dialog-field-input" type="checkbox"><span>${escapeHTML(f.label || "")}</span></label>` : f.type === "switch" ? `
      <div class="switch-field"><div class="switch-row"><label for="dialog-field-${i}">${escapeHTML(f.label || "")}</label><input id="dialog-field-${i}" class="dialog-field-input" type="checkbox" role="switch"${f.hint ? ` aria-describedby="dialog-hint-${i}"` : ""}></div>
        ${f.hint ? `<p class="field-hint" id="dialog-hint-${i}">${escapeHTML(f.hint)}</p>` : ""}</div>` : `
      <div>
        ${f.label ? `<label class="dialog-field-label" for="dialog-field-${i}">${escapeHTML(f.label)}</label>` : ""}
        ${f.type === "select"
          ? `<select id="dialog-field-${i}" class="dialog-field-input">${(f.options || []).map((o) => {
              const value = typeof o === "string" ? o : o.value;
              const label = typeof o === "string" ? o : o.label;
              return `<option value="${escapeHTML(value)}">${escapeHTML(label)}</option>`;
            }).join("")}</select>`
          : f.multiline
          ? `<textarea id="dialog-field-${i}" class="dialog-field-input" rows="${f.rows || 4}" placeholder="${escapeHTML(f.placeholder || "")}"></textarea>`
          : `<input id="dialog-field-${i}" class="dialog-field-input" type="${f.type || "text"}" placeholder="${escapeHTML(f.placeholder || "")}">`}
      </div>`).join("");
    (fields || []).forEach((f, i) => {
      const el = document.getElementById(`dialog-field-${i}`);
      if (el.type === "checkbox") el.checked = f.value === true;
      else el.value = f.value || (f.type === "select" && f.options && f.options.length ? (typeof f.options[0] === "string" ? f.options[0] : f.options[0].value) : "");
      el.dataset.fieldId = f.id;
    });
    dialogCancelBtn.hidden = showCancel === false;
    dialogOkBtn.textContent = okLabel || "OK";
    dialogCancelBtn.textContent = cancelLabel || "Cancel";
    dialogOkBtn.classList.toggle("btn-danger", !!danger);
    dialogOkBtn.classList.toggle("btn-primary", !danger);
    const gate = requireText ? dialogFieldsEl.querySelector(".dialog-field-input") : null;
    dialogFieldList = fields || [];
    wireDialogFields();
    const syncGate = () => { dialogOkBtn.disabled = !!gate && gate.value !== requireText; };
    if (gate) gate.addEventListener("input", syncGate);
    syncGate();
    dialogBackdrop.hidden = false;
    const firstField = dialogFieldsEl.querySelector("input, textarea");
    (firstField || dialogOkBtn).focus();
  });
}

function submitDialog() {
  if (!dialogResolve || dialogOkBtn.disabled) return;
  const fieldEls = Array.from(dialogFieldsEl.querySelectorAll(".dialog-field-input"));
  if (!fieldEls.length) { closeDialogWith(true); return; }
  const result = {};
  fieldEls.forEach((el) => { result[el.dataset.fieldId] = el.type === "checkbox" ? el.checked : el.value; });
  if (!dialogFieldsOk(result)) return;
  closeDialogWith(result);
}
// Optional on a field: `problem(value, result)` says what is wrong with its answer ("" for
// nothing), and OK then keeps the dialog open and says it under the field; `fills: {id, with}`
// sets another field from this one's value; `showWhen(result)` hides one that does not apply.
let dialogFieldList = [];
const dialogValues = () => Object.fromEntries([...dialogFieldsEl.querySelectorAll(".dialog-field-input")].map((el) => [el.dataset.fieldId, el.type === "checkbox" ? el.checked : el.value]));
const dialogFieldEl = (id) => dialogFieldsEl.querySelector(`[data-field-id="${id}"]`);
function wireDialogFields() {
  const show = () => { const r = dialogValues(); for (const f of dialogFieldList) if (f.showWhen) dialogFieldEl(f.id).parentElement.hidden = !f.showWhen(r); };
  for (const f of dialogFieldList) {
    const el = dialogFieldEl(f.id);
    el.addEventListener(f.type === "select" ? "change" : "input", () => {
      if (f.fills) { dialogFieldEl(f.fills.id).value = f.fills.with[el.value] || ""; if (el.value) setDialogProblem(f.fills.id, ""); }
      setDialogProblem(f.id, "");
      show();
    });
  }
  show();
}
function setDialogProblem(id, message) {
  const el = dialogFieldEl(id), was = el.parentElement.querySelector(".dialog-field-error");
  if (was) was.remove();
  el.toggleAttribute("aria-invalid", !!message);
  if (!message) return;
  const p = document.createElement("p");
  p.className = "dialog-field-error"; p.setAttribute("role", "alert"); p.textContent = message;
  el.parentElement.append(p);
}
function dialogFieldsOk(result) {
  let first = null;
  for (const f of dialogFieldList) {
    if (!f.problem) continue;
    const message = f.problem(result[f.id], result);
    setDialogProblem(f.id, message);
    if (message && !first) first = f.id;
  }
  if (first) dialogFieldEl(first).focus();
  return !first;
}
dialogOkBtn.addEventListener("click", submitDialog);
dialogCancelBtn.addEventListener("click", () => closeDialogWith(null));
dialogBackdrop.addEventListener("click", (e) => { if (e.target === dialogBackdrop) closeDialogWith(null); });
document.getElementById("dialog-close").addEventListener("click", () => closeDialogWith(null));
document.addEventListener("keydown", (e) => {
  if (dialogBackdrop.hidden) return;
  // Only this dialog closes: the ticket or page underneath has its own Escape.
  if (e.key === "Escape") { closeDialogWith(null); e.stopImmediatePropagation(); return; }
  if (e.key === "Enter" && document.activeElement && document.activeElement.tagName !== "TEXTAREA") {
    // Held down since the press that opened this dialog: not an answer to it.
    if (e.repeat) { e.preventDefault(); return; }
    // Enter on Cancel or × is that button's own press, never OK.
    if (document.activeElement === dialogCancelBtn || document.activeElement.id === "dialog-close") return;
    e.preventDefault();
    submitDialog();
  }
});

// window.alert replacement — OK only, no cancel, nothing to type.
function showAlert(message, opts = {}) {
  return openDialog({ title: opts.title || "", message, showCancel: false, okLabel: opts.okLabel || "OK" });
}
// window.confirm replacement — resolves true (OK) or false (cancelled/closed).
function showConfirmDialog(message, opts = {}) {
  return openDialog({
    title: opts.title || "", message, showCancel: true,
    okLabel: opts.okLabel || "OK", cancelLabel: opts.cancelLabel || "Cancel", danger: opts.danger,
  }).then((v) => v === true);
}
// window.prompt replacement — resolves the typed string, or null if
// cancelled/closed, matching window.prompt's own return contract.
function showPromptDialog(message, defaultValue = "", opts = {}) {
  return openDialog({
    title: opts.title || "", message: opts.label ? "" : message,
    fields: [{ id: "value", label: opts.label || "", value: defaultValue, multiline: opts.multiline, rows: opts.rows, placeholder: opts.placeholder }],
    okLabel: opts.okLabel, cancelLabel: opts.cancelLabel,
  }).then((v) => (v ? v.value : null));
}
// For more than one field at once (the FAQ image-insert dialog's URL + alt
// text) — resolves an object keyed by each field's `id`, or null if
// cancelled/closed.
function showFieldDialog({ title, message, fields, okLabel, cancelLabel }) {
  return openDialog({ title, message, fields, okLabel, cancelLabel, showCancel: true });
}

// ── Deleting (delete-flow.js, HYNXQVbh0YKAHkSxXGfZ) ──────────────────────
const deleteFlow = createDeleteFlow({ alert: (m, opts) => showAlert(m, opts) });
const whenReleased = createReleaseGate();
// What this tab has deleted. The listener hears of it a moment after the server has answered, and
// a change to another document can arrive first: until the listener agrees, these stay off the page.
const deletedPaths = new Set();
function withoutDeleted(collectionName, rows) {
  if (!deletedPaths.size) return rows;
  const listed = new Set(rows.map((x) => `${collectionName}/${x.id}`));
  for (const p of [...deletedPaths]) if (p.startsWith(`${collectionName}/`) && !listed.has(p)) deletedPaths.delete(p);
  return rows.filter((x) => !deletedPaths.has(`${collectionName}/${x.id}`));
}
async function deleteOnServer(collectionName, id, more) {
  await runTransaction(db, async (tx) => {
    if (more) more(tx);
    tx.delete(doc(db, collectionName, id));
  });
  deletedPaths.add(`${collectionName}/${id}`);
}
// One document of a list page: ask, delete on the server, then take it off the page.
// dropFromList() knows which array and which page each collection feeds.
async function deleteDocument(collectionName, id, { name, ask, button = null, row = null, more = null, before = null, after = null, what = "" }) {
  const key = `${collectionName}/${id}`;
  if (deleteFlow.isRunning(key)) return false;
  const [message, opts] = ask || deleteQuestion(name);
  if (!(await showConfirmDialog(message, { okLabel: "Delete", danger: true, ...opts }))) return false;
  return deleteFlow.run({
    key, button, row,
    remove: async () => { if (before) await before(); await deleteOnServer(collectionName, id, more); },
    after: () => { dropFromList(collectionName); if (after) after(); },
    doneText: what ? `${what} deleted` : "Deleted", failTitle: what ? `${what} not deleted` : "Not deleted",
  });
}
function dropFromList(collectionName) {
  const keep = (rows) => rows.filter((x) => !deletedPaths.has(`${collectionName}/${x.id}`));
  if (collectionName === "projectDocs") { projectDocs = keep(projectDocs); if (docsProjectId) renderDocsPage(); renderPromotePage(); }
  else if (collectionName === "interfaces") { interfaces = keep(interfaces); render(); if (docsProjectId) renderDocsPage(); if (conceptDetailId) renderConceptDetailPage(); }
  else if (collectionName === "concepts") { concepts = keep(concepts); if (!conceptIncubatorPage.hidden) renderConceptIncubatorPage(); }
  else if (collectionName === "skills") { skills = keep(skills); if (!skillsPage.hidden) renderSkillsPage(); renderSettingsGrids(); }
  else if (collectionName === "faqCategories") { faqCategories = keep(faqCategories); if (!faqArticlesPage.hidden) renderFaqArticlesPage(); }
  else if (collectionName === "faqArticles") { faqArticles = keep(faqArticles); if (!faqArticlesPage.hidden) renderFaqArticlesPage(); if (!faqRevisionReviewPage.hidden) renderFaqRevisionReviewPage(); renderReleaseAuditPage(); }
  else if (collectionName === "docCategories") { docCategories = keep(docCategories); refreshDocumentationViews(); }
  else if (collectionName === "docArticles") { docArticles = keep(docArticles); refreshDocumentationViews(); }
}
const deleteQuestion = (name) => [`Delete "${name || "this item"}"? This can't be undone.`, { title: "Delete", okLabel: "Delete", danger: true }];

// Tickets whose delete is on its way: their cards say so, through any redraw.
const deletingTickets = new Set();
function markDeletingCards(ids) {
  for (const id of ids) document.querySelectorAll(`.card[data-id="${CSS.escape(id)}"]`).forEach((c) => {
    c.classList.add("is-deleting");
    c.setAttribute("aria-busy", "true");
    const b = c.querySelector(".delete-btn");
    if (b) b.disabled = true;
  });
}

let allItems = [];
// The live listener covers non-archived cards only (~20 of ~450). Archived
// cards are loaded on demand (ensureArchivedItems) when a page that needs
// them opens; until then the per-project counts / last activity / newest
// testVersion come from one small field-masked read (archivedStats).
let liveItems = [];
let archivedItems = [];
let archivedLoaded = false;
let archivedStats = { count: {}, lastActivity: {}, newestVersion: "" };
function rebuildAllItems() {
  const liveIds = new Set(liveItems.map((i) => i.id));
  allItems = liveItems.concat(archivedItems.filter((i) => !liveIds.has(i.id)));
  items = liveItems.filter((i) => i.status !== "archived");
}
let items = [];
// The Dashboard page (dashboard-page.js), once mounted. Declared up here because
// renderNow() and recomputeAccess() redraw it and may run before its section below.
let dashboardUi = null;
// Projects whose next header CTA should be outlined on the next render
// (flashPendingNextActions). Declared up here for the same reason.
const pendingNextActionFlash = {};
let dashboardUiLoading = null;
// The Scheduled panel (schedule-panel.js) and the recurring tasks it lists
// (scheduleSeries). Declared up here because renderNow() draws from both.
let schedulePanel = null;
let scheduleSeries = [];
let routineStartsStatus = null; // systemStatus/routineStarts: Routines whose sessions do not start, for Needs attention
let questionsReviewMarker = null; // consoleConfig/siteQuestionsReview: noOwner, for Needs attention
let projects = [];
let projectsLoaded = false;
// releaseGroups/{id} (release-groups.js): projects that ship in one
// deployable share one train. Empty until the listener answers, and for a
// viewer the read is refused to — then every project is its own train.
let releaseGroupsList = [];
let latestArtifactVersions = new Map(); // projectId -> newest artifactVersions doc
let interfaces = [];
let programs = [];
let releases = [];
// Staff Kanban page (see openStaffKanbanPage): declared up here because
// closeAllSubPages reaches it from early in the file.
const staffKanbanPage = document.getElementById("staff-kanban-page");
let staffKanban = null;
let staffKanbanLoading = null;
let projectDocs = [];
let skills = [];
let concepts = [];
// Every critique of every concept (small: a handful per concept); the detail
// page filters by conceptId, and every role ever used is offered as a suggestion.
let conceptCritiques = [];
// The concept whose detail page is currently open, or null when the list
// (or neither) is showing — same role docsProjectId plays for the Docs
// page, so a listener update knows whether to re-render the detail view.
let conceptDetailId = null;
let editingProjectId = null;

// ── Backlog selection state (per project) — lets "Notify Claude" be
// pointed at just a hand-picked subset of a project's Backlog column
// instead of always sweeping everything in it. Purely a viewer-local,
// in-memory selection (not persisted anywhere) — it only matters for the
// next click of that project's own Notify Claude button, and clears once
// that click is sent. Keyed by projectId (using GENERAL_PROJECT_ID for
// items with no projectId, same fallback used everywhere else).
const selectedNotifyIds = {};
function getSelectedSet(pid) {
  if (!selectedNotifyIds[pid]) selectedNotifyIds[pid] = new Set();
  return selectedNotifyIds[pid];
}

// ── Same idea, separate namespace, for the Ready for Testing column's own
// selection — which items a "Approved for Deployment" click should act on. Kept
// distinct from selectedNotifyIds/getSelectedSet above rather than reusing
// it: the two columns' selections are unrelated (a card can't be in both at
// once anyway, but conflating the storage would make that an assumption
// instead of a guarantee) and each clears independently once its own CTA
// fires. ─────────────────────────────────────────────────────────────────
const selectedDeployToFeatureIds = {};
function getDeploySelectedSet(pid) {
  if (!selectedDeployToFeatureIds[pid]) selectedDeployToFeatureIds[pid] = new Set();
  return selectedDeployToFeatureIds[pid];
}

// ── And a third, for the Merged to Main (Live) column — which cards the
// project's "Archive selected" CTA archives. Ticked individually or via the
// column's select-all; cleared once the archive is written. ─────────────
const selectedArchiveIds = {};
function getArchiveSelectedSet(pid) {
  if (!selectedArchiveIds[pid]) selectedArchiveIds[pid] = new Set();
  return selectedArchiveIds[pid];
}

// ── Optimistic "just clicked Notify Claude" state (per project) — the real
// spinning state lives in projects/{id}.notifyRoutine, but that's written by
// notifyOnProjectReadyForReview (see ../functions/index.js) reacting to
// notifyRequestedAt, which can lag the actual click by a second or more.
// Without this, the button looks like a dead click for that whole gap.
// Purely client-local; cleared the instant the real notifyRoutine doc takes
// over (see notifyClaudeButtonHTML), or after NOTIFY_OPTIMISTIC_STALE_MS if
// it never does (e.g. the Cloud Function's Routine secrets aren't set) —
// same "never wedge the button spinning forever" guarantee the real
// in-progress state already has.
const notifyOptimisticClicks = {};
const NOTIFY_OPTIMISTIC_STALE_MS = 45 * 1000;

// Same optimistic-click bridge as above, for the "Deploy to Main" button —
// the real spinning state lives in projects/{id}.deployRoutine, written by
// notifyOnProjectReadyToDeploy reacting to deployNotifyRequestedAt.
const deployOptimisticClicks = {};
const DEPLOY_OPTIMISTIC_STALE_MS = 45 * 1000;

// Same optimistic-click bridge as above, for the Backlog column's own
// "Groom Backlog" CTA — the real spinning state lives in
// projects/{id}.groomRoutine, written by notifyOnProjectReadyForGrooming
// reacting to groomRequestedAt.
const groomOptimisticClicks = {};
const GROOM_OPTIMISTIC_STALE_MS = 45 * 1000;

// Same optimistic-click bridge again, for the Ready for Testing column's
// "Review Batch" CTA — the real spinning state lives in
// projects/{id}.reviewRoutine, written by notifyOnProjectReviewBatch
// reacting to reviewRequestedAt.
const reviewOptimisticClicks = {};
const REVIEW_OPTIMISTIC_STALE_MS = 45 * 1000;
const e2eOptimisticClicks = {};
const E2E_ROUTINE_STALE_MS = 60 * 60 * 1000;

// ── Docs page state (per-project requirements + interfaces with other
// projects) — an interface is a maintained contract doc shared between
// exactly two projects, stored once in "interfaces" and shown identically
// from either side. ──────────────────────────────────────────────────────
let docsProjectId = null;
let editingInterfaceId = null; // null while adding, an id while editing
let editingDocId = null; // null while adding, an id while editing (Additional documents)

// ── Archive page state ─────────────────────────────────────────────────
let archiveProjectId = null;
// The Testing loops page's project (null when closed; TESTING_LOOPS_ALL for
// every project) and view ("loops" or "retested") — see openTestingLoopsPage.
let testingLoopsProjectId = null;
let testingLoopsView = "loops";
// The Flow page's project: null when closed, TESTING_LOOPS_ALL for every project.
let flowProjectId = null;
// The Builds by model page's project (null when closed) — see openBuildsByModelPage.
let buildsByModelProjectId = null;
let archiveSort = { field: "date", dir: "desc" };
let archiveFilters = { type: "", category: "", search: "" };

function colListId(pid, colKey) { return `col-${pid}-${colKey}`; }

// ── PER-PROJECT COLLAPSE STATE (a real browser, not a reload-on-publish
// Artifact, so this is plain localStorage — a per-viewer display
// preference, not something to write back to Firestore for everyone). ──
const COLLAPSE_KEY = "bt-collapsed-projects";
function loadCollapsedMap() {
  try { return JSON.parse(localStorage.getItem(COLLAPSE_KEY) || "{}"); } catch (err) { return {}; }
}
function isProjectCollapsed(pid) { return !!loadCollapsedMap()[pid]; }
function toggleProjectCollapsed(pid) {
  const m = loadCollapsedMap();
  m[pid] = !m[pid];
  try { localStorage.setItem(COLLAPSE_KEY, JSON.stringify(m)); } catch (err) {}
  render();
}

// Starred projects — pinned to the top of the dashboard. Per-viewer, kept in
// this browser's localStorage like the collapse state above (a star is "my
// dashboard", so one person's pin never reorders anyone else's board and
// nothing needs writing to Firestore).
const STAR_KEY = "bt-starred-projects";
function loadStarredMap() {
  try { return JSON.parse(localStorage.getItem(STAR_KEY) || "{}") || {}; } catch (err) { return {}; }
}
function isProjectStarred(pid) { return !!loadStarredMap()[pid]; }
function toggleProjectStarred(pid) {
  const m = loadStarredMap();
  if (m[pid]) delete m[pid]; else m[pid] = true;
  try { localStorage.setItem(STAR_KEY, JSON.stringify(m)); } catch (err) {}
  render();
}

// Per-column collapse (eQOIaEcF4xMSVmZt1rnA) — mobile-only, see
// projectSectionHTML's own comment. Deliberately in-memory only, not
// localStorage: this is a "get it out of my way while I scroll" toggle for
// the session at hand, not a durable per-viewer preference worth persisting
// (same reasoning FAQ Management's own faFolderState already uses).
const collapsedColumns = new Set();
function columnCollapseKey(pid, colKey) { return pid + ":" + colKey; }
function isColumnCollapsed(pid, colKey) { return collapsedColumns.has(columnCollapseKey(pid, colKey)); }
function toggleColumnCollapsed(pid, colKey) {
  const key = columnCollapseKey(pid, colKey);
  if (collapsedColumns.has(key)) collapsedColumns.delete(key); else collapsedColumns.add(key);
  render();
}

// ── Per-project "⋮" options menu — plain show/hide, one open at a time.
// Rebuilt on every render() along with everything else in #projects-root,
// so there's no stale-DOM-node bookkeeping to worry about; it just starts
// closed again after any state change, which is the safe default anyway.
function closeAllOptionMenus() {
  document.querySelectorAll(".project-options-menu, .faq-article-options-menu, .ticket-options-menu").forEach((m) => { m.hidden = true; });
}
function toggleOptionMenu(btn) {
  const menu = btn.nextElementSibling;
  const wasHidden = menu.hidden;
  closeAllOptionMenus();
  menu.hidden = !wasHidden;
}
document.addEventListener("click", (e) => {
  if (!e.target.closest(".project-options, .faq-article-options, .ticket-options")) closeAllOptionMenus();
});

// ── The Scheduled panel (36KDXzYu1f8PehhD51rM, schedule-panel.js) ─────────
// It lies over the board, so opening it from anywhere else goes there first.
function openScheduledPanel(pid, ticketId = "") {
  if (!sectionAllowed("agent-board")) { returnToBoard(); return; }
  if (anySubPageOpen()) closeAllSubPages();
  setRouteHash(scheduledHash(pid, ticketId));
  updateTopbarTitle();
  schedulePanel.open(pid, ticketId);
}
schedulePanel = createSchedulePanel({
  items: () => items.map((i) => (i.projectId ? i : { ...i, projectId: GENERAL_PROJECT_ID })),
  series: () => scheduleSeries, projects: () => getRenderedProjects(), projectsLoaded: () => projectsLoaded,
  me: myEmail, isAdmin: () => currentConsoleRole() === "admin", canEdit: () => currentConsoleRole() !== "viewer" && canEditSection("agent-board"),
  fireBlock: (item) => ownerFireBlock(item, viewerFireState()),
  flagLine: (item) => {
    const st = cardState(item, projects.find((p) => p.id === item.projectId), Date.now(), { itemsById: Object.fromEntries(allItems.map((i) => [i.id, i])), dependencies: awayDependencies() });
    return { line: st.line, canAnswer: st.action === "answer" };
  },
  columnLabel: (item) => (COLUMNS.find((c) => c.key === (item.status || "backlog")) || { label: "Archived" }).label,
  schedulable: (pid) => items.filter((i) => (i.projectId || GENERAL_PROJECT_ID) === pid && i.status === "backlog" && !i.patchReady && !scheduleWaiting(i)
    && !ticketsStillBuilding(projects.find((p) => p.id === pid)).includes(i.id) && scheduleOwnerOk(i, myEmail())),
  saveTicket: (id, patch) => updateDoc(doc(db, "backlogItems", id), { ...patch, updatedAt: serverTimestamp() }),
  saveSeries: (id, patch) => updateDoc(doc(db, "scheduleSeries", id), patch),
  serverTime: () => serverTimestamp(),
  openTicket: async (id) => {
    if (!allItems.some((i) => i.id === id)) await ensureArchivedItems().catch(() => {});
    if (!allItems.some((i) => i.id === id)) { await showAlert("This ticket is not on your board, or was deleted."); return; }
    openEditItemModal(id);
  },
  answerTicket: (id) => openResolveModal(id, { answer: true }),
  dialog: showFieldDialog, alert: (m) => showAlert(m), confirm: showConfirmDialog,
  toggleMenu: toggleOptionMenu, closeMenus: closeAllOptionMenus,
  onClose: () => { if (scheduledRoute(window.location.hash)) setRouteHash("#board", { replace: true }); updateTopbarTitle(); },
});

// ── Left nav drawer (hamburger) — the header's own "FAQ Center" links moved
// in here, leaving only "+ New project" in the topbar. "Archived projects"
// lives inside the Settings page now, not as its own drawer entry (see
// "fa-open-archived-projects-btn" below), so the two FAQ admin pages never
// list anything beyond their own subject and the drawer always shows the
// same fixed three destinations. Kept in the DOM at all times (never
// [hidden]) so the CSS transform transition on .nav-drawer actually
// animates open/closed. ──────────────────────────────────────────────────
let navShell = null;
const navDrawer = document.getElementById("nav-drawer");
const navDrawerBackdrop = document.getElementById("nav-drawer-backdrop");
// At >=1024px the sidebar is persistent: the hamburger only re-expands it
// (nav-shell.js), so it must not also leave the slide-over "open" state on.
const navPersistentMq = window.matchMedia("(min-width: 1024px)");
function openNavDrawer() { if (navPersistentMq.matches) return; navDrawer.classList.add("open"); navDrawerBackdrop.classList.add("open"); }
function closeNavDrawer() { navDrawer.classList.remove("open"); navDrawerBackdrop.classList.remove("open"); }
document.getElementById("nav-open-btn").addEventListener("click", openNavDrawer);
document.getElementById("nav-close-btn").addEventListener("click", closeNavDrawer);
navDrawerBackdrop.addEventListener("click", closeNavDrawer);
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && navDrawer.classList.contains("open")) closeNavDrawer();
});

// "PH Console" — the nav drawer's own way back to the board, replacing the
// "← Back to board" button every sub-page used to carry individually. The
// drawer stays visible on every sub-page (it's part of the fixed topbar,
// not projects-root), so a single "you are here" home link in the drawer
// covers all of them; each close*Page() below is safe to call even when
// that particular page isn't the one currently open (it just re-hides an
// already-hidden section and re-shows projects-root, a no-op either way).
//
// closeAllSubPages() is also called at the top of every openXPage()
// below, for the same reason: the nav drawer's "Settings"/"FAQ
// Management" items are reachable from any sub-page, so without this,
// opening one while another was already open left both showing at once
// instead of replacing it — most visibly when jumping straight from
// "Settings" to "FAQ Management" (or back), which rendered both blocks
// stacked on screen simultaneously.
function closeAllSubPages() {
  if (schedulePanel) schedulePanel.close({ silent: true });
  const deniedPage = document.getElementById("access-denied-page");
  if (deniedPage) deniedPage.hidden = true;
  closeArchivePage();
  closeTestingLoopsPage();
  closeFlowPage();
  closeBuildsByModelPage();
  closeArchivedProjectsPage();
  closeDocsPage();
  closeFaqSettingsPage();
  closeRolePage();
  closePromotePage();
  closeSupportPage();
  closeQuestionBankPage();
  closeDocumentationPage();
  closeDocReaderPage();
  closeDocApprovalPage();
  closeFaqArticlesPage();
  closeFaqArticleEditorPage();
  closeFaqRevisionReviewPage();
  closeSkillsPage();
  closeReleasesPage();
  closeReleaseAuditPage();
  closeConceptIncubatorPage();
  closeConceptDetailPage();
  closeStaffKanbanPage();
  closeDashboardPage();
  // Every routed page (FAQ Management, Settings, the article editor — see
  // "URL routing" below) opens by calling this first, so clearing the hash
  // here is the one
  // choke point that keeps it in sync with whatever's actually on screen:
  // a plain "go back to the board" (nav-ph-console-btn/topbar-logo-btn) or
  // a jump into a non-routed sub-page (Docs, Archive, …) both leave the URL
  // matching what a refresh would actually show. replaceState, not
  // pushState — this is a "make the URL correct" cleanup, not a user-visible
  // navigation of its own, so it shouldn't add a history entry.
  setRouteHash("", { replace: true });
  updateTopbarTitle();
}
function returnToBoard() {
  closeAllSubPages();
  if (!sectionAllowed("agent-board")) {
    const next = firstAllowedSection(accessLevels);
    if (next && SECTION_HASH[next]) { window.location.hash = SECTION_HASH[next]; return; }
    showAccessDenied("agent-board");
    return;
  }
  // "#board" is the Agent Board's own address: with no hash the console opens
  // on the Dashboard, so a reload here must not lose the board.
  setRouteHash("#board", { replace: true });
  updateTopbarTitle();
}
document.getElementById("nav-ph-console-btn").addEventListener("click", () => { closeNavDrawer(); returnToBoard(); });
// The logo in the top-left corner is clickable from anywhere in the app,
// same destination as the drawer's own "Agent console" home link above.
document.getElementById("topbar-logo-btn").addEventListener("click", () => { closeNavDrawer(); returnToBoard(); });
// The footer logo is the same home link, repeated at the bottom of every page.
document.getElementById("footer-logo-btn").addEventListener("click", () => { closeNavDrawer(); returnToBoard(); });

// ── "Rebuilding test link…" (lmdwsP5ElY5Oh12N9Fex) ──────────────────────────
// A card whose test link opens a checked-in build (today the DSP prototype)
// is pinned to the ticket's own commit, which still holds the PREVIOUS bundle
// until the build workflow rebuilds it. run-backlog-automation.js reads the
// bundle's build-info.json and writes previewState ("rebuilding" | "ready" |
// "stale" | null) on the card; this is how the board shows it. null = the link
// does not open a generated build and the row behaves as it always has.
// Keep in step with PREVIEW_REBUILD_STALE_MS in run-backlog-automation.js: a
// "rebuilding" card older than this reads as "stale" HERE too, so a stopped
// automation can never hide a link for good.
const PREVIEW_REBUILD_STALE_MS = 20 * 60 * 1000;
const PREVIEW_ACTIONS_URL = "https://github.com/offline2online/rob_ph_demos/actions/workflows/";
const PREVIEW_FAIL_HOLD_TITLE = "Available once the test link includes this ticket (usually 1-2 minutes)";

function previewBuildStatus(item, nowMs = Date.now()) {
  const state = item && item.previewState;
  if (state !== "rebuilding" && state !== "stale" && state !== "ready") return null;
  const workflow = /^[\w.-]+\.ya?ml$/.test(item.previewBuildWorkflow || "") ? item.previewBuildWorkflow : "";
  const base = { workflowUrl: workflow ? PREVIEW_ACTIONS_URL + workflow : "" };
  if (state === "ready") {
    return { ...base, state, builtFrom: String(item.previewBuiltFrom || "").slice(0, 7), updatedMs: anyMillis(item.previewUpdatedAt) || anyMillis(item.previewStateAt) };
  }
  const since = anyMillis(item.previewStateAt);
  const stale = state === "stale" || !since || nowMs - since > PREVIEW_REBUILD_STALE_MS;
  return { ...base, state: stale ? "stale" : "rebuilding", builtFrom: "", updatedMs: 0 };
}

// The "Test this →" row, or the state line that replaces / accompanies it.
function testLinkRowHTML(item, nowMs = Date.now()) {
  if (!item.previewUrl) return "";
  const status = previewBuildStatus(item, nowMs);
  const editBtn = `<button type="button" class="icon-btn test-link-edit-btn" data-id="${item.id}" title="Change test link">&#9998;</button>`;
  const link = `<a href="${escapeHTML(safeHttpUrl(item.previewUrl))}" target="_blank" rel="noopener" class="test-link-btn">Test this &rarr;</a>`;
  if (!status) return `<div class="test-link-row">${link}${editBtn}</div>`;
  if (status.state === "rebuilding") {
    return `<div class="test-link-row">
        <div class="preview-state preview-state-rebuilding" role="status"><span class="material-symbols-outlined preview-state-spin" aria-hidden="true">progress_activity</span> Rebuilding test link&hellip; <span class="preview-state-sub">usually 1-2 minutes</span></div>
        ${editBtn}
      </div>`;
  }
  const actions = status.workflowUrl
    ? ` Check <a href="${escapeHTML(status.workflowUrl)}" target="_blank" rel="noopener">the rebuild &#8599;</a>`
    : "";
  const line = status.state === "stale"
    ? `<div class="preview-state preview-state-stale" role="status"><span class="material-symbols-outlined" aria-hidden="true">warning</span> <span>Still rebuilding after ${PREVIEW_REBUILD_STALE_MS / 60000} minutes. This link may show the previous build.${actions}</span></div>`
    : `<div class="preview-state preview-state-ready" role="status"><span class="material-symbols-outlined" aria-hidden="true">check_circle</span> <span>Includes this ticket${status.builtFrom ? ` &middot; built from ${escapeHTML(status.builtFrom)}` : ""}${status.updatedMs ? ` &middot; updated ${describeAgo(status.updatedMs, nowMs)}` : ""}</span></div>`;
  return `<div class="test-link-row">${link}${editBtn}</div>${line}`;
}

// Failed testing is held while the link can't show the change yet — the
// tester would be failing the previous bundle (each round costs a revert,
// re-patch and rebuild). Stale re-enables it, with a warning in its dialog.
function failTestingButtonHTML(item, nowMs = Date.now()) {
  const status = previewBuildStatus(item, nowMs);
  const hold = status && status.state === "rebuilding";
  return `<button type="button" class="approve-btn fail-testing-btn" data-id="${item.id}"${hold ? ` disabled title="${escapeHTML(PREVIEW_FAIL_HOLD_TITLE)}"` : ""}>Failed testing</button>`;
}
function failTestingStaleWarning(item, nowMs = Date.now()) {
  const status = previewBuildStatus(item, nowMs);
  return status && status.state === "stale" ? "The test link may still show the previous build, so check that before failing this." : "";
}

// The Merged to Main (Live) card's deploy badge. A card with `deployRuns`
// follows every deploy its merge started (run-backlog-automation.js's
// finishTrain), not just the console's own: amber "Deploying… (1 of 2 done)",
// green "Live", red "Deploy failed: <workflow> ↗", or a neutral "Merged · no
// deploy tracked" when the merge needed none. A card shipped before
// deployRuns existed keeps the single-run badge it always had.
function deployBadgeHTML(item) {
  if (item.status !== "published-live" || !(item.deployRunUrl || item.mergeCommit || Array.isArray(item.deployRuns))) return "";
  const commit = item.mergeCommit ? '<span class="deploy-badge-commit" title="Merge commit">' + escapeHTML(String(item.mergeCommit).slice(0, 7)) + '</span>' : "";
  if (!Array.isArray(item.deployRuns)) {
    return '<div class="deploy-badge deploy-badge-' + escapeHTML(item.deployConclusion || "unknown") + '">' + commit +
      (item.deployRunUrl
        ? '<a href="' + escapeHTML(safeHttpUrl(item.deployRunUrl)) + '" target="_blank" rel="noopener">' +
          (item.deployConclusion === "success" ? "Deploy succeeded"
            : item.deployConclusion === "pending" || !item.deployConclusion ? "Deploy running&hellip;"
            : "Deploy " + escapeHTML(item.deployConclusion)) + '</a>'
        : '<span>Deploy status unknown</span>') +
      '</div>';
  }
  const runs = item.deployRuns;
  const isFailed = (r) => r.conclusion !== "pending" && r.conclusion !== "success";
  const stateText = (r) => r.conclusion === "success" ? "succeeded" : r.conclusion === "pending" ? "running" : r.conclusion === "not-dispatched" ? "was never dispatched" : "failed (" + r.conclusion + ")";
  const tip = escapeHTML(runs.length ? runs.map((r) => r.workflow + " " + stateText(r)).join("\n") : "This merge changed nothing a deploy follows");
  const failed = runs.find(isFailed);
  const done = runs.filter((r) => r.conclusion === "success").length;
  let cls, label;
  if (!runs.length) { cls = "none"; label = "Merged &middot; no deploy tracked"; }
  else if (runs.some((r) => r.conclusion === "pending")) { cls = "pending"; label = "Deploying&hellip; (" + done + " of " + runs.length + " done)"; }
  else if (failed) {
    cls = "failure";
    const href = failed.runUrl || "https://github.com/offline2online/rob_ph_demos/actions/workflows/" + encodeURIComponent(failed.workflow);
    label = '<a href="' + escapeHTML(safeHttpUrl(href)) + '" target="_blank" rel="noopener">Deploy failed: ' + escapeHTML(failed.workflow) + ' &#8599;</a>';
  } else { cls = "success"; label = "Live"; }
  return '<div class="deploy-badge deploy-badge-' + cls + '" title="' + tip + '">' + commit + '<span>' + label + '</span></div>';
}

// ── Agent tickets: owner-only firing (xFzQgynkoMdV33iWJFZq) ────────────────
// A ticket with ownerEmail is an agent ticket: Ready for Dev, Deploy to Main
// and Groom Backlog fire it only through its owner's personal Routine
// binding, on the owner's own click (functions/owner-firing.js enforces it;
// owner-fire.js decides what this viewer's buttons offer). Whether the viewer
// has a binding comes from /mcp/me/routine-binding, asked once, and only when
// the board actually shows an agent ticket.
let myRoutineBinding = null; // null until known, then true / false
let myRoutineBindingLoading = false;
let routineSetupInfo = null; // the last /mcp/me/routine-binding answer
function viewerFireState() {
  if (myRoutineBinding === null && !myRoutineBindingLoading) loadMyRoutineBindingState();
  return { email: (auth.currentUser && auth.currentUser.email) || "", hasBinding: myRoutineBinding };
}
async function loadMyRoutineBindingState() {
  myRoutineBindingLoading = true;
  try {
    const resp = await fetch("/mcp/me/routine-binding", { method: "GET", headers: await consoleApiHeaders() });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok) throw new Error(data.error || `HTTP ${resp.status}`);
    routineSetupInfo = data;
    myRoutineBinding = data.hasRoutineBinding === true;
  } catch (err) {
    console.warn("backlog-tracker: couldn't check your personal Claude Routine", err);
    myRoutineBinding = false;
  } finally {
    myRoutineBindingLoading = false;
  }
  render();
}
// The info icon beside a disabled control: says why, and links to the setup page.
function ownerFireInfoHTML(block) {
  return `<a class="owner-fire-info" href="${ROUTINE_SETUP_HASH}" title="${escapeHTML(block.message)}" aria-label="${escapeHTML(block.message)}"><span class="material-symbols-outlined" aria-hidden="true">info</span></a>`;
}

// The card's one status line (card-state.js): what it waits for, on whom and
// for how long. Shared with the MCP server, so the board and an agent say the
// same thing.
const CARD_STATE_ICONS = {
  "nobody": "radio_button_unchecked", "tester": "fact_check", "approver": "how_to_reg", "decision": "pan_tool",
  "automation": "autorenew", "another ticket": "link", "another project": "schedule",
};
function cardStateContext(projectId) {
  const itemsById = Object.fromEntries(allItems.map((i) => [i.id, i]));
  const release = new Set(trainProjectIdsFor(projectId));
  return { itemsById, dependencies: awayDependencies(), projectItems: items.filter((i) => (i.projectId || GENERAL_PROJECT_ID) === projectId), trainItems: trainItemsForProject(projectId), releaseItems: items.filter((i) => release.has(i.projectId || GENERAL_PROJECT_ID)) };
}
function cardStateFor(item, now = Date.now()) {
  const pid = item.projectId || GENERAL_PROJECT_ID;
  const project = projects.find((p) => p.id === pid) || { id: pid };
  return cardState(item, project, now, cardStateContext(pid));
}
function cardStateLineHTML(st) {
  const slug = String(st.waitingOn).replace(/\s+/g, "-");
  return `<p class="card-state-line card-state-${escapeHTML(slug)}${st.warn ? " card-state-warn" : ""}" data-state="${escapeHTML(st.state)}" data-waiting-on="${escapeHTML(st.waitingOn)}" title="${escapeHTML(`Waiting on: ${st.waitingOn}`)}"><span class="material-symbols-outlined" aria-hidden="true">${CARD_STATE_ICONS[st.waitingOn] || "info"}</span><span class="card-state-text">${escapeHTML(st.line)}</span></p>`;
}
// A Claude usage limit has stopped this ticket (usageLimitTag, card-state.js):
// the big tag at the top of the card. Nothing to click; it restarts by itself.
function usageLimitTagHTML(tag, { count = 0 } = {}) {
  if (!tag) return "";
  const tickets = count ? `<span class="usage-limit-count">${count} ticket${count === 1 ? "" : "s"} waiting</span>` : "";
  return `<div class="usage-limit-tag${count ? " usage-limit-tag-project" : ""}" role="status"><span class="material-symbols-outlined" aria-hidden="true">hourglass_top</span><span class="usage-limit-text"><strong>${escapeHTML(tag.title)}</strong><span>${escapeHTML(tag.detail)}</span>${tickets}</span></div>`;
}
// Once in the project header: the soonest restart of the tickets it holds.
function usageLimitHeaderHTML(projectItems) {
  const tags = projectItems.map((i) => (isBlockedItem(i) ? null : usageLimitTag(i))).filter(Boolean);
  if (!tags.length) return "";
  const waiting = tags.filter((t) => t.title === "Usage limit reached");
  const known = waiting.filter((t) => t.resetsAt).sort((a, b) => a.resetsAt - b.resetsAt)[0];
  return usageLimitTagHTML(known || waiting[0] || tags[0], { count: tags.length });
}
// Time in column, beside the type badge: quiet, warning-coloured past the
// column's threshold (AGE_THRESHOLDS in card-state.js).
function cardAgeHTML(item, st, now = Date.now()) {
  const entered = statusEnteredMs(item);
  if (!entered || item.status === "archived") return "";
  const label = ageLabel(now - entered);
  return `<span class="card-age${st.warn ? " card-age-warn" : ""}" title="${escapeHTML(`In this column since ${new Date(entered).toLocaleString()}`)}">${escapeHTML(label)}</span>`;
}

// Sent to Claude and not packaged yet (see cardHTML, "A Backlog card locks while a fix is in flight").
function isSentToClaudeItem(item) {
  const routineForCard = projects.find((p) => p.id === (item && item.projectId || GENERAL_PROJECT_ID));
  const cardRoutine = routineForCard && routineForCard.notifyRoutine;
  const cardRoutineFiredMs = cardRoutine ? tsMillis(cardRoutine.firedAt) : 0;
  // A card whose own session is still sending heartbeats stays locked past
  // the stall window: it is building, not crashed.
  const cardRoutineStale = cardRoutine?.status === "in-progress" && cardRoutineFiredMs && (Date.now() - cardRoutineFiredMs) > NOTIFY_ROUTINE_STALE_MS && !buildBeating(item);
  return !!item && (item.status || "backlog") === "backlog" && !item.patchReady
    && !projectInDeployPhase(routineForCard)
    && cardRoutine?.status === "in-progress" && !cardRoutineStale
    && (cardRoutine.sentItemIds || []).includes(item.id)
    // Per-item: this card's own session has reported, whatever the others do.
    && !(cardRoutine.mode === "per-item" && perItemBuildFinished(item, cardRoutine));
}
// A build is under way: sent, packaged and about to land, or its session is still reporting in.
const isBeingBuilt = (item) => !!item && (item.status || "backlog") === "backlog" && (!!item.patchReady || isSentToClaudeItem(item)
  || (buildBeating(item) && !(["done", "error"].includes(item.buildSession.status) && anyMillis(item.buildSession.finishedAt) >= anyMillis(item.buildSession.heartbeatAt))));

function cardHTML(item) {
  const idx = COL_KEYS.indexOf(item.status);
  const cardSt = cardStateFor(item);
  // Moving back is a designed, documented flow from ready-to-publish (send
  // back for more work — the first half of pulling a ticket off the train;
  // Failed testing there is the second) but NOT from ready-for-testing
  // straight to Backlog: a Ready for Testing card always has real, live
  // commits on its project's integration branch that this move does nothing
  // to take off it — patchReady stays false, so
  // backlog-automation.yml never looks at the item again, and nothing on
  // the resulting Backlog card hints it already has a PR. Re-investigating
  // it from Backlog then either silently duplicates that PR's work or, if
  // findExistingPrForItem finds the still-open original, gets skipped with
  // no path forward either — the exact "tickets taken from Backlog go back
  // to Backlog" report this was fixed for (2026-09-13). Excluding
  // "ready-for-testing" from canLeft removes the only code path capable of
  // producing that transition at all (no automation step ever moves a card
  // backward on its own — see run-backlog-automation.js).
  const canLeft = idx > 0 && item.status !== "ready-for-testing";
  const isTesting = item.status === "ready-for-testing";
  const isLiveBranch = item.status === "ready-to-publish";
  const isBacklog = item.status === "backlog";
  const pid = item.projectId || GENERAL_PROJECT_ID;
  // A Backlog card the Routine has already packaged a fix for (patchFiles +
  // patchReady written, see ROUTINE_INSTRUCTIONS.md) but that
  // backlog-automation.yml hasn't picked up yet (it polls patchReady every
  // ~2 minutes) sits in this column for a short window with real,
  // in-flight work behind it. Editing, moving, or deleting it in that
  // window would silently orphan whatever the Routine just wrote — so it
  // locks: no checkbox, no edit/comment/move/delete, just a passive hint,
  // the same "show a status line instead of a live control" treatment
  // already used for a Live-on-Feature-Branch card's own merge-pending-hint
  // below. It naturally unlocks itself the moment the automation flips
  // status to ready-for-testing, since isBacklog goes false then too.
  const isInDevelopment = isBacklog && !!item.patchReady;
  // A Backlog card the project's own "Notify Claude" button has already
  // sent off (its id is in that project's notifyRoutine.sentItemIds while
  // notifyRoutine.status is still "in-progress") but that the Routine
  // hasn't packaged a fix for yet (isInDevelopment above, which needs
  // patchReady, is still false) — the reported bug: a ticket "selected to
  // go to development" stayed fully editable/movable/deletable for the
  // entire time Claude was actually investigating it, which is exactly the
  // window a person is most likely to accidentally step on it. Same stale
  // check as notifyClaudeButtonHTML's own isStale, so this unlocks on its
  // own if a fired session never reports back, rather than staying locked
  // forever on a crashed run.
  const isSentToClaude = isSentToClaudeItem(item);
  // Mirrors isInDevelopment above but for the opposite end of the pipeline:
  // once the Routine has confirmed a ready-to-publish item's PR is green
  // and mergeable and written mergeReady (see ROUTINE_INSTRUCTIONS.md's
  // "Notify Claude — Deploy" flow), backlog-automation.yml will merge it on
  // its own next poll — editing or moving it in that window is exactly as
  // unsafe as touching an isInDevelopment card, so it gets the same lock
  // treatment. It naturally unlocks the instant status moves off
  // ready-to-publish, since isLiveBranch goes false then too.
  const isDeploying = isLiveBranch && !!item.mergeReady;
  // A Deployed/Main Branch (Live) card's own Revert action (hfEmgPWmgrv5pxxcv8vE)
  // writes revertReady; the automation then opens a revert PR and moves the
  // card BACK to Ready for Testing (see run-backlog-automation.js's
  // processRevertPr) — same "real, in-flight work behind this card" window
  // as isInDevelopment/isDeploying, so it gets the identical lock treatment
  // rather than staying editable while a revert branch is being pushed.
  const isReverting = item.status === "published-live" && !!item.revertReady;
  const isLocked = isInDevelopment || isDeploying || isSentToClaude || isReverting;
  // A genuine no-deploy card (isNoDeployCard: flagged noDeploymentRequired
  // AND nothing on a train) has no PR for Deploy to Main to merge, so it
  // gets the one-click completion (approveBtn below) at either stage,
  // rather than a hint pointing at a button that can never finish it.
  // Without this, such a card sitting in Approved for Deployment had no
  // path forward except being moved back a column first. The automation's
  // no-diff path used to create this shape for a card whose content a
  // sibling's commit had delivered — it now stamps that card with the
  // carrying commit instead (carriedByCommit), so here it is a train card.
  const noDeploy = isNoDeployCard(item);
  const noDeployPending = noDeploy && (isTesting || isLiveBranch);
  const deleting = deletingTickets.has(item.id);

  // Backlog cards select for "Ready for Dev"; Ready for Testing cards
  // (except noDeploymentRequired ones, which skip the feature-branch step
  // entirely) select for "Approved for Deployment" — two different pools, two
  // different checkbox classes/selection sets (see getSelectedSet vs.
  // getDeploySelectedSet). No other column gets a checkbox — nothing else
  // in the pipeline acts on a hand-picked subset.
  // An agent ticket this viewer may not start (someone else's, or theirs with
  // no personal Routine yet) gets a disabled box and an info link to setup.
  const ownerBlock = isBacklog && ticketOwner(item) ? ownerFireBlock(item, viewerFireState()) : null;
  const selectCb = (isBacklog && !isInDevelopment && !isSentToClaude && ownerBlock)
    ? `<input type="checkbox" class="card-select-cb" data-id="${item.id}" data-project-id="${escapeHTML(pid)}" disabled aria-disabled="true" title="${escapeHTML(ownerBlock.message)}">${ownerFireInfoHTML(ownerBlock)}`
    : (isBacklog && !isInDevelopment && !isSentToClaude)
    ? `<input type="checkbox" class="card-select-cb" data-id="${item.id}" data-project-id="${escapeHTML(pid)}" title="Select for Ready for Dev" ${getSelectedSet(pid).has(item.id) ? "checked" : ""}>`
    : (isTesting && !noDeploy && canApproveCard(item)
        ? `<input type="checkbox" class="card-deploy-select-cb" data-id="${item.id}" data-project-id="${escapeHTML(pid)}" title="Select for Approved for Deployment" ${getDeploySelectedSet(pid).has(item.id) ? "checked" : ""}>`
        : (item.status === "published-live" && !isRevertingItem(item)
            ? `<input type="checkbox" class="card-archive-select-cb" data-id="${item.id}" data-project-id="${escapeHTML(pid)}" title="Select to archive" ${getArchiveSelectedSet(pid).has(item.id) ? "checked" : ""}>`
            : ""));

  // isLocked (isInDevelopment/isSentToClaude) can never coincide with
  // canLeft anyway (both require isBacklog, where canLeft is already
  // false), but isDeploying can: a ready-to-publish card the Routine has
  // confirmed mergeable and handed to backlog-automation.yml is genuinely
  // mid-merge, and moving it back to Ready for Testing in that window races
  // the automation's own status write — whichever lands last wins, which looks
  // exactly like a card "reverting on its own" even though a person's
  // click caused it.
  const leftBtn = (canLeft && !isLocked)
    ? `<button type="button" class="icon-btn move-btn" data-id="${item.id}" data-dir="-1" title="Move back">&larr;</button>`
    : "";
  // Kept on a locked Backlog card, where a press says why it can't be deleted.
  const deleteBtn = isBacklog
    ? `<button type="button" class="icon-btn delete-btn" data-id="${item.id}" title="Delete ticket" aria-label="Delete ${escapeHTML(item.title || "ticket")}"${deleting ? ' disabled aria-busy="true"' : ""}><span class="material-symbols-outlined" aria-hidden="true">delete</span></button>`
    : "";
  // A card flagged noDeploymentRequired (see the Edit item modal) has no
  // code to push — e.g. a Firestore-only data/config change — so there's
  // nothing for the "Approved for Deployment" step (column or CTA) to
  // gate. Once tested it goes straight to published-live via
  // confirmTestedNoDeploy(), its own separate one-click path — it never
  // enters the approval pool at all, which is why it keeps a button here
  // where every other Ready for Testing card no longer has one.
  //
  // Every OTHER Ready for Testing card is approved by ticking its checkbox
  // (see selectCb above) and clicking the project's own "Approved for
  // Deployment". There used to be a second gate in front of that: a
  // per-card "Confirm tested" button writing a testPassed flag, which the
  // checkbox then narrowed. Two controls for one decision, and the
  // checkbox did nothing at all until the tick was there. The checkbox is
  // the approval now, and testPassed is gone.
  const approveBtn = (noDeploy && (isTesting || noDeployPending))
    ? `<button type="button" class="approve-btn confirm-no-deploy-btn" data-id="${item.id}">Confirm tested — mark Merged to Main</button>`
    : "";
  // The other outcome of a test pass (xYAk2oIFgbkvHikhufaT), and the only
  // CTA left on a Ready for Testing card. Always offered there now: it used
  // to be hidden once "Confirm tested" had been clicked, and there is no
  // longer any such click to hide behind. Not on a noDeploymentRequired
  // card, which has no patchFiles pipeline for a "send back for a fix" to
  // even mean anything. See failTesting() for what it does — records why,
  // sends the card back to Backlog, AND takes its commits back off the
  // project's integration branch.
  const failBtn = (isTesting && !noDeploy)
    ? failTestingButtonHTML(item)
    : "";
  // The "Waiting for Deploy to Main" / "Deploying — locked" lines that used to
  // sit here are now the card's status line (cardStateLineHTML, card-state.js),
  // and the header says why Deploy to Main is not offered (deployGateHintHTML).
  // Eject from train (FVrOIVAAp46NdcgGovMW) — the explicit, one-click way to
  // pull a stuck Approved for Deployment card off a locked train so the rest
  // of the release can still reach Deploy to Main. Before this, doing the
  // same thing from here needed two separate, unrelated-looking clicks — the
  // plain "move back" arrow (leftBtn above) to Ready for Testing, then
  // Failed testing there to actually revert its commits — with nothing on
  // the card saying that chain was how you eject a release-blocking ticket.
  // This does both steps in one write, reusing the exact same
  // revertRequested hand-off failTesting already uses (see
  // processRevertFromTrain in run-backlog-automation.js), so it needs no
  // automation change — only the note/flag are distinct (ejectedFromTrain),
  // since a card pulled off a locked train to unblock a release isn't
  // necessarily one that ever failed a test. trainLockShouldClear
  // (train-lock.js) only clears a project's lock once EVERY train-relevant
  // item is gone, so ejecting this one ticket can never itself reopen
  // Backlog to new work while others are still mid-build — "without
  // unblocking the build" is already guaranteed by that shared check, not
  // something this button has to enforce itself.
  const ejectBtn = (isLiveBranch && !noDeployPending && !isDeploying)
    ? `<button type="button" class="approve-btn fail-testing-btn eject-train-btn" data-id="${item.id}" title="Send this back to Backlog and revert its commits off the branch, without touching the rest of the train">Eject from train</button>`
    : "";
  const isPublished = item.status === "published-live";
  const archiveBtn = isPublished && !isReverting
    ? `<button type="button" class="icon-btn archive-btn" data-id="${item.id}" title="Archive">&#128451;</button>`
    : "";
  // Revert (hfEmgPWmgrv5pxxcv8vE): only offered when there's an actual merge
  // commit to undo (mergeCommit — see processMergePr) and nothing was
  // already reverted mid-flight (isReverting). A noDeploymentRequired card
  // never got a real merge in the first place (see its own "one deliberate
  // exception" in REQUIREMENTS.md), so there's nothing here for a revert PR
  // to be based on either.
  const revertBtn = isPublished && !noDeploy && item.mergeCommit && !isReverting
    ? `<button type="button" class="icon-btn revert-btn" data-id="${item.id}" title="Revert this deployment — opens a PR to undo it; still needs testing and Deploy to Main like any other fix">&#8630;</button>`
    : "";
  const canRight = idx < COL_KEYS.length - 1 && !isTesting && !isLiveBranch && !isInDevelopment && !isSentToClaude;
  const rightBtn = canRight
    ? `<button type="button" class="icon-btn move-btn" data-id="${item.id}" data-dir="1" title="Move forward">&rarr;</button>`
    : "";
  // Passive, not a button — same "show a status line instead of a live
  // control" treatment as mergeBtn above, for the short window between the
  // Routine setting patchReady and backlog-automation.yml actually picking
  // it up (see isInDevelopment above).
  // A built patch held for the next release (wPoSOXfp8Em06Vzp3Cz7): the
  // project's train was already closing when it became ready, so it lands by
  // itself right after that train merges.
  const landsHere = isInDevelopment && item.buildAfterTrain && passesTrainLock(item, projectDocFor(pid), trainItemsForProject(pid));
  const inDevelopmentHint = landsHere
    ? `<span class="in-development-hint held-patch-hint" title="It corrects a ticket on the release that is closing, so it lands on that release by itself, once no Deploy session is checking it">Built — lands on this release</span>`
    : isInDevelopment && item.buildAfterTrain
    ? `<span class="in-development-hint held-patch-hint" title="This project's train was already closing when this build finished, so it was not landed on it. It lands by itself right after that train merges.">Built — joins the next release</span>`
    : isInDevelopment
    ? `<span class="in-development-hint" title="Claude has already packaged a fix for this — it's locked until backlog-automation.yml opens the PR and moves it to Ready for Testing">In development — locked</span>`
    : (isSentToClaude
        ? sentToClaudeHintHTML(item)
        : "");
  // A rejected ticket coming off the branch ("Being taken off the release",
  // or "… blocked by <title>" when a later ticket builds on it) is said by the
  // status line now (card-state.js); Deploy to Main stays hidden meanwhile.
  const noDeployBadge = noDeploy
    ? `<span class="no-deploy-badge" title="Live data/config change only — no code to push or deploy">No deployment required</span>`
    : "";
  // A card with no commit of its own, riding on a sibling's train commit
  // (carriedByCommit/carriedByItem — see carryingCommitOnTrain in
  // run-backlog-automation.js). Says so on the card, so a tester or a
  // Deploy run reading it understands why `git log --grep "Backlog item:
  // <id>"` finds nothing for it — and that it is still a real deployment,
  // just inside someone else's commit, which is why it has the train's
  // controls and not the no-deploy button.
  const carrier = item.carriedByItem ? items.find((i) => i.id === item.carriedByItem) : null;
  const carriedBadge = item.carriedByCommit
    ? `<span class="no-deploy-badge carried-badge" title="No commit of its own: this change is on ${escapeHTML(item.deployBranch || "the integration branch")} inside ${carrier ? `“${escapeHTML(carrier.title)}”` : (item.carriedByItem ? `ticket ${escapeHTML(item.carriedByItem)}` : "a sibling ticket")}'s commit ${escapeHTML(String(item.carriedByCommit).slice(0, 7))} — it goes live when that train merges, like every other ticket on it">Rides on a sibling's commit</span>`
    : "";
  // lastFailureReason (XJoASicLGefL5c9fronl) — the structured category from
  // the most recent Failed testing / Eject from train, surfaced on the
  // Backlog card itself so it's visible before a re-investigation even
  // opens the notes. The field itself is never cleared, but isBacklog above
  // means it only ever renders while the card is actually sitting in
  // Backlog — once it reaches Ready for Testing again this stops showing,
  // and a later rejection simply overwrites it with the fresh reason.
  // Plus the one-line why (lastRejectionLine: the failing test for an
  // automatic send-back, the tester's first sentence otherwise), so a card
  // that keeps coming back says why without opening its comments.
  const lastWhy = isBacklog && item.lastFailureReason ? lastRejectionLine(item) : "";
  const lastFailureBadge = isBacklog && item.lastFailureReason && item.lastFailureReason.category
    ? `<span class="last-failure-badge" title="${escapeHTML(item.lastFailureReason.text || "")}">${escapeHTML(item.lastFailureReason.category)}</span>${lastWhy ? `<p class="last-failure-line" title="${escapeHTML(lastWhy)}"><span class="material-symbols-outlined" aria-hidden="true">undo</span>${escapeHTML(lastWhy)}</p>` : ""}`
    : "";
  // Effort/priority (cwehxSMZv8noJQv5kB22) — only a real, human-set value
  // (Edit item modal), never the silent build-batches.js guess: showing a
  // guess as if it were a decided value on every single Backlog card would
  // be noise, not a signal. Backlog-only, same reasoning as lastFailureBadge
  // above — these are pre-build triage signals, not something worth
  // tracking once a ticket is already on a train.
  const effortBadge = isBacklog && item.effort
    ? `<span class="effort-badge effort-badge-${escapeHTML(item.effort)}" title="Effort">${escapeHTML(item.effort)}</span>`
    : "";
  const priorityBadge = isBacklog && item.priority
    ? `<span class="priority-badge priority-badge-${escapeHTML(item.priority)}" title="Priority">${escapeHTML(item.priority)}</span>`
    : "";
  // The backlog-tracker APP_VERSION stamped the moment this card first
  // reached Ready for Testing (see moveItem/processApplyPatch) — the same
  // number shown in the app's own footer, so it's clear which build to
  // check before testing. Carries through Approved for Deployment and
  // Deployed/Main Branch (Live) unchanged; see the Archive table for the
  // same value once archived.
  // ph-reviewer's review-status flag: a board-rendered convention (pipeline
  // status is not writable through the console tools, so there is no review
  // column). reviewStatus/reviewReason are written by the Review Batch
  // session; hovering shows its single most important reason, and the full
  // review log is in the ticket's comments. Shown only while the flag still
  // describes the commit on the train (reviewedCommit), never a stale one.
  const REVIEW_FLAGS = {
    "passed": ["Review passed", "check_circle"],
    "remediating": ["Review fixes pending", "build"],
    "kicked-back": ["Review kicked back", "undo"],
    "blocked": ["Review blocked: red run", "block"],
  };
  const approvedBy = item.status === "ready-to-publish" ? approvedByLine(item) : null;
  const approvedByHTML = approvedBy ? `<span class="approved-by" title="${escapeHTML(approvedBy.title)}"><span class="material-symbols-outlined">how_to_reg</span>${escapeHTML(approvedBy.text)}</span>` : "";
  // Who signs this ticket off (approval routing): on every Ready for Testing card.
  const signOffHTML = isTesting && !noDeploy
    ? `<span class="approved-by sign-off-line" title="${escapeHTML(`${routedLine(item, projectDocFor(pid))}. ${item.needsProductOwnerTest === true ? "Needs product owner test: the project's product owner (or an admin) approves it for deployment." : "The project's technical approver (or an admin) approves it for deployment."}`)}"><span class="material-symbols-outlined">${item.needsProductOwnerTest === true ? "badge" : "build"}</span><span class="sign-off-text">${escapeHTML(routedLine(item, projectDocFor(pid)))}</span></span>`
    : "";
  // A review held because the ticket needs Claude Opus and the review session
  // had none (reviewReason "model-unavailable: …") is not a red run.
  // An Advanced ticket whose review ran on a lesser model (reviewedByModel
  // not an Opus) counts as not reviewed either (Flow 8/9, reviewNeedsOpus).
  // A Fable ticket the same way, on Claude Fable 5.2 (reviewNeedsFable).
  const fableTicket = item.model === "fable";
  const reviewGuarded = reviewNeedsOpus(item) || reviewNeedsFable(item);
  const reviewOpusBlocked = reviewGuarded || (item.reviewStatus === "blocked" && /^model-unavailable/.test(item.reviewReason || ""));
  const reviewFlagDef = (item.reviewStatus || reviewGuarded) && (reviewOpusBlocked ? [fableTicket ? "Review blocked: needs Fable" : "Review blocked: needs Opus", "block"] : REVIEW_FLAGS[item.reviewStatus]);
  const reviewFlagTitle = reviewGuarded ? (fableTicket ? `Reviewed on ${item.reviewedByModel}, but this ticket is Fable: its review only counts on Claude Fable 5.2.` : `Reviewed on ${item.reviewedByModel}, but this ticket is Advanced: its review only counts on Claude Opus.`) : (item.reviewReason || (reviewFlagDef && reviewFlagDef[0]));
  const reviewFlag = reviewFlagDef && (!item.deployCommit || item.reviewedCommit === item.deployCommit)
    ? `<span class="review-flag review-flag-${escapeHTML(reviewGuarded ? "blocked" : item.reviewStatus)}" title="${escapeHTML(reviewFlagTitle)}"><span class="material-symbols-outlined">${reviewFlagDef[1]}</span>${reviewFlagDef[0]}</span>`
    : "";
  // Per-ticket model requirement: only Advanced is badged (Standard is the
  // default, and badging every card would be noise). The hover says which
  // model actually built and reviewed it, once those sessions have recorded it.
  const modelLog = modelLogLine(item);
  const ownerOfItem = ticketOwner(item);
  const ownerBadge = ownerOfItem
    ? `<span class="review-flag owner-badge" title="${escapeHTML(`Agent ticket owned by ${ownerOfItem}: it is built, deployed and groomed only under their own Claude account, and only they can start it.`)}"><span class="material-symbols-outlined">person</span>${escapeHTML(ownerOfItem.split("@")[0])}</span>`
    : "";
  // Contract-change review (ZmEWDC40NYOiojehfPjk): a ticket this one builds
  // after changed an interface contract when it landed. Set and cleared by the
  // automation only; this ticket's own next build reviews it. Hover = what changed.
  const cr = item.contractReview;
  const contractReviewChip = cr && cr.status === "needs-review" && item.status !== "published-live" && item.status !== "archived"
    ? `<span class="review-flag contract-review-flag" title="${escapeHTML(`Upstream contract changed: "${cr.upstreamTitle || cr.upstreamItemId || "a ticket this builds after"}" changed ${cr.summary || "an interface contract"}. This ticket's own next build reviews it; the flag clears when that build lands.`)}"><span class="material-symbols-outlined">sync_problem</span>Needs review: upstream contract changed</span>`
    : "";
  // A fix for the release that is closing (PglMzjEGriViQfHEnC4k): which tickets on it.
  const fixTargets = isBacklog ? releaseFixTargets(item, trainItemsForProject(pid)) : [];
  const releaseFixChip = fixTargets.length
    ? `<span class="review-flag release-fix-flag" title="${escapeHTML(`Corrects ${fixTargets.map((i) => i.title || i.id).join(", ")} on the release that is closing. It can be built while that release is locked, and lands on it.`)}"><span class="material-symbols-outlined">build</span>Fixes this release</span>`
    : "";
  // "Advanced · Opus (auto: touches security rules)" when the classifier
  // chose it, "(raised after 2 failed rounds)" after an escalation (Flow 8/9).
  const modelChip = modelChipText(item);
  // Scheduled build (k7mrKaRaW5T22u1jhZoG): "Starts Tue 22 Dec 2026, 9:00 am AEDT".
  const scheduleText = isBacklog ? scheduleChipText(item) : "";
  const scheduleBadge = scheduleText
    ? `<span class="review-flag schedule-badge" title="${escapeHTML(`${autoBuildOn(item) ? `The build starts by itself at or shortly after this time (${SCHEDULE_TZ_LABEL}), as if Ready for Dev were clicked then` : `At this time (${SCHEDULE_TZ_LABEL}) it waits in Backlog for Ready for Dev`}${item.scheduledBuildBy ? `. Scheduled by ${item.scheduledBuildBy}` : ""}. Change or clear it in Edit item.`)}"><span class="material-symbols-outlined">schedule</span>${escapeHTML(scheduleText)}</span>`
    : "";
  // Started by its schedule, or a run of a recurring task: the clock opens it.
  const startedOnSchedule = (item.scheduledRun && item.scheduledRun.state === "started") || item.scheduleSeriesId
    ? `<button type="button" class="icon-btn card-sched-btn" data-id="${item.id}" data-project-id="${escapeHTML(pid)}" title="Started on a schedule. Open it" aria-label="Started on a schedule. Open its schedule"><span class="material-symbols-outlined" aria-hidden="true">schedule</span></button>`
    : "";
  const modelWhy = item.modelEscalatedAt ? " Raised automatically after 2 failed rounds."
    : (item.modelAuto && item.modelSuggested && Array.isArray(item.modelSuggested.reasons) && item.modelSuggested.reasons.length
      ? ` Chosen automatically: ${item.modelSuggested.reasons.map((r) => r.text).join(", ")}.` : "");
  const modelBadge = modelChip
    ? (item.model === "fable"
      ? `<span class="review-flag model-badge model-badge-fable" title="${escapeHTML(`Fable 5.2: video and animation work, built and reviewed on Claude Fable 5.2 only; it waits for a Fable run rather than moving to another model.${modelLog ? ` ${modelLog}.` : ""}`)}"><span class="material-symbols-outlined">movie</span>${escapeHTML(modelChip)}</span>`
      : `<span class="review-flag model-badge" title="${escapeHTML(`Advanced: built and reviewed on Claude Opus when one is available; if it does not start, the build moves to the next best model and the card says so.${modelWhy}${modelLog ? ` ${modelLog}.` : ""}`)}"><span class="material-symbols-outlined">psychology</span>${escapeHTML(modelChip)}</span>`)
    : "";
  // Blocked flag: this ticket can't be built until Rob decides something or
  // supplies input. Notify Claude / the build routine skip it; the one-line
  // note is the hover, full detail lives in comments. Cleared by the
  // button here or by a newer comment from anyone other than whoever set it.
  const blockedFlag = (isBacklog && item.blocked && item.blocked.reason === "waiting-on-dependency")
    ? dependencyFlagHTML(item)
    : (isBacklog && item.blocked && item.blocked.reason)
    ? `<span class="blocked-flag blocked-flag-${escapeHTML(item.blocked.reason)}" title="${escapeHTML(item.blocked.note || "")}"><span class="blocked-flag-status"><span class="material-symbols-outlined">${item.blocked.reason === "needs-decision" ? "gavel" : item.blocked.reason === "model-unavailable" ? "psychology" : item.blocked.reason === "tools-unavailable" ? "construction" : "hourglass_top"}</span>${escapeHTML(blockedFlagLabel(item.blocked, item))}</span><span class="blocked-flag-actions">${item.blocked.note && !isModelHold(item.blocked) && item.blocked.reason !== "model-unavailable" && item.blocked.reason !== "tools-unavailable" ? `<button type="button" class="blocked-resolve-btn blocked-answer-btn" data-id="${item.id}" data-answer="1" title="${selfAnswering(item) === "retrying" ? "Nothing is being asked: this is handled automatically. Use this only to steer it" : "Pick an answer — this rebuilds the ticket"}"><span class="material-symbols-outlined">forum</span>${selfAnswering(item) === "retrying" ? "Steer" : "Answer"}</button>` : ""}${missingSections(item.desc).length ? `<button type="button" class="blocked-resolve-btn" data-id="${item.id}" title="Answer a few questions to fill in what this ticket is missing"><span class="material-symbols-outlined">forum</span>Resolve</button>` : ""}<button type="button" class="blocked-clear-btn" data-id="${item.id}" title="Clear the flag — puts this ticket back in the build queue">&times;</button></span></span>`
    : "";
  const e2eFixBadge = item.e2eAutoFix
    ? `<span class="e2e-fix-badge" title="${escapeHTML(`Raised automatically when ${item.e2eAutoFix.caseId}${item.e2eAutoFix.viewport && item.e2eAutoFix.viewport !== "default" ? ` (${item.e2eAutoFix.viewport})` : ""} failed on ${item.e2eAutoFix.trainBranch || "the train"}${item.e2eAutoFix.causedByItemId ? `; caused by ticket ${item.e2eAutoFix.causedByItemId}` : ""}. Attempt ${item.e2eAutoFix.attempt || 1} of 3.${item.flaggedForRob ? " Flagged for Rob." : ""}`)}"><span class="material-symbols-outlined">auto_fix_high</span>E2E auto-fix${item.flaggedForRob ? " · flagged" : ""}</span>`
    : "";
  // Send to Agent (kanban-staff-board KB-AGENT-1): an agent ticket made from a
  // Staff Kanban ticket links back to it; that ticket shows this one's status.
  const kanbanLinkBadge = typeof item.kanbanKey === "string" && /^PH-\d+$/.test(item.kanbanKey)
    ? `<a class="kanban-link-badge" href="#staff-kanban/ticket/${item.kanbanKey}" title="Sent to Agent from Staff Kanban ticket ${item.kanbanKey}: open it"><span class="material-symbols-outlined" aria-hidden="true">view_kanban</span>${item.kanbanKey}</a>`
    : "";
  const testVersionBadge = kanbanLinkBadge + (item.testVersion
    ? `<span class="test-version-badge" title="backlog-tracker's own version when this was marked Ready for Testing — check the live footer shows at least this version">Test version: v${escapeHTML(item.testVersion)}</span>`
    : "");
  // The pull request this card's work actually landed in, recorded by
  // run-backlog-automation.js when it opens the PR and again when it
  // merges. Before this, a card's PR number existed only as free text
  // inside a notes entry, so finding it meant reading the notes or
  // searching GitHub by hand — and a card in Approved for Deployment gave
  // no sign of whether its PR was even open. Built by concatenation
  // rather than a template literal purely so this block stays easy to
  // transplant between checkouts.
  const prBadge = item.prUrl
    ? '<a class="pr-badge' + (item.mergedAt ? ' pr-badge-merged' : '') + '" href="' + escapeHTML(safeHttpUrl(item.prUrl)) +
      '" target="_blank" rel="noopener" title="' +
      (item.mergedAt ? 'Merged to main by the backlog automation' : 'Open on GitHub — not merged yet') +
      '">PR #' + escapeHTML(String(item.prNumber || '?')) + (item.mergedAt ? ' &middot; merged' : ' &middot; open') + '</a>'
    : "";
  // Per-card deploy provenance, written by run-backlog-automation.js's
  // processMergePr at merge time (mergeCommit, deployRunUrl) and updated by
  // its own reconciliation pass once the dispatched deploy run actually
  // finishes (deployConclusion: "pending" -> "success"/"failure"/etc). Only
  // meaningful once a card is actually Merged to Main (Live) — before that
  // there's nothing to report yet. Pairs with the board's overall health
  // strip: that shows the pipeline in aggregate, this shows it per ticket,
  // closing the gap where confirming 13 cards were genuinely live meant
  // fetching the deployed app.js and hashing it by hand.
  const deployBadge = deployBadgeHTML(item);
  const commentCount = (item.notes || []).length;
  const editBtn = isLocked
    ? ""
    : `<button type="button" class="icon-btn edit-item-btn" data-id="${item.id}" title="Edit / comments">&#9998;${commentCount ? ` <span class="options-menu-count">${commentCount}</span>` : ""}</button>`;
  // Only relevant once a ticket is actually up on a feature branch — a
  // rawcdn.githack.com link (or a PR URL when the page can't be
  // rawcdn.githack'd directly) to click through and confirm before hitting
  // "Confirm live on branch". rawcdn.githack.com, not raw.githack.com —
  // the latter proxies through jsDelivr's CDN cache (up to ~7 days), so a
  // link set right after one push can keep showing that first commit even
  // after later pushes update the file, with no visible error.
  // rawcdn.githack.com caches too: a BRANCH url is cached indefinitely
  // (measured 22 and 25 Sep 2026), which is why the pipeline pins every
  // link to a commit sha — an immutable url. Set/changed via the generic
  // showPromptDialog() (a single-field in-app dialog) rather than a bespoke
  // modal — this is a one-off paste, not a form worth its own dedicated
  // markup.
  // No CTA at all until there's an actual URL to click through to — a
  // "Set test link" ghost button on a card with nothing to test yet read as
  // an invitation whether or not one was ever coming. guessPreviewUrl
  // already sets some previewUrl (even a plain GitHub tree link) for every
  // card the automation itself moves to Ready for Testing, so a card with
  // none here is one that got there some other way; setting one for it is
  // a direct Firestore write, not an in-app action, now that the button is
  // gone.
  const testLinkHTML = isTesting && item.previewUrl ? testLinkRowHTML(item) : "";
  // PH Website tickets (73agiaIxnNmO4OGchNw4): one Preview button per
  // WordPress draft the build checked, at the top of the card under the
  // title, or the build's reason there is nothing to preview.
  const previewLinksBlock = isTesting ? previewLinksHTML(item, "card") : "";

  // Every card on the board shows its title only (10 Nov 2026), and since
  // 23 Nov 2026 (ticket 8lQQ5RyxMnj1AnwXKIjN) there is no hover popover with
  // the description either: the title is enough on the card, and the full
  // text is in the ticket itself.

  // A file (image, video, PDF, document…) attached via uploadItemAttachment.
  // Always rendered now, even at zero — it used to only appear once a card
  // already had an attachment, which meant nothing on the card itself
  // hinted that attaching was even possible (DrIEsKsdi3WrwXbUdMH6 and its
  // duplicates: "it's not possible to attach anything to a ticket" was a
  // findability problem, not a real bug). Clicking it opens the same
  // quick-comment modal the comment icon does, which now has its own
  // Attach file / Record screen controls.
  const attachmentCount = (item.attachments || []).length;
  const attachmentBadge =
    `<button type="button" class="icon-btn attachment-btn" data-id="${item.id}"${isLocked ? ' data-readonly="1"' : ""} title="${
      attachmentCount ? `${attachmentCount} attachment${attachmentCount === 1 ? "" : "s"}` : "Attach a file or a screen recording"
    }">&#128206;${attachmentCount ? ` <span class="options-menu-count">${attachmentCount}</span>` : ""}</button>`;
  // Bottom-right of the tile, alongside archive/delete — not the plain
  // left-aligned icon-row spot it used to share with the category badge,
  // which read as just another muted utility icon. A filled, rounded pill
  // (see .quick-comment-btn) with its own comment count reads as its own
  // distinct, clickable affordance instead.
  //
  // Present on a locked card too, where it used to be removed along with
  // every other control. A locked card is precisely the one whose thread
  // you want — it's mid-automation, and Claude's notes on it are the only
  // account of what's happening — and reading can't race anything. It
  // opens read-only there; the modal hides its composer (see
  // openQuickCommentModal).
  const quickCommentBtn =
    `<button type="button" class="icon-btn quick-comment-btn" data-id="${item.id}"${isLocked ? ' data-readonly="1"' : ""} title="${
      isLocked
        ? `${commentCount || "No"} comment${commentCount === 1 ? "" : "s"} — read only while this ticket is locked`
        : `Comments${commentCount ? ` — ${commentCount} so far` : ""}`
    }">&#128172;${commentCount ? ` <span class="options-menu-count">${commentCount}</span>` : ""}</button>`;

  return `
    <article class="card${isLocked ? " card-in-development" : ""}${deleting ? " is-deleting" : ""}"${deleting ? ' aria-busy="true"' : ""} data-id="${item.id}">
      <div class="card-top">
        <div class="card-top-left">
          ${selectCb}
          <span class="badge badge-${item.type}">${item.type === "bug" ? "Bug" : "Feature"}</span>
          ${cardAgeHTML(item, cardSt)}${startedOnSchedule}
        </div>
        <div class="card-move">${editBtn}${leftBtn}${rightBtn}</div>
      </div>
      <h3 class="card-title">${escapeHTML(item.title)}</h3>
      ${previewLinksBlock}
      ${cardSt.state === "usage-limit" ? usageLimitTagHTML(usageLimitTag(item)) : cardStateLineHTML(cardSt)}
      ${sentBackLastTimeHTML(item)}
      ${roundChipHTML(item, { expanded: expandedRoundChips.has(item.id) })}${noDeployBadge}${carriedBadge}${ownerBadge}${scheduleBadge}${contractReviewChip}${releaseFixChip}${modelBadge}${priorityBadge}${effortBadge}${lastFailureBadge}${blockedFlag}${sliceChipHTML(item)}${isBacklog ? buildOrderChipHTML(item) : ""}${kanbanBlocksChipHTML(item)}${neededByChipHTML(item, (id) => allItems.find((i) => i.id === id), (pid) => (projects.find((p) => p.id === pid) || {}).name)}${reviewFlag}${e2eFixBadge}${trainTestChipHTML(item)}${sharedWithChipsHTML(item)}${foreignPathsChipsHTML(item)}${approvedByHTML}${signOffHTML}${testVersionBadge}${prBadge}${deployBadge}
      <div class="card-footer">
        <div class="card-footer-left">
          <span class="card-cat">${escapeHTML(item.category || "Uncategorised")}</span>
          ${attachmentBadge}
        </div>
        <div class="card-move">${quickCommentBtn}${revertBtn}${archiveBtn}${deleteBtn}</div>
      </div>
      ${testLinkHTML}
      ${approveBtn}${failBtn}${ejectBtn}${inDevelopmentHint}${releaseFixButtonsHTML(item, fixTargets)}
    </article>`;
}

function archivedCountForProject(pid) {
  if (archivedLoaded) return allItems.filter((i) => (i.projectId || GENERAL_PROJECT_ID) === pid && i.status === "archived").length;
  return archivedStats.count[pid] || 0;
}

// Cross-board dependencies (yrjTyVBTfy09asCsoxqN): an agent ticket's
// dependsOnItemIds may name a Staff Kanban ticket (PH-343), and
// kanbanBlocks lists the Kanban tickets waiting on it. Their cards are
// listened to live, one listener per key (at most 50), only once a card shows one.
const KANBAN_DEP_RE = /^PH-\d+$/i;
const isKanbanDep = (id) => typeof id === "string" && KANBAN_DEP_RE.test(id.trim());
const kanbanDepCards = new Map(); // key -> card | null
const kanbanDepUnread = new Set(); // keys this member may not read: null above, but not known to be gone
const KANBAN_DEP_COLUMN = { "backlog": "Backlog", "ready-for-dev": "Ready for Dev", "in-progress": "In Progress", "ready-for-testing": "Ready for Testing", "approved": "Approved for Deployment" };
function kanbanDepCard(key) {
  const k = String(key).trim().toUpperCase();
  if (!kanbanDepCards.has(k) && kanbanDepCards.size < 50) {
    kanbanDepCards.set(k, undefined);
    onSnapshot(doc(db, "kanbanCards", k), (snap) => { kanbanDepUnread.delete(k); kanbanDepCards.set(k, snap.exists() ? { ...snap.data(), key: k } : null); render(); }, () => { kanbanDepUnread.add(k); kanbanDepCards.set(k, null); });
  }
  return kanbanDepCards.get(k);
}
// What Backlog tickets wait for that this tab holds no ticket for (card-state.js,
// ctx.dependencies). An admin's board holds every ticket that is not archived, so one it lacks
// has shipped or is gone; a member's holds only their own, so there it stays unknown.
function awayDependencies() {
  const held = new Set(allItems.map((i) => i.id)), out = {};
  for (const id of items.filter((i) => (i.status || "backlog") === "backlog").flatMap((i) => (Array.isArray(i.dependsOnItemIds) ? i.dependsOnItemIds : []))) {
    if (held.has(id) || id in out) continue;
    if (!isKanbanDep(id)) { if (!SCOPED_BOARD) out[id] = null; continue; }
    const c = kanbanDepCard(id), k = String(id).trim().toUpperCase();
    if (c === undefined || kanbanDepUnread.has(k)) continue;
    out[id] = c && { status: c.status === "done" ? "published-live" : "backlog", title: `${k} ${c.title || ""}`.trim() };
  }
  return out;
}
function kanbanDepColumn(c) {
  if (!c) return "Removed";
  return c.status === "done" ? (c.resolution === "withdrawn" ? "Withdrawn" : "Completed") : (KANBAN_DEP_COLUMN[c.status] || c.status || "Backlog");
}
// "PH-343 Rob's setup step · Staff Kanban · In Progress", linking to the ticket.
function kanbanDepLinkHTML(key) {
  const k = String(key).trim().toUpperCase();
  const c = kanbanDepCard(k);
  const title = c ? c.title : c === null ? "removed" : "loading…";
  return `<a class="dependency-link dependency-link-kanban" href="#staff-kanban/ticket/${escapeHTML(k)}" title="Staff Kanban · ${escapeHTML(kanbanDepColumn(c))}">${escapeHTML(k)} ${escapeHTML(title || "")}</a><span class="dependency-board"> · Staff Kanban · ${escapeHTML(kanbanDepColumn(c))}</span>`;
}
// "Blocks PH-343": the Kanban tickets locked until this one is Merged to Main (Live).
function kanbanBlocksChipHTML(item) {
  const keys = (Array.isArray(item.kanbanBlocks) ? item.kanbanBlocks : []).filter(isKanbanDep);
  if (!keys.length) return "";
  const hover = `Staff Kanban ticket${keys.length === 1 ? "" : "s"} waiting on this one; ${keys.length === 1 ? "it unlocks" : "they unlock"} when this is Merged to Main (Live)`;
  return `<span class="order-chip order-chip-blocks" title="${escapeHTML(hover)}"><span class="material-symbols-outlined">lock</span><span class="order-chip-label">Blocks: ${keys.map(kanbanDepLinkHTML).join(", ")}</span></span>`;
}

// A ticket waiting only on other tickets is not a question (1 Nov 2026): it
// shows "Waiting for: <title>" with a link to each, no Answer button, and is
// not counted as waiting on anyone. The automation releases it by itself.
function dependencyFlagHTML(item) {
  const ids = Array.isArray(item.dependsOnItemIds) ? item.dependsOnItemIds : [];
  const links = ids.map((id) => {
    if (isKanbanDep(id)) return kanbanDepLinkHTML(id);
    const dep = allItems.find((i) => i.id === id);
    return `<a class="dependency-link" href="#item-${escapeHTML(id)}" data-goto-item="${escapeHTML(id)}">${escapeHTML((dep && dep.title) || "another ticket")}</a>`;
  });
  const label = links.length ? links.join(", ") : escapeHTML(String(item.blocked.note || "other tickets").replace(/^Waiting for:\s*/i, "").split(". ")[0]);
  // Build order: a dependency that is itself blocked on a person is said
  // here, so the wait doesn't look like it will clear by itself.
  const stuck = item.blocked.stuckOn && item.blocked.stuckOn.itemId ? item.blocked.stuckOn : null;
  const hover = stuck ? item.blocked.note || "" : `Nothing to answer: this builds by itself once the ticket${ids.length === 1 ? "" : "s"} it waits for ${ids.length === 1 ? "has" : "have"} landed`;
  return `<span class="blocked-flag blocked-flag-waiting-on-dependency" title="${escapeHTML(hover)}"><span class="blocked-flag-status"><span class="material-symbols-outlined">link</span>Waiting for: ${label}${stuck ? `<span class="blocked-flag-stuck">, which is blocked</span>` : ""}</span></span>`;
}

// Build order (ZE8h8cfaezOb0eTsRjSH): a Backlog card that a Ready for Dev
// click queued behind a same-area ticket says so ("Queued: builds after …",
// nothing to answer), and one with dependencies still in Backlog shows
// "After: <title>"; the hover lists every dependency with its status.
const DEP_STATUS_LABELS = { "backlog": "Backlog", "ready-for-testing": "Ready for Testing", "ready-to-publish": "Approved for Deployment", "published-live": "Merged to Main (Live)", "archived": "Archived" };
function buildOrderChipHTML(item) {
  if (item.queuedAfter && item.queuedAfter.itemId && !isBlockedItem(item)) {
    const ahead = allItems.find((i) => i.id === item.queuedAfter.itemId);
    const t = (ahead && ahead.title) || item.queuedAfter.title || "another ticket";
    return `<span class="order-chip order-chip-queued" title="${escapeHTML(item.queuedAfter.crossProject ? crossQueueTitle(item.queuedAfter, t) : `Same area as "${t}": this builds once that one has landed, so the two don't collide. Nothing to do.`)}"><span class="material-symbols-outlined">queue</span><span class="order-chip-label">Queued: builds after ${escapeHTML(t)}</span></span>`;
  }
  if (item.blocked && item.blocked.reason === "waiting-on-dependency") return "";
  const ids = Array.isArray(item.dependsOnItemIds) ? item.dependsOnItemIds : [];
  if (!ids.length) return "";
  const kanban = ids.filter(isKanbanDep);
  const openKanban = kanban.filter((k) => { const c = kanbanDepCard(k); return c === undefined || (c && c.status !== "done"); });
  const deps = ids.filter((id) => !isKanbanDep(id)).map((id) => ({ id, dep: allItems.find((i) => i.id === id) }));
  const unmet = deps.filter(({ dep }) => dep && (dep.status || "backlog") === "backlog");
  if (!unmet.length && openKanban.length) {
    return `<span class="order-chip order-chip-kanban" title="${escapeHTML("Builds after Staff Kanban ticket" + (openKanban.length === 1 ? "" : "s") + " reach Completed")}"><span class="material-symbols-outlined">lock</span><span class="order-chip-label">After: ${openKanban.map(kanbanDepLinkHTML).join(", ")}</span></span>`;
  }
  if (!unmet.length) return "";
  const hover = `Builds after:\n${deps.map(({ id, dep }) => `• ${dep ? dep.title : id} — ${dep ? (DEP_STATUS_LABELS[dep.status || "backlog"] || dep.status) : "not on this board"}`).join("\n")}`;
  return `<span class="order-chip" title="${escapeHTML(hover)}"><span class="material-symbols-outlined">link</span><span class="order-chip-label">After: ${escapeHTML(unmet[0].dep.title || "another ticket")}${unmet.length > 1 ? ` +${unmet.length - 1}` : ""}</span></span>`;
}

// Would `selfId` building after `depIds` close a loop? → "A waits for B waits
// for A", or null. The same rule the MCP tools and functions/build-order.js
// apply; checked here so the picker refuses it before Save.
function dependencyLoopText(selfId, depIds) {
  const depsOf = (id) => {
    const it = allItems.find((i) => i.id === id);
    return it && Array.isArray(it.dependsOnItemIds) ? it.dependsOnItemIds : [];
  };
  const titleOf = (id) => (allItems.find((i) => i.id === id) || {}).title || id;
  const seen = new Set();
  const walk = (id, path) => {
    if (id === selfId) return path.concat(id);
    if (seen.has(id)) return null;
    seen.add(id);
    for (const d of depsOf(id)) {
      const p = walk(d, path.concat(id));
      if (p) return p;
    }
    return null;
  };
  for (const d of depIds) {
    const p = walk(d, [selfId]);
    if (p) return p.map(titleOf).join(" waits for ");
  }
  return null;
}

function isBlockedItem(i) {
  return !!(i && i.blocked && i.blocked.reason);
}

function needsDecisionCountForProject(pid) {
  return items.filter((i) => (i.projectId || GENERAL_PROJECT_ID) === pid && i.status === "backlog" && !scheduleWaiting(i) && isBlockedItem(i) && i.blocked.reason === "needs-decision").length;
}

// One-place count of the tickets waiting on Rob, in the Backlog column header.
function needsDecisionChipHTML(pid) {
  const n = needsDecisionCountForProject(pid);
  return n ? `<span class="blocked-flag blocked-flag-needs-decision needs-decision-chip" title="Backlog tickets flagged as needing a decision from you"><span class="material-symbols-outlined">gavel</span>${n} need${n === 1 ? "s" : ""} your decision</span>` : "";
}

// ── Testing rounds (hm84opFjizq3vekk0fC1) ─────────────────────────────────
// Per-viewer, in memory: which cards have their Round chip's send-back list
// open, and which projects' Ready for Testing column shows only the tickets
// in a testing loop (round 3 or later).
const expandedRoundChips = new Set();
const loopFilterProjects = new Set();
function loopingTestingItems(pid) {
  return items.filter((i) => (i.projectId || GENERAL_PROJECT_ID) === pid && i.status === "ready-for-testing" && isLooping(i));
}
// The Ready for Testing header's "N in a testing loop" — a toggle that
// filters the column to those tickets. Nothing when no ticket is looping.
function testingLoopChipHTML(pid) {
  const n = loopingTestingItems(pid).length;
  if (!n && !loopFilterProjects.has(pid)) return "";
  const on = loopFilterProjects.has(pid);
  return `<button type="button" class="loop-filter-btn${on ? " loop-filter-on" : ""}" data-project-id="${escapeHTML(pid)}" aria-pressed="${on}" title="${on ? "Show every ticket in Ready for Testing" : `Show only the tickets in round ${LOOP_ROUND} or later`}"><span class="material-symbols-outlined" aria-hidden="true">replay</span>${n} in a testing loop${on ? " · show all" : ""}</button>`;
}

// Saves a ticket's cleared flag (`fields`), with what holds the build a person has just asked for when the
// release is closing: the automation starts it as soon as that train has merged (sweepDeferredBuilds).
// → why it is held ("held", "timed" or "owner": schedule-time.js → heldAnswer), or null when it is not.
async function saveAnswered(item, fields, locked) {
  const ref = (id) => doc(db, "backlogItems", id);
  const stamp = { updatedAt: serverTimestamp() };
  if (!locked) { await updateDoc(ref(item.id), { ...fields, ...stamp }); return null; }
  // Whether they have a Routine of their own decides if they can start their agent ticket: ask before reading it.
  if (awaitsReadyForDev(item) && ticketOwner(item) && myRoutineBinding === null) await loadMyRoutineBindingState();
  const held = heldAnswer(item, allItems, (i) => !!ownerFireBlock(i, viewerFireState()));
  const marks = new Map(held.writes.map((w) => [w.id, w.fields]));
  const batch = writeBatch(db);
  batch.update(ref(item.id), { ...fields, ...(marks.get(item.id) || {}), ...stamp });
  for (const [id, mark] of marks) if (id !== item.id) batch.update(ref(id), { ...mark, ...stamp });
  await batch.commit();
  return held.why;
}

async function clearBlocked(id) {
  // blockedClearedAt: the automation's unbuilt-report sweep must not raise
  // the flag again on a card a person has just cleared.
  const item = allItems.find((i) => i.id === id);
  // A ticket flagged on its way to the senior model (set by test-rounds until 23
  // Dec 2026, when the advisor took this over) is built again when the flag is
  // cleared, the same way the Answer button rebuilds it.
  const loopCap = !!(item && item.blocked && item.blocked.setBy === "test-rounds" && item.status === "backlog");
  const pid = item ? item.projectId || GENERAL_PROJECT_ID : null;
  const project = loopCap ? projects.find((p) => p.id === pid) : null;
  const locked = loopCap && isTrainLocked(project);
  const cleared = { blocked: null, blockedClearedAt: serverTimestamp() };
  if (locked) await saveAnswered(item, cleared, true);
  else await updateDoc(doc(db, "backlogItems", id), { ...cleared, updatedAt: serverTimestamp() });
  if (loopCap && project && !locked) {
    notifyOptimisticClicks[pid] = Date.now();
    render();
    await writeNotifyRequest(pid, [id]);
  }
}

// Cards a Ready for Dev click can actually build: not blocked on a question
// and not already packaged (patchReady).
function isBuildableBacklogItem(i) {
  return !!i && i.status === "backlog" && !isBlockedItem(i) && !i.patchReady
    // Stopped by a usage limit: it restarts by itself, so there is nothing to send.
    && !usageLimitTag(i)
    // Waiting for its scheduled time: it is in the Scheduled panel, not the column.
    && !scheduleWaiting(i)
    // Agent tickets: only their owner, with a personal Routine, can start them.
    && !(ticketOwner(i) && ownerFireBlock(i, viewerFireState()));
}

function backlogCountForProject(pid) {
  return items.filter((i) => (i.projectId || GENERAL_PROJECT_ID) === pid && isBuildableBacklogItem(i)).length;
}

function waitingOnAnswerCountForProject(pid) {
  return items.filter((i) => (i.projectId || GENERAL_PROJECT_ID) === pid && i.status === "backlog" && !scheduleWaiting(i) && isBlockedItem(i) && i.blocked.reason === "waiting-on-input" && selfAnswering(i) !== "retrying").length;
}

// Shown in place of Ready for Dev when the only Backlog cards left are blocked
// on a build's question — not clickable, the answer goes on the card.
function waitingOnAnswerChipHTML(pid) {
  const n = waitingOnAnswerCountForProject(pid);
  return n ? `<span class="blocked-flag blocked-flag-waiting-on-input waiting-answer-chip" title="Answer these on their cards (Answer button) to rebuild them"><span class="material-symbols-outlined">hourglass_top</span>${n} waiting on your answer</span>` : "";
}

// Backlog items actually available to groom — excludes any already locked
// into development (patchReady already true, same flag cardHTML's own
// isInDevelopment checks): those are mid-fix, not waiting to be classified
// and summarized, so a Backlog column that's entirely made of those has
// nothing left for "Groom Backlog" to do, the same as an empty column.
function groomThresholdOf(project) {
  const n = Number(project && project.groomThreshold);
  return project && project.groomThreshold != null && Number.isFinite(n) && n >= 0 ? Math.floor(n) : DEFAULT_GROOM_THRESHOLD;
}
function groomBudgetOf(project) {
  const n = Number(project && project.groomBudget);
  return n >= 1 ? Math.floor(n) : DEFAULT_PACKAGE_BUDGET;
}

// ── Groom Backlog packages (ticket 4rc1t7zXf5o8q8BUTbQ5). Groomed Backlog
// tickets are batched by complexity budget (public/js/groom-packages.js) and
// shown as packages above the Backlog list. Ticked packages are queued on
// projects/{id}.packageQueue and built one batch at a time by the
// onPackageQueueChanged / onPackageCardSettled functions (package-queue.js).
const selectedPackageIds = {};
function getSelectedPackages(pid) {
  if (!selectedPackageIds[pid]) selectedPackageIds[pid] = new Set();
  return selectedPackageIds[pid];
}
function packagesForProject(project) {
  const pid = project.id;
  const groomed = items.filter((i) => (i.projectId || GENERAL_PROJECT_ID) === pid && isBuildableBacklogItem(i) && i.groomedSummary);
  if (!groomed.length) return [];
  const queued = new Set((project.packageQueue || []).filter((p) => p.status === "queued" || p.status === "running").flatMap((p) => p.itemIds));
  return packageBacklog(groomed.filter((i) => !queued.has(i.id)), { budget: groomBudgetOf(project) });
}
function packageQueueHTML(project) {
  const queue = project.packageQueue || [];
  if (!queue.length) return "";
  const icon = { queued: "schedule", running: "autorenew", done: "check_circle", failed: "error" };
  return `<div class="package-queue">${queue.slice(-8).map((p) => `<div class="package-queue-row package-${escapeHTML(p.status)}" title="${escapeHTML(p.note || "")}">
      <span class="material-symbols-outlined">${icon[p.status] || "schedule"}</span>
      <span>${escapeHTML(p.name)} &middot; ${p.itemIds.length} ticket${p.itemIds.length === 1 ? "" : "s"}</span>
      <span class="package-status">${escapeHTML(p.status)}${p.note ? ` &mdash; ${escapeHTML(p.note)}` : ""}</span>
    </div>`).join("")}</div>`;
}
function groomPackagesHTML(project) {
  const pid = project.id;
  const pkgs = packagesForProject(project);
  const queueHtml = packageQueueHTML(project);
  if (!pkgs.length) return queueHtml ? `<div class="package-panel">${queueHtml}</div>` : "";
  const sel = getSelectedPackages(pid);
  const ids = new Set(pkgs.map((p) => p.id));
  [...sel].forEach((id) => { if (!ids.has(id)) sel.delete(id); });
  const byId = Object.fromEntries(items.map((i) => [i.id, i]));
  const cards = pkgs.map((p) => `<div class="package-card${sel.has(p.id) ? " selected" : ""}">
      <label class="package-card-head"><input type="checkbox" class="package-select-cb" data-project-id="${escapeHTML(pid)}" data-package-id="${escapeHTML(p.id)}" ${sel.has(p.id) ? "checked" : ""}>
        <strong>${escapeHTML(p.name)}</strong>
        <span class="package-meta">${p.itemIds.length} ticket${p.itemIds.length === 1 ? "" : "s"} &middot; ${p.counts.small}S ${p.counts.medium}M ${p.counts.large}L${p.overBudget ? " &middot; over budget (same area kept together)" : ""}</span></label>
      <ul class="package-items">${p.itemIds.map((id) => `<li><span class="package-size package-size-${escapeHTML(p.sizes[id])}">${escapeHTML(p.sizes[id])}</span> ${escapeHTML((byId[id] && byId[id].title) || id)}</li>`).join("")}</ul>
    </div>`).join("");
  return `<div class="package-panel">
    <div class="package-panel-head"><span class="material-symbols-outlined">inventory_2</span><strong>Packages</strong>
      <label class="package-select-all"><input type="checkbox" class="package-select-all-cb" data-project-id="${escapeHTML(pid)}" ${sel.size === pkgs.length ? "checked" : ""}> All</label>
      <button type="button" class="package-build-btn" data-project-id="${escapeHTML(pid)}" ${sel.size ? "" : "disabled"}>Build ${sel.size || ""} selected, one at a time</button></div>
    ${cards}${queueHtml}</div>`;
}

async function queueSelectedPackages(pid) {
  const project = projects.find((p) => p.id === pid);
  if (!project) return;
  const sel = getSelectedPackages(pid);
  const chosen = packagesForProject(project).filter((p) => sel.has(p.id));
  if (!chosen.length) return;
  const existing = (project.packageQueue || []).filter((p) => p.status === "queued" || p.status === "running");
  const history = (project.packageQueue || []).filter((p) => p.status === "done" || p.status === "failed").slice(-6);
  const entries = chosen.map((p) => ({ id: p.id, name: p.name, itemIds: p.itemIds, status: "queued", queuedAt: Date.now() }));
  sel.clear();
  await setDoc(doc(db, "projects", pid), {
    packageQueue: [...history, ...existing, ...entries],
    packageQueueRequestedByEmail: (auth.currentUser && auth.currentUser.email) || null,
  }, { merge: true });
}

async function editGroomSettings(pid) {
  const project = projects.find((p) => p.id === pid);
  if (!project) return;
  const v = await showFieldDialog({
    title: "Grooming settings",
    message: "Groom Backlog appears once the Backlog holds more than this many tickets. The budget sizes each package (small = 1, medium = 3, large = 6).",
    fields: [
      { id: "threshold", label: "Show Groom Backlog above (tickets)", type: "number", value: String(groomThresholdOf(project)) },
      { id: "budget", label: "Package complexity budget (points)", type: "number", value: String(groomBudgetOf(project)) },
    ],
  });
  if (!v) return;
  const threshold = Math.max(0, Math.floor(Number(v.threshold)));
  const budget = Math.max(1, Math.floor(Number(v.budget)));
  if (!Number.isFinite(threshold) || !Number.isFinite(budget)) { await showAlert("Enter whole numbers."); return; }
  await setDoc(doc(db, "projects", pid), { groomThreshold: threshold, groomBudget: budget }, { merge: true });
}

function groomableCountForProject(pid) {
  return items.filter((i) => (i.projectId || GENERAL_PROJECT_ID) === pid && i.status === "backlog" && !i.patchReady && !scheduleWaiting(i)).length;
}

// Cards the ph-reviewer skill has yet to look at: built (on a train, so a
// deployCommit exists, its own or a sibling's) and sitting in Ready for
// Testing. reviewedCommit is the deployCommit the review saw, so a ticket
// that was kicked back, rebuilt and landed again counts as unreviewed once
// more without anyone having to clear its old flag.
function isUnreviewedBuild(item) {
  if (item.status !== "ready-for-testing") return false;
  if (!item.deployCommit) return false;
  // Same rule as notifyOnProjectReviewBatch: an Advanced ticket reviewed on a
  // lesser model is not reviewed (model-suggest.js → reviewedForCommit).
  return !reviewedForCommit(item);
}

// The blocked chip's words. tools-unavailable (Flow 8/9) names what the build
// session lacked; it has a clear control and no Answer button, like
// model-unavailable: nobody can answer it, a person adds the tool.
function blockedFlagLabel(b, item) {
  // It asks for a video and says not to use Fable: only an edit settles it.
  if (isModelHold(b)) return "Needs an edit";
  if (b.reason === "needs-decision") return "Needs your decision";
  // A flag the pipeline raised and answers itself asks nothing of a person.
  const self = item ? selfAnswering(item) : null;
  if (self === "retrying") return "Handled automatically";
  if (self === "asking") return "Needs your pick";
  if (b.reason === "model-unavailable") return item && item.model === "fable" ? "Not built: needs Fable" : "Not built: needs Opus";
  if (b.reason === "tools-unavailable") {
    const missing = Array.isArray(b.missing) ? b.missing.filter((x) => typeof x === "string" && x.trim()) : [];
    return missing.length ? `Not built: this session has no ${missing.join(", ")}` : "Not built: a tool this project needs is missing";
  }
  return "Waiting on input";
}

function reviewableCountForProject(pid) {
  return items.filter((i) => (i.projectId || GENERAL_PROJECT_ID) === pid && isUnreviewedBuild(i)).length;
}

// The one kind of card that legitimately skips the train: flagged
// noDeploymentRequired AND with no commit on any integration branch. The
// train wins over the flag. A card that has a deployCommit — its own, or a
// sibling's it rides on (carriedByCommit, written by
// run-backlog-automation.js's no-diff path) — is on the train whatever the
// flag says: its code is not on main until that train merges, so it gets
// the checkbox, Failed testing and "Waiting for Deploy to Main" like every
// other train card, never the one-click "Confirm tested — mark Merged to
// Main". That button is how OhKUnoGbpUAeJiXiLIvc and yUISCow4tCg9uxnMJFOy
// read "Deployed / Main Branch (Live)" on 25 Sep 2026 while their code sat
// unmerged on deploy/backlog-tracker-faqs (REQUIREMENTS.md → "A card
// carried by a sibling's commit follows that train").
function isNoDeployCard(item) {
  return !!item && !!item.noDeploymentRequired && !item.deployCommit;
}

function deployReadyCountForProject(pid) {
  // Genuine no-deploy cards are excluded: Deploy to Main merges the train,
  // and these have nothing on it, so counting them promised a deploy that
  // would find nothing to merge.
  return items.filter((i) => (i.projectId || GENERAL_PROJECT_ID) === pid && i.status === "ready-to-publish" && !isNoDeployCard(i)).length;
}

// Ready for Testing items someone has ticked — the pool "Approved for
// Deployment" acts on, and now the only approval signal there is. A
// noDeploymentRequired item never enters this pool (see cardHTML): it has
// its own separate, immediate confirmTestedNoDeploy() path straight to
// published-live, since there's no deployment step for it to go through.
function deploySelectedCountForProject(pid) {
  const sel = getDeploySelectedSet(pid);
  return items.filter((i) =>
    (i.projectId || GENERAL_PROJECT_ID) === pid && i.status === "ready-for-testing" &&
    !isNoDeployCard(i) && sel.has(i.id)
  ).length;
}

function selectedTrainCardsForProject(pid) {
  const sel = getDeploySelectedSet(pid);
  return items.filter((i) =>
    (i.projectId || GENERAL_PROJECT_ID) === pid && i.status === "ready-for-testing" &&
    !isNoDeployCard(i) && sel.has(i.id)
  );
}

// Merged to Main (Live) cards the same archive rule as the per-card button
// allows (not mid-revert) that someone has ticked — what "Archive selected"
// acts on. Mirrors archiveBtn's own isReverting guard in cardHTML.
function isRevertingItem(i) { return i.status === "published-live" && !!i.revertReady; }
function archivableLiveItems(pid) {
  return items.filter((i) =>
    (i.projectId || GENERAL_PROJECT_ID) === pid && i.status === "published-live" && !isRevertingItem(i));
}
function archiveSelectedCountForProject(pid) {
  const sel = getArchiveSelectedSet(pid);
  return archivableLiveItems(pid).filter((i) => sel.has(i.id)).length;
}

// ── The deployment train, on the board ───────────────────────────────────
// Every ticket a project builds lands as a commit on that project's ONE
// integration branch (projects/{id}.deployBranch — see
// run-backlog-automation.js's "The deployment train"), so tickets are
// tested in the combination they will ship in and merge as a single PR.
// The consequence the board has to express: merging that branch ships
// EVERYTHING on it. With 8 tickets approved and 2 still in Ready for
// Testing, a merge would carry all 10 — so Deploy to Main is only offered
// once the branch holds nothing but approved work.
// A project in a release group shares its train with the group's other
// projects (release-groups.js): "the train" is then every member's cards.
function groupedProject(pid) {
  const project = projects.find((p) => p.id === pid);
  return withReleaseGroup(project || { id: pid }, releaseGroupsList);
}
function trainProjectIdsFor(pid) {
  return trainProjectIdsOf(groupedProject(pid));
}
function trainItemsForProject(pid) {
  const ids = trainProjectIdsFor(pid);
  return items.filter((i) =>
    ids.includes(i.projectId || GENERAL_PROJECT_ID) && i.deployCommit &&
    (i.status === "ready-for-testing" || i.status === "ready-to-publish")
  );
}

// Tickets that have been rejected but whose code is still on the branch —
// either the revert hasn't run yet, or it conflicted and
// run-backlog-automation.js recorded revertBlockedBy instead of
// force-pushing. Either way the branch still carries work nobody approved,
// so it is not safe to merge: Deploy to Main stays hidden until this is
// empty. Card `a` in Backlog with revertRequested is invisible to
// trainItemsForProject (its status isn't on the train any more), which is
// exactly why it needs its own check rather than being folded into that one.
function pendingTrainRevertsForProject(pid) {
  const ids = trainProjectIdsFor(pid);
  return items.filter((i) =>
    ids.includes(i.projectId || GENERAL_PROJECT_ID) && i.revertRequested && i.deployCommit
  );
}

// Approved cards from before the train shipped: they carry their own
// per-ticket PR (prNumber) and no deployCommit, and the old Deploy flow is
// still what merges them (see processMergePr). Without this the button
// would be hidden for a project whose only approved work predates the
// train, stranding those cards with no way to release them.
function legacyDeployItemsForProject(pid) {
  return items.filter((i) =>
    (i.projectId || GENERAL_PROJECT_ID) === pid && i.status === "ready-to-publish" &&
    !i.deployCommit && !i.noDeploymentRequired
  );
}

// An interface joins two endpoints, each a project or a concept
// (firestore.rules `match /interfaces`). `projectIds` holds the two ids and
// is what the boards query on; `endpoints` types them. A document saved
// before concepts could be an end has no `endpoints` and is two projects.
function interfaceEndpoints(f) {
  if (Array.isArray(f.endpoints) && f.endpoints.length === 2) return f.endpoints;
  return (Array.isArray(f.projectIds) ? f.projectIds : []).map((id) => ({ type: "project", id }));
}
function interfacesForProject(pid) {
  return interfaces.filter((f) => Array.isArray(f.projectIds) && f.projectIds.includes(pid));
}
// The id of an endpoint is unique across projects and concepts (Firestore
// auto-ids), so "interfaces for X" is the same lookup for either type.
const interfacesForEndpoint = interfacesForProject;
function endpointName(ep) {
  if (!ep) return "";
  if (ep.type === "concept") {
    const c = concepts.find((x) => x.id === ep.id);
    return c ? c.name : ep.id;
  }
  return projectName(ep.id);
}
function endpointOther(f, anchorId) {
  return interfaceEndpoints(f).find((e) => e.id !== anchorId) || null;
}

// The "⋮" options menu is the one place Archived/Requirements/Interfaces
// live now — on mobile especially, a row of 3-4 ghost buttons next to the
// primary Add button was the actual "CTAs don't work on mobile" complaint,
// so everything but the primary action moves in here.
function optionsMenuHTML(project) {
  const pid = project.id;
  const archivedCount = archivedCountForProject(pid);
  const hasReq = projectHasDoc(project, "requirements");
  const ifaces = interfacesForProject(pid);
  const artifactUrl = project.artifactUrl && project.artifactUrl.trim();
  const artifactVersion = latestArtifactVersions.get(pid);

  let html = `
    <button type="button" class="options-menu-item project-archive-btn" data-project-id="${escapeHTML(pid)}">
      Archived tickets <span class="options-menu-count">${archivedCount}</span>
    </button>
    <button type="button" class="options-menu-item project-loops-btn" data-project-id="${escapeHTML(pid)}">
      Testing loops
    </button>
    <button type="button" class="options-menu-item project-flow-btn" data-project-id="${escapeHTML(pid)}">
      Flow
    </button>
    <button type="button" class="options-menu-item project-models-btn" data-project-id="${escapeHTML(pid)}">
      Builds by model
    </button>
    <button type="button" class="options-menu-item project-docs-btn${hasReq ? "" : " options-menu-item-empty"}" data-project-id="${escapeHTML(pid)}">
      ${hasReq ? "Project Settings" : "Project Settings — not set yet"}
    </button>
    <button type="button" class="options-menu-item feed-requirements-btn" data-project-id="${escapeHTML(pid)}">
      Feed in requirements
    </button>`;

  // artifactUrl/artifactUpdatedAt are written directly to the project doc
  // (not via patchFiles) — see ROUTINE_INSTRUCTIONS.md → "Project Artifact".
  // A plain link, same pattern as the FAQ article row's "View live" item
  // (faqArticleRowHTML below) — no click handler needed since it's just an
  // <a target="_blank">, not an app action.
  html += artifactUrl
    ? `<a class="options-menu-item" href="${escapeHTML(safeHttpUrl(artifactUrl))}" target="_blank" rel="noopener">
        View Artifact &#8599;
        ${project.artifactUpdatedAt ? `<span class="options-menu-sub">updated ${escapeHTML(formatNoteAt(project.artifactUpdatedAt))}</span>` : ""}
        ${artifactVersion ? `<span class="options-menu-sub artifact-version-line">v${escapeHTML(String(artifactVersion.version))}, signed off ${escapeHTML(artifactVersion.signedOffAt && artifactVersion.signedOffAt.toDate ? artifactVersion.signedOffAt.toDate().toLocaleDateString() : "")}</span>` : ""}
      </a>`
    : `<div class="options-menu-item options-menu-item-empty options-menu-item-static">No artifact yet</div>`;

  if (ifaces.length) {
    html += ifaces.map((f) => {
      const other = endpointOther(f, pid);
      return `<button type="button" class="options-menu-item interface-open-btn" data-interface-id="${escapeHTML(f.id)}" data-anchor-id="${escapeHTML(pid)}">
        ${escapeHTML(f.name)}
        <span class="options-menu-sub">interface with ${escapeHTML(endpointName(other))}${other && other.type === "concept" ? " (concept)" : ""}</span>
      </button>`;
    }).join("");
  } else {
    html += `<button type="button" class="options-menu-item options-menu-item-empty interface-add-btn" data-project-id="${escapeHTML(pid)}">
      No interface contract yet
    </button>`;
  }

  html += `<button type="button" class="options-menu-item groom-settings-btn" data-project-id="${escapeHTML(pid)}">
      Grooming settings
      <span class="options-menu-sub">Groom Backlog shows above ${groomThresholdOf(project)} tickets · package budget ${groomBudgetOf(project)}</span>
    </button>`;
  html += `<button type="button" class="options-menu-item project-finalise-btn" data-admin-only data-project-id="${escapeHTML(pid)}">
      ${isProjectFinalised(project) ? "Unfreeze project…" : "Finalise project…"}
      <span class="options-menu-sub">${isProjectFinalised(project) ? "Admin only · needs a recorded reason" : "Admin only · permanent freeze"}</span>
    </button>`;
  html += finishMenuItemHTML(project);
  html += `<button type="button" class="options-menu-item options-menu-item-danger project-archive-project-btn" data-project-id="${escapeHTML(pid)}">
    Archive project
    <span class="options-menu-sub">For dropped work · no documentation</span>
  </button>`;
  return html;
}

// Moved out of the "⋮" options menu into its own header CTA, before
// + New backlog item — buried in the menu, people weren't finding it once
// they'd actually added several items and wanted to send them off.
//
// Hidden entirely (not just dimmed) when Backlog is empty — there's
// nothing for it to do until an item exists, so a dimmed-but-clickable
// button was just a dead click waiting to happen. When there IS something
// to notify about, it uses the platform's AI-gradient treatment (see the
// ph-designer skill's "AI action button" recipe — the same teal→violet
// gradient as "Launch a New Campaign") to read as the prominent, AI-driven
// action it actually is, rather than a plain ghost button.
// A fired session is asked (functions/index.js's selfReportHint) to flip
// notifyRoutine.status to "done"/"error" itself when it finishes. A run
// older than this is treated as done on the client's own initiative
// regardless — comfortably above every observed run length so far (the
// longest seen in practice was ~14 minutes) — so a session running an
// older Routine prompt without that instruction, or one that crashes
// mid-run, can never wedge the button in a permanent spinning state.
const NOTIFY_ROUTINE_STALE_MS = 75 * 60 * 1000; // matches STALL_MS in functions/notify-routine.js, which closes the record
// After this long with no report the tooltip says the ticket is "still
// building" and points at its session.
const NOTIFY_STILL_BUILDING_MS = 15 * 60 * 1000;

// Parallel builds (4 Oct 2026): a click now starts one Routine session per
// ticket (notifyRoutine.mode "per-item"), and each session reports on its
// own card (buildSession) instead of on the project. Accepts a Firestore
// timestamp or the ISO string a REST write from a session usually is.
function anyMillis(v) {
  if (!v) return 0;
  if (typeof v.toMillis === "function") return v.toMillis();
  const ms = Date.parse(v);
  return Number.isFinite(ms) ? ms : 0;
}
// Heartbeats (14 Nov 2026). A build session PATCHes buildSession.heartbeatAt,
// .phase and .attemptId when it starts, at each phase change and at least
// every 10 minutes; the card's buildAttemptId names the attempt being waited
// for, so a superseded session's beats don't count. The automation restarts a
// session on the same windows (functions/notify-routine.js): no first
// heartbeat in 10 minutes, or none for 20. A fire from before heartbeats has
// no attempt id and is judged by the old 75-minute rule alone.
const BUILD_HEARTBEAT_WARN_MS = 10 * 60 * 1000;
const BUILD_HEARTBEAT_SILENT_MS = 20 * 60 * 1000;
const BUILD_FIRST_HEARTBEAT_MS = 6 * 60 * 1000; // functions/notify-routine.js → FIRST_HEARTBEAT_MS
const BUILD_CEILING_MS = 3 * 60 * 60 * 1000;
// → null, or { ageMs, phase, warn } for the current attempt's last heartbeat.
function buildHeartbeat(item, now = Date.now()) {
  const bs = item && item.buildSession;
  const attempt = item && (item.buildAttemptId || (item.lastFire && item.lastFire.buildAttemptId));
  if (!bs || !attempt || bs.attemptId !== attempt) return null;
  const at = Math.min(anyMillis(bs.heartbeatAt), now);
  if (!at) return null;
  const phase = typeof bs.phase === "string" && bs.phase.trim() ? bs.phase.trim().slice(0, 40) : "";
  return { ageMs: now - at, phase, warn: now - at >= BUILD_HEARTBEAT_WARN_MS };
}
// "Testing · heard from 3 min ago"
function buildHeartbeatLabel(hb) {
  const mins = Math.floor(hb.ageMs / 60000);
  const phase = hb.phase ? `${hb.phase.charAt(0).toUpperCase()}${hb.phase.slice(1)}` : "Building";
  return `${phase} · heard from ${mins < 1 ? "just now" : `${mins} min ago`}`;
}
// Still beating: building, however long it has run (up to the ceiling).
function buildBeating(item, now = Date.now()) {
  const hb = buildHeartbeat(item, now);
  const fired = item && item.lastFire ? anyMillis(item.lastFire.at) : 0;
  return !!hb && hb.ageMs < BUILD_HEARTBEAT_SILENT_MS && (!fired || now - fired < BUILD_CEILING_MS);
}
// A session that was told to beat and has gone quiet: what the header's
// "Build didn't report back" chip counts, before the automation restarts it.
function buildHeartbeatSilent(item, now = Date.now()) {
  if (!item || item.status !== "backlog" || item.patchReady || (item.blocked && item.blocked.reason)) return false;
  const fire = item.lastFire;
  if (!fire || fire.status !== "started" || !fire.buildAttemptId) return false;
  const fired = anyMillis(fire.at);
  if (!fired) return false;
  const bs = item.buildSession;
  if (bs && (bs.status === "done" || bs.status === "error") && (anyMillis(bs.reportedAt) || anyMillis(bs.finishedAt)) >= fired) return false;
  const hb = buildHeartbeat(item, now);
  return hb ? hb.ageMs >= BUILD_HEARTBEAT_SILENT_MS : now - fired >= BUILD_FIRST_HEARTBEAT_MS;
}
// An in-progress record older than the stall window is stale — unless one of
// its sent tickets is still beating, which keeps it open.
function notifyRoutineStale(routine) {
  if (!routine || routine.status !== "in-progress") return false;
  const fired = tsMillis(routine.firedAt);
  if (!fired || Date.now() - fired <= NOTIFY_ROUTINE_STALE_MS) return false;
  return !(routine.sentItemIds || []).some((id) => buildBeating(allItems.find((i) => i.id === id)));
}
// The "Sent to Claude — locked" line. Once the session has sent a heartbeat it
// also says which phase it is in and how long ago it was last heard from, in
// the warning colour after 10 minutes without one.
function sentToClaudeHintHTML(item) {
  const hb = buildHeartbeat(item);
  const base = "This item was sent to Claude via Ready for Dev and is still being investigated — it's locked until a fix is packaged (or the Notify Claude session finishes)";
  if (!hb) return `<span class="in-development-hint" title="${base}">Sent to Claude — locked</span>`;
  const title = hb.warn
    ? `${base}. Its build session has not been heard from for ${Math.floor(hb.ageMs / 60000)} minutes; after 20 it is started again automatically.`
    : `${base}. Its build session reports in at least every 10 minutes.`;
  return `<span class="in-development-hint" title="${escapeHTML(title)}">Sent to Claude — locked<span class="build-heartbeat${hb.warn ? " build-heartbeat-warn" : ""}">${escapeHTML(buildHeartbeatLabel(hb))}</span></span>`;
}
// Has this one card's session finished (or the card moved on) since the click?
function perItemBuildFinished(item, routine) {
  if (!item || item.status !== "backlog" || item.patchReady) return true;
  const bs = item.buildSession;
  if (!bs || (bs.status !== "done" && bs.status !== "error")) return false;
  // reportedAt is the server's clock (functions/notify-routine.js); finishedAt
  // is the session's own guess and has been hours wrong, so it is only the
  // fallback for a report the trigger hasn't stamped yet.
  const at = anyMillis(bs.reportedAt) || anyMillis(bs.finishedAt);
  return at >= tsMillis(routine.firedAt);
}
// The sent tickets whose session never reported, for a record the server has
// stalled (or one that is past the stall window and not yet swept).
function stalledSentIds(routine) {
  if (!routine) return [];
  if (routine.status === "stalled" || (routine.status === "done" && (routine.stalledItemIds || []).length)) {
    return (routine.stalledItemIds || routine.sentItemIds || []).filter((id) => {
      const it = allItems.find((i) => i.id === id);
      return it && it.status === "backlog" && !it.patchReady && !(it.buildSession && perItemBuildFinished(it, { firedAt: routine.firedAt }));
    });
  }
  if (routine.status === "in-progress") {
    // Heartbeat-silent sessions count as soon as they go quiet; past the
    // stall window every unreported ticket does, except one still beating.
    const pastStall = !!routine.firedAt && Date.now() - tsMillis(routine.firedAt) > NOTIFY_ROUTINE_STALE_MS;
    return (routine.sentItemIds || []).filter((id) => {
      const it = allItems.find((i) => i.id === id);
      if (perItemBuildFinished(it, routine)) return false;
      return buildHeartbeatSilent(it) || (pastStall && !buildBeating(it));
    });
  }
  return [];
}
// One line per sent ticket for the Deving… tooltip.
function sentTicketStateLines(routine) {
  const elapsed = Date.now() - tsMillis(routine.firedAt);
  return (routine.sentItemIds || []).map((id) => {
    const it = allItems.find((i) => i.id === id);
    if (!it) return `${id} — removed`;
    let state;
    if (it.status !== "backlog" || it.patchReady) state = "landed";
    else if (perItemBuildFinished(it, routine)) state = "reported";
    else state = elapsed > NOTIFY_STILL_BUILDING_MS ? "still building — open session" : "building";
    return `${it.title || id} — ${state}`;
  });
}
// A per-item click is over once every card it sent has finished — not when
// the first session does, which would unlock the cards still being built.
// Any other record (an older single-session click) is over once none of the
// cards it sent is still waiting in Backlog: a card that has reached Ready
// for Testing, been approved or been deleted is not being "deved" any more,
// whatever the session did or didn't report (5 Oct 2026 — a record like that
// kept "Deving…" spinning beside Deploy to Main).
// The tickets of an in-progress, not yet stale Ready for Dev click whose
// session has not reported — what a further click must not send again.
function ticketsStillBuilding(project) {
  const routine = project && project.notifyRoutine;
  if (!routine || routine.status !== "in-progress") return [];
  if (notifyRoutineStale(routine)) return [];
  return (routine.sentItemIds || []).filter((id) => !perItemBuildFinished(allItems.find((i) => i.id === id), routine));
}

function perItemRoutineFinished(routine) {
  if (!routine) return false;
  const sent = routine.sentItemIds || [];
  if (routine.mode !== "per-item") {
    return sent.length > 0 && sent.every((id) => {
      const it = allItems.find((i) => i.id === id);
      return !it || it.status !== "backlog" || !!it.patchReady;
    });
  }
  return sent.every((id) => perItemBuildFinished(allItems.find((i) => i.id === id), routine));
}

// Which phase the project's pipeline is in, for its header CTAs. "Deving…"
// belongs to Backlog → Ready for Testing only; once the train is closing
// (first approval locks it), handed over, or a Deploy Routine is running,
// the project is deploying and only the Deploy to Main button speaks.
function projectInDeployPhase(project) {
  if (!project) return false;
  if (isTrainLocked(project)) return true;
  if (deployHandedOver(project)) return true;
  const dr = project.deployRoutine;
  if (dr?.status === "in-progress" && tsMillis(dr.firedAt) && Date.now() - tsMillis(dr.firedAt) <= DEPLOY_ROUTINE_STALE_MS) return true;
  const clickedAt = deployOptimisticClicks[project.id];
  return !!clickedAt && Date.now() - clickedAt < DEPLOY_OPTIMISTIC_STALE_MS;
}

// Every spinner on a project header ends on a clock (the *_STALE_MS values)
// as well as on a Firestore write — but the board only re-rendered on a
// write, so a run that never reported back kept spinning on screen long after
// its timeout. A light tick re-renders while any timed spinner is showing.
let timedSpinnerShown = false;
setInterval(() => {
  if (timedSpinnerShown && !document.hidden) render();
}, 30 * 1000);

// ── Closing the train (§2.8) ─────────────────────────────────────────────
// Without a lock the train never closes. An agent finishes ticket 11 while
// the first 10 are being tested, its commit lands on the branch, the card
// appears in Ready for Testing, and Deploy to Main disappears again — a
// treadmill where a project with steady build throughput can never reach a
// deployable state.
//
// The lock fires at FIRST APPROVAL, not at first test. While tickets sit
// only in Ready for Testing nothing has been committed to, so the Backlog
// stays open and builds continue — everything joining the branch is still
// under test. The moment the first ticket is approved, the train is
// closing: no new ticket may join it. Finish what's left in Ready for
// Testing (approve it, or reject it with Failed testing, which takes it off
// the branch), deploy, and the lock clears with the merge.
//
// No new copy: the two build CTAs follow the same hidden-when-not-valid
// rule every other button on this header follows. Backlog cards stay fully
// usable — add, edit, comment, delete all work; only *starting a build* is
// held.
//
// Known risk: a slow-to-test ticket holds the whole project's Backlog while
// it sits there. The way out already exists and needs nothing new — Failed
// testing sends it back and off the branch, unblocking the deploy without
// unblocking the build.
// "Finalised": a permanent freeze set by an admin (project options menu or the
// finalise_project MCP tool), distinct from the temporary train lock. A
// finalised project accepts no new backlog items and no builds; its Staff
// Kanban counterpart does not exist. See REQUIREMENTS.md → "Project freeze".
function isProjectFinalised(project) {
  return !!(project && project.finalised && typeof project.finalised === "object");
}
function finalisedMessage(project) {
  const f = project && project.finalised;
  return `${project && project.name ? project.name : "This project"} is Finalised (frozen at version ${(f && f.version) || 1}${f && f.byEmail ? " by " + f.byEmail : ""}). No new backlog items can be filed and no builds can be sent. An admin can unfreeze it from the project's ⋮ menu.`;
}
function finalisedBadgeHTML(project) {
  if (!isProjectFinalised(project)) return "";
  const f = project.finalised;
  const when = f.at && f.at.toMillis ? formatNoteAt(f.at) : "";
  const title = `Finalised v${f.version || 1}${f.byEmail ? " by " + f.byEmail : ""}${when ? " on " + when : ""}`;
  return `<span class="project-finalised-badge" title="${escapeHTML(title)}"><span class="material-symbols-outlined">lock</span>Finalised v${escapeHTML(String(f.version || 1))}</span>`;
}
async function finaliseProject(pid) {
  const project = projects.find((p) => p.id === pid);
  if (!project || !isConsoleAdmin()) return;
  const email = ((auth.currentUser && auth.currentUser.email) || "").toLowerCase();
  if (isProjectFinalised(project)) {
    const reason = await showPromptDialog("", "", { title: `Unfreeze ${project.name}?`, label: "Reason for unfreezing (recorded)", okLabel: "Unfreeze", multiline: true, rows: 3 });
    if (reason == null) return;
    if (!reason.trim()) { await showAlert("A reason is required to unfreeze a project."); return; }
    await setDoc(doc(db, "projects", pid), {
      finalised: null,
      finalisedLog: arrayUnion({ action: "unfreeze", version: project.finalised.version || 1, at: new Date(), byEmail: email, via: "board", reason: reason.trim().slice(0, 1000) }),
    }, { merge: true });
    return;
  }
  const ok = await showConfirmDialog(`Finalise ${project.name}? This is a permanent freeze: no new backlog items can be filed and no builds can be sent until an admin unfreezes it. The current artifact link is recorded as the frozen version.`, { title: "Finalise project", okLabel: "Finalise", danger: true });
  if (!ok) return;
  const log = Array.isArray(project.finalisedLog) ? project.finalisedLog : [];
  const version = log.filter((e) => e && e.action === "finalise").length + 1;
  const now = new Date();
  await setDoc(doc(db, "projects", pid), {
    finalised: { version, at: now, byEmail: email, artifactUrl: project.artifactUrl || null, artifactUpdatedAt: project.artifactUpdatedAt || null },
    finalisedLog: arrayUnion({ action: "finalise", version, at: now, byEmail: email, via: "board", artifactUrl: project.artifactUrl || null }),
  }, { merge: true });
}

// A release group's train is one train: the first approval in any member
// project locks every member's Ready for Dev (deployToFeatureNow writes the
// lock on all of them; this also reads it from any of them).
function isTrainLocked(project) {
  if (!project) return false;
  if (project.trainLocked) return true;
  return trainProjectIdsFor(project.id).some((id) => id !== project.id && (projects.find((p) => p.id === id) || {}).trainLocked);
}

// "Ships with Staff Kanban · PH Agent Console" under a member project's
// header, with the shared train's state on hover.
function releaseGroupLineHTML(project) {
  const grouped = groupedProject(project.id);
  const byId = Object.fromEntries(projects.map((p) => [p.id, p]));
  const line = shipsWithLine(grouped, byId);
  if (!line) return "";
  const onTrain = trainItemsForProject(project.id);
  const testing = onTrain.filter((i) => i.status === "ready-for-testing").length;
  const state = onTrain.length
    ? `${onTrain.length} ticket${onTrain.length === 1 ? "" : "s"} on the shared train${testing ? `, ${testing} in Ready for Testing` : ", all approved"}`
    : "Shared train empty";
  return `<div class="release-group-line" title="${escapeHTML(`One train for every project in ${grouped.releaseGroup.name}: branch ${grouped.deployBranch}. Approving in any of them locks Ready for Dev in all, and Deploy to Main from any of them ships the whole train as one PR.`)}">
    <span class="material-symbols-outlined" aria-hidden="true">merge_type</span><span>${escapeHTML(line)}</span><span class="release-group-state">${escapeHTML(state)}</span>
  </div>`;
}

// Point 5 of "Ready for Dev CTA stays hidden after all train tickets are
// deleted (stuck trainLocked)": before this, a locked project's Ready for
// Dev / Groom Backlog buttons simply weren't there, with nothing on screen
// saying why — which is exactly what made the underlying bug (the lock
// getting stuck forever with nothing left to build or deploy) invisible
// rather than obviously wrong. Shown any time isTrainLocked() is hiding
// those CTAs, so the disappearance is never silent again. Uses the
// project's own trainNote when run-backlog-automation.js has left one
// (e.g. why a merge conflicted, or why Deploy to Main found nothing to
// merge) — the same field the board already surfaces nowhere else once
// Ready for Testing/Approved for Deployment are both empty — or a generic
// explanation for the ordinary "still building/testing" case, which never
// gets a trainNote of its own.
// Self-healing Staff Kanban E2E loop: run-backlog-automation.js writes
// projects/{id}.kanbanE2e ({state, healing, flagged, detail}) for a train that
// changes backlog-tracker/ or kanban-staff-board/. Shown only once a Kanban
// suite applies; the hover is the per-suite detail.
const KANBAN_E2E_CHIPS = {
  running: ["Kanban E2E running", "autorenew"],
  healing: ["Kanban E2E healing", "build"],
  flagged: ["Kanban E2E flagged for Rob", "flag"],
  green: ["Kanban E2E green", "check_circle"],
};
function kanbanE2eChipHTML(project) {
  const k = project && project.kanbanE2e;
  const def = k && KANBAN_E2E_CHIPS[k.state];
  if (!def) return "";
  const n = Number(k.healing) || 0;
  const label = k.state === "healing" ? `Kanban E2E healing ${n} bug${n === 1 ? "" : "s"}` : def[0];
  return `<div class="kanban-e2e-chip kanban-e2e-${escapeHTML(k.state)}" title="${escapeHTML(k.detail || label)}">
    <span class="material-symbols-outlined">${def[1]}</span><span>${escapeHTML(label)}</span>
  </div>`;
}

// Why Deploy to Main is not offered (RC6wVNJJcPjNTR5hov9W): wherever the
// button is hidden or disabled the header names the reason and the next
// action, plus how long a stuck train has been stuck. The queued case already
// has its own line (deployQueuedHintHTML).
function deployGateHintHTML(project) {
  if (!project || project.id === GENERAL_PROJECT_ID) return "";
  const pid = project.id;
  const projectItems = items.filter((i) => (i.projectId || GENERAL_PROJECT_ID) === pid);
  const gate = deployGate(project, projectItems, cardStateContext(pid));
  const train = trainState(project, projectItems, Date.now(), cardStateContext(pid));
  const stuck = train.stuckReason && train.since;
  let line = "";
  let age = "";
  // Refused for an hour with nothing fixing it: say that, and the way out.
  if (train.stuckReason === "deploy-refused" && train.warn) line = train.line;
  else if (gate && gate.line && gate.kind !== "queued") { line = gate.line; if (stuck) age = ` · stuck ${ageLabel(train.ageMs)}`; }
  else if (stuck) line = train.line; // already carries its age
  if (!line) return "";
  return `<div class="deploy-gate-hint${train.warn ? " deploy-gate-hint-warn" : ""}" data-project-id="${escapeHTML(pid)}" data-gate="${escapeHTML(gate ? gate.kind : train.state)}">
    <span class="material-symbols-outlined deploy-gate-icon" aria-hidden="true">${train.warn ? "warning" : "info"}</span><span>${escapeHTML(line)}${escapeHTML(age)}</span>
  </div>`;
}

function trainLockedNoteHTML(project) {
  if (!isTrainLocked(project)) return "";
  const note = (typeof project.trainNote === "string" && project.trainNote.trim())
    || "Finish Ready for Testing and Deploy to Main to release this project's current build before starting new work on it.";
  return `<div class="train-locked-hint" title="Ready for Dev and Groom Backlog are hidden while this project's integration branch is closing out a release">
    <span class="material-symbols-outlined train-locked-icon">lock</span><span>Train locked: ${escapeHTML(note)}</span>
  </div>`;
}

// "Docs behind main": the post-merge sync (run-backlog-automation.js) records
// its outcome on projects/{id}.docsSync. Behind = the last sync was refused or
// failed (docsSync.error), or a train merged after the last successful sync.
// A project the sync has never touched (no folder, never merged) has no
// docsSync and shows nothing.
function docsBehindInfo(project) {
  const s = project && project.docsSync;
  if (!s || typeof s !== "object") return null;
  if (s.skipped) {
    const noFolder = s.skipped === "no repo folder";
    return { label: "Docs sync skipped", text: noFolder ? "Docs sync skipped: no repo folder — set it on the Docs page." : `Docs sync skipped: ${String(s.skipped)}.` };
  }
  if (s.error) return { text: String(s.error) };
  const merge = project.lastMergeCommit;
  if (merge && s.mergeCommit !== merge && tsMillis(s.syncedAt) < tsMillis(project.lastMergeAt)) {
    return { text: `main moved to ${String(merge).slice(0, 7)} but Requirements/README were last synced at ${String(s.mergeCommit || "an unknown commit").slice(0, 7)}.` };
  }
  return null;
}

function docsBehindChipHTML(project) {
  const info = docsBehindInfo(project);
  if (!info) return "";
  return `<button type="button" class="docs-behind-chip project-docs-btn" data-project-id="${escapeHTML(project.id)}" title="${escapeHTML(info.text)} Click to open the Docs page.">
    <span class="material-symbols-outlined docs-behind-icon">sync_problem</span><span>${escapeHTML(info.label || "Docs behind main")}</span>
  </button>`;
}

// A session that never reported: say so, instead of the spinner ending and the
// button silently turning back into "Ready for Dev". Links to the first such
// card, whose notes say which session to open.
function notifyStalledChipHTML(project) {
  if (projectInDeployPhase(project)) return "";
  const ids = stalledSentIds(project.notifyRoutine);
  if (!ids.length) return "";
  return `<a href="#item-${escapeHTML(ids[0])}" class="notify-claude-btn notify-claude-btn-working notify-claude-btn-clickable notify-claude-stalled" title="${ids.length} ticket(s) sent to Claude went quiet or never reported back — a silent build is started again automatically; open the card's notes">
    <span class="material-symbols-outlined notify-claude-icon">warning</span>
    <span class="notify-claude-label">Build didn&rsquo;t report back</span>
    <span class="notify-claude-count-pill">${ids.length}</span>
  </a>`;
}

function notifyClaudeButtonHTML(project) {
  return notifyStalledChipHTML(project) + buildOrderNoticeHTML(project) + notifyClaudeButtonCore(project);
}

// Build order: what the last Ready for Dev click held or queued ("1 started.
// 2 held: they need X, which was not sent."), for two hours after the click,
// so a person can send X rather than wonder why two cards didn't start.
function buildOrderNoticeHTML(project) {
  if (projectInDeployPhase(project)) return "";
  const bo = project.notifyRoutine && project.notifyRoutine.buildOrder;
  if (!bo || !bo.summary) return "";
  const at = tsMillis(bo.at);
  if (!at || Date.now() - at > 2 * 60 * 60 * 1000) return "";
  return `<span class="order-chip order-chip-click" title="${escapeHTML(bo.summary)}"><span class="material-symbols-outlined">queue</span><span class="order-chip-label">${escapeHTML(bo.summary)}</span></span>`;
}

function notifyClaudeButtonCore(project) {
  const pid = project.id;
  const routine = project.notifyRoutine;
  const firedMs = routine ? tsMillis(routine.firedAt) : 0;
  const isStale = notifyRoutineStale(routine);
  // A build in flight is a Backlog-phase state. Once the project is
  // deploying, this button is gone whatever an old notifyRoutine record says
  // — the Deploy to Main button carries the state from here.
  if (projectInDeployPhase(project)) return "";
  const inProgress = routine?.status === "in-progress" && !isStale && !perItemRoutineFinished(routine);

  // The real notifyRoutine doc always wins the moment it arrives; this only
  // covers the gap between the click and that Cloud Function write landing.
  const clickedAt = notifyOptimisticClicks[pid];
  const optimisticPending = !inProgress && clickedAt && (Date.now() - clickedAt) < NOTIFY_OPTIMISTIC_STALE_MS;
  if (clickedAt && !optimisticPending) delete notifyOptimisticClicks[pid];

  if (!inProgress && !optimisticPending) {
    // A release is closing on this project's integration branch — see
    // isTrainLocked. Same hidden-when-the-action-isn't-valid rule as the
    // empty-Backlog case right below it.
    if (isTrainLocked(project) || isProjectFinalised(project)) return "";
    const backlogCount = backlogCountForProject(pid);
    if (!backlogCount) return waitingOnAnswerChipHTML(pid);
    // A non-empty selection (see the Backlog column's own checkboxes)
    // narrows this click to just those items instead of the whole column —
    // reflected here so it's clear before clicking what's about to be sent.
    const selectedCount = items.filter((i) =>
      (i.projectId || GENERAL_PROJECT_ID) === pid && isBuildableBacklogItem(i) && getSelectedSet(pid).has(i.id)
    ).length;
    const label = selectedCount ? `Ready for Dev — ${selectedCount} selected` : "Ready for Dev";
    return `<button type="button" class="notify-claude-btn project-notify-btn" data-project-id="${escapeHTML(pid)}">
      <span class="material-symbols-outlined notify-claude-icon">auto_awesome</span>
      <span class="notify-claude-label">${label}</span>
      <span class="notify-claude-count-pill">${selectedCount || backlogCount}</span>
    </button>`;
  }

  timedSpinnerShown = true;
  if (optimisticPending) {
    // Pressed, but notifyRoutine hasn't landed yet — no item count, no
    // session to link to. Same spinner treatment as the real "Working…"
    // state below so pressing the button visibly does something at once.
    return `<button type="button" class="notify-claude-btn notify-claude-btn-working" disabled title="Sending to Claude&hellip;">
      <span class="notify-claude-spinner"></span>
      <span class="notify-claude-label">Working&hellip;</span>
    </button>`;
  }

  // In progress: the main button reflects the batch already sent (fixed
  // count, disabled, spinning); anything added to Backlog since that click
  // surfaces as its own small, still-clickable CTA rather than being folded
  // into a count that would otherwise conflate "already being worked" with
  // "brand new."
  const sentIds = new Set(routine.sentItemIds || []);
  const newCount = items.filter((i) =>
    (i.projectId || GENERAL_PROJECT_ID) === pid && isBuildableBacklogItem(i) && !sentIds.has(i.id)
  ).length;

  // "Confirmation from Claude" = the Routine fire actually resolved with a
  // session — before that, there's nothing to link to yet, so the button
  // stays a disabled "Working…". Once a session exists, the button itself
  // becomes the "View session" link (copy flips to "Deving…") instead of a
  // separate link sitting next to a disabled button.
  const perItem = routine.mode === "per-item";
  const itemCountLabel = perItem
    // One session per ticket: show how many of them have reported so far.
    ? `${[...sentIds].filter((id) => perItemBuildFinished(allItems.find((i) => i.id === id), routine)).length}/${sentIds.size}`
    : (routine.itemCount || sentIds.size);
  const confirmed = !!routine.sessionUrl;
  const elapsedMin = firedMs ? Math.max(0, Math.floor((Date.now() - firedMs) / 60000)) : null;
  const elapsedLabel = perItem && elapsedMin !== null ? ` &middot; ${elapsedMin} min` : "";
  const tooltipLines = perItem ? sentTicketStateLines(routine).join("\n") : "";
  const mainBtnInner = `
    <span class="notify-claude-spinner"></span>
    <span class="notify-claude-label">${confirmed ? "Deving&hellip;" : "Working&hellip;"}${elapsedLabel}</span>
    <span class="notify-claude-count-pill">${itemCountLabel}</span>`;
  const mainBtn = confirmed
    ? `<a href="${escapeHTML(safeHttpUrl(routine.sessionUrl))}" target="_blank" rel="noopener" class="notify-claude-btn notify-claude-btn-working notify-claude-btn-clickable" title="${perItem ? escapeHTML(`${itemCountLabel} finished — this opens the first session\n${tooltipLines}`) : `View the Claude Code session working through the ${itemCountLabel} item(s) sent`}">${mainBtnInner}</a>`
    : `<button type="button" class="notify-claude-btn notify-claude-btn-working" disabled title="A Claude Code session is working through the ${itemCountLabel} item(s) sent">${mainBtnInner}</button>`;

  const newBtn = newCount
    ? `<button type="button" class="notify-claude-btn project-notify-btn" data-project-id="${escapeHTML(pid)}">
        <span class="material-symbols-outlined notify-claude-icon">auto_awesome</span>
        <span class="notify-claude-label">Ready for Dev — ${newCount} new</span>
      </button>`
    : "";

  return mainBtn + newBtn;
}

// Same as NOTIFY_ROUTINE_STALE_MS above, but for the "Deploy to Main"
// button's own project.deployRoutine.
const DEPLOY_ROUTINE_STALE_MS = 20 * 60 * 1000;

// Same "Notify Claude" gradient action, but for the opposite end of the
// pipeline: items already tested and confirmed "Approved for Deployment"
// (ready-to-publish) that are just waiting for someone to actually merge
// their PRs to main. Same hidden-when-nothing-to-do rule as the Backlog
// button above — there's nothing for this to do until a card reaches that
// column. Mirrors notifyClaudeButtonHTML's spinner/session-link treatment
// via project.deployRoutine (written by notifyOnProjectReadyToDeploy) —
// before this, clicking "Deploy to Main" gave no ongoing feedback at all
// (a one-time alert dialog, then the button looked exactly like it hadn't been
// clicked), so an in-flight deploy was indistinguishable from an unclicked
// one. See cardHTML's own isDeploying for the matching per-item card lock.
// The Routine's "done" report is the hand-over (4 Oct 2026): the pipeline
// sets trainReady, opens the train PR, waits for CI and merges. All of that
// happens after the Routine has finished, and the button used to reappear as
// a fresh "Deploy to Main" the moment the Routine said "done" — so the train
// looked stopped, and a second click started the whole thing over. Until the
// pipeline has consumed this click (deployRequestHandledAt) or 30 minutes
// pass, a handed-over train shows as deploying.
const DEPLOY_HANDOVER_STALE_MS = 30 * 60 * 1000;
function deployHandedOver(project) {
  if (project.trainReady === true) return true;
  if (project.trainStatus === "deploying" || project.trainStatus === "awaiting-human-merge") return true;
  const requested = anyMillis(project.deployNotifyRequestedAt);
  const routine = project.deployRoutine;
  if (!requested || !routine || routine.status !== "done") return false;
  if (anyMillis(project.deployRequestHandledAt) >= requested) return false;
  if (anyMillis(routine.finishedAt) < requested && anyMillis(routine.firedAt) < requested) return false;
  return Date.now() - requested < DEPLOY_HANDOVER_STALE_MS;
}

function deployNotifyButtonHTML(project) {
  const pid = project.id;
  const routine = project.deployRoutine;
  const firedMs = routine ? tsMillis(routine.firedAt) : 0;
  const isStale = routine?.status === "in-progress" && firedMs && (Date.now() - firedMs) > DEPLOY_ROUTINE_STALE_MS;
  // A session past the 20 minutes that the pipeline is still waiting for (it
  // sends heartbeats) is still deploying, and a click would be refused: no
  // live button for it.
  const inProgress = routine?.status === "in-progress" && (!isStale || deployClickPending(project));

  if (!inProgress && deployHandedOver(project)) {
    // The pipeline holds an approved deploy until the train's own tests pass
    // (trainTestGate in run-backlog-automation.js); say which, not "Deploying".
    const holdNote = escapeHTML(project.trainNote || "");
    // Held in the deploy queue behind a related train (wPoSOXfp8Em06Vzp3Cz7):
    // nothing is tested or bumped yet; it starts by itself when that merges.
    if (project.trainHold === "queued") {
      return `<button type="button" class="notify-claude-btn notify-claude-btn-working" disabled title="${holdNote}">
      <span class="material-symbols-outlined notify-claude-icon">schedule</span>
      <span class="notify-claude-label">Queued&hellip;</span>
    </button>`;
    }
    if (project.trainHold === "tests-red") {
      return `<button type="button" class="notify-claude-btn" disabled title="${holdNote}">
      <span class="material-symbols-outlined notify-claude-icon">error</span>
      <span class="notify-claude-label">Tests failing</span>
    </button>`;
    }
    timedSpinnerShown = true;
    if (project.trainHold === "tests-running") {
      return `<button type="button" class="notify-claude-btn notify-claude-btn-working" disabled title="${holdNote}">
      <span class="notify-claude-spinner"></span>
      <span class="notify-claude-label">Waiting for tests&hellip;</span>
    </button>`;
    }
    const awaitingHuman = project.trainStatus === "awaiting-human-merge";
    const label = awaitingHuman ? "Waiting for merge&hellip;" : "Deploying&hellip;";
    const title = awaitingHuman
      ? "The train PR changes workflow files, so a person has to merge it on GitHub."
      : "Verified — the pipeline is opening the train PR, waiting for its checks and merging it. No need to click again.";
    return `<button type="button" class="notify-claude-btn notify-claude-btn-working" disabled title="${title}">
      <span class="notify-claude-spinner"></span>
      <span class="notify-claude-label">${label}</span>
    </button>`;
  }

  // Same click-to-doc-write bridge as notifyClaudeButtonHTML's
  // notifyOptimisticClicks — covers the gap before deployRoutine lands.
  const clickedAt = deployOptimisticClicks[pid];
  const optimisticPending = !inProgress && clickedAt && (Date.now() - clickedAt) < DEPLOY_OPTIMISTIC_STALE_MS;
  if (clickedAt && !optimisticPending) delete deployOptimisticClicks[pid];
  if (inProgress || optimisticPending) timedSpinnerShown = true;

  if (!inProgress && !optimisticPending) {
    // Same hidden-when-nothing-to-do rule as always; what changed is what
    // counts as "something to do". The project builds onto one branch, so
    // merging it ships everything on it — the button is offered only when
    // every ticket on the train is approved, i.e. Approved for Deployment
    // has cards and Ready for Testing is empty for this project.
    //
    // Accepted trade-off: with 8 approved and 2 still testing, the button is
    // simply absent and nothing on screen names the 2 as the blocker. Those
    // 2 cards are sitting visibly in Ready for Testing with their own CTAs,
    // which is the board telling the story without new copy.
    if (pendingTrainRevertsForProject(pid).length) return "";
    const onTrain = trainItemsForProject(pid);
    const deployCount = onTrain.length
      ? (onTrain.every((i) => i.status === "ready-to-publish") ? onTrain.length : 0)
      : legacyDeployItemsForProject(pid).length;
    // A release group's shared train held only by another member project:
    // this project's own column is fully approved, so say what it waits for
    // ("Waiting for Staff Kanban: <title> is in Ready for Testing") instead
    // of leaving the button silently absent.
    if (!deployCount && onTrain.length && trainProjectIdsFor(pid).length > 1) {
      const byId = Object.fromEntries(projects.map((p) => [p.id, p]));
      const readiness = trainReadiness(groupedProject(pid), items, byId);
      if (readiness.heldByOtherProject && readiness.reason) {
        return `<button type="button" class="notify-claude-btn deploy-notify-btn deploy-held-by-group" disabled aria-disabled="true" title="${escapeHTML(`${readiness.reason}. Deploy to Main ships the whole shared train, so it waits for every project in the group.`)}">
      <span class="material-symbols-outlined notify-claude-icon">hourglass_top</span>
      <span class="notify-claude-label">Deploy to Main</span>
      <span class="notify-claude-count-pill">${onTrain.filter((i) => i.status === "ready-to-publish").length}</span>
    </button><span class="deploy-held-reason">${escapeHTML(readiness.reason)}</span>`;
      }
    }
    if (!deployCount) return "";
    // The train's required check is red (run-backlog-automation.js's
    // reportTrainTestResults sets trainTestsRed): merging would only park
    // the train on a red PR, as PR #335 did on 7 Oct 2026. The cards carry
    // the failing run's link; the button comes back when the run is green.
    const red = Object.keys(project.trainTestsRed || {});
    if (red.length) {
      return `<button type="button" class="notify-claude-btn" disabled title="${escapeHTML(`Deploy to Main is withheld: ${red.join(" and ")} failed on this project's train. Each ticket's notes link the failing run. Fix it, or send the ticket that broke it back with Failed testing — the button returns once the tests pass.`)}">
      <span class="material-symbols-outlined notify-claude-icon">error</span>
      <span class="notify-claude-label">Tests failing</span>
    </button>`;
    }
    // Refused, and nothing on the train has changed since (a1url1yfUzDeQ2TIRPyZ,
    // 23 Dec 2026): not offered again, because the same click gets the same
    // refusal. The line under the header says why and what clears it
    // (deployGateHintHTML; deployWithheld in card-state.js). Nor while a fix for this
    // release is still to land, so the release's Backlog tickets are asked about too.
    const release = trainProjectIdsFor(pid);
    if (deployWithheld(project, items.filter((i) => release.includes(i.projectId || GENERAL_PROJECT_ID)))) return "";
    // The last Deploy to Main stopped on a merge conflict (20 Oct 2026):
    // the button used to come straight back as an ordinary "Deploy to Main",
    // so each click looked unheard and hit the same conflict. Say so, with
    // the pipeline's own reason on hover — the pipeline retries by itself
    // once the branch or main changes, and a click still retries now.
    // A train carrying agent tickets deploys only under their owner's own
    // Routine, on the owner's click (functions/owner-firing.js).
    // Deploy to Main is the deployment owner's, and admins' (approval routing).
    if (!canDeployHere(pid)) {
      const owner = normRoleEmail(projectDocFor(pid).deploymentOwnerEmail);
      const mine = ownDeployProjectsInGroup(approvalViewer(), trainProjectIdsFor(pid).filter((id) => id !== pid).map(projectDocFor));
      let why = owner
        ? `Deploy to Main is run by this project's deployment owner (${owner}) or an admin.`
        : "This project has no deployment owner, so an admin runs Deploy to Main. An admin can name one on the project's Docs page → Members.";
      if (mine.length) why += ` This release shares one train with ${mine.map((p) => p.name || p.id).join(", ")}, where you are the deployment owner: deploy it from there.`;
      return `<button type="button" class="notify-claude-btn deploy-notify-btn deploy-owner-only" disabled aria-disabled="true" title="${escapeHTML(why)}">
      <span class="material-symbols-outlined notify-claude-icon">lock</span>
      <span class="notify-claude-label">Deploy to Main</span>
      <span class="notify-claude-count-pill">${deployCount}</span>
    </button>`;
    }
    const deployPool = onTrain.length ? onTrain : legacyDeployItemsForProject(pid);
    const deployBlock = deployPool.some((i) => ticketOwner(i)) ? deployOwnerBlock(deployPool, viewerFireState()) : null;
    if (deployBlock) {
      return `<span class="owner-fire-gate"><button type="button" class="notify-claude-btn deploy-notify-btn" disabled aria-disabled="true" title="${escapeHTML(deployBlock.message)}">
      <span class="material-symbols-outlined notify-claude-icon">rocket_launch</span>
      <span class="notify-claude-label">Deploy to Main</span>
      <span class="notify-claude-count-pill">${deployCount}</span>
    </button>${ownerFireInfoHTML(deployBlock)}</span>`;
    }
    if (project.trainStatus === "conflict") {
      const why = project.trainNote || "The last Deploy to Main stopped on a merge conflict.";
      return `<button type="button" class="notify-claude-btn deploy-notify-btn deploy-notify-btn-conflict" data-project-id="${escapeHTML(pid)}" title="${escapeHTML(`${why}\n\nClick to try again.`)}">
      <span class="material-symbols-outlined notify-claude-icon">warning</span>
      <span class="notify-claude-label">Deploy blocked — retry</span>
      <span class="notify-claude-count-pill">${deployCount}</span>
    </button>`;
    }
    return `<button type="button" class="notify-claude-btn deploy-notify-btn" data-project-id="${escapeHTML(pid)}">
      <span class="material-symbols-outlined notify-claude-icon">rocket_launch</span>
      <span class="notify-claude-label">Deploy to Main</span>
      <span class="notify-claude-count-pill">${deployCount}</span>
    </button>`;
  }

  if (optimisticPending) {
    return `<button type="button" class="notify-claude-btn notify-claude-btn-working" disabled title="Sending to Claude&hellip;">
      <span class="notify-claude-spinner"></span>
      <span class="notify-claude-label">Working&hellip;</span>
    </button>`;
  }

  const itemCountLabel = routine.itemCount || deployReadyCountForProject(pid);
  const confirmed = !!routine.sessionUrl;
  const mainBtnInner = `
    <span class="notify-claude-spinner"></span>
    <span class="notify-claude-label">${confirmed ? "Deploying&hellip;" : "Working&hellip;"}</span>
    <span class="notify-claude-count-pill">${itemCountLabel}</span>`;
  return confirmed
    ? `<a href="${escapeHTML(safeHttpUrl(routine.sessionUrl))}" target="_blank" rel="noopener" class="notify-claude-btn notify-claude-btn-working notify-claude-btn-clickable" title="View the Claude Code session merging the ${itemCountLabel} item(s) sent">${mainBtnInner}</a>`
    : `<button type="button" class="notify-claude-btn notify-claude-btn-working" disabled title="A Claude Code session is merging the ${itemCountLabel} item(s) sent">${mainBtnInner}</button>`;
}

// Same as NOTIFY_ROUTINE_STALE_MS/DEPLOY_ROUTINE_STALE_MS above, but for the
// Backlog column's own "Groom Backlog" CTA and its project.groomRoutine.
const GROOM_ROUTINE_STALE_MS = 20 * 60 * 1000;

// "Groom Backlog" — lives in the Backlog column's own header (see
// projectSectionHTML), not the project-wide header-actions row, since this
// is scoped to that one column only. Same gradient AI-action treatment and
// spinner/session-link mechanism as notifyClaudeButtonHTML/
// deployNotifyButtonHTML above (project.groomRoutine, written by
// notifyOnProjectReadyForGrooming reacting to groomRequestedAt) — reused
// as-is rather than inventing a new look for a third variant. Unlike the
// other two, there's no "selection" or "new items since the click" concept
// here: a groom request is deliberately simple — classify and summarize
// whatever's in Backlog right now, nothing more — see
// ROUTINE_INSTRUCTIONS.md's own "Groom Backlog" flow section. Hidden
// entirely when there's nothing left to groom — Backlog is empty, or every
// remaining item is already locked into development (patchReady already
// true, mid-fix rather than awaiting grooming) — same "nothing to do yet"
// rule as the other two CTAs.
function groomNotifyButtonHTML(project) {
  const pid = project.id;
  const routine = project.groomRoutine;
  const firedMs = routine ? tsMillis(routine.firedAt) : 0;
  const isStale = routine?.status === "in-progress" && firedMs && (Date.now() - firedMs) > GROOM_ROUTINE_STALE_MS;
  const inProgress = routine?.status === "in-progress" && !isStale;

  // Same click-to-doc-write bridge as notifyClaudeButtonHTML's
  // notifyOptimisticClicks — covers the gap before groomRoutine lands.
  const clickedAt = groomOptimisticClicks[pid];
  const optimisticPending = !inProgress && clickedAt && (Date.now() - clickedAt) < GROOM_OPTIMISTIC_STALE_MS;
  if (clickedAt && !optimisticPending) delete groomOptimisticClicks[pid];

  if (!inProgress && !optimisticPending) {
    // Held for the same reason Ready for Dev is — see isTrainLocked.
    if (isTrainLocked(project)) return "";
    const groomableCount = groomableCountForProject(pid);
    if (!groomableCount) return "";
    // Only worth grooming once the Backlog outgrows the project's threshold.
    if (!groomButtonVisible(groomableCount, project.groomThreshold)) return "";
    // Other members' agent tickets are left out of a groom; when that leaves
    // nothing this viewer may groom, the button says why instead.
    const groomPool = items.filter((i) => (i.projectId || GENERAL_PROJECT_ID) === pid && i.status === "backlog" && !i.patchReady && !scheduleWaiting(i));
    const groomBlock = groomPool.some((i) => ticketOwner(i)) ? groomOwnerBlock(groomPool, viewerFireState()) : null;
    if (groomBlock) {
      return `<span class="owner-fire-gate"><button type="button" class="notify-claude-btn groom-notify-btn" disabled aria-disabled="true" title="${escapeHTML(groomBlock.message)}">
      <span class="material-symbols-outlined notify-claude-icon">content_cut</span>
      <span class="notify-claude-label">Groom Backlog</span>
      <span class="notify-claude-count-pill">${groomableCount}</span>
    </button>${ownerFireInfoHTML(groomBlock)}</span>`;
    }
    return `<button type="button" class="notify-claude-btn groom-notify-btn" data-project-id="${escapeHTML(pid)}" title="Classify and summarize every item currently in Backlog — doesn't implement anything">
      <span class="material-symbols-outlined notify-claude-icon">content_cut</span>
      <span class="notify-claude-label">Groom Backlog</span>
      <span class="notify-claude-count-pill">${groomableCount}</span>
    </button>`;
  }

  if (optimisticPending) {
    return `<button type="button" class="notify-claude-btn notify-claude-btn-working" disabled title="Sending to Claude&hellip;">
      <span class="notify-claude-spinner"></span>
      <span class="notify-claude-label">Working&hellip;</span>
    </button>`;
  }

  const itemCountLabel = routine.itemCount || backlogCountForProject(pid);
  const confirmed = !!routine.sessionUrl;
  const mainBtnInner = `
    <span class="notify-claude-spinner"></span>
    <span class="notify-claude-label">${confirmed ? "Grooming&hellip;" : "Working&hellip;"}</span>
    <span class="notify-claude-count-pill">${itemCountLabel}</span>`;
  return confirmed
    ? `<a href="${escapeHTML(safeHttpUrl(routine.sessionUrl))}" target="_blank" rel="noopener" class="notify-claude-btn notify-claude-btn-working notify-claude-btn-clickable" title="View the Claude Code session grooming the ${itemCountLabel} item(s) in Backlog">${mainBtnInner}</a>`
    : `<button type="button" class="notify-claude-btn notify-claude-btn-working" disabled title="A Claude Code session is grooming the ${itemCountLabel} item(s) in Backlog">${mainBtnInner}</button>`;
}

const REVIEW_ROUTINE_STALE_MS = 30 * 60 * 1000;

// "Review Batch" — the post-build code-review gate (ph-reviewer skill).
// Lives in the Ready for Testing column's header: reviewing runs after
// build and before the Approved for Deployment gate. Pressing it defines
// the batch — every built, not-yet-reviewed ticket in this project, taken
// together. Same spinner/session-link mechanism as groomNotifyButtonHTML
// (project.reviewRoutine, written by notifyOnProjectReviewBatch reacting
// to reviewRequestedAt). Hidden when nothing is waiting for review.
function reviewBatchButtonHTML(project) {
  const pid = project.id;
  const routine = project.reviewRoutine;
  const firedMs = routine ? tsMillis(routine.firedAt) : 0;
  const isStale = routine?.status === "in-progress" && firedMs && (Date.now() - firedMs) > REVIEW_ROUTINE_STALE_MS;
  const inProgress = routine?.status === "in-progress" && !isStale;

  const clickedAt = reviewOptimisticClicks[pid];
  const optimisticPending = !inProgress && clickedAt && (Date.now() - clickedAt) < REVIEW_OPTIMISTIC_STALE_MS;
  if (clickedAt && !optimisticPending) delete reviewOptimisticClicks[pid];

  if (!inProgress && !optimisticPending) {
    const reviewableCount = reviewableCountForProject(pid);
    if (!reviewableCount) return "";
    return `<button type="button" class="notify-claude-btn review-batch-btn" data-project-id="${escapeHTML(pid)}" title="Review every built, not-yet-reviewed ticket together with the ph-reviewer skill before it goes to deployment">
      <span class="material-symbols-outlined notify-claude-icon">rule</span>
      <span class="notify-claude-label">Review Batch</span>
      <span class="notify-claude-count-pill">${reviewableCount}</span>
    </button>`;
  }

  if (optimisticPending) {
    return `<button type="button" class="notify-claude-btn notify-claude-btn-working" disabled title="Sending to Claude&hellip;">
      <span class="notify-claude-spinner"></span>
      <span class="notify-claude-label">Working&hellip;</span>
    </button>`;
  }

  const itemCountLabel = routine.itemCount || reviewableCountForProject(pid);
  const confirmed = !!routine.sessionUrl;
  const mainBtnInner = `
    <span class="notify-claude-spinner"></span>
    <span class="notify-claude-label">${confirmed ? "Reviewing&hellip;" : "Working&hellip;"}</span>
    <span class="notify-claude-count-pill">${itemCountLabel}</span>`;
  return confirmed
    ? `<a href="${escapeHTML(safeHttpUrl(routine.sessionUrl))}" target="_blank" rel="noopener" class="notify-claude-btn notify-claude-btn-working notify-claude-btn-clickable" title="View the Claude Code session reviewing the ${itemCountLabel} ticket(s) in this batch">${mainBtnInner}</a>`
    : `<button type="button" class="notify-claude-btn notify-claude-btn-working" disabled title="A Claude Code session is reviewing the ${itemCountLabel} ticket(s) in this batch">${mainBtnInner}</button>`;
}


// "Run E2E" — the project's one-click end-to-end test run, plus the status
// chip for its last result. Opt-in per project (projects/{id}.e2eEnabled,
// with <repoFolder>/e2e.config.json declaring the steps). The press writes
// e2eRequestedAt + e2eRequestedMode, watched by notifyOnProjectRunE2E (see
// ../functions/index.js); the Routine runs scripts/e2e-run.mjs — the same
// script CI calls — and writes projects/{id}.e2eStatus, which the chip reads.
const E2E_MODES = [
  ["quick", "Quick", "Runs 1\u20135 + full suites"],
  ["full", "Full", "Quick + journey + bench with thresholds"],
  ["journey", "Journey only", "The end-to-end journey run"],
];
function e2eStatusChipHTML(project) {
  const st = project.e2eStatus;
  if (!st || !st.runAt) return "";
  const pass = st.pass || 0, fail = st.fail || 0, gap = st.gap || 0;
  const kind = fail > 0 ? "red" : (pass > 0 ? "green" : "grey");
  const icon = kind === "red" ? "error" : (kind === "green" ? "check_circle" : "help");
  const when = (tsMillis(st.runAt) ? new Date(tsMillis(st.runAt)) : new Date(st.runAt)).toLocaleString();
  const lines = [`${st.mode || "quick"} run ${when}${st.commit ? " @ " + st.commit : ""}`]
    .concat((st.breakdown || []).map((b) => `${b.label || b.id}: ${b.status === "skipped" ? "not configured" : `${b.pass || 0} pass, ${b.fail || 0} fail, ${b.gap || 0} gap`}`));
  if (st.ticketsFiled) lines.push(`${st.ticketsFiled} ticket(s) filed`);
  const label = `${pass} pass \u00b7 ${fail} fail \u00b7 ${gap} gap`;
  const inner = `<span class="material-symbols-outlined">${icon}</span>E2E ${label}`;
  const title = escapeHTML(lines.join("\n"));
  const url = safeHttpUrl(st.resultsUrl || "");
  return url
    ? `<a class="e2e-chip e2e-chip-${kind}" href="${escapeHTML(url)}" target="_blank" rel="noopener" title="${title}">${inner}</a>`
    : `<span class="e2e-chip e2e-chip-${kind}" title="${title}">${inner}</span>`;
}
function e2eButtonHTML(project) {
  if (!project.e2eEnabled && !project.e2eStatus) return "";
  const pid = project.id;
  const routine = project.e2eRoutine;
  const firedMs = routine ? tsMillis(routine.firedAt) : 0;
  const inProgress = routine?.status === "in-progress" && !(firedMs && (Date.now() - firedMs) > E2E_ROUTINE_STALE_MS);
  const clickedAt = e2eOptimisticClicks[pid];
  const optimistic = !inProgress && clickedAt && (Date.now() - clickedAt) < REVIEW_OPTIMISTIC_STALE_MS;
  if (clickedAt && !optimistic) delete e2eOptimisticClicks[pid];
  const chip = e2eStatusChipHTML(project);
  const err = routine?.status === "error" && routine.errorMessage
    ? `<span class="e2e-chip e2e-chip-red" title="${escapeHTML(routine.errorMessage)}"><span class="material-symbols-outlined">error</span>E2E run failed to start</span>` : "";
  if (inProgress || optimistic) {
    const inner = `<span class="notify-claude-spinner"></span><span class="notify-claude-label">${inProgress ? "Testing&hellip;" : "Working&hellip;"}</span>`;
    const su = inProgress && routine.sessionUrl ? safeHttpUrl(routine.sessionUrl) : "";
    return chip + (su
      ? `<a href="${escapeHTML(su)}" target="_blank" rel="noopener" class="notify-claude-btn notify-claude-btn-working notify-claude-btn-clickable" title="View the Claude Code session running the ${escapeHTML(routine.mode || "")} E2E run">${inner}</a>`
      : `<button type="button" class="notify-claude-btn notify-claude-btn-working" disabled>${inner}</button>`);
  }
  const items = E2E_MODES.map(([m, label, desc]) =>
    `<button type="button" class="options-menu-item e2e-run-btn" data-project-id="${escapeHTML(pid)}" data-mode="${m}"><strong>${label}</strong><span class="e2e-mode-desc">${desc}</span></button>`).join("");
  return `${chip}${err}<div class="project-options e2e-run-wrap">
    <button type="button" class="notify-claude-btn project-options-btn e2e-menu-btn" data-project-id="${escapeHTML(pid)}" aria-haspopup="true" title="Run the end-to-end tests with the same scripts CI uses; files a ticket per failing case">
      <span class="material-symbols-outlined notify-claude-icon">fact_check</span><span class="notify-claude-label">Run E2E</span>
    </button>
    <div class="project-options-menu" hidden>${items}</div>
  </div>`;
}

function reviewBatchInlineHTML(project) {
  const btn = reviewBatchButtonHTML(project);
  return btn ? `<span class="col-groom-inline">${btn}</span>` : "";
}

// Merges the Groom Backlog CTA into the Backlog column's own header row,
// in place of the plain count (see .col-groom-inline in styles.css) — the
// mobile-only treatment this started as (JHY0F2AdMSjtL4WU8F2K) is now how
// it looks at every viewport width (eST3jOS85Mtl8KMgpOH0): a separate
// .col-groom-row under the header cost a full extra row of vertical space
// for something that's really one action ("here's what's waiting, tap to
// groom it"), and there's no reason that was only worth fixing on a phone.
function groomBacklogInlineHTML(project) {
  const btn = groomNotifyButtonHTML(project);
  return btn ? `<span class="col-groom-inline">${btn}</span>` : "";
}

// The middle stage, between "Ready for Dev" and "Deploy to Main": moves
// individually-confirmed-tested items from Ready for Testing onto their
// feature branch (ready-to-publish) in one batch click, instead of each
// "Confirm tested" click advancing its own card immediately — see cardHTML's
// own comment on why that one-at-a-time behavior was wrong. Purely a client
// Firestore batch write (deployToFeature() below), no Routine/Cloud
// Function involved — the feature branch/PR already exists from the
// Backlog stage, this just advances the board's own status once a human
// has actually looked at (a batch of) it.
function deployToFeatureButtonHTML(project) {
  const pid = project.id;
  // Ticked items only — no "an empty selection means everything" fallback
  // here, unlike the Backlog column's own Ready for Dev button. That
  // asymmetry is deliberate: over-firing a build is cheap, over-approving a
  // release is not, and with no tick and no testPassed flag an empty
  // selection carries no signal that anyone looked at anything at all.
  // Nothing ticked therefore means nothing to do, so the button hides —
  // exactly what it did before when nothing had been confirmed tested.
  const count = deploySelectedCountForProject(pid);
  if (!count) return "";
  // Offered only once every ticked ticket's train tests are green: a ticket
  // whose tests are still running, failed or not run keeps the CTA hidden.
  if (approvalWarningLines(selectedTrainCardsForProject(pid)).length) return "";
  return `<button type="button" class="notify-claude-btn deploy-to-feature-btn" data-project-id="${escapeHTML(pid)}">
    <span class="material-symbols-outlined notify-claude-icon">merge_type</span>
    <span class="notify-claude-label">Approved for Deployment — ${count} selected</span>
    <span class="notify-claude-count-pill">${count}</span>
  </button>`;
}

// The project-header "Archive selected" CTA — only when at least one Merged
// to Main (Live) card is ticked, same hide-when-nothing-to-do rule as
// deployToFeatureButtonHTML above.
function archiveSelectedButtonHTML(project) {
  const pid = project.id;
  const count = archiveSelectedCountForProject(pid);
  if (!count) return "";
  return `<button type="button" class="notify-claude-btn archive-selected-btn" data-project-id="${escapeHTML(pid)}">
    <span class="material-symbols-outlined notify-claude-icon">inventory_2</span>
    <span class="notify-claude-label">Archive selected — ${count}</span>
    <span class="notify-claude-count-pill">${count}</span>
  </button>`;
}

// ── Deployment grouping ─────────────────────────────────────────────────────
// Cards that will ship in one deployment are drawn bracketed together, in
// place in the column they're already in. That's the whole feature: a UI
// grouping of existing cards, with no separate page, no menu entry, nothing
// to manage and nothing extra stored.
//
// A group's identity is the thing that already makes two cards one
// deployment — the patch branch they were packaged on, or the PR that branch
// became. Both are written by the existing pipeline (see ROUTINE_INSTRUCTIONS
// .md and run-backlog-automation.js), so the grouping is derived on every
// render and appears the moment a second card joins: there is no grouping
// state to create, edit, or keep in sync, and nothing to undo if a card moves.
//
// Returns null for a card that shares no deployment with anything:
//   - a card with neither a PR nor a pre-train patch branch — an ordinary
//     Backlog card, or one still building,
//   - a genuine no-deploy card (isNoDeployCard), which has no deployment to
//     share at all. A card riding on a sibling's commit does share one, and
//     brackets with the rest of its train once the train's PR opens.
//
// Deliberately NOT keyed on deployBranch, even though every ticket a
// project builds is on it: that would bracket a project's entire Ready for
// Testing column as one group and say "ships together" about the column
// itself, which is what the columns already say. The PR is the useful
// grain — it is the thing that merges.
// The slices of one complex ticket (slice-view.js) bracket together the same way, with
// the group's one time, until a PR says what they ship with. In every column that holds
// one of them, so the group reads the same wherever its slices are.
function deploymentGroupKey(item) {
  if (isNoDeployCard(item)) return null;
  if (item.prNumber) return "pr:" + item.prNumber;
  if (sliceGroupId(item)) return "slices:" + sliceGroupId(item);
  // Pre-train cards, which had a branch of their own before they had a PR.
  const branch = (item.patchBranch || "").trim();
  if (branch && (item.patchReady || item.status !== "backlog")) {
    return "branch:" + branch;
  }
  return null;
}

// One column's worth of cards, with same-deployment cards wrapped together.
// Card order inside the column is untouched: a group is drawn at the
// position of its first member, and its members keep the order they had.
// A key with only one card in this column is not a group — a bracket round
// a single card would say "ships together" about nothing.
function columnCardsHTML(listItems) {
  const counts = new Map();
  listItems.forEach((i) => {
    const key = deploymentGroupKey(i);
    if (key) counts.set(key, (counts.get(key) || 0) + 1);
  });
  const drawn = new Set();
  return listItems.map((item) => {
    const key = deploymentGroupKey(item);
    const slices = key && key.startsWith("slices:") ? slicesOf(sliceGroupId(item), allItems) : [];
    if (!key || (counts.get(key) < 2 && slices.length < 2)) return cardHTML(item);
    if (drawn.has(key)) return "";
    drawn.add(key);
    const members = listItems.filter((i) => deploymentGroupKey(i) === key);
    if (slices.length) return `<div class="card-group" data-group-key="${escapeHTML(key)}">${sliceGroupHeadHTML(slices)}${members.map(cardHTML).join("")}</div>`;
    // Once there's a PR, its number is the one useful handle on the group —
    // it's what's on each card's own PR badge and what gets merged. Before
    // that the only name available is the branch, which in a 260px column
    // truncates to nothing readable, so the label just says what it means.
    const withPr = members.find((i) => i.prNumber);
    const label = withPr
      ? `Ships together &middot; PR #${escapeHTML(String(withPr.prNumber))}`
      : `Ships together`;
    return `<div class="card-group" data-group-key="${escapeHTML(key)}" title="Packaged into the same deployment: ${escapeHTML(key.replace(/^branch:/, "").replace(/^pr:/, "PR #"))}">
      <div class="card-group-head" title="These ${members.length} items are packaged into the same deployment, so they move through the board and go live together">
        <span class="material-symbols-outlined card-group-icon">link</span>
        <span class="card-group-label">${label}</span>
        <span class="card-group-count">${members.length}</span>
      </div>
      ${members.map(cardHTML).join("")}
    </div>`;
  }).join("");
}

// Bulk Archive / Delete for the ticked Backlog cards (3 Nov 2026). Only
// Backlog cards: past Backlog a card is the audit trail and is archived from
// its own column, never deleted.
function selectedBacklogIds(pid) {
  const sel = getSelectedSet(pid);
  return items.filter((i) => (i.projectId || GENERAL_PROJECT_ID) === pid && i.status === "backlog" && !scheduleWaiting(i) && sel.has(i.id) && !isBeingBuilt(i)).map((i) => i.id);
}
function backlogBulkBarHTML(pid) {
  const n = selectedBacklogIds(pid).length;
  if (!n) return "";
  const p = escapeHTML(pid);
  return `<span class="backlog-bulk-bar">
    <button type="button" class="backlog-bulk-archive-btn" data-project-id="${p}" title="Archive the ${n} selected ticket${n === 1 ? "" : "s"}">Archive ${n}</button>
    <button type="button" class="backlog-bulk-delete-btn" data-project-id="${p}" title="Delete the ${n} selected ticket${n === 1 ? "" : "s"}">Delete ${n}</button>
  </span>`;
}
async function bulkBacklogAction(pid, del) {
  const ids = selectedBacklogIds(pid);
  if (!ids.length) return;
  if (del) {
    const refused = ids.map((id) => ticketRefusal(items.find((x) => x.id === id))).find(Boolean);
    if (refused) { await showAlert(`${refused.text} Untick it to delete the others.`, { title: "Not deleted" }); return; }
  }
  const n = ids.length, noun = `ticket${n === 1 ? "" : "s"}`;
  const ok = await showConfirmDialog(
    del ? `Delete ${n} selected ${noun}? This cannot be undone.` : `Archive ${n} selected ${noun}? They move to this project's Archived tickets, where each can be restored.`,
    { title: del ? "Delete selected" : "Archive selected", okLabel: del ? "Delete" : "Archive", danger: del }
  );
  if (!ok) return;
  if (del) { await deleteTickets(ids); return; }
  const batch = writeBatch(db);
  ids.forEach((id) => batch.update(doc(db, "backlogItems", id), { status: "archived", archivedAt: serverTimestamp() }));
  if (!(await savedOrSaid(batch.commit(), "archive"))) return;
  getSelectedSet(pid).clear();
  render();
}

function projectSectionHTML(project) {
  const collapsed = isProjectCollapsed(project.id);
  const projectItems = items.filter((i) => (i.projectId || GENERAL_PROJECT_ID) === project.id);
  const cardsByCol = {};
  // A ticket waiting for its scheduled time shows in the Scheduled panel instead.
  COLUMNS.forEach((col) => { cardsByCol[col.key] = projectItems.filter((i) => i.status === col.key && !scheduleWaiting(i)); });
  const total = COL_KEYS.reduce((sum, k) => sum + cardsByCol[k].length, 0);

  const board = `<div class="board">` + COLUMNS.map((col) => {
    // "N in a testing loop" filter (Ready for Testing only, per viewer).
    const listItems = col.key === "ready-for-testing" && loopFilterProjects.has(project.id)
      ? cardsByCol[col.key].filter((i) => isLooping(i))
      : cardsByCol[col.key];
    // "Select all" makes sense in two columns now: Backlog (what "Ready for
    // Dev" acts on) and Ready for Testing (what "Approved for Deployment" acts
    // on, restricted to the noDeploymentRequired-excluded, checkbox-eligible
    // subset — see cardHTML's own selectCb).
    let selectAllHTML = "";
    if (col.key === "backlog" && listItems.length) {
      const sel = getSelectedSet(project.id);
      const allSelected = listItems.every((i) => sel.has(i.id));
      selectAllHTML = `<label class="col-select-all" title="Select all">
        <input type="checkbox" class="col-select-all-cb" data-project-id="${escapeHTML(project.id)}" ${allSelected ? "checked" : ""}>
      </label>`;
    } else if (col.key === "ready-for-testing") {
      const selectable = listItems.filter((i) => !isNoDeployCard(i) && canApproveCard(i));
      if (selectable.length) {
        const sel = getDeploySelectedSet(project.id);
        const allSelected = selectable.every((i) => sel.has(i.id));
        selectAllHTML = `<label class="col-select-all" title="Select all">
          <input type="checkbox" class="col-deploy-select-all-cb" data-project-id="${escapeHTML(project.id)}" ${allSelected ? "checked" : ""}>
        </label>`;
      }
    } else if (col.key === "published-live") {
      const selectable = archivableLiveItems(project.id);
      if (selectable.length) {
        const sel = getArchiveSelectedSet(project.id);
        const allSelected = selectable.every((i) => sel.has(i.id));
        selectAllHTML = `<label class="col-select-all" title="Select all to archive">
          <input type="checkbox" class="col-archive-select-all-cb" data-project-id="${escapeHTML(project.id)}" ${allSelected ? "checked" : ""}>
        </label>`;
      }
    }
    // Mobile-only tap-to-collapse (eQOIaEcF4xMSVmZt1rnA): on a phone the
    // board already stacks all 4 columns vertically (see the 640px media
    // query), which means scrolling past a long Backlog just to reach
    // Approved for Deployment below it. Collapsing is purely a per-viewer,
    // in-memory convenience — same "not persisted" precedent as this app's
    // own faFolderState — and the class only does anything inside that same
    // 640px media query, so desktop is completely unaffected.
    const colCollapsed = isColumnCollapsed(project.id, col.key);
    return `<section class="column${colCollapsed ? " column-collapsed" : ""}" data-col="${col.key}">
      <div class="col-head col-head-${col.headClass}" data-project-id="${escapeHTML(project.id)}" data-col="${col.key}"><span>${selectAllHTML}${col.label}</span><span class="col-count">${listItems.length}</span>${col.key === "backlog" ? backlogBulkBarHTML(project.id) + needsDecisionChipHTML(project.id) + groomBacklogInlineHTML(project) : (col.key === "ready-for-testing" ? testingLoopChipHTML(project.id) + reviewBatchInlineHTML(project) : "")}</div>
      ${col.key === "backlog" ? groomPackagesHTML(project) : ""}
      <div class="col-list" id="${colListId(project.id, col.key)}" data-col="${col.key}" data-project-id="${escapeHTML(project.id)}">
        ${listItems.length ? columnCardsHTML(listItems) : '<div class="empty-hint">No items yet</div>'}
      </div>
    </section>`;
  }).join("") + `</div>`;

  const nameRow = editingProjectId === project.id
    ? `<div class="project-name-row"><input type="text" class="project-name-input" id="pname-input-${escapeHTML(project.id)}" data-project-id="${escapeHTML(project.id)}" value="${escapeHTML(project.name)}" maxlength="80"></div>`
    : `<div class="project-name-row"><h2 class="project-name">${escapeHTML(project.name)} <span class="project-item-count">(${total})</span></h2>
         <button type="button" class="project-rename-btn" data-project-id="${escapeHTML(project.id)}" title="Rename project">&#9998;</button>
         ${project.id === GENERAL_PROJECT_ID ? "" : typeBadgeHTML(project, escapeHTML)}
         ${projectReleaseBadgeHTML(project)}
         ${finalisedBadgeHTML(project)}
         ${goLiveNoteHTML(project)}
         <button type="button" class="project-star-btn${isProjectStarred(project.id) ? " starred" : ""}" data-project-id="${escapeHTML(project.id)}" aria-pressed="${isProjectStarred(project.id)}" title="${isProjectStarred(project.id) ? "Unstar project (unpin from top)" : "Star project (pin to top)"}">${isProjectStarred(project.id) ? "&#9733;" : "&#9734;"}</button>
       </div>`;

  return `
    <section class="project${collapsed ? " collapsed" : ""}" data-project-id="${escapeHTML(project.id)}">
      <div class="project-header">
        <button type="button" class="project-collapse-btn" data-project-id="${escapeHTML(project.id)}" title="${collapsed ? "Expand" : "Collapse"}" aria-expanded="${!collapsed}" aria-label="${collapsed ? "Expand project" : "Collapse project"}">${collapsed ? "&#9656;" : "&#9662;"}</button>
        <div class="project-title-wrap">
          ${nameRow}
        </div>
        ${scheduledButtonHTML(project.id, schedulePanel ? schedulePanel.rowsFor(project.id) : [])}
        <div class="project-header-actions">
          ${notifyClaudeButtonHTML(project)}
          ${deployToFeatureButtonHTML(project)}
          ${deployNotifyButtonHTML(project)}
          ${e2eButtonHTML(project)}
          ${archiveSelectedButtonHTML(project)}
          <button class="btn-primary new-item-btn" data-project-id="${escapeHTML(project.id)}" type="button">+ New backlog item</button>
          <div class="project-options">
            <button type="button" class="icon-btn project-options-btn" data-project-id="${escapeHTML(project.id)}" aria-haspopup="true" aria-label="More options for this project">&#8942;</button>
            <div class="project-options-menu" data-project-id="${escapeHTML(project.id)}" hidden>${optionsMenuHTML(project)}</div>
          </div>
        </div>
      </div>
      ${releaseGroupLineHTML(project)}${trainLockedNoteHTML(project)}${deployQueuedHintHTML(project)}${deployGateHintHTML(project)}${sharedFilesHeaderHTML(projectItems)}${kanbanE2eChipHTML(project)}
      ${docsBehindChipHTML(project)}${usageLimitHeaderHTML(projectItems)}
      <div class="project-body">${board}</div>
    </section>`;
}

// Items saved before multi-project shipped have no projectId — rather
// than requiring a database migration before this deploys, any item
// without a projectId (or pointing at a project that no longer exists)
// is grouped under a synthesized "General" project, rendered immediately
// on the client even before its Firestore doc exists.
// Most-recently-active project first — "active" meaning any of its items
// was created/touched/archived most recently, not just when the project
// itself was created. Falls back to the project's own createdAt when it
// has no items yet (a freshly created empty project).
function tsMillis(ts) { return ts && ts.toMillis ? ts.toMillis() : 0; }

// ── Pipeline health strip (YeCj7sNpHXFUZQhmAmEb) ────────────────────────────
// "Is the machinery behind this board actually alive?" — nothing on the
// board said this before; a stalled backlog-automation.yml or a red
// deploy-backlog-tracker.yml run looked identical to "nobody clicked Notify
// Claude yet" from in here. systemStatus below is written by the two
// workflows themselves at the end of every run (see run-backlog-automation.js
// and scripts/write-system-status.js) — nothing in the browser ever writes
// it, only reads it.
let systemStatus = null;

// Plain three-part version compare ("1.5.9" < "1.5.10") — string comparison
// alone gets that pair backwards, which matters here since the strip's whole
// point is flagging "the board has a newer testVersion than what's deployed".
function compareVersions(a, b) {
  const pa = String(a || "0").split(".").map((n) => parseInt(n, 10) || 0);
  const pb = String(b || "0").split(".").map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const diff = (pa[i] || 0) - (pb[i] || 0);
    if (diff) return diff;
  }
  return 0;
}

// The newest testVersion stamped on any currently-loaded item (see
// backlogItems.testVersion — set once an item first reaches Ready for
// Testing). Compared against systemStatus.deployedAppVersion below to answer
// the ticket's own "APP_VERSION actually being served versus the newest
// testVersion on the board" — computed client-side from data the board
// already has loaded, no new Firestore read needed.
function newestTestVersion() {
  return allItems.reduce((newest, i) => {
    return i.testVersion && compareVersions(i.testVersion, newest) > 0 ? i.testVersion : newest;
  }, archivedStats.newestVersion || "");
}

function describeAgo(ms, nowMs = Date.now()) {
  if (!ms) return "never";
  const diff = nowMs - ms;
  if (diff < 0) return "just now";
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  return `${Math.floor(hours / 24)}d ago`;
}

// One workflow's own last-run segment ("automation ✓ 3m ago"). `run` is the
// {at, conclusion, runUrl} shape both workflows write; missing entirely
// (neither workflow has ever finished a run since this shipped) reads as a
// plain, non-alarming "not yet reported" rather than a red dot.
function healthRunSegmentHTML(label, run) {
  if (!run || !run.at) {
    return `<span class="health-seg health-seg-unknown" title="${escapeHTML(label)}: no run recorded yet">${escapeHTML(label)}: not yet reported</span>`;
  }
  const ok = run.conclusion === "success";
  const dotClass = ok ? "health-dot-ok" : (run.conclusion === "pending" ? "health-dot-pending" : "health-dot-bad");
  const atMs = run.at && run.at.toMillis ? run.at.toMillis() : Date.parse(run.at) || 0;
  const inner = `<span class="health-dot ${dotClass}"></span>${escapeHTML(label)}: ${escapeHTML(run.conclusion || "unknown")} · ${describeAgo(atMs)}`;
  return run.runUrl
    ? `<a class="health-seg health-seg-link" href="${escapeHTML(safeHttpUrl(run.runUrl))}" target="_blank" rel="noopener" title="View the ${escapeHTML(label)} run">${inner}</a>`
    : `<span class="health-seg">${inner}</span>`;
}

// ── Flaky tests on the health strip (settings/flakyTests) ───────────────────
// A UI test case that failed and then passed on its automatic retry does not
// fail a train, but the automation counts it here (scripts/flaky-ledger.js).
// The strip shows how many there were in the last 7 days; the segment opens a
// short list of the cases, newest first, each with its last run and, once it
// has flaked three times in a week, the bug ticket raised for it.
const FLAKY_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;
let flakyTests = null;
let flakyListOpen = false;
const flakySeenMs = (v) => (v && v.toMillis ? v.toMillis() : Date.parse(v) || 0);
function flakyCasesThisWeek(nowMs = Date.now()) {
  return ((flakyTests && Array.isArray(flakyTests.cases) && flakyTests.cases) || [])
    .map((c) => ({ ...c, week: (Array.isArray(c.seenAt) ? c.seenAt : []).filter((t) => { const d = nowMs - flakySeenMs(t); return d >= 0 && d <= FLAKY_WINDOW_MS; }).length }))
    .filter((c) => c.week > 0)
    .sort((a, b) => flakySeenMs(b.lastSeenAt) - flakySeenMs(a.lastSeenAt));
}
function flakySegmentHTML() {
  if (!flakyTests) return "";
  const cases = flakyCasesThisWeek();
  const total = cases.reduce((n, c) => n + c.week, 0);
  if (!total) {
    return `<span class="health-seg" id="health-flaky" title="No UI test needed its automatic retry in the last 7 days"><span class="health-dot health-dot-ok"></span>Flaky tests: 0 this week</span>`;
  }
  const rows = cases.map((c) => {
    const run = c.lastRunUrl ? `<a class="health-flaky-link" href="${escapeHTML(safeHttpUrl(c.lastRunUrl))}" target="_blank" rel="noopener">Last run</a>` : "";
    const ticket = c.ticketId ? `<a class="health-flaky-link" href="#item-${escapeHTML(c.ticketId)}">Ticket</a>` : "";
    return `<li class="health-flaky-row" title="${escapeHTML(c.lastError || "")}">
      <span class="health-flaky-case">${escapeHTML(c.id)}</span>
      <span class="health-flaky-count">${c.week} this week</span>
      <span class="health-flaky-when">${escapeHTML(c.profile ? `${c.profile} · ` : "")}${describeAgo(flakySeenMs(c.lastSeenAt))}</span>
      ${run}${ticket}
    </li>`;
  }).join("");
  return `<button type="button" class="health-seg health-seg-link health-flaky-btn" id="health-flaky" aria-expanded="${flakyListOpen}" aria-controls="health-flaky-list" title="UI test cases that failed and passed on their automatic retry in the last 7 days. A case that does this three times in a week gets a bug ticket."><span class="health-dot health-dot-pending"></span>Flaky tests: ${total} this week<span class="material-symbols-outlined health-flaky-caret" aria-hidden="true">${flakyListOpen ? "expand_less" : "expand_more"}</span></button>
    <ul class="health-flaky-list" id="health-flaky-list"${flakyListOpen ? "" : " hidden"}>${rows}</ul>`;
}

function renderHealthStrip() {
  const el = document.getElementById("health-strip");
  if (!el) return;
  if (!systemStatus) { el.hidden = true; return; }
  el.hidden = false;

  const dispatchSeg = systemStatus.dispatchTokenPresent
    ? `<span class="health-seg" title="GH_DISPATCH_TOKEN is configured — a patchReady/mergeReady item wakes backlog-automation.yml within seconds instead of waiting on its 2-minute poll"><span class="health-dot health-dot-ok"></span>dispatch: instant</span>`
    : `<span class="health-seg health-seg-unknown" title="GH_DISPATCH_TOKEN isn't configured — a patchReady/mergeReady item waits on backlog-automation.yml's own 2-minute poll (measured up to ~12 minutes under load)"><span class="health-dot health-dot-pending"></span>dispatch: polling</span>`;

  const deployedVersion = systemStatus.deployedAppVersion || null;
  const newestTested = newestTestVersion();
  let versionSeg;
  if (!deployedVersion) {
    versionSeg = `<span class="health-seg health-seg-unknown">version: not yet reported</span>`;
  } else if (newestTested && compareVersions(newestTested, deployedVersion) > 0) {
    versionSeg = `<span class="health-seg" title="A card on the board is stamped with a newer testVersion than what deploy-backlog-tracker.yml last reported serving — a deploy may still be pending"><span class="health-dot health-dot-pending"></span>v${escapeHTML(deployedVersion)} live (v${escapeHTML(newestTested)} on board)</span>`;
  } else {
    versionSeg = `<span class="health-seg"><span class="health-dot health-dot-ok"></span>v${escapeHTML(deployedVersion)} live</span>`;
  }

  el.innerHTML = [
    healthRunSegmentHTML("automation", systemStatus.backlogAutomation),
    healthRunSegmentHTML("deploy", systemStatus.deployBacklogTracker),
    dispatchSeg,
    versionSeg,
    flakySegmentHTML(),
  ].join("");
}
// One listener for the strip (it is redrawn on every snapshot): the Flaky tests segment opens and closes its list.
{
  const strip = typeof document !== "undefined" && document.getElementById("health-strip");
  if (strip) strip.addEventListener("click", (e) => {
    if (!e.target.closest || !e.target.closest("#health-flaky.health-flaky-btn")) return;
    flakyListOpen = !flakyListOpen;
    renderHealthStrip();
  });
}
function projectLastActivityMs(project) {
  const projectItems = allItems.filter((i) => (i.projectId || GENERAL_PROJECT_ID) === project.id);
  const latest = projectItems.reduce((max, i) => {
    return Math.max(max, tsMillis(i.updatedAt), tsMillis(i.createdAt), tsMillis(i.archivedAt));
  }, 0);
  const best = Math.max(latest, archivedStats.lastActivity[project.id] || 0);
  return best || tsMillis(project.createdAt);
}

function getRenderedProjects() {
  // knownIds is built from the unfiltered list — a real "General" doc that
  // now happens to be archived still counts as "known" here, so it's never
  // re-synthesized; it's simply filtered out of `known` below, same as any
  // other archived project. Restoring it (Archived projects page) is the
  // only way to bring it, and any orphan items still pointing at it, back.
  const knownIds = new Set(projects.map((p) => p.id));
  const known = projects.filter((p) => !p.archived);
  // Only treat an item as a genuine orphan once the projects listener has
  // actually delivered its first snapshot — otherwise, if the items
  // listener happens to resolve first, every item transiently looks
  // orphaned (knownIds is still empty) and ensureGeneralProjectDoc() below
  // would permanently create a real "General" project doc for no reason.
  const hasOrphans = projectsLoaded && items.some((i) => !i.projectId || !knownIds.has(i.projectId));
  if (hasOrphans && !knownIds.has(GENERAL_PROJECT_ID)) {
    known.push({ id: GENERAL_PROJECT_ID, name: "General" });
  }
  // Starred projects first, then most-recently-active within each half.
  return known.sort((a, b) =>
    (isProjectStarred(b.id) - isProjectStarred(a.id)) || (projectLastActivityMs(b) - projectLastActivityMs(a)));
}

let ensuredGeneralDoc = false;
function ensureGeneralProjectDoc(renderedProjects) {
  // A one-off repair, so it runs from an admin's tab only — with 100 tabs
  // open, every one of them used to fire the same setDoc.
  if (currentConsoleRole() !== "admin") return;
  const stillSynthetic = renderedProjects.some((p) => p.id === GENERAL_PROJECT_ID) &&
    !projects.some((p) => p.id === GENERAL_PROJECT_ID);
  if (stillSynthetic && !ensuredGeneralDoc) {
    ensuredGeneralDoc = true;
    setDoc(doc(db, "projects", GENERAL_PROJECT_ID), { name: "General", createdAt: serverTimestamp() }, { merge: true })
      .catch(() => { ensuredGeneralDoc = false; });
  }
}

const migratedIds = new Set();
function migrateOrphanItems() {
  if (currentConsoleRole() !== "admin") return;
  items.forEach((item) => {
    if (!item.projectId && !migratedIds.has(item.id)) {
      migratedIds.add(item.id);
      updateDoc(doc(db, "backlogItems", item.id), { projectId: GENERAL_PROJECT_ID })
        .catch(() => migratedIds.delete(item.id));
    }
  });
}

// Program/Product grouping — purely a display grouping above Projects, not
// a new pipeline of its own (programs have no columns/status). Only kicks
// in once at least one program actually exists: a board that never adopts
// this feature renders exactly as it always has, flat, with zero visual
// change. Once a program exists, projects render under a heading per
// program (alphabetical by name) followed by an "Ungrouped" section — only
// shown if it actually has members — for projects with no programId or one
// pointing at a program that's since been deleted.
function programName(id) {
  const p = programs.find((p) => p.id === id);
  return p ? p.name : "";
}

function groupProjectsByProgram(renderedProjects) {
  const knownProgramIds = new Set(programs.map((p) => p.id));
  const byProgramId = new Map();
  renderedProjects.forEach((project) => {
    const pid = project.programId && knownProgramIds.has(project.programId) ? project.programId : null;
    if (!byProgramId.has(pid)) byProgramId.set(pid, []);
    byProgramId.get(pid).push(project);
  });
  const groups = [...byProgramId.entries()].map(([pid, groupProjects]) => ({
    id: pid,
    name: pid ? programName(pid) : "Ungrouped",
    projects: groupProjects,
  }));
  // renderedProjects arrives already ordered most-recently-active project
  // first (see getRenderedProjects), so a group's own first member is its
  // most recently active project — sort the groups (programs/boards) the
  // same way instead of alphabetically-with-Ungrouped-always-last, so
  // whichever board was actually touched most recently surfaces at the top
  // of the page (otRMV4CDkzIIFoYWeynY) rather than only its projects being
  // ordered correctly within a fixed group position.
  // A group holding a starred project floats to the top too; the group's
  // projects are already starred-first, so projects[0] is starred if any is.
  groups.sort((a, b) =>
    (isProjectStarred(b.projects[0].id) - isProjectStarred(a.projects[0].id)) ||
    (projectLastActivityMs(b.projects[0]) - projectLastActivityMs(a.projects[0])));
  return groups;
}

function programGroupHTML(group) {
  return `
    <section class="program-group" data-program-id="${escapeHTML(group.id || "")}">
      <h2 class="program-heading">${escapeHTML(group.name)}</h2>
      ${group.projects.map(projectSectionHTML).join("")}
    </section>`;
}

// render() itself just schedules the real work on the next animation
// frame and coalesces any further calls until that frame runs. On a cold
// load, four independent onSnapshot listeners below (items, projects,
// interfaces, programs) each call render() the moment their own first
// snapshot arrives — without this, that meant up to four full innerHTML
// rebuilds of the entire board (every project, every column, every card)
// in quick succession before things settled, which is real, wasted work
// on every page load, worse on a slower/lower-power device.
// Coalescing to one rebuild per frame also smooths out the several other
// call sites that fire render() synchronously off rapid UI interaction
// (collapsing a project, selecting cards, etc.) — a one-frame (~16ms)
// delay there is imperceptible.

// ── Personal agent boards: Group by (CT40g7qRhbb76jUzhSCh) ───────────────
// The Agent Board as swimlanes: by Project (the board as it always was), by
// Epic (a lane per Staff Kanban epic over the same four columns, each card
// naming its project) or by Release (each project's usual section under its
// release). Admins start on Project, everyone else on Epic; the choice is
// remembered per person in this browser (board-grouping.js). Deployment
// actions (Approved for Deployment, Deploy to Main) act on a whole train, so
// they stay in the Project and Release views; an Epic lane carries its own
// Ready for Dev for the tickets ticked in it, and its own + New backlog item.
let boardGroupBy = null;
let boardGroupByEmail = "";
// The Group by the person's agent console set-up chose (consoleUsers
// .agentConsole.groupBy, MCP setup_my_agent_console): used when they have
// not chosen one in this browser. Fed by the own-row listener below.
let agentConsoleGroupBy = null;
function setAgentConsoleGroupBy(value) {
  const v = isGroupBy(value) ? value : null;
  if (v === agentConsoleGroupBy) return;
  agentConsoleGroupBy = v;
  if (boardGroupBy) { boardGroupBy = null; render(); }
}
function boardStorage() { try { return window.localStorage; } catch (_) { return null; } }
function currentGroupBy() {
  const email = myEmail();
  if (!boardGroupBy || boardGroupByEmail !== email) {
    boardGroupBy = readGroupBy(boardStorage(), email, currentConsoleRole(), agentConsoleGroupBy);
    boardGroupByEmail = email;
  }
  return boardGroupBy;
}
function setGroupBy(value) {
  if (!isGroupBy(value)) return;
  boardGroupBy = value;
  boardGroupByEmail = myEmail();
  writeGroupBy(boardStorage(), boardGroupByEmail, value);
  render();
}
function syncGroupBySelect() {
  const el = document.getElementById("board-group-by");
  if (!el) return;
  if (!el.options.length) el.innerHTML = GROUP_BY_OPTIONS.map((o) => `<option value="${o.key}">${escapeHTML(o.label)}</option>`).join("");
  const v = currentGroupBy();
  if (el.value !== v) el.value = v;
}
document.getElementById("board-group-by").addEventListener("change", (e) => setGroupBy(e.target.value));

// Staff Kanban epics (kanbanCards of type "epic"), listened to only once the
// Epic view or the New Item form's Epic picker needs them; and the Kanban
// cards a ticket sent from Staff Kanban points at (kanbanKey), fetched one by
// one to find the epic above it.
const kanbanEpics = new Map(); // key -> epic card
const kanbanCardCache = new Map(); // key -> card (null when missing)
const kanbanCardLoading = new Set();
let kanbanEpicsStarted = false;
function ensureKanbanEpics() {
  if (kanbanEpicsStarted) return;
  kanbanEpicsStarted = true;
  onSnapshot(query(collection(db, "kanbanCards"), where("type", "==", "epic")), (snap) => {
    kanbanEpics.clear();
    snap.docs.forEach((d) => { const c = d.data(); kanbanEpics.set(c.key || d.id, { ...c, key: c.key || d.id }); });
    render();
  }, (err) => { kanbanEpicsStarted = false; console.warn("backlog-tracker: epics listener", err && err.code); });
}
function resolveKanbanParents(list) {
  const known = new Map([...kanbanCardCache].filter(([, c]) => c));
  for (const key of kanbanKeysToResolve(list, kanbanEpics, known)) {
    if (kanbanCardCache.has(key) || kanbanCardLoading.has(key)) continue;
    kanbanCardLoading.add(key);
    getDoc(doc(db, "kanbanCards", key)).then((snap) => {
      kanbanCardCache.set(key, snap.exists() ? { ...snap.data(), key } : null);
      render();
    }).catch(() => kanbanCardCache.set(key, null)).finally(() => kanbanCardLoading.delete(key));
  }
}
function kanbanCardsKnown() { return new Map([...kanbanCardCache].filter(([, c]) => c)); }
function laneProjectName(pid) {
  const p = projects.find((x) => x.id === pid);
  return p ? p.name : (pid === GENERAL_PROJECT_ID ? "General" : pid);
}

function epicBoardHTML(renderedProjects) {
  ensureKanbanEpics();
  const pids = new Set(renderedProjects.map((p) => p.id));
  const boardItems = items.filter((i) => pids.has(i.projectId || GENERAL_PROJECT_ID) && COL_KEYS.includes(i.status) && !scheduleWaiting(i));
  resolveKanbanParents(boardItems);
  const lanes = epicLanes(boardItems, kanbanEpics, { cards: kanbanCardsKnown(), visibleProjectIds: [...pids] });
  // A lane has no project header, so each project with something scheduled has its button above the lanes.
  const scheduled = renderedProjects.map((p) => [p, schedulePanel ? schedulePanel.rowsFor(p.id) : []]).filter(([, rows]) => rows.length);
  return (scheduled.length ? `<div class="sched-strip">${scheduled.map(([p, rows]) => scheduledButtonHTML(p.id, rows, `Scheduled in ${p.name}`)).join("")}</div>` : "")
    + lanes.map(epicLaneHTML).join("");
}
function laneId(key) { return `lane-${key || "none"}`; }
function laneSelectedIds(lane) {
  return laneSelectionByProject(lane.items, (pid, id) => getSelectedSet(pid).has(id), (i) => i.projectId || GENERAL_PROJECT_ID);
}
function epicLaneHTML(lane) {
  const lid = laneId(lane.key);
  const selected = laneSelectedIds(lane);
  const selCount = [...selected.values()].reduce((n, ids) => n + ids.length, 0);
  const total = lane.items.length;
  const keyChip = lane.key
    ? `<a class="kanban-link-badge lane-epic-key" href="#staff-kanban/ticket/${escapeHTML(lane.key)}" title="Open epic ${escapeHTML(lane.key)} on Staff Kanban"><span class="material-symbols-outlined" aria-hidden="true">bolt</span>${escapeHTML(lane.key)}</a>`
    : "";
  const projectLine = lane.project && lane.project !== "" ? `<span class="lane-epic-project">${escapeHTML(laneProjectName(lane.project))}</span>` : "";
  const readyBtn = selCount
    ? `<button type="button" class="notify-claude-btn lane-notify-btn" data-epic-key="${escapeHTML(lane.key)}">
        <span class="material-symbols-outlined notify-claude-icon">auto_awesome</span>
        <span class="notify-claude-label">Ready for Dev — ${selCount} selected</span>
      </button>`
    : "";
  const board = `<div class="board">` + COLUMNS.map((col) => {
    const listItems = lane.items.filter((i) => i.status === col.key);
    const colCollapsed = isColumnCollapsed(lid, col.key);
    return `<section class="column${colCollapsed ? " column-collapsed" : ""}" data-col="${col.key}">
      <div class="col-head col-head-${col.headClass}" data-project-id="${escapeHTML(lid)}" data-col="${col.key}"><span>${col.label}</span><span class="col-count">${listItems.length}</span></div>
      <div class="col-list" id="${colListId(lid, col.key)}" data-col="${col.key}">
        ${listItems.length ? listItems.map(laneCardHTML).join("") : '<div class="empty-hint">No items yet</div>'}
      </div>
    </section>`;
  }).join("") + `</div>`;
  return `
    <section class="board-lane board-lane-epic" data-epic-key="${escapeHTML(lane.key)}">
      <div class="board-lane-header">
        <div class="board-lane-title-wrap">
          <h2 class="board-lane-title">${keyChip}<span class="board-lane-name">${escapeHTML(lane.key ? lane.title : NO_EPIC_LABEL)}</span> <span class="project-item-count">(${total})</span></h2>
          ${projectLine}
        </div>
        <div class="board-lane-actions">
          ${readyBtn}
          <button class="btn-primary lane-new-item-btn" data-epic-key="${escapeHTML(lane.key)}" type="button">+ New backlog item</button>
        </div>
      </div>
      <div class="project-body">${board}</div>
    </section>`;
}
// A card in an Epic lane names its project (lanes mix projects).
function laneCardHTML(item) {
  const pid = item.projectId || GENERAL_PROJECT_ID;
  return `<div class="lane-card" data-project-id="${escapeHTML(pid)}"><span class="lane-card-project"><span class="material-symbols-outlined" aria-hidden="true">folder</span>${escapeHTML(laneProjectName(pid))}</span>${cardHTML(item)}</div>`;
}
function releaseBoardHTML(renderedProjects) {
  return releaseLanes(renderedProjects, releases).map((lane) => `
    <section class="program-group release-group" data-release-id="${escapeHTML(lane.id)}">
      <h2 class="program-heading">${escapeHTML(lane.release ? releaseLabel(lane.release) : NO_RELEASE_LABEL)}</h2>
      ${lane.projects.map(projectSectionHTML).join("")}
    </section>`).join("");
}
// A lane's Ready for Dev: each project's selection is narrowed to what is
// ticked in this lane, then started as that project's own Ready for Dev (so
// agent tickets still fire only under their owner's Routine).
async function requestLaneNotify(epicKey) {
  const pids = new Set(items.map((i) => i.projectId || GENERAL_PROJECT_ID));
  const laneItems = items.filter((i) => pids.has(i.projectId || GENERAL_PROJECT_ID) && epicKeyOf(i, kanbanEpics, kanbanCardsKnown()) === (epicKey || NO_EPIC));
  const byProject = laneSelectedIds({ items: laneItems });
  for (const [pid, ids] of byProject) {
    const sel = getSelectedSet(pid);
    sel.clear();
    ids.forEach((id) => sel.add(id));
    await requestNotify(pid);
  }
}
// "+ New backlog item" in a lane: the form asks for the project and has the
// lane's epic chosen. The default project is the epic's own when it is on
// this board, else the first project here.
function openLaneForm(epicKey) {
  const visible = getRenderedProjects().filter((p) => !isProjectFinalised(p));
  if (!visible.length) { showAlert("You aren't a member of any project yet. An admin adds you from a project's Docs page → Members."); return; }
  const epic = epicKey ? kanbanEpics.get(epicKey) : null;
  const pid = epic && visible.some((p) => p.id === epic.project) ? epic.project : visible[0].id;
  openForm(pid, { chooseProject: true, epicKey: epicKey || "" });
}

let renderScheduled = false;
// ── Needs attention (RC6wVNJJcPjNTR5hov9W) ───────────────────────────────
// One strip on the Dashboard (#dashboard) and nowhere else (kBJU2GCKW9S6XGWTwK8T),
// above the KPI tiles: across every project, what waits on a person or is
// stuck past its threshold, oldest first (needsAttention in card-state.js, the
// same list get_pipeline_health returns over MCP). Its element sits inside
// #dashboard-page, so it is drawn from the tickets this file holds on every
// render, with no listener of its own, and is only seen there. Each row has one
// button for the usual next action. "Waiting on me" narrows it to cards the
// signed-in member filed, was asked about, or can approve.
let needsAttentionMineOnly = false;
let needsAttentionOpen = true;
const NEEDS_ATTENTION_ACTIONS = {
  open: ["Open", "open_in_new"], answer: ["Answer", "forum"], test: ["Test", "fact_check"], approve: ["Approve", "how_to_reg"], deploy: ["Deploy", "rocket_launch"],
  build: ["Ready for Dev", "auto_awesome"],
};
function needsAttentionViewer() {
  const role = currentConsoleRole();
  // Approving is the routed approver's and admins' (approval routing), so a
  // non-admin's "Waiting on me" holds what is routed to them (waitingOnMe).
  return { email: (auth.currentUser && auth.currentUser.email) || "", canApprove: role === "admin" };
}
function needsAttentionEntries(now = Date.now()) {
  // A focus group further from its leader than at the check before (Search & AI visibility).
  const gaps = sectionAllowed("conversion-funnel") ? gapAttention(scheduleSeries.find((s) => s.id === "weekly-visibility"), now) : [];
  // Answers held for the account owner while no account is marked as one (Support › Answer Engine).
  const more = gaps.concat(sectionAllowed("question-bank") ? ownerAttention(questionsReviewMarker, now) : [])
    // Sessions that cannot start, one row per Routine: an admin sees every Routine's, a member their own.
    .concat(startAttention(routineStartsStatus, now, { seeAll: currentConsoleRole() === "admin", email: (auth.currentUser && auth.currentUser.email) || "" }));
  const waiting = needsAttention(items, projects, now, { dependencies: awayDependencies() });
  return more.length ? waiting.concat(more).sort((a, b) => b.ageMs - a.ageMs) : waiting;
}
function renderNeedsAttention() {
  const el = document.getElementById("needs-attention");
  if (!el) return;
  if (!projectsLoaded) { el.hidden = true; return; }
  const all = needsAttentionEntries();
  const viewer = needsAttentionViewer();
  const shown = needsAttentionMineOnly ? all.filter((e) => waitingOnMe(e, viewer)) : all;
  el.hidden = false;
  el.classList.toggle("needs-attention-empty", !all.length);
  const head = `<div class="needs-attention-head">
      <button type="button" class="needs-attention-toggle" aria-expanded="${all.length && needsAttentionOpen ? "true" : "false"}"${all.length ? "" : " disabled"}>
        <span class="material-symbols-outlined" aria-hidden="true">${all.length ? "notifications" : "task_alt"}</span>
        <span class="needs-attention-title">Needs attention</span>
        <span class="needs-attention-count">${all.length}</span>
      </button>
      ${all.length ? `<button type="button" class="needs-attention-mine${needsAttentionMineOnly ? " active" : ""}" aria-pressed="${needsAttentionMineOnly}">Waiting on me</button>` : `<span class="needs-attention-none">Nothing waiting on you.</span>`}
    </div>`;
  if (!all.length || !needsAttentionOpen) { el.innerHTML = head; return; }
  const rows = shown.map((e) => {
    const act = NEEDS_ATTENTION_ACTIONS[e.action] || NEEDS_ATTENTION_ACTIONS.open;
    const age = e.ageMs ? ageLabel(e.ageMs) : "";
    return `<li class="needs-attention-row${e.warn ? " needs-attention-row-warn" : ""}" data-kind="${e.kind}" data-id="${escapeHTML(e.id)}" data-project-id="${escapeHTML(e.projectId || "")}">
        <span class="material-symbols-outlined needs-attention-kind" aria-hidden="true">${e.kind === "ticket" ? "description" : ["visibility", "answer-engine"].includes(e.kind) ? "warning" : (e.escalated ? "notifications" : "rocket_launch")}</span>
        <span class="needs-attention-main">
          <span class="needs-attention-name">${escapeHTML(e.title)}${e.kind === "ticket" && e.projectName ? `<span class="needs-attention-project"> · ${escapeHTML(e.projectName)}</span>` : ""}</span>
          <span class="needs-attention-line">${escapeHTML(e.line)}</span>
        </span>
        <span class="needs-attention-meta"><span class="needs-attention-who">${escapeHTML(e.waitingOn)}</span>${age ? `<span class="needs-attention-age">${escapeHTML(age)}</span>` : ""}</span>
        <button type="button" class="needs-attention-action" data-action="${escapeHTML(e.action)}" data-kind="${e.kind}" data-id="${escapeHTML(e.id)}" data-project-id="${escapeHTML(e.projectId || "")}"><span class="material-symbols-outlined" aria-hidden="true">${act[1]}</span>${act[0]}</button>
      </li>`;
  }).join("");
  el.innerHTML = head + (shown.length
    ? `<ul class="needs-attention-list">${rows}</ul>`
    : `<p class="needs-attention-none">Nothing waiting on you.</p>`);
}
function gotoCard(id) {
  const item = allItems.find((i) => i.id === id);
  const pid = item ? (item.projectId || GENERAL_PROJECT_ID) : null;
  if (scheduleWaiting(item)) { openScheduledPanel(pid, id); return; }
  if (pid && isProjectCollapsed(pid)) toggleProjectCollapsed(pid);
  requestAnimationFrame(() => {
    const card = document.querySelector(`.card[data-id="${CSS.escape(id)}"]`);
    if (!card) return;
    card.scrollIntoView({ block: "center", behavior: "smooth" });
    card.classList.add("card-flash");
    setTimeout(() => card.classList.remove("card-flash"), 1600);
  });
}
function gotoProject(pid) {
  if (isProjectCollapsed(pid)) toggleProjectCollapsed(pid);
  requestAnimationFrame(() => {
    const sec = document.querySelector(`.project[data-project-id="${CSS.escape(pid)}"]`);
    if (sec) sec.scrollIntoView({ block: "start", behavior: "smooth" });
  });
}
async function runNeedsAttentionAction(btn) {
  const { action, kind, id, projectId } = btn.dataset;
  if (action === "answer" && kind === "ticket") { openResolveModal(id, { answer: true }); return; }
  // The group's own tab of Conversion Funnel › Search & AI visibility.
  if (kind === "visibility") { setRouteHash(`#promote/conversion-funnel/visibility/${id}`); openPromotePage("conversion-funnel"); return; }
  // The answers that wait: Support › Answer Engine, filtered to Needs you.
  if (kind === "answer-engine") { openQuestionBankPage(questionBankRoute("#question-bank?needs=you")); return; }
  // Every other action's control lives on the Agent Board: the strip is on the
  // Dashboard, so open the board first, then bring the card or project into view.
  const dash = document.getElementById("dashboard-page");
  if (dash && !dash.hidden) {
    returnToBoard();
    if (!sectionAllowed("agent-board")) return; // returnToBoard said why
  }
  if (action === "test" && kind === "ticket") {
    const item = allItems.find((i) => i.id === id);
    const url = item && item.previewUrl ? safeHttpUrl(item.previewUrl) : "";
    gotoCard(id);
    if (url) window.open(url, "_blank", "noopener");
    return;
  }
  if (action === "deploy") {
    // Only the project's own header button deploys, and only when it is
    // offered; otherwise this brings you to the project.
    const deployBtn = document.querySelector(`.deploy-notify-btn[data-project-id="${CSS.escape(projectId)}"]:not([disabled])`);
    if (deployBtn) { closeAllOptionMenus(); requestDeployNotify(projectId); return; }
    gotoProject(projectId); return;
  }
  if (kind !== "ticket") { gotoProject(projectId || id); return; }
  gotoCard(id);
  // Not sent to build: sends this ticket alone, through the project's own button and only
  // when that is offered and this person may start it. What was ticked there stays ticked.
  if (action === "build") {
    const item = allItems.find((i) => i.id === id);
    const pid = item ? item.projectId || GENERAL_PROJECT_ID : projectId;
    const offered = document.querySelector(`.project-notify-btn[data-project-id="${CSS.escape(pid)}"]:not([disabled])`);
    if (!item || !offered || !isBuildableBacklogItem(item)) return;
    const ticked = getSelectedSet(pid), before = [...ticked].filter((x) => x !== id);
    ticked.clear();
    ticked.add(id);
    await requestNotify(pid);
    before.forEach((x) => ticked.add(x));
    render();
  }
}
document.getElementById("needs-attention")?.addEventListener("click", (e) => {
  const toggle = e.target.closest(".needs-attention-toggle");
  if (toggle) { needsAttentionOpen = !needsAttentionOpen; renderNeedsAttention(); return; }
  const mine = e.target.closest(".needs-attention-mine");
  if (mine) { needsAttentionMineOnly = !needsAttentionMineOnly; renderNeedsAttention(); return; }
  const act = e.target.closest(".needs-attention-action");
  if (act) runNeedsAttentionAction(act);
});

function render() {
  if (renderScheduled) return;
  renderScheduled = true;
  // Held while a button is pressed (createReleaseGate): replacing the board
  // under the pointer sent the click to the page instead, and nothing happened.
  requestAnimationFrame(() => whenReleased("board", () => {
    renderScheduled = false;
    renderNow();
  }));
}

document.getElementById("board-type-filter").addEventListener("change", () => render());
document.getElementById("concept-type-filter").addEventListener("change", () => renderConceptIncubatorPage());

function renderNow() {
  timedSpinnerShown = false;
  renderDashboardIfOpen();
  migrateOrphanItems();
  const boardTypeEl = document.getElementById("board-type-filter");
  if (!boardTypeEl.options.length) boardTypeEl.innerHTML = typeOptionsHTML("all", { filter: true });
  // The board's Type filter hides projects of the other type; General (no
  // type of its own) always stays.
  const renderedProjects = getRenderedProjects().filter((p) => p.id === GENERAL_PROJECT_ID || matchesTypeFilter(p, boardTypeEl.value));

  // Every render replaces #projects-root's entire innerHTML, which throws
  // away and recreates every .col-list element — including whichever one
  // you were scrolled down in. That snapped a column back to its top on
  // every single re-render, not just the card-click case it was first
  // reported against (a click writes to Firestore, the onSnapshot listener
  // fires, render() runs, and the column you were scrolling through jumps
  // back to the first card). colListId() gives
  // each column a stable id across renders even though the element itself
  // isn't the same node, so capture scrollTop by that id before the
  // rebuild and restore it after — cheap (only columns actually scrolled
  // away from top do anything here) and fixes every render path at once
  // rather than special-casing the one button that happened to surface it.
  const scrollPositions = {};
  document.querySelectorAll(".col-list").forEach((el) => {
    if (el.scrollTop) scrollPositions[el.id] = el.scrollTop;
  });

  renderNeedsAttention();
  syncGroupBySelect();
  const groupBy = currentGroupBy();
  document.getElementById("projects-root").dataset.groupBy = groupBy;
  document.getElementById("projects-root").innerHTML = groupBy === "epic"
    ? epicBoardHTML(renderedProjects)
    : groupBy === "release"
    ? releaseBoardHTML(renderedProjects)
    : programs.length
    ? groupProjectsByProgram(renderedProjects).map(programGroupHTML).join("")
    : renderedProjects.map(projectSectionHTML).join("");

  Object.entries(scrollPositions).forEach(([id, top]) => {
    const el = document.getElementById(id);
    if (el) el.scrollTop = top;
  });

  if (schedulePanel) schedulePanel.render();
  const total = items.filter((i) => COL_KEYS.includes(i.status) && !scheduleWaiting(i)).length;
  document.getElementById("total-summary").textContent =
    `${total} item${total === 1 ? "" : "s"} across ${renderedProjects.length} project${renderedProjects.length === 1 ? "" : "s"}`;

  if (editingProjectId) {
    const input = document.getElementById(`pname-input-${editingProjectId}`);
    if (input) { input.focus(); input.select(); }
  }

  ensureGeneralProjectDoc(renderedProjects);
  syncMobileActionBar();
  flashPendingNextActions();
}

// ── Point at the next step after a header CTA (Tkc6HIzQ2aWeaNIBq7sB) ──────
// Approving cards moves them out of Ready for Testing, so the content under
// you shifts and the button you pressed turns into Deploy to Main — which
// was easy to lose. The page is deliberately NOT scrolled to it (that would
// be one more jump); instead the new button is briefly outlined where it
// actually is: in the pinned bar when the project's header is scrolled away,
// otherwise in the header itself. The click sets a pending flag that the
// next render consumes, because the snapshot-driven rebuild would wipe a
// class added at click time; a flag nobody consumes expires on its own, so
// a later, unrelated Deploy to Main never flashes.
const NEXT_ACTION_FLASH_MS = 2400;
const NEXT_ACTION_PENDING_MS = 15000;
function queueNextActionFlash(pid) {
  pendingNextActionFlash[pid] = Date.now();
  render();
}
function flashPendingNextActions() {
  Object.keys(pendingNextActionFlash).forEach((pid) => {
    if (Date.now() - pendingNextActionFlash[pid] > NEXT_ACTION_PENDING_MS) { delete pendingNextActionFlash[pid]; return; }
    const sel = `.deploy-notify-btn[data-project-id="${CSS.escape(pid)}"]:not([disabled])`;
    const inBar = mobileActionBar && !mobileActionBar.hidden ? mobileActionBar.querySelector(sel) : null;
    const target = inBar || document.querySelector(`.project[data-project-id="${CSS.escape(pid)}"] .project-header-actions ${sel}`);
    if (!target) return; // not offered yet (a ticket still testing) — wait for a later render
    delete pendingNextActionFlash[pid];
    target.classList.add("cta-next-flash");
    setTimeout(() => target.classList.remove("cta-next-flash"), NEXT_ACTION_FLASH_MS);
  });
}

// ── The current project's actions, held on screen while scrolling ────────
// Originally phone-only: on a narrow screen the board stacks into one tall
// column, so a project's own actions — Ready for Dev, Approved for
// Deployment, Deploy to Main — scroll off the top long before you reach
// the cards they apply to. Confirming a card tested and then approving it
// meant scrolling back up, which is the practical reason the board
// couldn't be driven from a phone. Now shown at every width
// (qMJeQkmhYwcXFTjeOJw0-3) — a board with several projects stacked
// vertically has exactly the same problem on desktop/tablet once you've
// scrolled past a project's own header.
//
// This is a `position: fixed` bar, and that is the whole design, not an
// implementation detail. The obvious approach — make .project-header
// `position: sticky` and collapse it to one row once it pins — was built
// first and is unusable on a real phone: collapsing the header removes
// ~180px of content from ABOVE the viewport, Chrome's scroll anchoring
// compensates by scrolling up to keep the content under your thumb still,
// that scroll un-pins the header, it grows back, and it pins again. Rob
// reported it as "jumps up and down when trying to scroll"; measured here,
// the page bounced 120 → 0 → 120 indefinitely and never got past the first
// project. A fixed element is outside the flow, so it cannot change the
// document's height or position at all, and the loop cannot exist.
//
// The bar shows only the actions themselves — the ⋮ menu stays in the real
// header, because duplicating it would put two menus with the same
// data-project-id in the document and the open/close handling keys off
// exactly that. The buttons here are the same markup the header renders,
// so the existing delegated click handlers act on them unchanged.
const mobileActionBar = document.getElementById("mobile-action-bar");
let mobileBarProjectId = null;
let mobileBarQueued = false;

// Which project is under the top of the screen right now: the last one
// whose section has started, ignoring any whose own header actions are still
// visible (no point repeating buttons that are already on screen).
//
// "The top of the screen" is the bottom edge of the sticky .topbar, not 0
// (Tkc6HIzQ2aWeaNIBq7sB): the topbar covers the first ~70px of the page, so
// a header scrolled just under it had its buttons hidden behind the topbar
// while the bar still counted them as on screen. Approving from the header
// put the new Deploy to Main exactly there — invisible, and not in this bar
// either. What matters is the CTA row, so that is what is measured.
function stickyTopbarBottom() {
  const bar = document.querySelector(".topbar");
  return bar ? Math.max(0, bar.getBoundingClientRect().bottom) : 0;
}
function projectAtTopOfScreen() {
  // Runs on every scroll frame of every page: with the board hidden there is nothing to measure.
  if (document.getElementById("projects-root").hidden) return null;
  const edge = stickyTopbarBottom();
  let current = null;
  document.querySelectorAll(".project").forEach((section) => {
    const header = section.querySelector(".project-header");
    if (!header) return;
    const box = section.getBoundingClientRect();
    const actions = header.querySelector(".project-header-actions") || header;
    const actionsBox = actions.getBoundingClientRect();
    if (box.top <= edge && box.bottom > edge + 80 && actionsBox.bottom <= edge) current = section;
  });
  return current;
}

function syncMobileActionBar() {
  if (!mobileActionBar) return;
  const section = projectAtTopOfScreen();
  if (!section) {
    if (!mobileActionBar.hidden) { mobileActionBar.hidden = true; mobileBarProjectId = null; }
    return;
  }
  const pid = section.dataset.projectId;
  const actions = section.querySelector(".project-header-actions");
  // Rebuild only when the project changes or its buttons did — this runs on
  // every scroll frame, and re-parsing identical HTML would throw away the
  // pressed state of a button mid-tap.
  const signature = pid + "|" + (actions ? actions.innerHTML.length : 0) +
    "|" + (actions ? actions.textContent.trim() : "") + "|" + (section.classList.contains("collapsed") ? "c" : "o");
  if (signature !== mobileBarProjectId) {
    mobileBarProjectId = signature;
    const name = section.querySelector(".project-name");
    const buttons = actions
      ? [...actions.children].filter((el) => !el.classList.contains("project-options"))
          .map((el) => el.outerHTML).join("")
      : "";
    const isCollapsed = section.classList.contains("collapsed");
    mobileActionBar.innerHTML =
      `<button type="button" class="mobile-action-bar-collapse" data-project-id="${escapeHTML(pid)}" aria-expanded="${!isCollapsed}" aria-label="${isCollapsed ? "Expand project" : "Collapse project"}">${isCollapsed ? "&#9656;" : "&#9662;"}</button>` +
      `<span class="mobile-action-bar-name">${escapeHTML(name ? name.childNodes[0].textContent.trim() : "")}</span>` +
      `<div class="mobile-action-bar-actions">${buttons}</div>`;
  }
  if (mobileActionBar.hidden) mobileActionBar.hidden = false;
}

// The board's click handling is delegated from #projects-root, and this bar
// deliberately sits outside it (a fixed element inside would be wiped by
// renderNow's innerHTML rebuild). So a tap in the bar reaches no handler at
// all. Rather than duplicate that dispatch here — two copies that drift the
// moment either side changes — forward the tap to the real control in the
// project's own header and let the existing handler run untouched.
const MOBILE_BAR_ACTIONS = ["project-notify-btn", "deploy-to-feature-btn", "deploy-notify-btn", "archive-selected-btn", "new-item-btn"];
mobileActionBar && mobileActionBar.addEventListener("click", (e) => {
  const btn = e.target.closest("button, a");
  if (!btn) return;
  // The pinned bar's own collapse/expand control: toggles the project the
  // bar is showing. Collapsing from deep inside a long project would leave
  // the page scrolled past a section that just got short, so bring the
  // project's header back to the top of the screen afterwards.
  if (btn.classList.contains("mobile-action-bar-collapse") && btn.dataset.projectId) {
    const pid = btn.dataset.projectId;
    const sel = `.project[data-project-id="${CSS.escape(pid)}"]`;
    const wasCollapsed = isProjectCollapsed(pid);
    toggleProjectCollapsed(pid);
    if (!wasCollapsed) {
      requestAnimationFrame(() => {
        const sec = document.querySelector(sel);
        if (sec) window.scrollTo({ top: Math.max(0, window.scrollY + sec.getBoundingClientRect().top - (parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--sticky-topbar-h")) || 0) - 8) });
        queueMobileBarSync();
      });
    }
    e.preventDefault();
    return;
  }
  const action = MOBILE_BAR_ACTIONS.find((c) => btn.classList.contains(c));
  const pid = btn.dataset.projectId;
  if (!action || !pid) return;
  const real = document.querySelector(
    `.project[data-project-id="${CSS.escape(pid)}"] .project-header-actions .${action}`);
  if (!real) return;
  e.preventDefault();
  real.click();
});

function queueMobileBarSync() {
  if (mobileBarQueued) return;
  mobileBarQueued = true;
  requestAnimationFrame(() => { mobileBarQueued = false; syncMobileActionBar(); });
}
window.addEventListener("scroll", queueMobileBarSync, { passive: true });
window.addEventListener("resize", queueMobileBarSync);

// .topbar is sticky at the top of the screen on mobile now (qMJeQkmhYwcXFTjeOJw0-2),
// so .mobile-action-bar (also fixed to the top, for whichever project is
// scrolled into view) needs to sit just below it instead of underneath it.
// The topbar's height isn't a fixed number — it can wrap to two rows on the
// narrowest phones — so it's measured here rather than hard-coded, and
// re-measured on resize/orientation change; scrolling itself never changes
// the topbar's own height, so this doesn't need to run on every scroll frame
// the way queueMobileBarSync above does.
const topbarEl = document.querySelector(".topbar");
// Written only when it changed: a phone browser fires resize while its address
// bar slides away mid-scroll, and writing a variable on the root restyles the page.
let stickyTopbarH = "";
function syncStickyTopbarOffset() {
  if (!topbarEl) return;
  const h = `${topbarEl.getBoundingClientRect().height}px`;
  if (h === stickyTopbarH) return;
  stickyTopbarH = h;
  document.documentElement.style.setProperty("--sticky-topbar-h", h);
}
window.addEventListener("resize", syncStickyTopbarOffset);
syncStickyTopbarOffset();

// ── First paint without waiting on the realtime channel ──────────────────
// onSnapshot is the source of truth and nothing below changes that. The
// problem it solves is that the realtime channel does not always arrive
// promptly: measured on the live board (13 September 2026, reproduced in
// two different browsers on two different profiles), the Listen requests
// connect and then deliver nothing for about a minute, while the board sits
// on "0 items". Forcing the long-polling transport (see initializeFirestore
// above) removed one 45-second stall and simply exposed others — the
// transport was never the real problem.
//
// What IS reliable on the same network, measured in the same page while the
// board was still empty: plain REST. projects came back in 600ms,
// backlogItems in 1.7s, an ordered query over all 110 documents in 3.2s. So
// the data was always seconds away; only the channel carrying it was slow.
//
// Hence: fire one REST read per collection at startup, render whatever it
// returns, and let onSnapshot quietly replace it whenever it connects. The
// board is usable in about a second instead of a minute, and nothing about
// the realtime behaviour afterwards changes.
//
// The one thing this must never do is overwrite fresher data with its own
// stale answer, so each collection is claimed by its listener the first time
// a real snapshot lands, and a REST response for an already-claimed
// collection is dropped on the floor.
const REST_BASE = `https://firestore.googleapis.com/v1/projects/${firebaseConfig.projectId}/databases/(default)/documents`;
const liveCollections = new Set();

// Every onSnapshot below shares this. Firestore stops a listener for good
// after permission-denied — which is exactly what happens when an admin
// removes or disables the signed-in member, or the account is revoked —
// and until 27 Sep 2026 the only sign was a console.error: the board froze
// on stale data and every click failed one by one. Now a denied listener
// reloads the page, which lands on auth-gate.js's sign-in wall with the
// reason; any other error shows once in the health strip's slot and the SDK
// keeps retrying on its own.
let listenerDeniedHandled = false;
function onListenerError(collectionName) {
  return (err) => {
    const code = err && err.code ? String(err.code) : "";
    console.error(`backlog-tracker: ${collectionName} listener error`, err);
    if ((code === "permission-denied" || code === "unauthenticated") && !listenerDeniedHandled) {
      listenerDeniedHandled = true;
      // Tell auth-gate.js why it's being reloaded, and how many times: on
      // the next load it skips the cached role claim, mints a fresh token
      // and re-resolves membership over the network. A second refusal in
      // the same tab is shown, not reloaded — a rules/membership mismatch
      // must never become a reload loop.
      let strikes = 0;
      try { strikes = Number(sessionStorage.getItem("ph-console-denied") || 0); } catch { /* ignore */ }
      if (strikes >= 1) {
        const strip = document.getElementById("health-strip");
        if (strip) {
          strip.hidden = false;
          strip.innerHTML = "";
          const note = document.createElement("div");
          note.className = "health-seg health-seg-bad";
          note.textContent = "The board refused this account's reads. Sign out and back in; if it persists, ask an admin to check your row in User Management → Users.";
          strip.appendChild(note);
        }
        return;
      }
      try { sessionStorage.setItem("ph-console-denied", String(strikes + 1)); } catch { /* ignore */ }
      try { localStorage.removeItem("ph-console-signed-in"); localStorage.removeItem("ph-console-role"); } catch { /* ignore */ }
      window.location.reload();
      return;
    }
    const strip = document.getElementById("health-strip");
    if (strip && !strip.querySelector("[data-listener-error]")) {
      const note = document.createElement("div");
      note.className = "health-seg health-seg-bad";
      note.dataset.listenerError = "1";
      note.textContent = `Live updates for ${collectionName} are interrupted (${code || "error"}) — reconnecting…`;
      strip.hidden = false;
      strip.appendChild(note);
    }
  };
}

// REST returns Firestore's wire format; the app expects what the SDK hands
// back. Timestamps in particular are read through tsMillis()/toDate()
// elsewhere in this file, so they have to arrive as objects with those
// methods rather than as ISO strings.
function restValue(v) {
  if (!v || typeof v !== "object") return null;
  if ("stringValue" in v) return v.stringValue;
  if ("booleanValue" in v) return v.booleanValue;
  if ("integerValue" in v) return Number(v.integerValue);
  if ("doubleValue" in v) return v.doubleValue;
  if ("nullValue" in v) return null;
  if ("timestampValue" in v) {
    const ms = Date.parse(v.timestampValue);
    return { toMillis: () => ms, toDate: () => new Date(ms), seconds: Math.floor(ms / 1000) };
  }
  if ("arrayValue" in v) return (v.arrayValue.values || []).map(restValue);
  if ("mapValue" in v) return restFields(v.mapValue.fields || {});
  return null;
}

function restFields(fields) {
  const out = {};
  for (const [k, v] of Object.entries(fields || {})) out[k] = restValue(v);
  return out;
}

// The fields the board actually draws for a card. Everything else on a
// backlogItems document is pipeline machinery — patchFiles above all, which
// carries entire file contents (180KB at a time) that nothing here renders.
//
// This matters because the REST list endpoint pages by payload size, not by
// document count: priming backlogItems unmasked took 7 round trips and about
// 12 seconds, almost all of it spent transferring patch blobs straight to the
// floor. With the mask it is one small page.
//
// It is an inclusion list, so a field added later and not listed here is
// simply absent until the listener delivers — a self-healing gap of a second
// or two, not a permanent one, but add new rendered fields here too.
//
// Only backlogItems is masked. faqArticles carries the other big payload
// (bodyMd, up to 20KB an article) and is deliberately left whole: the editor
// populates itself from bodyMd when an article is opened, so priming without
// it would let someone open an article before the listener arrives, see an
// empty body, and save that emptiness over the real one.
const BACKLOG_ITEM_RENDER_FIELDS = [
  "projectId", "title", "desc", "type", "category", "status",
  "createdAt", "updatedAt", "archivedAt",
  "patchReady", "mergeReady", "noDeploymentRequired", "effort", "priority",
  "testVersion", "testSummary", "previewUrl",
  // PH Website preview links (73agiaIxnNmO4OGchNw4), drawn at the top of a
  // Ready for Testing card.
  "previewLinks", "previewNotApplicable",
  // The result its build recorded for each Test step, in both ticket dialogs.
  "stepResults",
  // The deployment train: which integration branch a ticket is on, the
  // commit(s) it put there, and whether it's on its way back off again.
  // deployCommit is what the Deploy to Main gate counts (trainItemsForProject),
  // so without it here the button would flicker on the REST-primed first
  // paint and correct itself a second later when the listener landed.
  "deployBranch", "deployCommit", "deployCommits",
  // A card riding on a sibling's commit (no commit of its own) — drawn as a
  // badge, and deployCommit above already puts it on the train.
  "carriedByCommit", "carriedByItem",
  "revertRequested", "revertBlockedBy", "revertedCommits", "ejectedFromTrain",
  // Held for the advisor: the status line says so (card-state.js).
  "triage",
  // A ticket refused at deploy, and the one that fixes the release.
  "deployRefusal", "releaseFix", "releaseFixLanded",
  "lastFailureReason",
  "prUrl", "prNumber", "mergedAt",
  // Provenance for a card that's actually landed — which commit it merged
  // as, and whether the deploy that was supposed to ship it actually
  // succeeded (see run-backlog-automation.js's processMergePr). Drawn as
  // deployBadge on a Merged to Main (Live) card, same "on the REST-primed
  // first paint, not a second later" reasoning as prUrl/prNumber above.
  "mergeCommit", "deployRunUrl", "deployConclusion", "deployRuns",
  // Not drawn on a card itself, but read by deploymentGroupKey() — without
  // it the same-deployment brackets wouldn't be there on the REST-primed
  // first paint and would pop in a second later when the listener landed.
  // It's a short branch name, unlike the patch* fields below it.
  "patchBranch",
  "notes", "attachments",
  // Each train card's own test result and who approved it (19 Oct 2026) —
  // drawn on the card, so on the REST-primed first paint too.
  "trainTest", "approvedByEmail", "approvedAt", "approvedVia", "testOnly", "autoRaised", "flakyCaseId",
  // Parallel builds (4 Oct 2026): the blocked flag, what a blocked ticket
  // waits for, and each ticket's own build-session report — the Ready for
  // Dev spinner reads the last one (perItemRoutineFinished).
  "blocked", "dependsOnItemIds", "buildSession", "usageLimit",
  // What sends, holds or times a Backlog ticket: without them one that is on its way
  // reads "Not sent to build" on the first paint (card-state.js → unsentSince).
  "statusEnteredAt", "lastFire", "queuedAfter", "buildAfterTrain", "pipelineFiled", "scheduledBuildAt", "scheduledRun", "rebuildRequestedAt", "startRetryAt", "weeklyCheck",
  // The slices of one complex ticket: the bracket around them and its time.
  "sliceGroup",
  // Cross-board dependencies: the Staff Kanban tickets waiting on this one.
  "kanbanBlocks",
];

// With the persistent local cache a reload's listeners paint from IndexedDB
// within a few hundred ms and only fetch changes, so the REST prime waits this
// long for a listener to claim its collection first and only runs on a cold
// first visit (or a cache that is slow to open).
const PRIME_HEAD_START_MS = 700;
// A listener that answers from an empty cache has not seen the server yet, so
// it must not claim the collection from the REST prime.
function markLive(collectionName, snap) {
  if (snap && snap.metadata && snap.metadata.fromCache && snap.empty) return;
  liveCollections.add(collectionName);
}

async function primeFromRest(collectionName, apply, sort, fields) {
  try {
    await new Promise((resolve) => setTimeout(resolve, PRIME_HEAD_START_MS));
    if (liveCollections.has(collectionName)) return;
    let documents = [];
    let pageToken = null;
    let guard = 0;
    do {
      const mask = (fields || []).map((f) => `&mask.fieldPaths=${encodeURIComponent(f)}`).join("");
      const url = `${REST_BASE}/${collectionName}?pageSize=300` + mask +
        (pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : "");
      // Reads now require a signed-in editor (firestore.rules isEditor), so
      // the REST prime sends the same Firebase ID token the SDK uses.
      const idToken = auth.currentUser ? await auth.currentUser.getIdToken() : null;
      const res = await fetch(url, idToken ? { headers: { Authorization: `Bearer ${idToken}` } } : undefined);
      if (!res.ok) throw new Error(`${res.status} ${res.statusText}`);
      const json = await res.json();
      documents = documents.concat(json.documents || []);
      pageToken = json.nextPageToken;
      guard += 1;
    } while (pageToken && guard < 10);

    // The listener won the race — its data is newer by definition.
    if (liveCollections.has(collectionName)) return;

    const rows = documents.map((d) => ({ id: d.name.split("/").pop(), ...restFields(d.fields) }));
    if (sort) rows.sort(sort);
    apply(rows);
  } catch (err) {
    // Best-effort by design: if this fails the board simply waits for
    // onSnapshot exactly as it did before, so a warning is the right level.
    console.warn(`backlog-tracker: couldn't prime ${collectionName} over REST`, err);
  }
}

// Non-archived cards only — the ~420 archived ones are not part of the first
// paint. A structured query (rather than the list endpoint) is what lets the
// server filter them out; the field mask keeps patch blobs off the wire.
async function restRunQuery(structuredQuery) {
  const idToken = auth.currentUser ? await auth.currentUser.getIdToken() : null;
  const res = await fetch(`${REST_BASE}:runQuery`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(idToken ? { Authorization: `Bearer ${idToken}` } : {}) },
    body: JSON.stringify({ structuredQuery }),
  });
  if (!res.ok) throw new Error(`${res.status} ${res.statusText}`);
  return (await res.json()).filter((r) => r.document).map((r) => r.document);
}
async function primeItemsFromRest() {
  try {
    await new Promise((resolve) => setTimeout(resolve, PRIME_HEAD_START_MS));
    if (liveCollections.has("backlogItems")) return;
    const docs = await restRunQuery({
      from: [{ collectionId: "backlogItems" }],
      where: { fieldFilter: { field: { fieldPath: "status" }, op: "NOT_EQUAL", value: { stringValue: "archived" } } },
      select: { fields: BACKLOG_ITEM_RENDER_FIELDS.map((f) => ({ fieldPath: f })) },
    });
    if (liveCollections.has("backlogItems")) return;
    liveItems = docs.map((d) => ({ id: d.name.split("/").pop(), ...restFields(d.fields) })).sort(byMillis("createdAt", "desc"));
    rebuildAllItems();
    render();
  } catch (err) {
    console.warn("backlog-tracker: couldn't prime backlogItems over REST", err);
  }
}

// Per-project archived counts, last activity and the newest testVersion — all
// the board needs of archived cards before an archive page is opened — from
// one field-masked read instead of listening to every archived document.
// Per-project archived counts, last activity and newest testVersion, from rows.
function archivedStatsOf(rows) {
  const stats = { count: {}, lastActivity: {}, newestVersion: "" };
  for (const f of rows) {
    const pid = f.projectId || GENERAL_PROJECT_ID;
    stats.count[pid] = (stats.count[pid] || 0) + 1;
    stats.lastActivity[pid] = Math.max(stats.lastActivity[pid] || 0, tsMillis(f.updatedAt), tsMillis(f.createdAt), tsMillis(f.archivedAt));
    if (f.testVersion && compareVersions(f.testVersion, stats.newestVersion) > 0) stats.newestVersion = f.testVersion;
  }
  return stats;
}
async function refreshArchivedStats() {
  // A non-admin's own listeners already carry their archived tickets.
  if (SCOPED_BOARD) return;
  try {
    const docs = await restRunQuery({
      from: [{ collectionId: "backlogItems" }],
      where: { fieldFilter: { field: { fieldPath: "status" }, op: "EQUAL", value: { stringValue: "archived" } } },
      select: { fields: ["projectId", "updatedAt", "createdAt", "archivedAt", "testVersion"].map((f) => ({ fieldPath: f })) },
    });
    const stats = { count: {}, lastActivity: {}, newestVersion: "" };
    for (const d of docs) {
      const f = restFields(d.fields);
      const pid = f.projectId || GENERAL_PROJECT_ID;
      stats.count[pid] = (stats.count[pid] || 0) + 1;
      stats.lastActivity[pid] = Math.max(stats.lastActivity[pid] || 0, tsMillis(f.updatedAt), tsMillis(f.createdAt), tsMillis(f.archivedAt));
      if (f.testVersion && compareVersions(f.testVersion, stats.newestVersion) > 0) stats.newestVersion = f.testVersion;
    }
    archivedStats = stats;
    render();
    renderHealthStrip();
  } catch (err) {
    console.warn("backlog-tracker: couldn't read archived ticket stats", err);
  }
}
let archivedRefreshTimer = null;
function scheduleArchivedRefresh() {
  clearTimeout(archivedRefreshTimer);
  archivedRefreshTimer = setTimeout(() => {
    refreshArchivedStats();
    if (archivedLoaded) loadArchivedItems();
  }, 1500);
}

// Archived cards themselves, fetched once when something needs them: the
// Archived tickets page, the Archived projects page, the revision review's
// source tickets, or opening a card by id. Kept fresh afterwards by
// scheduleArchivedRefresh() whenever a card enters or leaves the live set.
//
// Read over REST with the same field mask as the live prime, NOT with the SDK's
// getDocs (2 Nov 2026). The ~1,100 archived documents weigh about 100 MB in
// full (pipeline payloads nothing here draws), and a getDocs both downloaded
// all of it and wrote it into the persistent IndexedDB cache. From then on
// every load's cached "status != archived" query scanned that 100 MB on the
// main thread before the board could paint: the console stopped loading for
// anyone who had once opened an Archived page. The REST read is a few MB and
// never touches the cache. The SDK read stays only as the fallback for a
// failed REST call (offline, or the test harness, which refuses REST).
let archivedLoading = null;
// What the Flow and Testing loops pages read of a ticket that has shipped, beyond what a card draws.
const FLOW_FIELDS = ["stages", "sendBacks", "sendBackCount", "countedSendBacks", "testRound", "buildCount", "reworkMinutes", "statusEnteredAt", "model", "modelEscalatedAt", "preflight.model", "lastFire.requestedAt", "lastFire.at", "lastFire.status"];
async function fetchArchivedItems() {
  if (SCOPED_BOARD) return archivedItems;
  try {
    const docs = await restRunQuery({
      from: [{ collectionId: "backlogItems" }],
      where: { fieldFilter: { field: { fieldPath: "status" }, op: "EQUAL", value: { stringValue: "archived" } } },
      select: { fields: [...BACKLOG_ITEM_RENDER_FIELDS, ...FLOW_FIELDS].map((f) => ({ fieldPath: f })) },
    });
    return docs.map((d) => ({ id: d.name.split("/").pop(), ...restFields(d.fields) }));
  } catch (err) {
    console.warn("backlog-tracker: couldn't read archived tickets over REST, using the SDK", err);
    const snap = await getDocs(query(itemsRef, where("status", "==", "archived")));
    return snap.docs.map((d) => ({ id: d.id, ...d.data({ serverTimestamps: "estimate" }) }));
  }
}
function loadArchivedItems() {
  const run = fetchArchivedItems().then((rows) => {
    archivedItems = rows;
    archivedLoaded = true;
    rebuildAllItems();
    render();
    if (archiveProjectId) renderArchivePage();
    if (testingLoopsProjectId) renderTestingLoopsPage();
    if (flowProjectId) renderFlowPage();
    if (buildsByModelProjectId) renderBuildsByModelPage();
    if (archivedProjectsPage && !archivedProjectsPage.hidden) renderArchivedProjectsPage();
    if (typeof faqRevisionReviewPage !== "undefined" && faqRevisionReviewPage && !faqRevisionReviewPage.hidden) renderFaqRevisionReviewPage();
    renderHealthStrip();
  }).catch((err) => {
    console.warn("backlog-tracker: couldn't load archived tickets", err);
  });
  archivedLoading = run;
  return run;
}
function ensureArchivedItems() {
  if (archivedLoaded) return Promise.resolve();
  return archivedLoading || loadArchivedItems();
}
// The archived-ticket stats feed only the Agent Board's health strip and project
// headers. On a cold open of the Staff Kanban this runQuery (about a second on a
// phone) would compete with the Kanban's own first listeners, so it waits until
// the Kanban has had time to paint; every other route runs it at once.
if (/^#staff-kanban(\/|\?|$)/.test(location.hash)) setTimeout(refreshArchivedStats, 6000);
else refreshArchivedStats();

const byMillis = (field, dir) => (a, b) => {
  const av = a[field] && a[field].toMillis ? a[field].toMillis() : 0;
  const bv = b[field] && b[field].toMillis ? b[field].toMillis() : 0;
  return dir === "desc" ? bv - av : av - bv;
};
const byNumber = (field) => (a, b) => (Number(a[field]) || 0) - (Number(b[field]) || 0);
const byName = (a, b) => String(a.name || "").localeCompare(String(b.name || ""));

// Kick these off immediately — before the listeners below have had a chance
// to connect — so the board has something on screen within a second or two
// even when the realtime channel is slow to deliver. Each is a no-op if its
// listener gets there first.
if (!SCOPED_BOARD) {
  primeFromRest("projects", (rows) => { projects = rows; render(); if (staffKanban && !staffKanbanPage.hidden) staffKanban.refresh(); }, byMillis("createdAt", "asc"));
  primeItemsFromRest();
}
primeFromRest("programs", (rows) => { programs = rows; render(); });
primeFromRest("releases", (rows) => { releases = rows; onReleasesChanged(); }, byNumber("order"));
primeFromRest("interfaces", (rows) => { interfaces = rows; render(); });
// projectDocs, skills, concepts and the FAQ collections are not part of the
// board page: each starts (REST prime + live listener, kept for the rest of
// the session) the first time a page that uses it opens — see ensureLazy().
// ── Permissions: what the signed-in person's assigned role lets them open ──
// `accessLevels` is null until the person's own consoleUsers row and the roles
// have loaded (unrestricted until then, as before roles existed). See
// permissions.js; the matrix itself is User Management → Permissions.
let accessLevels = null;
// Any sidebar button no section owns becomes a permission section, so a new
// menu item (or a rename) shows up in Roles by itself.
discoverNavSections([...document.querySelectorAll("#nav-drawer .nav-group")].flatMap((g) => {
  const group = ((g.querySelector(".nav-drawer-section") || {}).textContent || "").trim();
  return [...g.querySelectorAll("button.nav-drawer-item[id]")].map((b) => {
    const c = b.cloneNode(true);
    c.querySelectorAll(".material-symbols-outlined,kbd").forEach((e) => e.remove());
    return { id: b.id, label: c.textContent.trim(), group };
  });
}));
let accessSelfRoleId = "";
let accessRoles = [];
let accessRolesLoaded = false;
let accessRowLoaded = false;
const sectionAllowed = (key) => canView(accessLevels, key);
const canEditSection = (key) => canEdit(accessLevels, key);
function showAccessDenied(key) {
  const label = (SECTIONS.find((s) => s.key === key) || {}).label || "this section";
  const next = firstAllowedSection(accessLevels);
  const page = document.getElementById("access-denied-page");
  document.getElementById("access-denied-text").textContent = `Your role doesn't include access to ${label}. An admin can change that in Settings → User Management → Roles.`;
  const go = document.getElementById("access-denied-go");
  go.hidden = !next;
  go.dataset.hash = next ? (SECTION_HASH[next] || "") : "";
  closeAllSubPages();
  document.getElementById("projects-root").hidden = true;
  document.getElementById("board-page-header").hidden = true;
  page.hidden = false;
}
// Used at the top of every page-opening function: false means the page was
// replaced by the "no access" notice and the caller must stop.
function pageAllowed(key) {
  if (sectionAllowed(key)) return true;
  showAccessDenied(key);
  return false;
}
function applyAccessStyles() {
  const el = document.getElementById("perm-style");
  if (!el) return;
  el.textContent = permissionCss(accessLevels);
}

const lazyStarters = {};
const lazyStarted = new Set();
function ensureLazy(...names) {
  for (const n of names) {
    if (lazyStarted.has(n) || !lazyStarters[n]) continue;
    lazyStarted.add(n);
    lazyStarters[n]();
  }
}
lazyStarters.projectDocs = () => primeFromRest("projectDocs", (rows) => { projectDocs = rows; if (docsProjectId) renderDocsPage(); renderPromotePage(); });
lazyStarters.skills = () => primeFromRest("skills", (rows) => {
  skills = rows;
  if (skillsPage && !skillsPage.hidden) renderSkillsPage();
}, byName);
lazyStarters.concepts = () => SCOPED_BOARD ? null : primeFromRest("concepts", (rows) => {
  concepts = rows;
  if (conceptIncubatorPage && !conceptIncubatorPage.hidden) renderConceptIncubatorPage();
  resolvePendingConceptRoute();
  if (conceptDetailId) renderConceptDetailPage();
}, byMillis("updatedAt", "desc"));
lazyStarters.conceptCritiques = () => SCOPED_BOARD ? null : primeFromRest("conceptCritiques", (rows) => {
  conceptCritiques = rows;
  if (conceptDetailId) renderConceptCritiques();
}, byMillis("createdAt", "asc"));
lazyStarters.faqCategories = () => primeFromRest("faqCategories", (rows) => {
  faqCategories = rows;
  if (faqArticlesPage && !faqArticlesPage.hidden) renderFaqArticlesPage();
}, byNumber("order"));
lazyStarters.faqArticles = () => primeFromRest("faqArticles", (rows) => {
  faqArticles = rows;
  if (faqArticlesPage && !faqArticlesPage.hidden) renderFaqArticlesPage();
  resolvePendingFaqArticleRoute();
  resolvePendingFaqReviewRoute();
}, byNumber("order"));

// Live cards only (everything not archived): ~20 documents instead of ~450.
// `!=` on a single field needs no composite index; ordering is done below.
let itemsFirstSnapshot = true;
// A non-admin's board is their own tickets: two small listeners (filed as
// theirs, or an agent ticket they own), archived ones included, so nothing
// else ever reads the archive for them (fetchArchivedItems, refreshArchivedStats).
// Plus the tickets routed to them for sign-off or deployment (approval routing).
const scopedItemSets = { board: new Map(), agent: new Map(), approve: new Map(), deploy: new Map() };
function scopedItemsChanged() {
  const all = new Map([...scopedItemSets.deploy, ...scopedItemSets.approve, ...scopedItemSets.agent, ...scopedItemSets.board]);
  const rows = [...all.values()].sort(byMillis("createdAt", "desc"));
  archivedItems = rows.filter((i) => i.status === "archived");
  archivedLoaded = true;
  archivedStats = archivedStatsOf(archivedItems);
  return rows.filter((i) => i.status !== "archived");
}
function watchItems(onSnap, onError) {
  if (!SCOPED_BOARD) return onSnapshot(query(itemsRef, where("status", "!=", "archived")), onSnap, onError);
  for (const [key, field] of [["board", "boardOwnerEmail"], ["agent", "ownerEmail"], ["approve", "routedApproverEmail"], ["deploy", "routedDeployOwnerEmail"]]) {
    onSnapshot(query(itemsRef, where(field, "==", myEmail())), (snap) => {
      scopedItemSets[key] = new Map(snap.docs.map((d) => [d.id, { id: d.id, ...d.data({ serverTimestamps: "estimate" }) }]));
      onSnap(snap, scopedItemsChanged());
    }, onError);
  }
  return null;
}
watchItems((snap, scopedRows) => {
  markLive("backlogItems", snap);
  // A ticket this tab deleted leaves the archive as it was, so it is not a reason to read it again.
  const archiveMoved = snap.docChanges().some((c) => c.type !== "modified" && !(c.type === "removed" && deletedPaths.has(`backlogItems/${c.doc.id}`)));
  liveItems = withoutDeleted("backlogItems", scopedRows || snap.docs.map((d) => ({ id: d.id, ...d.data({ serverTimestamps: "estimate" }) })).sort(byMillis("createdAt", "desc")));
  rebuildAllItems();
  // A card archived, restored or created moves the archived counts; the first
  // snapshot is just the initial load, which the stats read already covers.
  if (!SCOPED_BOARD && !itemsFirstSnapshot && !snap.metadata.fromCache && archiveMoved) scheduleArchivedRefresh();
  if (!snap.metadata.fromCache || !snap.empty) itemsFirstSnapshot = false;
  render();
  if (archiveProjectId) renderArchivePage();
  if (testingLoopsProjectId) renderTestingLoopsPage();
  if (flowProjectId) renderFlowPage();
  if (buildsByModelProjectId) renderBuildsByModelPage();
  if (archivedProjectsPage && !archivedProjectsPage.hidden) renderArchivedProjectsPage();
  // The review page's "goes live when…" hint tracks the source tickets' status.
  if (typeof faqRevisionReviewPage !== "undefined" && faqRevisionReviewPage && !faqRevisionReviewPage.hidden) renderFaqRevisionReviewPage();
  whenReleased("open-ticket", () => {
    if (editingItemId) { renderEiNotes(); renderEiAttachments(); }
    if (quickCommentItemId) renderQcNotes();
  });
  // The health strip's own "newest testVersion on the board" segment is
  // derived from allItems, not from systemStatus itself — refresh it here
  // too, not just from the systemStatus listener below.
  renderHealthStrip();
}, onListenerError("items"));

onSnapshot(systemStatusRef, (snap) => {
  systemStatus = snap.exists() ? snap.data() : null;
  renderHealthStrip();
}, onListenerError("systemStatus"));

// The flake ledger is small and changes a few times a day. A refused or failed read only leaves the
// segment off the strip; it is never worth an "updates interrupted" notice.
onSnapshot(doc(db, "settings", "flakyTests"), (snap) => {
  flakyTests = snap.exists() ? snap.data() : { cases: [] };
  renderHealthStrip();
}, (err) => { console.warn("backlog-tracker: settings/flakyTests listener", err && err.code); });

onSnapshot(SCOPED_BOARD
  ? query(projectsRef, where("memberEmails", "array-contains", myEmail()))
  : query(projectsRef, orderBy("createdAt", "asc")), (snap) => {
  markLive("projects", snap);
  projects = snap.docs.map((d) => ({ id: d.id, ...d.data({ serverTimestamps: "estimate" }) }));
  if (SCOPED_BOARD) projects.sort(byMillis("createdAt", "asc"));
  syncScopedArtifactListeners();
  projectsLoaded = true;
  render();
  if (staffKanban && !staffKanbanPage.hidden) staffKanban.refresh(); // names on cards, the Project filter
  renderSettingsGrids();
  if (archiveProjectId) renderArchivePage();
  if (docsProjectId) renderDocsPage();
  if (archivedProjectsPage && !archivedProjectsPage.hidden) renderArchivedProjectsPage();
  // The Releases page counts each release's assigned projects.
  if (releasesPage && !releasesPage.hidden) renderReleasesPage();
  renderSystemMap();
}, onListenerError("projects"));

// Release groups are small and change rarely. A refused or failed read only
// means every project shows as its own train (what it was before groups
// existed) — never worth the sign-in reload onListenerError does.
onSnapshot(collection(db, "releaseGroups"), (snap) => {
  releaseGroupsList = snap.docs.map((d) => ({ id: d.id, ...d.data({ serverTimestamps: "estimate" }) }));
  if (projectsLoaded) render();
  renderSettingsGrids();
}, (err) => { console.warn("backlog-tracker: releaseGroups listener", err && err.code); });

// Recurring scheduled tasks (36KDXzYu1f8PehhD51rM): one small document each. A
// failed read only leaves their rows out of the Scheduled panel.
onSnapshot(collection(db, "scheduleSeries"), (snap) => {
  scheduleSeries = snap.docs.map((d) => ({ ...d.data({ serverTimestamps: "estimate" }), id: d.id }));
  if (projectsLoaded) render();
}, (err) => { console.warn("backlog-tracker: scheduleSeries listener", err && err.code); });

// The Answer Engine review ticket's marker (functions/site-questions-review.js): it says when answers wait
// and no account is marked as the account owner. A failed read only leaves that out of Needs attention.
onSnapshot(doc(db, "consoleConfig", "siteQuestionsReview"), (snap) => {
  const before = JSON.stringify((questionsReviewMarker || {}).noOwner || null);
  questionsReviewMarker = snap.exists() ? snap.data() : null;
  if (projectsLoaded && JSON.stringify((questionsReviewMarker || {}).noOwner || null) !== before) render();
}, (err) => { console.warn("backlog-tracker: siteQuestionsReview listener", err && err.code); });

// Routines whose sessions do not start (functions/routine-starts.js), written by the automation. A failed
// read only leaves them out of Needs attention.
onSnapshot(doc(db, "systemStatus", "routineStarts"), (snap) => {
  routineStartsStatus = snap.exists() ? snap.data() : null;
  if (projectsLoaded) render();
}, (err) => { console.warn("backlog-tracker: routineStarts listener", err && err.code); });

// Latest signed-off artifact snapshot per project (written by the MCP server,
// read-only here). One collection-group listener; a failure only hides the
// "v<n>" line, so it never goes through onListenerError's sign-in reload.
if (!SCOPED_BOARD) onSnapshot(collectionGroup(db, "artifactVersions"), (snap) => {
  const next = new Map();
  snap.docs.forEach((d) => {
    const v = d.data({ serverTimestamps: "estimate" });
    const cur = next.get(v.projectId);
    if (v.projectId && (!cur || v.version > cur.version)) next.set(v.projectId, v);
  });
  latestArtifactVersions = next;
  if (projectsLoaded) render();
}, (err) => console.warn("backlog-tracker: artifactVersions listener error", err));
// A non-admin may not read the collection group (it spans every project), so
// each of their projects with an Artifact link is listened to on its own.
const scopedArtifactListeners = new Map(); // projectId -> unsubscribe
function syncScopedArtifactListeners() {
  if (!SCOPED_BOARD) return;
  const want = new Set(projects.filter((p) => p.artifactUrl).map((p) => p.id));
  for (const [pid, unsub] of scopedArtifactListeners) {
    if (want.has(pid)) continue;
    try { unsub(); } catch (_) { /* already gone */ }
    scopedArtifactListeners.delete(pid);
    latestArtifactVersions.delete(pid);
  }
  for (const pid of want) {
    if (scopedArtifactListeners.has(pid)) continue;
    scopedArtifactListeners.set(pid, onSnapshot(collection(db, "projects", pid, "artifactVersions"), (snap) => {
      let best = null;
      snap.docs.forEach((d) => { const v = d.data({ serverTimestamps: "estimate" }); if (!best || v.version > best.version) best = v; });
      if (best) latestArtifactVersions.set(pid, best); else latestArtifactVersions.delete(pid);
      if (projectsLoaded) render();
    }, (err) => console.warn("backlog-tracker: artifactVersions listener error", err && err.code)));
  }
}

onSnapshot(interfacesRef, (snap) => {
  markLive("interfaces", snap);
  interfaces = withoutDeleted("interfaces", snap.docs.map((d) => ({ id: d.id, ...d.data({ serverTimestamps: "estimate" }) })));
  render();
  if (docsProjectId) renderDocsPage();
  if (conceptDetailId) renderConceptDetailPage();
  renderSystemMap();
}, onListenerError("interfaces"));

// The system map's saved layout: pinned node positions per width mode plus the
// snapshot of what each node and line said when it was saved. `undefined` until
// the first snapshot arrives, `null` when nothing is saved yet.
// The saved layout and its revisions name every concept and project, so only
// someone who sees everything reads them (IQWYNe5Izp2woiYNZyT9); a scoped
// member's map is laid out afresh from the nodes they can see, never saved.
let systemMapSaved;
if (SCOPED_BOARD) systemMapSaved = null;
else onSnapshot(systemMapLayoutRef, (snap) => {
  systemMapSaved = snap.exists() ? snap.data() : null;
  renderSystemMap();
}, onListenerError("systemMap"));

onSnapshot(programsRef, (snap) => {
  markLive("programs", snap);
  programs = snap.docs.map((d) => ({ id: d.id, ...d.data({ serverTimestamps: "estimate" }) }));
  render();
  if (docsProjectId) renderDocsPage();
}, onListenerError("programs"));

onSnapshot(query(releasesRef, orderBy("order", "asc")), (snap) => {
  markLive("releases", snap);
  releases = snap.docs.map((d) => ({ id: d.id, ...d.data({ serverTimestamps: "estimate" }) }));
  onReleasesChanged();
}, onListenerError("releases"));

const startProjectDocsListener = () => onSnapshot(projectDocsRef, (snap) => {
  markLive("projectDocs", snap);
  projectDocs = withoutDeleted("projectDocs", snap.docs.map((d) => ({ id: d.id, ...d.data({ serverTimestamps: "estimate" }) })));
  if (docsProjectId) renderDocsPage();
  renderPromotePage();
}, onListenerError("projectDocs"));

const startSkillsListener = () => onSnapshot(query(skillsRef, orderBy("name", "asc")), (snap) => {
  markLive("skills", snap);
  skills = withoutDeleted("skills", snap.docs.map((d) => ({ id: d.id, ...d.data({ serverTimestamps: "estimate" }) })));
  if (skillsPage && !skillsPage.hidden) renderSkillsPage();
  renderSettingsGrids();
}, onListenerError("skills"));

const startConceptsListener = () => onSnapshot(SCOPED_BOARD
  ? query(conceptsRef, where("accessEmails", "array-contains", myEmail()))
  : query(conceptsRef, orderBy("updatedAt", "desc")), (snap) => {
  markLive("concepts", snap);
  concepts = withoutDeleted("concepts", snap.docs.map((d) => ({ id: d.id, ...d.data({ serverTimestamps: "estimate" }) })));
  if (SCOPED_BOARD) concepts.sort(byMillis("updatedAt", "desc"));
  if (conceptIncubatorPage && !conceptIncubatorPage.hidden) renderConceptIncubatorPage();
  resolvePendingConceptRoute();
  if (conceptDetailId) renderConceptDetailPage();
}, onListenerError("concepts"));
const startConceptCritiquesListener = () => onSnapshot(query(conceptCritiquesRef, orderBy("createdAt", "asc")), (snap) => {
  markLive("conceptCritiques", snap);
  conceptCritiques = snap.docs.map((d) => ({ id: d.id, ...d.data({ serverTimestamps: "estimate" }) }));
  if (conceptDetailId) renderConceptCritiques();
}, onListenerError("conceptCritiques"));
const _primeConceptCritiques = lazyStarters.conceptCritiques;
// Critiques are read in the console by admins only (firestore.rules); a
// granted non-admin reads them over MCP.
lazyStarters.conceptCritiques = () => { if (SCOPED_BOARD) return; _primeConceptCritiques(); startConceptCritiquesListener(); };
const _primeProjectDocs = lazyStarters.projectDocs, _primeSkills = lazyStarters.skills, _primeConcepts = lazyStarters.concepts;
lazyStarters.projectDocs = () => { _primeProjectDocs(); startProjectDocsListener(); };
lazyStarters.skills = () => { _primeSkills(); startSkillsListener(); };
lazyStarters.concepts = () => { _primeConcepts(); startConceptsListener(); };

// Returns the new doc's id — the New Item modal needs it back to upload any
// pending attachments (see createAttachmentController's "pending" mode)
// once the item actually exists to attach them to.
// `extra` (optional): { effort, priority } — used by the Feed in
// requirements submit (cwehxSMZv8noJQv5kB22) to persist the clustering
// preview's own effort/priority estimate onto the created card instead of
// discarding it; the plain New Item form never passes this, since a single
// freshly-typed item has no such estimate to keep.
async function addItem(projectId, title, desc, type, category, extra = {}) {
  const ref = await addDoc(itemsRef, {
    projectId, title, desc, type, category,
    // A person's own choice (never overridden). "auto" or nothing: the
    // onBacklogItemModelSuggest trigger sets it from the description.
    ...(MODEL_VALUES.includes(extra.model) ? { model: extra.model, modelAuto: false } : {}),
    ...(extra.effort ? { effort: extra.effort } : {}),
    ...(extra.priority ? { priority: extra.priority } : {}),
    ...(extra.needsProductOwnerTest === true ? { needsProductOwnerTest: true } : {}),
    // Whose board it is on (project membership): the person filing it.
    ...(myEmail() ? { boardOwnerEmail: myEmail() } : {}),
    // Personal agent boards: a ticket a non-admin raises is their own agent
    // ticket, so it fires only under their own Claude Routine (firestore.rules
    // lets a person name only themselves). An admin's stays the project's.
    ...(SCOPED_BOARD && myEmail() ? { ownerEmail: myEmail() } : {}),
    ...(isEpicKey(extra.epicKey) ? { epicKey: extra.epicKey } : {}),
    status: "backlog",
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  return ref.id;
}

async function moveItem(id, dir) {
  const item = items.find((i) => i.id === id);
  if (!item) return;
  const next = COL_KEYS.indexOf(item.status) + dir;
  if (next < 0 || next >= COL_KEYS.length) return;
  const fields = { status: COL_KEYS[next], updatedAt: serverTimestamp() };
  // Landing on Ready for Testing happens two ways: the left-arrow "move
  // back" from Approved for Deployment (sending it back for more work — the
  // first half of pulling a ticket off the train, see failTesting for the
  // second), or — rarer, a manual override rather than the usual automated
  // path — the right-arrow moving a Backlog card straight there.
  //
  // Neither clears an approval any more, because there is no longer a
  // per-card approval flag to clear: approval is the checkbox, which lives
  // in the browser and is cleared when the column re-renders around the
  // moved card. A card sent back from Approved for Deployment keeps its
  // commit on the integration branch, which is correct — Ready for Testing
  // is precisely where a ticket is meant to have code on the branch.
  if (COL_KEYS[next] === "ready-for-testing") {
    // Stamp the version fresh only on a genuine new entry from Backlog
    // (dir === 1) — this is the same one-time-stamp-then-carry-through
    // rule processApplyPatch() follows for the normal automated path (see
    // its own comment). A send-back from Approved for Deployment (dir ===
    // -1) leaves testVersion untouched — it's still the same round of
    // testing the ticket was already stamped for.
    if (dir === 1) {
      fields.testVersion = APP_VERSION;
    }
  }
  await savedOrSaid(updateDoc(doc(db, "backlogItems", id), fields), "move this ticket");
}

// The one other legitimate way to reach published-live besides
// run-backlog-automation.js actually merging a PR (see moveItem's own
// COL_KEYS-driven path and "No manual way to reach published-live exists"
// in REQUIREMENTS.md): a card flagged noDeploymentRequired has no PR to
// merge in the first place — its fix was a live data/config change only —
// so a human confirming it's tested is the real, complete signal, with
// nothing left for Notify Claude — Deploy to gate.
async function confirmTestedNoDeploy(id) {
  const item = items.find((i) => i.id === id);
  // isNoDeployCard, not the bare flag: a card with a commit on a train —
  // its own, or a sibling's it rides on — goes live when that train merges
  // (finishTrain in run-backlog-automation.js) and never from here,
  // whatever the flag says. cardHTML doesn't offer this button for such a
  // card; this is the same rule enforced at the write.
  if (!item || !isNoDeployCard(item)) return;
  await updateDoc(doc(db, "backlogItems", id), {
    status: "published-live",
    updatedAt: serverTimestamp(),
  });
}

// Why the signed-in person can't delete this ticket, or null (delete-flow.js).
const ticketRefusal = (item) => ticketDeleteRefusal(item, { building: isBeingBuilt(item), email: myEmail(), isAdmin: !SCOPED_BOARD || isConsoleAdmin() });

// Deletes Backlog tickets in one go: all of them or none. Each is read again on the server first, so
// a ticket whose build started, or that moved on, a second ago is refused with the reason.
async function deleteTickets(ids) {
  if (ids.some((id) => deletingTickets.has(id))) return false;
  const one = ids.length === 1;
  const remove = () => runTransaction(db, async (tx) => {
    const refs = ids.map((id) => doc(db, "backlogItems", id));
    const snaps = await Promise.all(refs.map((ref) => tx.get(ref)));
    snaps.forEach((snap) => {
      const no = snap.exists() ? ticketRefusal({ id: snap.id, ...snap.data() }) : null;
      if (no) throw Object.assign(new Error("refused"), { plain: no.text });
    });
    snaps.forEach((snap, i) => { if (snap.exists()) tx.delete(refs[i]); });
  }).then(() => ids.forEach((id) => deletedPaths.add(`backlogItems/${id}`)));
  ids.forEach((id) => deletingTickets.add(id));
  return deleteFlow.run({
      key: `backlogItems/${ids[0]}`, remove,
      busyText: one ? "Deleting ticket…" : `Deleting ${ids.length} tickets…`,
      doneText: one ? "Ticket deleted" : `${ids.length} tickets deleted`,
      onStart: () => { markDeletingCards(ids); syncEiDelete(); },
      onSettle: () => { ids.forEach((id) => deletingTickets.delete(id)); syncEiDelete(); render(); },
      after: () => {
        liveItems = liveItems.filter((i) => !ids.includes(i.id));
        archivedItems = archivedItems.filter((i) => !ids.includes(i.id));
        rebuildAllItems();
        Object.values(selectedNotifyIds).forEach((sel) => ids.forEach((id) => sel.delete(id)));
        if (ids.includes(editingItemId)) closeEditItemModal();
        if (ids.includes(quickCommentItemId)) closeQuickCommentModal();
      },
  });
}

// The bin on a card, and the one in an open ticket.
async function askDeleteTicket(id) {
  if (deletingTickets.has(id)) return;
  const item = allItems.find((i) => i.id === id);
  if (!item) { await showAlert("This ticket has already been deleted, or it is no longer on your board.", { title: "Not deleted" }); return; }
  const no = ticketRefusal(item);
  if (no) {
    if (!no.archive) { await showAlert(no.text, { title: "This ticket can't be deleted" }); return; }
    if (await showConfirmDialog(no.text, { title: "This ticket can't be deleted", okLabel: "Archive instead", cancelLabel: "Close" })) {
      if (await archiveItem(id) && editingItemId === id) closeEditItemModal();
    }
    return;
  }
  const kept = [[(item.notes || []).length, "comment"], [(item.attachments || []).length, "attachment"]].filter(([n]) => n).map(([n, w]) => `${n} ${w}${n === 1 ? "" : "s"}`).join(" and ");
  if (!(await showConfirmDialog(`Delete "${item.title || "this ticket"}"?${kept ? ` This also deletes ${kept}.` : ""} This can't be undone.`, { title: "Delete ticket", okLabel: "Delete", danger: true }))) return;
  await deleteTickets([id]);
}

// Awaits a write and says so when it fails: true when it was saved. Every board action that used
// to fire and forget its write goes through it, so a refused one is never silent.
async function savedOrSaid(promise, verb) {
  try { await promise; return true; } catch (err) {
    console.warn(`backlog-tracker: couldn't ${verb}`, err);
    await showAlert(describeSaveError(err, []), { title: `Couldn't ${verb}` });
    return false;
  }
}

// "Failed testing" (xYAk2oIFgbkvHikhufaT) — the reject half of a test pass,
// and the only CTA on a Ready for Testing card: a way to flag exactly
// what's wrong and get the ticket sent back for a fix, instead of either
// silently ignoring a failure or moving the card with nothing recording
// why. This does NOT reuse the plain move-back arrow (cardHTML's canLeft
// deliberately excludes ready-for-testing -> backlog — see its own
// comment) by editing that exclusion: this is a distinct, narrower action
// that captures the failure reason as a note AND does the one thing a bare
// move-back never could — takes the ticket's code back off the project's
// integration branch (revertRequested, below).
//
// It is also the second click of "pull a ticket back out after approval":
// the ← arrow sends an Approved for Deployment card to Ready for Testing
// (its commit stays on the branch, which is correct), and Failed testing
// there does the revert and the send-back. No third control, no new copy.
// Ids with a status write in flight. A second click before the snapshot
// lands re-found the card in its old status and wrote a second note (and
// overwrote lastFailureReason); now it's dropped until the first settles.
// Projects use the same set, keyed by "project:<id>", for Approve.
const writesInFlight = new Set();
async function withWriteLock(key, fn) {
  if (writesInFlight.has(key)) return;
  writesInFlight.add(key);
  try { await fn(); } finally { writesInFlight.delete(key); }
}

// What both send-back dialogs ask. Nothing goes back without a cause (ZLGjnoYj8TVAQkIzn6Qz):
// the kind of miss fills it in, except "Other", and the person may change it.
const CHOOSE_ONE = { value: "", label: "Choose one" };
const CAUSE_FOR = { ...CATEGORY_CAUSES, Other: "" };
function sendBackReasonFields(when = () => true) {
  const need = (message) => (value, result) => (when(result) && !String(value || "").trim() ? message : "");
  return [
    { id: "category", label: "What kind of miss was this?", type: "select", options: [CHOOSE_ONE, ...FAILURE_REASON_CATEGORIES], problem: need("Choose what kind of miss this was."), fills: { id: "cause", with: CAUSE_FOR }, showWhen: when },
    { id: "cause", label: "Cause", type: "select", options: [CHOOSE_ONE, ...CAUSES.map((c) => ({ value: c.key, label: c.label }))], problem: need("Choose a cause. A ticket is not sent back without one."), showWhen: when },
    { id: "text", label: "Details", multiline: true, rows: 4, problem: (value) => (String(value || "").trim() ? "" : "Say what happened.") },
  ];
}

async function failTesting(id) {
  const item = items.find((i) => i.id === id);
  if (!item || item.status !== "ready-for-testing") return;
  return withWriteLock(id, () => failTestingNow(id, item));
}
async function failTestingNow(id, item) {
  // The button is disabled while the link is rebuilding; this covers a
  // stale tab that still shows it enabled.
  const hold = previewBuildStatus(item);
  if (hold && hold.state === "rebuilding") { await showAlert(PREVIEW_FAIL_HOLD_TITLE + "."); return; }
  // Structured reason (XJoASicLGefL5c9fronl): a fixed category alongside the
  // existing free-text explanation, both stored on the item as
  // lastFailureReason (see fields below) as well as folded into the note —
  // the note stays the readable record on the card, lastFailureReason is
  // the machine-readable one a re-fired investigation reads directly.
  const result = await showFieldDialog({
    title: "Failed testing",
    message: "Something's wrong — send it back: the ticket goes to Backlog, its commit comes off the train, and it is rebuilt automatically with your Details as the brief (choose \"Blocking a release, not a rebuild\" to only take it off). " +
      "It works, but I want something more: the ticket stays in Ready for Testing on the train (you can still approve it) and your Details become a new Backlog ticket." +
      (failTestingStaleWarning(item) ? ` ${failTestingStaleWarning(item)}` : ""),
    fields: [
      { id: "choice", label: "What happened?", type: "select", value: DEFAULT_FAILED_TESTING_CHOICE, options: [
        { value: FAILED_TESTING_CHOICES.SEND_BACK, label: "Something's wrong — send it back" },
        { value: FAILED_TESTING_CHOICES.FOLLOW_UP, label: "It works, but I want something more" },
      ] },
      ...sendBackReasonFields((r) => r.choice === FAILED_TESTING_CHOICES.SEND_BACK),
    ],
    okLabel: "Failed testing",
  });
  if (result === null) return;
  const trimmed = result.text.trim();
  if (result.choice === FAILED_TESTING_CHOICES.FOLLOW_UP) return fileFollowUp(item, trimmed);
  const at = new Date();
  const send = sendBackFields({ category: result.category, cause: result.cause, text: trimmed, at, who: (auth.currentUser && auth.currentUser.email) || "" });
  await updateDoc(doc(db, "backlogItems", id), {
    status: send.status,
    revertRequested: send.revertRequested,
    rebuildAfterRevert: send.rebuildAfterRevert,
    lastFailureReason: send.lastFailureReason,
    notes: arrayUnion(send.note),
    updatedAt: serverTimestamp(),
  });
}

// "It works, but I want something more": one batch, so the new Backlog
// ticket and the note on the original land together or not at all. The
// original keeps its status and commit; nothing pipeline-shaped is written.
async function fileFollowUp(item, text) {
  const newRef = doc(itemsRef);
  const proj = projects.find((p) => p.id === item.projectId);
  const plan = followUpWrites({
    original: { ...item, deployBranch: item.deployBranch || (proj && proj.deployBranch) || "" },
    text,
    title: generateTitle(text),
    author: (auth.currentUser && auth.currentUser.email) || "viewer",
    at: new Date(),
    newId: newRef.id,
  });
  if (plan.error) { await showAlert(plan.error); return; }
  try {
    const batch = writeBatch(db);
    batch.set(newRef, {
      ...plan.newItem,
      ...(myEmail() ? { boardOwnerEmail: myEmail() } : {}),
      notes: plan.newItem.notes,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    batch.update(doc(db, "backlogItems", item.id), {
      notes: arrayUnion(plan.originalNote),
      updatedAt: serverTimestamp(),
    });
    await batch.commit();
  } catch (err) {
    await showAlert(describeSaveError(err, [{ label: "Description", value: plan.newItem.desc, max: 10000 }]));
    return;
  }
  await showAlert(`Filed "${plan.newItem.title}" in Backlog. This ticket stays in Ready for Testing: tick it to approve when it's right.`);
}

// "Fixes this release" (PglMzjEGriViQfHEnC4k): while a release is closing, Ready
// for Dev is hidden for the project, so a correction the release waits for could
// not be built. An admin says on the card which of its tickets it corrects; that
// card alone then has its own Ready for Dev. A built patch already held for the
// next release can be marked too, and lands on this one.
function releaseFixButtonsHTML(item, targets) {
  const pid = item.projectId || GENERAL_PROJECT_ID;
  const project = projects.find((p) => p.id === pid);
  if (item.status !== "backlog" || item.revertRequested || !isConsoleAdmin() || !project || !isTrainLocked(project) || isProjectFinalised(project)) return "";
  if (item.patchReady && !item.buildAfterTrain) return "";
  if (!trainItemsForProject(pid).length) return "";
  const canBuild = targets.length && !item.buildAfterTrain && isBuildableBacklogItem(item) && !trainInFlight(project)
    && !ticketsStillBuilding(project).includes(item.id) && !(notifyOptimisticClicks[pid] && Date.now() - notifyOptimisticClicks[pid] < NOTIFY_OPTIMISTIC_STALE_MS);
  return (canBuild ? `<button type="button" class="approve-btn release-fix-build-btn" data-id="${item.id}" title="Build this ticket now, for the release that is closing">Ready for Dev</button>` : "")
    + `<button type="button" class="approve-btn release-fix-btn" data-id="${item.id}" title="Say which tickets on the closing release this one corrects, so it can be built and join that release">${targets.length ? "Change what it fixes" : "Fixes this release"}</button>`;
}
async function markReleaseFix(id) {
  const item = items.find((i) => i.id === id);
  if (!item || !isConsoleAdmin()) return;
  const train = trainItemsForProject(item.projectId || GENERAL_PROJECT_ID).filter((i) => i.id !== id);
  if (!train.length) { await showAlert("This project has no ticket on a release now."); return; }
  const named = releaseFixTargets(item, train).map((i) => i.id);
  // Not marked yet: the refused tickets are the likely ones.
  const refused = (i) => (i.deployRefusal && i.deployRefusal.status === "open") || (i.blocked && i.blocked.reason);
  const picked = await showFieldDialog({
    title: "Fixes this release",
    message: `Which tickets on this release does "${item.title}" correct? It can then be built now and joins this release, to be tested and approved like any ticket. With none picked, the mark comes off.`,
    fields: train.map((i) => ({ id: i.id, type: "checkbox", label: i.title || i.id, value: named.length ? named.includes(i.id) : !!refused(i) })),
    okLabel: "Save",
  });
  if (!picked) return;
  const itemIds = train.map((i) => i.id).filter((x) => picked[x] === true);
  if (!itemIds.length && !item.releaseFix) return;
  return withWriteLock(id, () => updateDoc(doc(db, "backlogItems", id), {
    releaseFix: itemIds.length ? { itemIds, setBy: ((auth.currentUser && auth.currentUser.email) || "").toLowerCase(), setAt: serverTimestamp() } : null,
    updatedAt: serverTimestamp(),
  }));
}
async function buildReleaseFix(id) {
  const item = items.find((i) => i.id === id);
  const pid = item && (item.projectId || GENERAL_PROJECT_ID);
  if (!item || !isBuildableBacklogItem(item) || !isReleaseFix(item, trainItemsForProject(pid))) return;
  notifyOptimisticClicks[pid] = Date.now();
  render();
  await writeNotifyRequest(pid, [id]);
}

// The eject half of "pull a stuck ticket off the train from Approved for
// Deployment" (FVrOIVAAp46NdcgGovMW) — see cardHTML's ejectBtn comment for
// why this is a distinct function rather than just reusing failTesting: it
// fires from ready-to-publish (not ready-for-testing), skips the
// intermediate "move back to Ready for Testing" hop, and tags the note/flag
// as an eject rather than a test failure. Same underlying hand-off as
// failTesting either way — revertRequested — so run-backlog-automation.js's
// processRevertFromTrain needs no change to handle it.
async function ejectFromTrain(id) {
  const item = items.find((i) => i.id === id);
  if (!item || item.status !== "ready-to-publish" || isNoDeployCard(item)) return;
  return withWriteLock(id, () => ejectFromTrainNow(id, item));
}
async function ejectFromTrainNow(id, item) {
  // Same structured-reason capture as failTesting (XJoASicLGefL5c9fronl) —
  // see that function's own comment on lastFailureReason.
  const result = await showFieldDialog({
    title: "Eject from train",
    message: "Why eject this from the train? This reverts its commits off the branch and sends it back to Backlog so the rest of the train's tickets can still reach Deploy to Main — the existing PR/branch history stay linked, so a fresh Ready for Dev sweep re-patches it rather than starting over.",
    fields: sendBackReasonFields(),
    okLabel: "Eject from train",
  });
  if (result === null) return;
  const { category, cause } = result, trimmed = result.text.trim();
  // One time for both, so the comment and the reason are known to be the same send-back.
  const at = new Date();
  await updateDoc(doc(db, "backlogItems", id), {
    status: "backlog",
    // Same hand-off failTesting uses — see processRevertFromTrain in
    // run-backlog-automation.js. ejectedFromTrain is purely informational
    // (distinguishes "pulled to unblock a release" from "failed a test" in
    // the notes/board history); nothing in the automation branches on it.
    revertRequested: true,
    ejectedFromTrain: true,
    lastFailureReason: { category, cause, text: trimmed, action: "ejected-from-train", at, ...(auth.currentUser && auth.currentUser.email ? { who: auth.currentUser.email } : {}) },
    notes: arrayUnion({ author: "viewer", text: `Ejected from train [${category}]: ${trimmed}`, at }),
    updatedAt: serverTimestamp(),
  });
}

// Revert a live deployment (hfEmgPWmgrv5pxxcv8vE) — writes revertReady, the
// same hand-off shape as patchReady/mergeReady: this never touches GitHub
// itself (see ROUTINE_INSTRUCTIONS.md/README.md's "Notify Claude can't
// push"), it only signals run-backlog-automation.js's own processRevertPr to
// open a revert PR from mergeCommit and hand the card back to Ready for
// Testing — nothing merges until a human tests and approves that PR exactly
// like any other card's fix, via the same Approved for Deployment/Deploy to
// Main flow. That's why this asks for confirmation: it's the one action on
// this board that starts undoing something already in production.
async function requestRevert(id) {
  const item = items.find((i) => i.id === id);
  if (!item || item.status !== "published-live" || !item.mergeCommit || item.revertReady) return;
  return withWriteLock(id, () => requestRevertNow(id, item));
}
async function requestRevertNow(id, item) {
  const ok = await showConfirmDialog(
    `Revert "${item.title}"? This opens a PR undoing merge commit ${String(item.mergeCommit).slice(0, 7)} and moves this card back to Ready for Testing — it still needs to be tested and approved again before Deploy to Main actually takes the change out of production.`,
    { title: "Revert deployment", okLabel: "Revert", danger: true }
  );
  if (!ok) return;
  await updateDoc(doc(db, "backlogItems", id), {
    revertReady: true,
    updatedAt: serverTimestamp(),
  });
}

async function archiveItem(id) {
  return savedOrSaid(updateDoc(doc(db, "backlogItems", id), {
    status: "archived",
    archivedAt: serverTimestamp(),
  }), "archive this ticket");
}

// Archives every ticked Merged to Main (Live) card of a project in one batch.
async function archiveSelected(pid) {
  const sel = getArchiveSelectedSet(pid);
  const ids = archivableLiveItems(pid).map((i) => i.id).filter((id) => sel.has(id));
  if (!ids.length) return;
  const ok = await showConfirmDialog(
    `Archive ${ids.length} selected ticket${ids.length === 1 ? "" : "s"}? They move to this project's Archived tickets, where each can be restored.`,
    { title: "Archive selected", okLabel: "Archive" }
  );
  if (!ok) return;
  const batch = writeBatch(db);
  ids.forEach((id) => batch.update(doc(db, "backlogItems", id), {
    status: "archived",
    archivedAt: serverTimestamp(),
  }));
  if (!(await savedOrSaid(batch.commit(), "archive"))) return;
  sel.clear();
  render();
}

async function restoreItem(id) {
  await updateDoc(doc(db, "backlogItems", id), {
    status: "published-live",
    updatedAt: serverTimestamp(),
  });
}

// effort/priority (cwehxSMZv8noJQv5kB22): "" from the Edit item modal's own
// Unset option means "go back to build-batches.js's automatic guess" — sent
// as null, same "explicit clear, not an empty string sitting on the doc"
// convention setItemPreviewUrl already uses for previewUrl.
// `changed` is the subset of fields the person actually edited (the Edit
// modal diffs its inputs against what it loaded). Writing all seven
// unconditionally was a lost-update bug: a Routine groom pass or a second
// person could change the category or title while the modal sat open, and
// Save silently put the stale values back.
async function updateItemDetails(id, changed) {
  const patch = {};
  if ("title" in changed) patch.title = changed.title.trim();
  if ("desc" in changed) patch.desc = changed.desc.trim();
  if ("type" in changed) patch.type = changed.type;
  if ("category" in changed) patch.category = changed.category;
  if ("effort" in changed) patch.effort = changed.effort || null;
  if ("priority" in changed) patch.priority = changed.priority || null;
  if ("model" in changed) {
    // Auto hands the choice back to the suggestion (the trigger recomputes
    // it); Standard, Advanced or Fable is the person's and is kept.
    if (changed.model === "auto") patch.modelAuto = true;
    else { patch.model = MODEL_VALUES.includes(changed.model) ? changed.model : "standard"; patch.modelAuto = false; }
  }
  if ("noDeploymentRequired" in changed) patch.noDeploymentRequired = !!changed.noDeploymentRequired;
  if ("needsProductOwnerTest" in changed) patch.needsProductOwnerTest = !!changed.needsProductOwnerTest;
  // Build order: the "Builds after" picker. Who set the list is recorded by
  // the intake trigger (dependsOnSource), never by a browser.
  if ("dependsOnItemIds" in changed) patch.dependsOnItemIds = changed.dependsOnItemIds.slice(0, 20);
  if ("targetQuestionIds" in changed) patch.targetQuestionIds = changed.targetQuestionIds;
  // Scheduled build: who set it is the signed-in person (firestore.rules
  // refuses anyone else's address); null clears both.
  if ("scheduledBuildAt" in changed) {
    patch.scheduledBuildAt = changed.scheduledBuildAt || null;
    patch.schedulePaused = false;
    patch.scheduledBuildBy = changed.scheduledBuildAt ? ((auth.currentUser && auth.currentUser.email) || "").toLowerCase() || null : null;
  }
  // Auto-build when the time comes: part of the schedule, so it goes when that does (null),
  // and changing it alone is a change of the schedule by this person too.
  if ("autoBuild" in changed) {
    patch.autoBuild = changed.autoBuild;
    if (!("scheduledBuildAt" in changed)) patch.scheduledBuildBy = ((auth.currentUser && auth.currentUser.email) || "").toLowerCase() || null;
  }
  if (!Object.keys(patch).length) return;
  patch.updatedAt = serverTimestamp();
  await updateDoc(doc(db, "backlogItems", id), patch);
}

// `at` is a plain client Date, not serverTimestamp() — Firestore rejects a
// serverTimestamp() sentinel inside an array (arrayUnion here), the same
// reason the Routine's own note-appending curl calls always send a literal
// ISO8601 string instead of asking Firestore to fill it in server-side.
async function addItemComment(id, text) {
  const trimmed = (text || "").trim();
  if (!trimmed) return;
  const me = (auth.currentUser && auth.currentUser.email) || "viewer";
  const cur = items.find((i) => i.id === id);
  const patch = {
    notes: arrayUnion({ author: me, text: trimmed, at: new Date() }),
    updatedAt: serverTimestamp(),
  };
  // A newer comment from anyone but whoever set the flag answers it.
  // Two flags are the exception, lifted only by an edit (or a person clearing them):
  // ph-ticket-intake's own, and a ticket at odds with itself about Fable.
  if (cur && isBlockedItem(cur) && cur.blocked.setBy !== me && cur.blocked.setBy !== "ph-ticket-intake" && !isModelHold(cur.blocked)) patch.blocked = null;
  await updateDoc(doc(db, "backlogItems", id), patch);
}

async function setItemPreviewUrl(id, url) {
  const trimmed = (url || "").trim();
  if (trimmed && !safeHttpUrl(trimmed)) {
    await showAlert("A test link has to be an http(s) URL.");
    return;
  }
  await updateDoc(doc(db, "backlogItems", id), {
    previewUrl: trimmed || null,
    // A person's own link shows at once: the pipeline's rebuild state was about
    // the link it generated, not this one.
    previewState: null,
    updatedAt: serverTimestamp(),
  });
}

// Attachments (images, videos, screen recordings and documents — which
// types, and the size ceilings, are in item-attachments.js) — see the Edit
// item modal's own Attachments block below. Stored in Firebase Storage under
// attachments/{itemId}/{fileName}, with only the resulting metadata (not
// the file itself) written onto the backlogItems doc, same "small,
// bounded value on the doc, real payload elsewhere" split Firestore
// already forces for anything past a few hundred KB. storage.rules caps
// size/content-type at the Storage layer, matching firestore.rules'
// existing open-but-validated posture — see that file's own comments.

function sanitizeAttachmentFileName(name) {
  return String(name || "attachment").replace(/[^a-zA-Z0-9.\-_]/g, "_").slice(-120);
}

// Firebase Storage's own SDK error message for almost any real problem is
// the same unhelpful "Firebase Storage: An unknown error occurred"
// (storage/unknown) — that's what a project where Storage was never
// enabled produces (see JEdnBmPbNODJri5vBxpX: there's no bucket at all, so
// every uploadBytes call fails before it starts), and it gives no hint the
// real fix is a one-time Console step, not a bug in this code. Map the
// codes that actually tell a person something actionable
// (FdqvQlOD4I3G6SHfzcn1) instead of surfacing the SDK's own message as-is.
function describeAttachmentUploadError(err) {
  const code = err && err.code;
  if (code === "storage/unknown" || code === "storage/retry-limit-exceeded") {
    return "Storage isn't enabled for this project yet (Firebase Console → Build → Storage → Get started) — ask whoever owns Firebase deploy access to turn it on.";
  }
  if (code === "storage/unauthorized") {
    return "Upload rejected by Storage's security rules — storage.rules likely hasn't been deployed to this project yet.";
  }
  if (code === "storage/quota-exceeded") {
    return "This project's Storage quota has been used up.";
  }
  if (code === "storage/canceled") {
    return "Upload was canceled.";
  }
  if (code === "storage/invalid-argument" || code === "storage/invalid-format" || code === "storage/invalid-checksum") {
    return "This file couldn't be uploaded — check it's a valid file and try again.";
  }
  return (err && err.message) || String(err);
}

// `uploadedAt` is a plain client Date, not serverTimestamp(), for the same
// reason addItemComment's `at` is — see that function's own comment.
// The content type is the file's own, or one read off its extension when the
// browser left it empty (attachmentContentType) — Storage would otherwise
// store it as application/octet-stream, which storage.rules refuses.
async function uploadItemAttachment(id, file, type) {
  const path = `attachments/${id}/${Date.now()}-${sanitizeAttachmentFileName(file.name)}`;
  const fileRef = storageRef(storage, path);
  const contentType = attachmentContentType(file);
  try {
    await uploadBytes(fileRef, file, { contentType: contentType || undefined });
  } catch (err) {
    throw new Error(describeAttachmentUploadError(err));
  }
  const url = await getDownloadURL(fileRef);
  await updateDoc(doc(db, "backlogItems", id), {
    attachments: arrayUnion({
      type: type || attachmentKind(contentType), contentType: contentType || null,
      url, path, name: file.name || sanitizeAttachmentFileName(file.name), size: file.size || 0, uploadedAt: new Date(),
    }),
    updatedAt: serverTimestamp(),
  });
}

// Filters the array down rather than arrayRemove(), which needs an
// exact-match object (including the `uploadedAt` Date, which doesn't
// round-trip identically). Read and written in one transaction, so a file
// somebody else attached meanwhile is never dropped with it.
async function removeItemAttachment(id, attachment) {
  const ref = doc(db, "backlogItems", id);
  let remaining = [];
  await runTransaction(db, async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists()) throw Object.assign(new Error("no such ticket"), { plain: "This ticket has been deleted." });
    remaining = (snap.data().attachments || []).filter((a) => a.path !== attachment.path);
    tx.update(ref, { attachments: remaining, updatedAt: serverTimestamp() });
  });
  // The ticket is what the page shows; a failure here only leaves a file in
  // Storage that nothing links to.
  deleteObject(storageRef(storage, attachment.path)).catch((err) => console.warn("backlog-tracker: couldn't delete attachment from Storage", err));
  return remaining;
}

// Client-side mirror of run-backlog-automation.js's deployBranchForName —
// used only to derive a NEW project's deployBranch from its repo folder at
// creation time (see addProject below), so the train name matches the
// folder from the start rather than a name-derived slug that can silently
// drift from it (see root CLAUDE.md's Display Types & DSP Integration
// history, where the two disagreed).
function slugifyForBranch(value) {
  return String(value || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 50) || "project";
}

// Repo-root-relative, no leading/trailing slash, no `..` — the same shape
// projectFolderOf() in run-backlog-automation.js expects. Nested paths
// (`a/b`) are allowed even though every real project so far is one segment.
function isValidRepoFolder(folder) {
  return /^[a-z0-9][a-z0-9._-]*(\/[a-z0-9][a-z0-9._-]*)*$/i.test(String(folder || "")) && !folder.includes("..");
}

function deployBranchForFolder(folder) {
  return `deploy/${slugifyForBranch(folder)}`;
}

// repoFolderInfo is one of: undefined/null (no opinion — legacy callers),
// { none: true } (this project genuinely owns no single folder — see root
// CLAUDE.md "Linking a new project to GitHub"), or { folder } (repo-root-
// relative path). Only the `{ folder }` case also seeds deployBranch: it is
// otherwise left for run-backlog-automation.js's ensureDeployBranch() to
// derive from the name and stamp on first ticket build, exactly as before
// this existed — a project with no single folder has no folder-derived name
// to prefer over that.
async function addProject(name, programId, repoFolderInfo, type) {
  const data = { name: name.trim(), createdAt: serverTimestamp(), type, ...newProjectMembership() };
  if (programId) data.programId = programId;
  if (repoFolderInfo && repoFolderInfo.none) {
    data.repoFolderNotApplicable = true;
  } else if (repoFolderInfo && repoFolderInfo.folder) {
    data.repoFolder = repoFolderInfo.folder;
    data.deployBranch = deployBranchForFolder(repoFolderInfo.folder);
  }
  const ref = await addDoc(projectsRef, data);
  return ref.id;
}

// Firestore has no case-insensitive query, so this is a client-side check
// against whatever's already loaded (the board keeps every project synced
// locally via onSnapshot) rather than a security guarantee — same trust
// level as the New Item form's own findLikelyDuplicate. Two projects
// deliberately sharing a folder isn't meaningful (each project's train
// writes to it independently, so patches would silently race), so this
// catches a typo/copy-paste before it becomes two projects fighting over
// one deployBranch.
function projectWithRepoFolder(folder, excludeId) {
  const wanted = String(folder || "").trim().toLowerCase().replace(/\/+$/, "");
  return projects.find((p) => p.id !== excludeId && String(p.repoFolder || "").trim().toLowerCase().replace(/\/+$/, "") === wanted);
}

async function setProjectRepoFolder(id, repoFolderInfo) {
  if (repoFolderInfo && repoFolderInfo.none) {
    await setDoc(doc(db, "projects", id), {
      repoFolder: deleteField(), repoFolderNotApplicable: true, updatedAt: serverTimestamp(),
    }, { merge: true });
  } else {
    await setDoc(doc(db, "projects", id), {
      repoFolder: repoFolderInfo.folder, repoFolderNotApplicable: deleteField(), updatedAt: serverTimestamp(),
    }, { merge: true });
  }
}

// Manual, batched counterpart to the automatic per-item notify: writes a
// fresh timestamp the notifyOnProjectReadyForReview Cloud Function watches
// for (see ../functions/index.js), which then sends everything currently
// in this project's Backlog column in one message — for "I've added
// several items, now go look" instead of one notification per card.
// No confirmation dialog here anymore — the Notify Claude button itself
// now shows a persistent working/spinner state (see notifyClaudeButtonHTML)
// once projects/{id}.notifyRoutine reflects the click, which is a better
// signal than a one-time dismissable dialog ever was.
async function requestNotify(pid) {
  const frozenProject = projects.find((p) => p.id === pid);
  if (isProjectFinalised(frozenProject)) { await showAlert(finalisedMessage(frozenProject), { title: "Project is Finalised" }); return; }
  const count = backlogCountForProject(pid);
  if (count === 0) {
    await showAlert("Nothing in Backlog for this project yet — add an item first.");
    return;
  }
  // A non-empty selection (this project's own Backlog checkboxes) narrows
  // the fire to just those items — notifyItemIds — instead of everything
  // currently in Backlog. Cross-check against the live backlog list rather
  // than trusting the selection set as-is, in case a selected card moved
  // or was deleted since it was checked. An empty selection means "send
  // everything", the original default behavior — notifyItemIds is cleared
  // (not just left unset) so a stale array from an earlier partial send
  // can never silently narrow a later full sweep.
  // Tickets an earlier click is still building are never sent again — the
  // "Ready for Dev — N new" button used to send the whole column (no ids), so
  // every one of them got a second session writing a competing fix (20 Oct 2026).
  const building = new Set(ticketsStillBuilding(projects.find((p) => p.id === pid)));
  const backlogIds = new Set(
    items.filter((i) => (i.projectId || GENERAL_PROJECT_ID) === pid && isBuildableBacklogItem(i) && !building.has(i.id)).map((i) => i.id)
  );
  const selected = [...getSelectedSet(pid)].filter((id) => backlogIds.has(id));
  // A selection of only blocked (or already building) cards must not widen into "send everything".
  if (getSelectedSet(pid).size && !selected.length) {
    getSelectedSet(pid).clear();
    render();
    return;
  }
  // With a build in flight, an empty selection means "the new ones", named
  // explicitly: an empty list would make the server take the whole column.
  // Agent tickets this viewer can't start are named out too: "everything"
  // becomes an explicit list of what they may start (the server refuses the
  // rest anyway, functions/owner-firing.js).
  const hasBlockedAgentTickets = items.some((i) => (i.projectId || GENERAL_PROJECT_ID) === pid && i.status === "backlog" && !scheduleWaiting(i) && ticketOwner(i) && ownerFireBlock(i, viewerFireState()));
  const toSend = selected.length || (!building.size && !hasBlockedAgentTickets) ? selected : [...backlogIds];
  if ((building.size || hasBlockedAgentTickets) && !toSend.length) return;

  // Show the spinning state immediately, without waiting on the
  // notifyOnProjectReadyForReview round-trip — see notifyOptimisticClicks.
  notifyOptimisticClicks[pid] = Date.now();
  render();

  await writeNotifyRequest(pid, toSend);
  getSelectedSet(pid).clear();
}

async function writeNotifyRequest(pid, selected) {
  await setDoc(doc(db, "projects", pid), {
    notifyRequestedAt: serverTimestamp(),
    notifyItemIds: selected.length ? selected : null,
    // Per-member routine binding (VNE6dxMu3h6jO3g6FNNB) — lets
    // notifyOnProjectReadyForReview look up whether the clicking member has
    // registered their own Routine (set via the MCP tool
    // set_my_routine_binding), and fire that instead of the shared project
    // token when they have.
    notifyRequestedByEmail: (auth.currentUser && auth.currentUser.email) || null,
  }, { merge: true });
}

// The middle stage: batch-advances every TICKED Ready for Testing item
// straight to ready-to-publish (Approved for Deployment) in one Firestore
// batch write. Unlike
// requestNotify/requestDeployNotify above and below, this never touches the
// Routine — the feature branch and PR already exist from the Backlog stage
// (see run-backlog-automation.js's processApplyPatch), so there's no GitHub
// action to take here, only the board's own status to advance once a human
// has actually confirmed testing on the items they're choosing to release.
//
// This has no async, watchable in-progress state the way Ready for Dev/
// Deploy to Main do (no Routine session to spin on) — the whole thing
// completes in one round trip. This used to also fire an immediate in-app
// alert dialog AND a Slack post via notifyOnItemsDeployedToFeature
// (../functions/index.js, watching deployToFeatureRequestedAt) as feedback
// that the click did something — removed by request (SqPFGfMvuiQ5hRdsUb2W):
// both were reported as unwanted noise on every Ready for Testing →
// Approved for Deployment move. The board's own column counts already show
// the result immediately, so deployToFeatureRequestedAt/
// deployToFeatureItemTitles are deliberately not written here anymore —
// notifyOnItemsDeployedToFeature is now dead code (harmless, just never
// triggered) until a future cleanup removes it from functions/index.js too.
async function deployToFeature(pid) {
  // Approving a ticket whose tests haven't passed takes it out of the
  // automatic send-back (pickRedCulprit only ejects an approved culprit once
  // a deploy has parked red), so say so first — before the write lock is
  // taken, so the dialog never holds it. Cancel writes nothing.
  const selected = getDeploySelectedSet(pid);
  const warnings = approvalWarningLines(items.filter((i) =>
    (i.projectId || GENERAL_PROJECT_ID) === pid && i.status === "ready-for-testing" && !isNoDeployCard(i) && selected.has(i.id)));
  if (warnings.length) {
    const go = await showConfirmDialog(`${warnings.join("\n")}\n\n${APPROVAL_WARNING_FOOTER}`, { title: APPROVAL_WARNING_TITLE, okLabel: "Approve anyway", cancelLabel: "Cancel" });
    if (!go) return;
  }
  return withWriteLock(`project:${pid}`, () => deployToFeatureNow(pid));
}
async function deployToFeatureNow(pid) {
  // Ticked items only. requestNotify's "an empty selection means everything"
  // rule is deliberately NOT shared here: over-firing a build is cheap,
  // over-approving a release is not, and an empty selection is no longer
  // paired with any other approval signal that could stand in for one. The
  // button hides when nothing is ticked, so this is a guard, not a path
  // anyone reaches from the UI.
  const eligible = items.filter((i) =>
    (i.projectId || GENERAL_PROJECT_ID) === pid && i.status === "ready-for-testing" && !isNoDeployCard(i) && canApproveCard(i)
  );
  const eligibleIds = new Set(eligible.map((i) => i.id));
  const idsToMove = [...getDeploySelectedSet(pid)].filter((id) => eligibleIds.has(id));
  if (idsToMove.length === 0) return;

  const batch = writeBatch(db);
  const approver = approvalFields(auth.currentUser && auth.currentUser.email, serverTimestamp());
  idsToMove.forEach((id) => {
    batch.update(doc(db, "backlogItems", id), {
      status: "ready-to-publish",
      ...approver,
      updatedAt: serverTimestamp(),
    });
  });
  await batch.commit();

  // First approval closes the train: from here no new ticket may join this
  // release, so the project's build CTAs (Ready for Dev, Groom Backlog)
  // hide until the deploy merges and run-backlog-automation.js clears this.
  // See isTrainLocked above for the full reasoning. Written unconditionally
  // rather than only on the genuinely-first approval: it's idempotent, and
  // reading "is this the first" from a list the batch above just changed
  // would race its own write.
  // A release group shares one train, so the lock goes on every member.
  for (const lockId of trainProjectIdsFor(pid)) {
    await setDoc(doc(db, "projects", lockId), { trainLocked: true }, { merge: true });
  }

  getDeploySelectedSet(pid).clear();
  // Deploy to Main is the next step: outline it where it appears.
  queueNextActionFlash(pid);
}

// Same idea as requestNotify() above, but for the "Approved for Deployment"
// (ready-to-publish) column — a deploy request, not an investigate-and-fix
// request. Writes deployNotifyRequestedAt, watched by
// notifyOnProjectReadyToDeploy (see ../functions/index.js), which fires the
// same Routine but with fire text that explicitly says these items are
// already tested and just need their PRs merged to main.
//
// No confirmation dialog here anymore, same reasoning as requestNotify:
// the Deploy to Main button itself now shows a persistent working/spinner
// state (see deployNotifyButtonHTML) once projects/{id}.deployRoutine
// reflects the click — a better, ongoing signal than a one-time dismissable
// dialog that told you nothing about whether the deploy was still running.
//
// A second click on a release already going is refused and writes nothing
// (deployInFlight in card-state.js; approve_deploy_to_main refuses the same
// way). The transaction reads the project from the server, because the button
// can be a few seconds old: on 23 Dec 2026 a click landed four seconds after
// the pipeline had resumed the same release by itself.
async function requestDeployNotify(pid) {
  const count = deployReadyCountForProject(pid);
  if (count === 0) {
    await showAlert("Nothing in Approved for Deployment for this project yet — confirm an item's testing first.");
    return;
  }

  // Show the spinning state immediately, without waiting on the
  // notifyOnProjectReadyToDeploy round-trip — see deployOptimisticClicks.
  deployOptimisticClicks[pid] = Date.now();
  render();

  try {
    // In a release group the train's state counts from any member this viewer
    // can read (the rules refuse a read of the others).
    const members = trainProjectIdsFor(pid).filter((id) => id !== pid && projects.some((p) => p.id === id));
    const alreadyDeploying = await runTransaction(db, async (tx) => {
      for (const id of [pid, ...members]) {
        const p = (await tx.get(doc(db, "projects", id))).data() || {};
        if (id === pid ? deployInFlight(p) : trainInFlight(p)) return true;
      }
      tx.set(doc(db, "projects", pid), {
        deployNotifyRequestedAt: serverTimestamp(),
        // deployNotifyRequestedByEmail already existed (written by the
        // approve_deploy_to_main MCP tool, tagged deployNotifyRequestedVia:
        // "mcp") — this now populates the same field for a plain console
        // click too, so resolveRoutineCredentials (functions/index.js) can
        // resolve either path's per-member routine binding the same way (see
        // requestNotify's own comment above). Clearing deployNotifyRequestedVia
        // keeps its documented "absent for a console click" meaning true even
        // after an earlier MCP-triggered request left it set to "mcp".
        deployNotifyRequestedByEmail: (auth.currentUser && auth.currentUser.email) || null,
        deployNotifyRequestedVia: null,
      }, { merge: true });
      return false;
    });
    if (alreadyDeploying) {
      delete deployOptimisticClicks[pid];
      render();
      await showAlert(ALREADY_DEPLOYING);
    }
  } catch (err) {
    // Refused (e.g. not this project's deployment owner, or the role changed
    // since the button was drawn): clear the spinner and say why.
    delete deployOptimisticClicks[pid];
    render();
    // Only blame ownership when the viewer really isn't allowed: an admin
    // was once told "only the deployment owner or an admin" when the refusal
    // was about something else on the project (9 Dec 2026).
    const refused = err && err.code === "permission-denied";
    let message;
    if (!refused) message = `Deploy to Main could not be requested: ${(err && err.message) || err}`;
    else if (!canDeployHere(pid)) message = "Deploy to Main was refused: only this project's deployment owner or an admin can run it.";
    else message = "Deploy to Main was refused by the database, although you are allowed to deploy this project (you are its deployment owner or an admin). Reload the page and try again; if it is refused again, ask your agent to call approve_deploy_to_main for this project and report the refusal.";
    await showAlert(message);
  }
}

// Same idea as requestNotify()/requestDeployNotify() above, but for the
// Backlog column's own "Groom Backlog" CTA — a classify-and-summarize
// request, not an investigate-and-fix or a deploy one. Writes
// groomRequestedAt, watched by notifyOnProjectReadyForGrooming (see
// ../functions/index.js), which fires the same Routine but with fire text
// that explicitly says this is grooming only — no fixes, no patchReady, no
// status changes. No selection concept here (unlike requestNotify): a groom
// request always covers everything currently in Backlog.
async function requestGroomNotify(pid) {
  const count = groomableCountForProject(pid);
  if (count === 0) {
    await showAlert("Nothing in Backlog for this project yet — add an item first.");
    return;
  }

  // Show the spinning state immediately, without waiting on the
  // notifyOnProjectReadyForGrooming round-trip — see groomOptimisticClicks.
  groomOptimisticClicks[pid] = Date.now();
  render();

  await setDoc(doc(db, "projects", pid), {
    groomRequestedAt: serverTimestamp(),
    // See requestNotify's own comment above.
    groomRequestedByEmail: (auth.currentUser && auth.currentUser.email) || null,
  }, { merge: true });
}

// The Ready for Testing column's "Review Batch" CTA. Writes reviewRequestedAt,
// watched by notifyOnProjectReviewBatch (see ../functions/index.js), which
// fires the Routine with a REVIEW REQUEST telling the session to load the
// ph-reviewer skill. The press is the batch boundary: the function sweeps
// every built, not-yet-reviewed ticket in the project at that moment.
async function requestReviewBatch(pid) {
  if (reviewableCountForProject(pid) === 0) {
    await showAlert("Nothing waiting for review in this project — every built ticket has already been reviewed.");
    return;
  }

  reviewOptimisticClicks[pid] = Date.now();
  render();

  await setDoc(doc(db, "projects", pid), {
    reviewRequestedAt: serverTimestamp(),
    reviewRequestedByEmail: (auth.currentUser && auth.currentUser.email) || null,
  }, { merge: true });
}

// "Run E2E" — see e2eButtonHTML. Writes e2eRequestedAt/Mode, watched by
// notifyOnProjectRunE2E (../functions/index.js).
async function requestE2E(pid, mode) {
  e2eOptimisticClicks[pid] = Date.now();
  render();
  await setDoc(doc(db, "projects", pid), {
    e2eRequestedAt: serverTimestamp(),
    e2eRequestedMode: mode,
    e2eRequestedByEmail: (auth.currentUser && auth.currentUser.email) || null,
  }, { merge: true });
}

async function setProjectName(id, name) {
  const trimmed = (name || "").trim();
  if (!trimmed) return false;
  await setDoc(doc(db, "projects", id), { name: trimmed }, { merge: true });
  return true;
}

// Archiving a whole project (as opposed to one Merged-to-Main ticket) is
// for a project that's no longer active at all — most concretely, getting
// the stray synthesized "General" project off the board. A project with
// items still moving through the pipeline gets a confirm prompt first
// (see the click handler below); archived projects just drop out of
// getRenderedProjects() rather than being deleted, same "keep the data,
// hide it from the main board" pattern the per-ticket archive already uses.
async function archiveProject(id) {
  await setDoc(doc(db, "projects", id), { archived: true, archivedAt: serverTimestamp() }, { merge: true });
}

async function restoreProject(id) {
  await setDoc(doc(db, "projects", id), { archived: false, archivedAt: null }, { merge: true });
}

function activeItemCountForProject(pid) {
  return allItems.filter((i) => (i.projectId || GENERAL_PROJECT_ID) === pid && i.status !== "archived").length;
}

// ── Requirements / README: projects/{id}/docs/{requirements|readme} ────────
// Each is its own Firestore document (its own 1 MiB), so the spec can't push
// the project doc over the limit and a small project write (a trainLocked
// latch, a Routine heartbeat) no longer re-sends it to every open tab. The
// project doc keeps only a pointer — `docs.{kind}: {chars, sha256,
// sourceCommit, updatedAt}` — which is what "does this project have
// Requirements?" reads. The text itself is loaded when the Docs page opens.
const PROJECT_DOC_LEGACY_FIELD = { requirements: "requirementsMd", readme: "readmeMd" };

// From the pointer; falls back to the legacy field on a project the one-off
// migration (scripts/migrate-project-docs.js) hasn't reached yet.
function projectHasDoc(project, kind) {
  const ptr = project && project.docs && project.docs[kind];
  if (ptr && typeof ptr === "object") return Number(ptr.chars) > 0;
  const legacy = project && project[PROJECT_DOC_LEGACY_FIELD[kind]];
  return !!(typeof legacy === "string" && legacy.trim());
}

// Text of the open Docs page's two documents, per project; undefined = not
// loaded yet (the editors stay disabled so a blank box can't be saved over
// the real text).
const projectDocText = new Map();
const projectDocLoadError = new Map();
// docs/{kind}.sourcePath per `${pid}/${kind}` — set when a docs sync writes
// that box from a repo file, which makes the box a read-only mirror.
const projectDocSource = new Map();

async function loadProjectDocs(pid) {
  projectDocLoadError.delete(pid);
  try {
    for (const kind of ["requirements", "readme"]) {
      const snap = await getDoc(doc(db, "projects", pid, "docs", kind));
      if (snap.exists()) {
        projectDocText.set(`${pid}/${kind}`, String((snap.data() || {}).contentMd || ""));
        projectDocSource.set(`${pid}/${kind}`, (snap.data() || {}).sourcePath || null);
      } else {
        projectDocSource.set(`${pid}/${kind}`, null);
        const project = projects.find((p) => p.id === pid);
        projectDocText.set(`${pid}/${kind}`, String((project && project[PROJECT_DOC_LEGACY_FIELD[kind]]) || ""));
      }
    }
  } catch (err) {
    projectDocLoadError.set(pid, (err && err.message) || String(err));
  }
  if (docsProjectId === pid) renderDocsPage();
}

async function sha256Hex(text) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function setProjectDocText(id, kind, md) {
  const sha256 = await sha256Hex(md);
  const email = (auth && auth.currentUser && auth.currentUser.email) || null;
  await setDoc(doc(db, "projects", id, "docs", kind), {
    contentMd: md, updatedAt: serverTimestamp(), updatedByEmail: email,
    sourceCommit: null, sourcePath: null, chars: md.length, sha256,
  });
  await setDoc(doc(db, "projects", id), {
    docs: { [kind]: { chars: md.length, sha256, sourceCommit: null, updatedAt: serverTimestamp() } },
    updatedAt: serverTimestamp(),
  }, { merge: true });
  projectDocText.set(`${id}/${kind}`, md);
}

async function setProjectRequirements(id, md) {
  await setProjectDocText(id, "requirements", md);
}

// The project's own primary tracking document — shown first on the Docs
// page, above Requirements, same live-doc pattern.
async function setProjectReadme(id, md) {
  await setProjectDocText(id, "readme", md);
}

// ── Additional documents — a generic, named-document library per project
// (an API spec, an architecture decision record, anything that isn't
// Requirements or the README) so a project's full documentation lives on
// this one page instead of scattered across the repo. Unlike an interface,
// a project doc belongs to exactly one project — no second projectId. ────
function docsForProject(pid) {
  return projectDocs.filter((d) => d.projectId === pid);
}

async function addProjectDoc(projectId, name, contentMd) {
  await addDoc(projectDocsRef, {
    projectId, name: name.trim(), contentMd: contentMd || "",
    createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
  });
}

async function updateProjectDoc(id, name, contentMd) {
  await setDoc(doc(db, "projectDocs", id), {
    name: name.trim(), contentMd: contentMd || "", updatedAt: serverTimestamp(),
  }, { merge: true });
}

// Per-project addendum to the Notify Claude Routine's own fixed prompt —
// prepended to the fire request's `text` by notifyOnProjectReadyForReview
// (see functions/index.js) so one project can hand the Routine extra
// context (a branch convention, which part of the repo it owns, anything
// the generic workflow wouldn't know) without editing the Routine itself.
async function setProjectRoutinePrompt(id, md) {
  await setDoc(doc(db, "projects", id), { routinePromptMd: md, updatedAt: serverTimestamp() }, { merge: true });
}

async function setProjectFaqAutoFlag(id, enabled) {
  await setDoc(doc(db, "projects", id), { faqAutoFlagOnLive: enabled, updatedAt: serverTimestamp() }, { merge: true });
}

// ── Programs/Products — a purely organizational grouping above Projects,
// with no columns/status of its own. A project's programId is optional and
// only affects how it's grouped on the board (see groupProjectsByProgram).
async function createProgram(name) {
  const trimmed = (name || "").trim();
  if (!trimmed) return null;
  const ref = await addDoc(programsRef, { name: trimmed, createdAt: serverTimestamp() });
  return ref.id;
}

async function setProjectProgram(id, programId) {
  await setDoc(doc(db, "projects", id), { programId: programId || null }, { merge: true });
}

// Shared by the New Project modal and the Docs page — both offer the same
// "pick an existing program, or create one inline" affordance via a
// trailing "+ New program…" option (handled by the caller's change
// listener, same pattern as populateProjectSelect above).
function populateProgramSelect(selectEl, selectedId) {
  const opts = programs.slice().sort((a, b) => a.name.localeCompare(b.name));
  selectEl.innerHTML = '<option value="">No program</option>' +
    opts.map((p) => `<option value="${escapeHTML(p.id)}"${p.id === selectedId ? " selected" : ""}>${escapeHTML(p.name)}</option>`).join("") +
    '<option value="__new__">+ New program…</option>';
}

// The header badge: the release this project is assigned to on the
// Releases page (projects/{id}.releaseId) — nothing when it has none, or
// when the release is no longer in the list.
function projectReleaseBadgeHTML(project) {
  const rel = project.releaseId ? releases.find((r) => r.id === project.releaseId) : null;
  if (!rel) return "";
  return `<span class="project-version-badge" title="Release this project is assigned to">${escapeHTML(releaseLabel(rel))}</span>`;
}

// ── Releases — a named, ordered product release (see releasesRef above).
// `order` is assigned once, here, at creation (max existing + 1, or 1 for
// the first) and never changes afterwards — firestore.rules refuses any
// update that moves it — because it's what article bindings are
// range-compared on (articleAppliesToRelease below). Status only ever
// advances draft → live; there is deliberately no way back in this UI, and
// the rules refuse one from anywhere else too.
// "live" is the stored key (rules, the help centre and MCP all read it); the
// name people see is the milestone it stands for.
const RELEASE_STATUS_LABELS = { draft: "Draft", live: "Live on AWS Marketplace" };

// Earliest to latest by version number (5.0, 5.1 ... 5.10, 6.0), the one
// order every release list, picker and filter uses.
function releasesInVersionOrder() {
  return releases.slice().sort(compareReleases);
}

function releaseLabel(r) {
  if (!r) return "";
  return r.version ? `${r.name} (${r.version})` : r.name;
}

// The release with the highest order among those marked live — what the
// public help centre and the MCP FAQ tools default to when no specific
// release is asked for. null when nothing is live yet.
function currentLiveRelease() {
  return releasesInVersionOrder().reverse().find((r) => r.status === "live") || null;
}

// The one canonical definition of "does this article apply to this
// release", by release order: an article applies from the release it was
// introduced in (inclusive) up to, but not including, the release it was
// removed in. An unset binding is open-ended on that side, so an article
// with neither set applies to every release — which is what keeps every
// article written before releases existed visible exactly as before.
// faq/js/faq-data.js and functions/mcp-server.js carry the same check
// inline (separate deployables, no shared module) — keep all three in step.
// A binding that points at a release that no longer exists is treated as
// not satisfied, rather than silently widening the article's range.
function articleAppliesToRelease(article, releasesById, targetOrder) {
  if (!article) return false;
  if (article.introducedInReleaseId) {
    const introduced = releasesById[article.introducedInReleaseId];
    if (!introduced || !(Number(introduced.order) <= targetOrder)) return false;
  }
  if (article.removedInReleaseId) {
    const removed = releasesById[article.removedInReleaseId];
    if (!removed || !(targetOrder < Number(removed.order))) return false;
  }
  return true;
}

function releasesByIdMap() {
  const map = {};
  releases.forEach((r) => { map[r.id] = r; });
  return map;
}

async function createRelease(name, version) {
  const trimmed = (name || "").trim();
  if (!trimmed) return null;
  const order = releases.length ? Math.max(...releases.map((r) => Number(r.order) || 0)) + 1 : 1;
  const email = (auth.currentUser && auth.currentUser.email) || null;
  const ref = await addDoc(releasesRef, {
    name: trimmed,
    version: (version || "").trim() || null,
    status: "draft",
    order,
    madeLiveAt: null,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
    ...(email ? { createdByEmail: email, updatedByEmail: email } : {}),
  });
  return ref.id;
}

// ── Release go-live and Complete project (functions/go-live.js) ──────────
// The server plans, checks and writes everything; this asks it what one click
// would cover, shows that as the confirmation, and starts it. Admins only: an
// admin is who sees every project and open ticket the confirmation lists.
async function goLiveApi(action, body) {
  const resp = await fetch(`/mcp/go-live/${action}`, { method: "POST", headers: await consoleApiHeaders(), body: JSON.stringify(body) });
  const out = await resp.json().catch(() => ({}));
  if (!resp.ok) throw new Error(out.error || `HTTP ${resp.status}`);
  return out;
}
const goLiveBusy = new Set();
async function finishWithDocs(target, { title, okLabel }) {
  const key = target.releaseId || target.projectId;
  if (goLiveBusy.has(key)) return;
  goLiveBusy.add(key);
  try {
    const facts = await goLiveApi("preview", target);
    if (!(await showConfirmDialog(confirmText(facts), { title: `${title}: ${facts.name}`, okLabel }))) return;
    await goLiveApi("start", target);
  } catch (err) {
    await showAlert((err && err.message) || String(err), { title });
  } finally { goLiveBusy.delete(key); }
}
const goLiveRelease = (id) => finishWithDocs({ releaseId: id }, { title: "Go live", okLabel: "Go live" });
const completeProject = (id) => finishWithDocs({ projectId: id }, { title: "Complete project", okLabel: "Complete project" });
async function reopenProject(id) {
  if (!(await showConfirmDialog(`Reopen "${projectName(id)}"? It goes back on the board. Its documentation stays, and finishing it again updates the same pages.`, { title: "Reopen project", okLabel: "Reopen" }))) return;
  try { await goLiveApi("reopen", { projectId: id }); } catch (err) { await showAlert((err && err.message) || String(err), { title: "Reopen project" }); }
}
// ⋮ menu, above Archive: how this project is finished, by its type.
function finishMenuItemHTML(project) {
  if (project.id === GENERAL_PROJECT_ID) return "";
  const type = typeOf(project), rel = project.releaseId ? releases.find((r) => r.id === project.releaseId) : null;
  const [label, sub] = type === TYPE_PLATFORM ? ["Release go-live", rel ? releaseLabel(rel) : "No release assigned"]
    : type === TYPE_INTERNAL ? ["Complete project", "Writes its internal documentation"] : ["Finish project", "Choose a type first"];
  return `<button type="button" class="options-menu-item project-finish-btn" data-admin-only data-project-id="${escapeHTML(project.id)}">
      ${label}
      <span class="options-menu-sub">${escapeHTML(sub)}</span>
    </button>`;
}
async function finishProject(pid) {
  const project = projects.find((p) => p.id === pid);
  if (!project) return;
  const type = typeOf(project);
  if (type === TYPE_INTERNAL) { await completeProject(pid); return; }
  if (type === TYPE_PLATFORM && project.releaseId) { await goLiveRelease(project.releaseId); return; }
  await showAlert(type ? "Assign this project to a release first, in Project Settings." : "Choose a type for this project first, in Project Settings.", { title: type ? "Release go-live" : "Finish project" });
  openDocsPage(pid);
}
// Beside the name while its documentation is being written, or when that failed.
function goLiveNoteHTML(project) {
  const w = projectWriting(project);
  if (!w) return "";
  if (w.state === "writing") return `<span class="badge badge-status-draft" role="status">Writing documentation</span>`;
  return `<span class="project-golive-failed" role="status"><span class="badge badge-needs-review">Documentation not written</span> ${escapeHTML(w.error)} <button type="button" class="btn-ghost project-finish-btn" data-admin-only data-project-id="${escapeHTML(project.id)}">Retry</button></span>`;
}

async function setProjectRelease(id, releaseId) {
  await setDoc(doc(db, "projects", id), { releaseId: releaseId || null }, { merge: true });
}

// Shared by the Docs page and the FAQ article editor's two release-binding
// selects. Unlike populateProgramSelect there is no inline "+ New
// release…" option: a release carries an order and a one-way status, so
// it's created on the Releases page (nav drawer) where both are visible,
// not conjured from a dropdown. Earliest version first. A selected id that
// no longer exists is kept as its own option so the saved value isn't
// silently dropped on the next save.
function populateReleaseSelect(selectEl, selectedId, { emptyLabel = "No release" } = {}) {
  const opts = releasesInVersionOrder();
  const missing = selectedId && !opts.some((r) => r.id === selectedId)
    ? `<option value="${escapeHTML(selectedId)}" selected>Unknown release (${escapeHTML(selectedId)})</option>`
    : "";
  selectEl.innerHTML = `<option value="">${escapeHTML(emptyLabel)}</option>` +
    opts.map((r) => `<option value="${escapeHTML(r.id)}"${r.id === selectedId ? " selected" : ""}>${escapeHTML(releaseLabel(r))} — ${escapeHTML((RELEASE_STATUS_LABELS[r.status] || r.status || "").toLowerCase())}</option>`).join("") +
    missing;
}

// An interface is a maintained contract document shared between exactly
// two endpoints (each a project or a concept) — the backlog-tracker-native
// equivalent of a shared markdown file, so it survives independently of
// either side's repo folder and is editable from either end.
async function addInterface(name, endpoints, contentMd) {
  await addDoc(interfacesRef, {
    name: name.trim(), endpoints, projectIds: endpoints.map((e) => e.id), contentMd: contentMd || "",
    history: [],
    createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
  });
}

// `newEndpoints`, when given, re-points the interface by hand; the move is
// appended to its history like a promote or demote.
async function updateInterface(id, name, contentMd, newEndpoints) {
  const data = { name: name.trim(), contentMd: contentMd || "", updatedAt: serverTimestamp() };
  if (newEndpoints) {
    const f = interfaces.find((x) => x.id === id);
    data.endpoints = newEndpoints;
    data.projectIds = newEndpoints.map((e) => e.id);
    data.history = [...((f && f.history) || []), {
      at: new Date(), reason: "re-pointed by hand", from: f ? interfaceEndpoints(f) : [], to: newEndpoints,
      byEmail: (auth && auth.currentUser && auth.currentUser.email) || null,
    }];
  }
  await setDoc(doc(db, "interfaces", id), data, { merge: true });
}

// Moves every interface that touches `from` onto `to`, keeping the other
// end and appending to each interface's history. Used by promote (concept ->
// project) and demote (project -> concept). A failure part-way leaves the
// remaining interfaces on the old id, which a retry picks up.
async function repointInterfaces(from, to, reason) {
  const byEmail = (auth && auth.currentUser && auth.currentUser.email) || null;
  for (const f of interfacesForEndpoint(from.id)) {
    const eps = interfaceEndpoints(f).map((e) => (e.id === from.id ? { type: to.type, id: to.id } : e));
    await setDoc(doc(db, "interfaces", f.id), {
      endpoints: eps, projectIds: eps.map((e) => e.id),
      history: [...(f.history || []), { at: new Date(), reason, from: { type: from.type, id: from.id }, to: { type: to.type, id: to.id }, byEmail }],
      updatedAt: serverTimestamp(),
    }, { merge: true });
  }
}

async function deleteInterface(id, button) {
  const f = interfaces.find((x) => x.id === id);
  await deleteDocument("interfaces", id, {
    ask: [`Delete the interface "${(f && f.name) || "this interface"}"? Both of its projects lose it. This can't be undone.`, { title: "Delete interface" }],
    what: "Interface", button,
  });
}

function startEditingProjectName(pid) {
  editingProjectId = pid;
  render();
}

async function commitProjectNameEdit(pid, value) {
  if (editingProjectId !== pid) return;
  editingProjectId = null;
  const changed = await setProjectName(pid, value);
  if (!changed) render();
}

// ── Delegated events on #projects-root — its innerHTML is fully
// regenerated on every render(), so listeners live on the never-replaced
// parent instead of individual cards/buttons. ──────────────────────────
const projectsRoot = document.getElementById("projects-root");
projectsRoot.addEventListener("click", async (e) => {
  const selectCb = e.target.closest(".card-select-cb");
  if (selectCb) {
    const sel = getSelectedSet(selectCb.dataset.projectId);
    if (selectCb.checked) sel.add(selectCb.dataset.id); else sel.delete(selectCb.dataset.id);
    render();
    return;
  }
  const selectAllCb = e.target.closest(".col-select-all-cb");
  if (selectAllCb) {
    const pid = selectAllCb.dataset.projectId;
    const sel = getSelectedSet(pid);
    const backlogIds = items
      .filter((i) => (i.projectId || GENERAL_PROJECT_ID) === pid && i.status === "backlog" && !scheduleWaiting(i))
      .map((i) => i.id);
    if (selectAllCb.checked) backlogIds.forEach((id) => sel.add(id));
    else backlogIds.forEach((id) => sel.delete(id));
    render();
    return;
  }
  const archiveSelectCb = e.target.closest(".card-archive-select-cb");
  if (archiveSelectCb) {
    const sel = getArchiveSelectedSet(archiveSelectCb.dataset.projectId);
    if (archiveSelectCb.checked) sel.add(archiveSelectCb.dataset.id); else sel.delete(archiveSelectCb.dataset.id);
    render();
    return;
  }
  const archiveSelectAllCb = e.target.closest(".col-archive-select-all-cb");
  if (archiveSelectAllCb) {
    const pid = archiveSelectAllCb.dataset.projectId;
    const sel = getArchiveSelectedSet(pid);
    const ids = archivableLiveItems(pid).map((i) => i.id);
    if (archiveSelectAllCb.checked) ids.forEach((id) => sel.add(id)); else ids.forEach((id) => sel.delete(id));
    render();
    return;
  }
  const bulkArchBtn = e.target.closest(".backlog-bulk-archive-btn");
  if (bulkArchBtn) { bulkBacklogAction(bulkArchBtn.dataset.projectId, false); return; }
  const bulkDelBtn = e.target.closest(".backlog-bulk-delete-btn");
  if (bulkDelBtn) { bulkBacklogAction(bulkDelBtn.dataset.projectId, true); return; }
  const archiveSelectedBtn = e.target.closest(".archive-selected-btn");
  if (archiveSelectedBtn) { archiveSelected(archiveSelectedBtn.dataset.projectId); return; }
  const deploySelectCb = e.target.closest(".card-deploy-select-cb");
  if (deploySelectCb) {
    const sel = getDeploySelectedSet(deploySelectCb.dataset.projectId);
    if (deploySelectCb.checked) sel.add(deploySelectCb.dataset.id); else sel.delete(deploySelectCb.dataset.id);
    render();
    return;
  }
  const deploySelectAllCb = e.target.closest(".col-deploy-select-all-cb");
  if (deploySelectAllCb) {
    const pid = deploySelectAllCb.dataset.projectId;
    const sel = getDeploySelectedSet(pid);
    const testingIds = items
      .filter((i) => (i.projectId || GENERAL_PROJECT_ID) === pid && i.status === "ready-for-testing" && !isNoDeployCard(i))
      .map((i) => i.id);
    if (deploySelectAllCb.checked) testingIds.forEach((id) => sel.add(id));
    else testingIds.forEach((id) => sel.delete(id));
    render();
    return;
  }
  // Column-header tap-to-collapse — mobile only (see projectSectionHTML/
  // isColumnCollapsed's own comments); on a wider viewport where columns
  // sit side by side this is a no-op click, same as tapping any other
  // static heading.
  const colHead = e.target.closest(".col-head");
  // ", button" added for the Backlog header's own mobile-only Groom Backlog
  // CTA (see groomBacklogInlineHTML/.col-groom-inline): without it, tapping
  // that button inside .col-head hit this branch first (col-head is its
  // closest ancestor) and toggled the column collapsed instead of ever
  // reaching the .groom-notify-btn handler below.
  if (colHead && !e.target.closest("label, input, button") && window.matchMedia("(max-width: 640px)").matches) {
    toggleColumnCollapsed(colHead.dataset.projectId, colHead.dataset.col);
    return;
  }
  const moveBtn = e.target.closest(".move-btn");
  if (moveBtn) { moveItem(moveBtn.dataset.id, parseInt(moveBtn.dataset.dir, 10)); return; }
  // Checked before .fail-testing-btn below: eject-train-btn also carries
  // that class for shared styling, so it must win the closest() match first.
  const ejectTrainBtn = e.target.closest(".eject-train-btn");
  if (ejectTrainBtn) { ejectFromTrain(ejectTrainBtn.dataset.id); return; }
  const releaseFixBtn = e.target.closest(".release-fix-btn");
  if (releaseFixBtn) { markReleaseFix(releaseFixBtn.dataset.id); return; }
  const releaseFixBuildBtn = e.target.closest(".release-fix-build-btn");
  if (releaseFixBuildBtn) { buildReleaseFix(releaseFixBuildBtn.dataset.id); return; }
  const failTestingBtn = e.target.closest(".fail-testing-btn");
  if (failTestingBtn) { failTesting(failTestingBtn.dataset.id); return; }
  const confirmNoDeployBtn = e.target.closest(".confirm-no-deploy-btn");
  if (confirmNoDeployBtn) { confirmTestedNoDeploy(confirmNoDeployBtn.dataset.id); return; }
  const blockedResolveBtn = e.target.closest(".blocked-resolve-btn");
  if (blockedResolveBtn) { openResolveModal(blockedResolveBtn.dataset.id, { answer: blockedResolveBtn.dataset.answer === "1" }); return; }
  const blockedClearBtn = e.target.closest(".blocked-clear-btn");
  if (blockedClearBtn) { clearBlocked(blockedClearBtn.dataset.id); return; }
  const roundChip = e.target.closest(".round-chip");
  if (roundChip) {
    const id = roundChip.dataset.id;
    if (expandedRoundChips.has(id)) expandedRoundChips.delete(id); else expandedRoundChips.add(id);
    render();
    return;
  }
  const loopFilterBtn = e.target.closest(".loop-filter-btn");
  if (loopFilterBtn) {
    const pid = loopFilterBtn.dataset.projectId;
    if (loopFilterProjects.has(pid)) loopFilterProjects.delete(pid); else loopFilterProjects.add(pid);
    render();
    return;
  }
  const delBtn = e.target.closest(".delete-btn");
  if (delBtn) { askDeleteTicket(delBtn.dataset.id); return; }
  const archBtn = e.target.closest(".archive-btn");
  if (archBtn) { archiveItem(archBtn.dataset.id); return; }
  const revertBtn = e.target.closest(".revert-btn");
  if (revertBtn) { requestRevert(revertBtn.dataset.id); return; }
  const editItemBtn = e.target.closest(".edit-item-btn");
  if (editItemBtn) { openEditItemModal(editItemBtn.dataset.id); return; }
  const quickCommentBtn = e.target.closest(".quick-comment-btn");
  if (quickCommentBtn) { openQuickCommentModal(quickCommentBtn.dataset.id, quickCommentBtn.dataset.readonly === "1"); return; }
  const attachmentBtn = e.target.closest(".attachment-btn");
  if (attachmentBtn) { openQuickCommentModal(attachmentBtn.dataset.id, attachmentBtn.dataset.readonly === "1"); return; }
  const testLinkBtn = e.target.closest(".test-link-set-btn, .test-link-edit-btn");
  if (testLinkBtn) {
    const id = testLinkBtn.dataset.id;
    const current = items.find((i) => i.id === id)?.previewUrl || "";
    // Prefill an editable rawcdn.githack.com template (not raw.githack.com
    // — that host is CDN-cached and can silently keep showing a stale
    // commit) when there's nothing set yet, so the field isn't just blank.
    const defaultValue = current || "https://rawcdn.githack.com/offline2online/rob_ph_demos/<branch>/<path>";
    const url = await showPromptDialog("Preview/test URL for this ticket (e.g. a rawcdn.githack.com link, or the PR URL):", defaultValue, { title: "Set test link" });
    if (url !== null) setItemPreviewUrl(id, url);
    return;
  }
  const collapseBtn = e.target.closest(".project-collapse-btn");
  if (collapseBtn) { toggleProjectCollapsed(collapseBtn.dataset.projectId); return; }
  const starBtn = e.target.closest(".project-star-btn");
  if (starBtn) { toggleProjectStarred(starBtn.dataset.projectId); return; }
  const renameBtn = e.target.closest(".project-rename-btn");
  if (renameBtn) { startEditingProjectName(renameBtn.dataset.projectId); return; }
  const finaliseBtn = e.target.closest(".project-finalise-btn");
  if (finaliseBtn) { closeAllOptionMenus(); finaliseProject(finaliseBtn.dataset.projectId); return; }
  const newItemBtn = e.target.closest(".new-item-btn");
  if (newItemBtn) { openForm(newItemBtn.dataset.projectId); return; }
  const laneNewItemBtn = e.target.closest(".lane-new-item-btn");
  if (laneNewItemBtn) { openLaneForm(laneNewItemBtn.dataset.epicKey || ""); return; }
  const laneNotifyBtn = e.target.closest(".lane-notify-btn");
  if (laneNotifyBtn) { requestLaneNotify(laneNotifyBtn.dataset.epicKey || ""); return; }
  const notifyBtn = e.target.closest(".project-notify-btn");
  if (notifyBtn) { closeAllOptionMenus(); requestNotify(notifyBtn.dataset.projectId); return; }
  const deployToFeatureBtn = e.target.closest(".deploy-to-feature-btn");
  if (deployToFeatureBtn) { closeAllOptionMenus(); deployToFeature(deployToFeatureBtn.dataset.projectId); return; }
  const deployNotifyBtn = e.target.closest(".deploy-notify-btn");
  if (deployNotifyBtn) { closeAllOptionMenus(); requestDeployNotify(deployNotifyBtn.dataset.projectId); return; }
  const packageCb = e.target.closest(".package-select-cb");
  if (packageCb) {
    const sel = getSelectedPackages(packageCb.dataset.projectId);
    if (packageCb.checked) sel.add(packageCb.dataset.packageId); else sel.delete(packageCb.dataset.packageId);
    render();
    return;
  }
  const packageAllCb = e.target.closest(".package-select-all-cb");
  if (packageAllCb) {
    const pid = packageAllCb.dataset.projectId;
    const sel = getSelectedPackages(pid);
    const project = projects.find((p) => p.id === pid);
    const all = project ? packagesForProject(project) : [];
    if (packageAllCb.checked) all.forEach((p) => sel.add(p.id)); else sel.clear();
    render();
    return;
  }
  const packageBuildBtn = e.target.closest(".package-build-btn");
  if (packageBuildBtn) { queueSelectedPackages(packageBuildBtn.dataset.projectId); return; }
  const groomSettingsBtn = e.target.closest(".groom-settings-btn");
  if (groomSettingsBtn) { closeAllOptionMenus(); editGroomSettings(groomSettingsBtn.dataset.projectId); return; }
  const groomNotifyBtn = e.target.closest(".groom-notify-btn");
  if (groomNotifyBtn) { closeAllOptionMenus(); requestGroomNotify(groomNotifyBtn.dataset.projectId); return; }
  const reviewBatchBtn = e.target.closest(".review-batch-btn");
  if (reviewBatchBtn) { closeAllOptionMenus(); requestReviewBatch(reviewBatchBtn.dataset.projectId); return; }
  const e2eRunBtn = e.target.closest(".e2e-run-btn");
  if (e2eRunBtn) { closeAllOptionMenus(); requestE2E(e2eRunBtn.dataset.projectId, e2eRunBtn.dataset.mode); return; }
  const archiveNavBtn = e.target.closest(".project-archive-btn");
  if (archiveNavBtn) { closeAllOptionMenus(); openArchivePage(archiveNavBtn.dataset.projectId); return; }
  const loopsNavBtn = e.target.closest(".project-loops-btn");
  if (loopsNavBtn) { closeAllOptionMenus(); openTestingLoopsPage(loopsNavBtn.dataset.projectId); return; }
  const flowNavBtn = e.target.closest(".project-flow-btn");
  if (flowNavBtn) { closeAllOptionMenus(); openFlowPage(flowNavBtn.dataset.projectId); return; }
  const modelsNavBtn = e.target.closest(".project-models-btn");
  if (modelsNavBtn) { closeAllOptionMenus(); openBuildsByModelPage(modelsNavBtn.dataset.projectId); return; }
  const docsNavBtn = e.target.closest(".project-docs-btn");
  if (docsNavBtn) { closeAllOptionMenus(); openDocsPage(docsNavBtn.dataset.projectId); return; }
  const feedBtn = e.target.closest(".feed-requirements-btn");
  if (feedBtn) { closeAllOptionMenus(); openFeedModal(feedBtn.dataset.projectId); return; }
  const ifaceOpenBtn = e.target.closest(".interface-open-btn");
  if (ifaceOpenBtn) { closeAllOptionMenus(); openInterfaceModal(ifaceOpenBtn.dataset.interfaceId, ifaceOpenBtn.dataset.anchorId); return; }
  const ifaceAddBtn = e.target.closest(".interface-add-btn");
  if (ifaceAddBtn) { closeAllOptionMenus(); openInterfaceModal(null, ifaceAddBtn.dataset.projectId); return; }
  const finishBtn = e.target.closest(".project-finish-btn");
  if (finishBtn) { closeAllOptionMenus(); finishProject(finishBtn.dataset.projectId); return; }
  const archiveProjectBtn = e.target.closest(".project-archive-project-btn");
  if (archiveProjectBtn) {
    closeAllOptionMenus();
    const pid = archiveProjectBtn.dataset.projectId;
    const activeCount = activeItemCountForProject(pid);
    const warning = activeCount
      ? `"${projectName(pid)}" still has ${activeCount} active item${activeCount === 1 ? "" : "s"} (not yet Merged to Main). Archive is for a project that is being dropped: no documentation is written. You can restore it later from Past projects.`
      : `Archive "${projectName(pid)}"? Archive is for a project that is being dropped: no documentation is written. You can restore it later from Past projects.`;
    if (await showConfirmDialog(warning, { title: "Archive project", okLabel: "Archive" })) archiveProject(pid);
    return;
  }
  const schedBtn = e.target.closest(".sched-btn, .card-sched-btn");
  if (schedBtn) { closeAllOptionMenus(); openScheduledPanel(schedBtn.dataset.projectId, schedBtn.dataset.id || ""); return; }
  const optionsBtn = e.target.closest(".project-options-btn");
  if (optionsBtn) { toggleOptionMenu(optionsBtn); return; }
  // Clicking anywhere on a card's own body (not one of its buttons/inputs/
  // links, all already handled above) opens it for editing — the same
  // action as its small pencil icon. Reported as a real bug
  // (Vz3OY3vWkOYs3M8BFhiK): the pencil icon was the *only* way in, and
  // people expected the ticket itself to be clickable. Skipped on a locked
  // card (card-in-development, applied whenever cardHTML's isLocked is
  // true) since editBtn isn't rendered there either — there's nothing to
  // open into.
  const cardEl = e.target.closest(".card");
  if (cardEl && !cardEl.classList.contains("card-in-development") && !e.target.closest("a, button, input, label")) {
    openEditItemModal(cardEl.dataset.id);
    return;
  }
  // Any other click inside the board closes an open options menu — the
  // options-btn case above already returned, so reaching here means the
  // click landed elsewhere (a column, empty space).
  closeAllOptionMenus();
});
projectsRoot.addEventListener("keydown", (e) => {
  if (!e.target.classList.contains("project-name-input")) return;
  if (e.key === "Enter") { e.target.blur(); }
  else if (e.key === "Escape") { editingProjectId = null; render(); }
});
projectsRoot.addEventListener("focusout", (e) => {
  if (!e.target.classList.contains("project-name-input")) return;
  commitProjectNameEdit(e.target.dataset.projectId, e.target.value);
});

// ── Edit item modal — title/desc/type/category plus comments. Comments
// were schema-only until now (`notes`, written only by the Routine via
// direct Firestore writes) — this is the first UI to actually read/write
// them from the board itself. ───────────────────────────────────────────
let editingItemId = null;
const eiBackdrop = document.getElementById("ei-backdrop");
const eiTitleInput = document.getElementById("ei-title-input");
const eiDescInput = document.getElementById("ei-desc-input");
const eiCategorySelect = document.getElementById("ei-category-select");
const eiEffortSelect = document.getElementById("ei-effort-select");
const eiPrioritySelect = document.getElementById("ei-priority-select");
const eiModelSelect = document.getElementById("ei-model-select");
const eiPoTestCheckbox = document.getElementById("ei-po-test-checkbox");
const eiModelLog = document.getElementById("ei-model-log");
const eiModelSuggest = document.getElementById("ei-model-suggest");
let eiSuggestFor = null;
// The suggestion beside the Model select, worked out from what is in the
// form now (Flow 8/9). Saved escalations and choices are said too.
function updateEiModelSuggest() {
  if (!eiModelSuggest) return;
  const item = eiSuggestFor || {};
  const s = modelSuggestionFor({ title: eiTitleInput.value, desc: eiDescInput.value, category: eiCategorySelect.value, effort: eiEffortSelect.value });
  const extra = item.modelEscalatedAt ? " Raised to Advanced after 2 failed rounds." : "";
  eiModelSuggest.textContent = `${suggestionHint(s)}.${extra}`;
}
[eiDescInput, eiTitleInput].forEach((el) => el && el.addEventListener("input", updateEiModelSuggest));
[eiCategorySelect, eiEffortSelect].forEach((el) => el && el.addEventListener("change", updateEiModelSuggest));
const eiNoDeployCheckbox = document.getElementById("ei-no-deploy-checkbox");
const eiNotesList = document.getElementById("ei-notes-list");
const eiCommentInput = document.getElementById("ei-comment-input");
const eiAttachmentsList = document.getElementById("ei-attachments-list");
const eiAttachScreenshotInput = document.getElementById("ei-attach-screenshot-input");
const eiRecordScreenBtn = document.getElementById("ei-record-screen-btn");
const eiAttachHint = document.getElementById("ei-attach-hint");
// Build order (ZE8h8cfaezOb0eTsRjSH): the "Builds after" picker — search open
// tickets (this project first), add with a click, remove with ×; a loop is
// refused with the loop named.
const eiDepsChips = document.getElementById("ei-deps-chips");
const eiDepsSearch = document.getElementById("ei-deps-search");
const eiDepsResults = document.getElementById("ei-deps-results");
const eiDepsError = document.getElementById("ei-deps-error");
let eiDeps = [];
const EI_DEP_OPEN = new Set(["backlog", "ready-for-testing", "ready-to-publish"]);
function setEiDepsError(text) {
  eiDepsError.textContent = text || "";
  eiDepsError.hidden = !text;
}
// The chosen ids, mirrored into a hidden field so the modal's Save button
// (modal-polish.js enables it once a field differs) sees a picker change.
const eiDepsValue = document.getElementById("ei-deps-value");
function renderEiDeps() {
  const joined = eiDeps.join(",");
  if (eiDepsValue.value !== joined) {
    eiDepsValue.value = joined;
    eiDepsValue.dispatchEvent(new Event("input", { bubbles: true }));
  }
  eiDepsChips.innerHTML = eiDeps.map((id) => {
    if (isKanbanDep(id)) {
      const c = kanbanDepCard(id);
      const t = `${id.toUpperCase()} ${c ? c.title : ""}`.trim();
      return `<span class="ei-dep-chip ei-dep-chip-kanban" title="${escapeHTML(`${t} — Staff Kanban · ${kanbanDepColumn(c)}`)}"><span class="ei-dep-chip-label">${escapeHTML(t)}</span><button type="button" class="ei-dep-remove" data-dep-id="${escapeHTML(id)}" aria-label="${escapeHTML(`Remove ${t}`)}">&times;</button></span>`;
    }
    const dep = allItems.find((i) => i.id === id);
    const t = (dep && dep.title) || id;
    const st = dep ? (DEP_STATUS_LABELS[dep.status || "backlog"] || dep.status) : "not on this board";
    return `<span class="ei-dep-chip" title="${escapeHTML(`${t} — ${st}`)}"><span class="ei-dep-chip-label">${escapeHTML(t)}</span><button type="button" class="ei-dep-remove" data-dep-id="${escapeHTML(id)}" aria-label="${escapeHTML(`Remove ${t}`)}">&times;</button></span>`;
  }).join("");
}
function renderEiDepResults() {
  const q = eiDepsSearch.value.trim().toLowerCase();
  if (!q || !editingItemId) { eiDepsResults.hidden = true; eiDepsResults.innerHTML = ""; return; }
  const self = allItems.find((i) => i.id === editingItemId);
  const pid = self && (self.projectId || GENERAL_PROJECT_ID);
  const matches = allItems
    .filter((i) => i.id !== editingItemId && !eiDeps.includes(i.id) && EI_DEP_OPEN.has(i.status || "backlog") && (i.title || "").toLowerCase().includes(q))
    .sort((a, b) => (((a.projectId || GENERAL_PROJECT_ID) === pid ? 0 : 1) - ((b.projectId || GENERAL_PROJECT_ID) === pid ? 0 : 1)) || (a.title || "").localeCompare(b.title || ""))
    .slice(0, 8);
  // A Staff Kanban key (PH-343) is offered as it is typed: this ticket is
  // held from build until that ticket is Completed (yrjTyVBTfy09asCsoxqN).
  const typedKey = isKanbanDep(eiDepsSearch.value.trim()) ? eiDepsSearch.value.trim().toUpperCase() : "";
  const kanbanOption = typedKey && !eiDeps.includes(typedKey)
    ? (() => { const c = kanbanDepCard(typedKey); return `<button type="button" class="ei-dep-option" role="option" data-dep-id="${escapeHTML(typedKey)}"><span>${escapeHTML(`${typedKey} ${c ? c.title : c === null ? "(no such ticket)" : ""}`.trim())}</span><span class="ei-dep-option-meta">Staff Kanban · ${escapeHTML(kanbanDepColumn(c))}</span></button>`; })()
    : "";
  if (kanbanOption) { eiDepsResults.innerHTML = kanbanOption; eiDepsResults.hidden = false; return; }
  eiDepsResults.innerHTML = matches.length
    ? matches.map((i) => {
      const other = (i.projectId || GENERAL_PROJECT_ID) !== pid ? ((projects.find((p) => p.id === i.projectId) || {}).name || "another project") : "";
      return `<button type="button" class="ei-dep-option" role="option" data-dep-id="${escapeHTML(i.id)}"><span>${escapeHTML(i.title || i.id)}</span><span class="ei-dep-option-meta">${escapeHTML([DEP_STATUS_LABELS[i.status || "backlog"], other].filter(Boolean).join(" · "))}</span></button>`;
    }).join("")
    : '<p class="interface-row-empty">No open ticket matches.</p>';
  eiDepsResults.hidden = false;
}
eiDepsSearch.addEventListener("input", () => { setEiDepsError(""); renderEiDepResults(); });
eiDepsResults.addEventListener("click", (e) => {
  const btn = e.target.closest(".ei-dep-option");
  if (!btn || !editingItemId) return;
  const id = btn.dataset.depId;
  if (eiDeps.length >= 20) { setEiDepsError("At most 20 tickets."); return; }
  if (isKanbanDep(id) && kanbanDepCard(id) === null) { setEiDepsError(`There is no Staff Kanban ticket ${id}.`); return; }
  const loop = dependencyLoopText(editingItemId, [id]);
  if (loop) { setEiDepsError(`That would make a loop: ${loop}.`); return; }
  setEiDepsError("");
  eiDeps = eiDeps.concat(id);
  eiDepsSearch.value = "";
  renderEiDeps();
  renderEiDepResults();
});
eiDepsChips.addEventListener("click", (e) => {
  const btn = e.target.closest(".ei-dep-remove");
  if (!btn || !editingItemId) return;
  const id = editingItemId, dep = btn.dataset.depId;
  const drop = () => {
    if (editingItemId !== id) return;
    eiDeps = eiDeps.filter((x) => x !== dep);
    setEiDepsError("");
    renderEiDeps();
  };
  const saved = ((allItems.find((i) => i.id === id) || {}).dependsOnItemIds || []).includes(dep);
  if (!saved) { drop(); return; } // picked in this dialog and not saved yet
  // Removing takes effect at once, like an attachment; other edits still wait for Save.
  setEiDepsError("");
  let left = [];
  deleteFlow.run({
    key: `dependency/${id}/${dep}`, button: btn, row: btn.closest(".ei-dep-chip"),
    remove: () => runTransaction(db, async (tx) => {
      const ref = doc(db, "backlogItems", id);
      const snap = await tx.get(ref);
      if (!snap.exists()) throw Object.assign(new Error("no such ticket"), { plain: "This ticket has been deleted." });
      left = (snap.data().dependsOnItemIds || []).filter((x) => x !== dep);
      tx.update(ref, { dependsOnItemIds: left, updatedAt: serverTimestamp() });
    }),
    after: () => {
      patchLocalTicket(id, { dependsOnItemIds: left });
      if (editingItemId === id && eiLoadedSnapshot) eiLoadedSnapshot.dependsOnItemIds = left.join(",");
      drop();
      render();
    },
    busyText: "Removing dependency…", doneText: "Dependency removed", failTitle: "Dependency not removed",
  });
});

eiCategorySelect.innerHTML = CATEGORIES.map((c) => `<option value="${escapeHTML(c)}">${escapeHTML(c)}</option>`).join("");

function setEiTypeToggle(type) {
  document.querySelectorAll("#ei-backdrop .type-opt").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.type === type);
  });
}

function formatNoteAt(at) {
  const d = at && at.toDate ? at.toDate() : (at instanceof Date ? at : null);
  return d ? d.toLocaleString() : "";
}

// "claude" and "viewer" are the board's own two historical authors; anything
// else is an email — a comment a team member's agent added over MCP on their
// behalf (see ../../functions/mcp-server.js add_item_comment), which is worth
// attributing rather than flattening to a generic "Comment".
function noteAuthorLabel(author) {
  if (author === "claude") return "Claude";
  if (!author || author === "viewer") return "Comment";
  return author;
}

function eiNoteRowHTML(note) {
  const who = noteAuthorLabel(note.author);
  const face = note.author && note.author !== "claude" && note.author !== "viewer" ? avatarHTML(note.author, 24) : "";
  const tag = noteTag(note);
  return `<div class="ei-note-row">
    <div class="ei-note-meta">${face}<b>${escapeHTML(tag.label ? `${who} · ${tag.label}` : who)}</b><span>${escapeHTML(formatNoteAt(note.at))}</span></div>
    <p class="ei-note-text">${escapeHTML(tag.text)}</p>
  </div>`;
}

// Flow 6/9 (jKM13xJ7PxW9THm3YQ9g): the automation's own notes are pipeline
// history, kept out of the way under one collapsed "Pipeline history (N)"
// section; people's and Claude's notes are always open. A keyed automation
// note (one note per event, scripts/run-backlog-automation.js appendNote)
// is shown once, newest version only, in case a stale write left two.
const PIPELINE_NOTE_AUTHOR = "backlog-automation";
function splitPipelineNotes(notes) {
  const people = [];
  const pipeline = [];
  const seenKeys = new Set();
  for (const n of (Array.isArray(notes) ? notes : []).slice().reverse()) { // newest first
    if (!n || typeof n !== "object") continue;
    if (n.author !== PIPELINE_NOTE_AUTHOR) { people.push(n); continue; }
    if (n.key) {
      if (seenKeys.has(n.key)) continue;
      seenKeys.add(n.key);
    }
    pipeline.push(n);
  }
  return { people, pipeline };
}
let eiPipelineOpen = false;
let eiPipelineItemId = null;

function eiPipelineHTML(pipeline) {
  if (!pipeline.length) return "";
  const open = eiPipelineOpen;
  return `<section class="ei-pipeline${open ? " is-open" : ""}">
    <button type="button" class="ei-pipeline-toggle" id="ei-pipeline-toggle" aria-expanded="${open}" aria-controls="ei-pipeline-body">
      <span class="material-symbols-outlined" aria-hidden="true">${open ? "expand_less" : "expand_more"}</span>
      <span class="ei-pipeline-title">Pipeline history (${pipeline.length})</span>
    </button>
    <div class="ei-pipeline-body" id="ei-pipeline-body"${open ? "" : " hidden"}>${pipeline.map(eiNoteRowHTML).join("")}</div>
  </section>`;
}

function renderEiNotes() {
  if (!editingItemId) return;
  const item = allItems.find((i) => i.id === editingItemId);
  const notes = (item && item.notes) || [];
  if (eiPipelineItemId !== editingItemId) { eiPipelineItemId = editingItemId; eiPipelineOpen = false; }
  const { people, pipeline } = splitPipelineNotes(notes);
  eiNotesList.innerHTML = notes.length
    ? people.map(eiNoteRowHTML).join("") + eiPipelineHTML(pipeline)
    : '<p class="interface-row-empty">No comments yet.</p>';
  const pipelineToggle = document.getElementById("ei-pipeline-toggle");
  if (pipelineToggle) {
    pipelineToggle.addEventListener("click", () => {
      eiPipelineOpen = !eiPipelineOpen;
      renderEiNotes();
      const again = document.getElementById("ei-pipeline-toggle");
      if (again) again.focus();
    });
  }
  // Above the thread, outside its scroll: one line per time this ticket was
  // sent back and why (rejection-summary.js), so nobody reads every comment
  // to find out.
  document.getElementById("ei-rejection-summary").innerHTML = rejectionSummaryHTML(item);
  document.getElementById("ei-steps").innerHTML = testStepsHTML(item);
  renderTicketFlow("ei-flow", item);
  document.getElementById("ei-standing").innerHTML = ticketStandingHTML(item);
}
// Its time in each stage (flow-view.js), in both ticket dialogs. The ticket whose list
// is open stays open through a redraw; another ticket's starts closed.
let ticketFlowOpenId = null;
function renderTicketFlow(boxId, item) {
  const box = document.getElementById(boxId);
  box.innerHTML = ticketFlowHTML(item, { expanded: !!item && ticketFlowOpenId === item.id });
  const toggle = box.querySelector(".flow-toggle");
  if (toggle) toggle.addEventListener("click", () => {
    ticketFlowOpenId = ticketFlowOpenId === item.id ? null : item.id;
    renderTicketFlow(boxId, item);
    box.querySelector(".flow-toggle").focus();
  });
}
// Where the ticket stands, first thing above its comments (9Gxdfdteegh4JzjnJ1La).
function ticketStandingHTML(item) {
  if (!item) return "";
  return standingHTML(cardState(item, projects.find((p) => p.id === item.projectId), Date.now(), { itemsById: Object.fromEntries(allItems.map((i) => [i.id, i])), dependencies: awayDependencies() }));
}
// "View agent context" in a ticket's ⋮ menu: the agents' working file, read-only.
// A Staff Kanban ticket's file is kept the same way under its PH key.
const ticketCollection = (id) => (/^PH-\d+$/.test(id) ? "kanbanTasks" : "backlogItems");
const ticketContextView = createTicketContextView({
  renderMarkdown,
  titleOf: (id) => (allItems.find((i) => i.id === id) || {}).title || "",
  readState: async (id) => {
    const snap = await getDoc(doc(db, ticketCollection(id), id, "context", "state"));
    return snap.exists() ? snap.data() : null;
  },
  readHistory: async (id) => (await getDocs(query(collection(db, ticketCollection(id), id, "contextHistory"), orderBy("at", "asc")))).docs.map((d) => d.data()),
});
document.querySelectorAll(".ticket-options-btn").forEach((btn) => btn.addEventListener("click", () => toggleOptionMenu(btn)));
[["ei", () => editingItemId], ["qc", () => quickCommentItemId]].forEach(([k, itemId]) => {
  document.getElementById(`${k}-view-context`).addEventListener("click", () => {
    closeAllOptionMenus();
    if (itemId()) ticketContextView.open(itemId(), document.getElementById(`${k}-options-btn`));
  });
});

// Attachments — see uploadItemAttachment/removeItemAttachment above. Image
// attachments render as a clickable thumbnail (opens the full-size file in a
// new tab); a video attachment gets an inline <video> with native controls
// instead, since a still thumbnail wouldn't convey much for a screen
// recording; any other file (PDF, document, zip…) gets a file icon that
// opens it.
function eiAttachmentItemHTML(att, idx) {
  const kind = att.type === "video" || att.type === "image" ? att.type : "file";
  const label = escapeHTML(att.name || (kind === "video" ? "Screen recording" : kind === "image" ? "Screenshot" : "Attachment"));
  const preview = kind === "video"
    ? `<video src="${escapeHTML(safeHttpUrl(att.url))}" class="ei-attachment-thumb" controls muted playsinline preload="metadata"></video>`
    : kind === "image"
      ? `<a href="${escapeHTML(safeHttpUrl(att.url))}" target="_blank" rel="noopener"><img src="${escapeHTML(att.url)}" alt="${label}" class="ei-attachment-thumb"></a>`
      : `<a href="${escapeHTML(safeHttpUrl(att.url))}" target="_blank" rel="noopener" class="ei-attachment-thumb ei-attachment-file-icon" aria-label="Open ${label}"><span class="material-symbols-outlined" aria-hidden="true">description</span></a>`;
  return `<div class="ei-attachment-item">
    ${preview}
    <div class="ei-attachment-meta">
      <span class="ei-attachment-name" title="${label}">${label}</span>
      <a href="${escapeHTML(safeHttpUrl(att.url))}" target="_blank" rel="noopener" class="ei-attachment-open-link">Open</a>
    </div>
    <button type="button" class="icon-btn ei-attachment-remove-btn" data-idx="${idx}" data-path="${escapeHTML(att.path || "")}" title="Remove attachment" aria-label="Remove ${label}">&times;</button>
  </div>`;
}

function renderEiAttachments() {
  if (!editingItemId) return;
  const item = allItems.find((i) => i.id === editingItemId);
  const attachments = (item && item.attachments) || [];
  eiAttachmentsList.innerHTML = attachments.length
    ? attachments.map((a, idx) => eiAttachmentItemHTML(a, idx)).join("")
    : '<p class="interface-row-empty">No attachments yet.</p>';
}

// What the server has just confirmed, shown without waiting for the listener.
function patchLocalTicket(id, fields) {
  for (const list of [liveItems, archivedItems]) { const i = list.findIndex((x) => x.id === id); if (i >= 0) list[i] = { ...list[i], ...fields }; }
  rebuildAllItems();
}

function setEiAttachHint(text) {
  if (!eiAttachHint) return;
  eiAttachHint.textContent = text || "";
  eiAttachHint.hidden = !text;
}

const updateEiTitleCount = wireCharCount(eiTitleInput, document.getElementById("ei-title-count"));
const updateEiDescCount = wireCharCount(eiDescInput, document.getElementById("ei-desc-count"));

let eiLoadedSnapshot = null;
function openEditItemModal(id) {
  editingItemId = id;
  const item = allItems.find((i) => i.id === id);
  if (!item) return;
  eiLoadedSnapshot = {
    title: item.title || "", desc: item.desc || "", type: item.type === "bug" ? "bug" : "feature",
    category: item.category || CATEGORIES[0], effort: item.effort || "", priority: item.priority || "",
    model: modelChoiceOf(item),
    noDeploymentRequired: !!item.noDeploymentRequired,
    needsProductOwnerTest: item.needsProductOwnerTest === true,
  };
  eiTitleInput.value = item.title || "";
  eiDescInput.value = item.desc || "";
  // The build's Preview buttons (PH Website tickets) at the top of the modal.
  const eiPreview = document.getElementById("ei-preview-links");
  if (eiPreview) {
    eiPreview.innerHTML = previewLinksHTML(item, "modal");
    eiPreview.hidden = !eiPreview.innerHTML;
  }
  updateEiTitleCount();
  updateEiDescCount();
  setEiTypeToggle(item.type === "bug" ? "bug" : "feature");
  eiCategorySelect.value = item.category || CATEGORIES[0];
  eiEffortSelect.value = item.effort || "";
  eiPrioritySelect.value = item.priority || "";
  eiModelSelect.value = modelChoiceOf(item);
  eiSuggestFor = item;
  updateEiModelSuggest();
  // Which model actually built / reviewed it, as those sessions recorded.
  const eiModelLine = modelLogLine(item);
  eiModelLog.textContent = eiModelLine ? `${eiModelLine}.` : "";
  eiModelLog.hidden = !eiModelLine;
  setEiSchedule(item);
  eiNoDeployCheckbox.checked = !!item.noDeploymentRequired;
  // Approval routing: the flag is set in Backlog; afterwards an admin's.
  eiPoTestCheckbox.checked = item.needsProductOwnerTest === true;
  eiPoTestCheckbox.disabled = (item.status || "backlog") !== "backlog" && !isConsoleAdmin();
  eiDeps = Array.isArray(item.dependsOnItemIds) ? item.dependsOnItemIds.filter((x) => typeof x === "string") : [];
  eiLoadedSnapshot.dependsOnItemIds = eiDeps.join(",");
  eiTargetsInput.value = (Array.isArray(item.targetQuestionIds) ? item.targetQuestionIds : []).join(", ");
  eiLoadedSnapshot.targetQuestionIds = targetIdsFrom(eiTargetsInput.value).join(",");
  setEiTargetsError("");
  eiDepsSearch.value = "";
  setEiDepsError("");
  renderEiDeps();
  renderEiDepResults();
  eiCommentInput.value = "";
  renderEiNotes();
  renderEiAttachments();
  setEiAttachHint("");
  syncEiDelete();
  eiBackdrop.hidden = false;
  eiTitleInput.focus();
}
// Target questions (VKGPBGfTuJgegLosCpiE): the Search & AI visibility questions a website change
// targets, as ids split by commas or spaces. A new id is looked up before it is saved.
const eiTargetsInput = document.getElementById("ei-targets-input");
const eiTargetsError = document.getElementById("ei-targets-error");
function targetIdsFrom(text) { return [...new Set(String(text || "").split(/[\s,]+/).filter(Boolean))]; }
function setEiTargetsError(text) {
  // Untouched when nothing changes: modal-polish.js takes a hidden attribute set before the first edit as the form still opening.
  if (eiTargetsError.textContent === text && eiTargetsError.hidden === !text) return;
  eiTargetsError.textContent = text;
  eiTargetsError.hidden = !text;
  if (text) eiTargetsInput.setAttribute("aria-invalid", "true"); else eiTargetsInput.removeAttribute("aria-invalid");
}
eiTargetsInput.addEventListener("input", () => setEiTargetsError(""));
async function targetIdsProblem(ids, had) {
  if (ids.length > 60) return "A ticket takes at most 60 target questions.";
  const added = ids.filter((id) => !had.includes(id));
  const odd = added.filter((id) => !/^[A-Za-z0-9_-]{1,80}$/.test(id));
  if (odd.length) return `Not a question id: ${odd.join(", ").slice(0, 200)}.`;
  try {
    const found = await Promise.all(added.map((id) => getDoc(doc(db, "visibilityQuestions", id))));
    const missing = added.filter((id, i) => !found[i].exists());
    return missing.length ? `No visibility question has the id ${missing.join(", ")}.` : "";
  } catch (err) { console.warn("backlog-tracker: target questions", err); return "The question ids could not be checked. Check your connection and try again."; }
}
// Scheduled build (k7mrKaRaW5T22u1jhZoG): the date and time are always Sydney
// time, whatever the viewer's own clock says, so a person and an agent mean
// the same moment. Only a Backlog ticket can be scheduled, and an agent
// ticket only by its owner (firestore.rules and the automation agree).
const eiScheduleInput = document.getElementById("ei-schedule-input");
const eiScheduleClear = document.getElementById("ei-schedule-clear");
const eiScheduleHint = document.getElementById("ei-schedule-hint");
const eiAutoBuildRow = document.getElementById("ei-auto-build-row");
const eiAutoBuild = document.getElementById("ei-auto-build");
// The switch belongs to a start time: off until there is one, and hidden on a run of the board's own tasks.
function syncEiAutoBuild() { eiAutoBuild.disabled = eiScheduleInput.disabled || !eiScheduleInput.value; }
function setEiSchedule(item) {
  const ms = scheduleMs(item.scheduledBuildAt);
  const value = Number.isFinite(ms) ? toSydneyInputValue(ms) : "";
  eiLoadedSnapshot.scheduledBuildAt = value;
  eiScheduleInput.value = value;
  const me = (auth.currentUser && auth.currentUser.email) || "";
  const can = (item.status || "backlog") === "backlog" && scheduleOwnerOk(item, me);
  eiScheduleInput.disabled = !can;
  eiScheduleClear.disabled = !can || !value;
  // On for a ticket with no schedule yet, whatever an earlier one was.
  eiAutoBuild.checked = !value || autoBuildOn(item);
  eiLoadedSnapshot.autoBuild = eiAutoBuild.checked;
  eiAutoBuildRow.hidden = builtInRun(item);
  syncEiAutoBuild();
  eiScheduleHint.textContent = (item.status || "backlog") !== "backlog"
    ? "Only a Backlog ticket can be scheduled."
    : !can
      ? `Only ${ticketOwner(item)} can schedule this agent ticket, as only they can start it.`
      : Number.isFinite(ms)
        ? `${item.schedulePaused === true ? "Paused: saving a new time resumes it. It was set for" : autoBuildOn(item) ? "Starts at or shortly after" : "Goes to Backlog for Ready for Dev at or shortly after"} ${formatSydney(ms)}${item.scheduledBuildBy ? ` (set by ${item.scheduledBuildBy})` : ""}.`
        : `Leave empty to start it with Ready for Dev as usual. The time is ${SCHEDULE_TZ_LABEL} (AEST/AEDT) for everyone.`;
}
eiScheduleClear.addEventListener("click", () => {
  eiScheduleInput.value = "";
  eiScheduleClear.disabled = true;
  syncEiAutoBuild();
});
eiScheduleInput.addEventListener("input", () => { eiScheduleClear.disabled = !eiScheduleInput.value; syncEiAutoBuild(); });
function closeEditItemModal() {
  eiDictation.halt();
  // Closing mid-recording doesn't lose the recording — createAttachmentController
  // captures the target item id in its own closure at start time, so the
  // upload still lands on the right item even after editingItemId below
  // goes back to null.
  eiAttachments.stopRecording();
  eiBackdrop.hidden = true;
  editingItemId = null;
}

const eiDeleteBtn = document.getElementById("ei-delete");
function syncEiDelete() {
  const busy = !!editingItemId && deletingTickets.has(editingItemId);
  eiDeleteBtn.disabled = busy;
  eiDeleteBtn.setAttribute("aria-busy", String(busy));
  eiBackdrop.querySelector(".modal-panel").classList.toggle("is-deleting", busy);
}
eiDeleteBtn.addEventListener("click", () => { if (editingItemId) askDeleteTicket(editingItemId); });
document.getElementById("ei-close").addEventListener("click", closeEditItemModal);
document.getElementById("ei-cancel").addEventListener("click", closeEditItemModal);
eiBackdrop.addEventListener("click", (e) => { if (e.target === eiBackdrop) closeEditItemModal(); });
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && !eiBackdrop.hidden) closeEditItemModal();
});
document.querySelectorAll("#ei-backdrop .type-opt").forEach((btn) => {
  btn.addEventListener("click", () => setEiTypeToggle(btn.dataset.type));
});
let eiSaving = false;
document.getElementById("ei-save").addEventListener("click", async () => {
  if (!editingItemId || eiSaving) return;
  if (!eiTitleInput.value.trim()) { await showAlert("Title can't be empty."); return; }
  const type = document.querySelector("#ei-backdrop .type-opt.active")?.dataset.type || "feature";
  const title = eiTitleInput.value.trim();
  const desc = eiDescInput.value.trim();
  const current = {
    title, desc, type, category: eiCategorySelect.value,
    effort: eiEffortSelect.value, priority: eiPrioritySelect.value,
    model: ["auto", ...MODEL_VALUES].includes(eiModelSelect.value) ? eiModelSelect.value : "auto",
    noDeploymentRequired: eiNoDeployCheckbox.checked,
    needsProductOwnerTest: eiPoTestCheckbox.checked,
  };
  const changed = {};
  for (const [k, v] of Object.entries(current)) {
    if (!eiLoadedSnapshot || eiLoadedSnapshot[k] !== v) changed[k] = v;
  }
  if (!eiLoadedSnapshot || eiLoadedSnapshot.dependsOnItemIds !== eiDeps.join(",")) changed.dependsOnItemIds = eiDeps.slice();
  if (!eiScheduleInput.disabled && eiLoadedSnapshot && eiLoadedSnapshot.scheduledBuildAt !== eiScheduleInput.value) {
    if (!eiScheduleInput.value) changed.scheduledBuildAt = null;
    else {
      const r = validateNewSchedule(eiScheduleInput.value);
      if (r.error) { await showAlert(r.error); return; }
      changed.scheduledBuildAt = new Date(r.ms);
    }
  }
  if (!eiScheduleInput.disabled && eiLoadedSnapshot) {
    // A new time always says which it is; a cleared one drops it. The board's own runs have no setting.
    if (changed.scheduledBuildAt === null) changed.autoBuild = null;
    else if (!eiAutoBuildRow.hidden && eiScheduleInput.value && (changed.scheduledBuildAt || eiLoadedSnapshot.autoBuild !== eiAutoBuild.checked)) changed.autoBuild = eiAutoBuild.checked;
  }
  const targets = targetIdsFrom(eiTargetsInput.value);
  if (eiLoadedSnapshot && eiLoadedSnapshot.targetQuestionIds !== targets.join(",")) {
    const id = editingItemId;
    eiSaving = true;
    const problem = await targetIdsProblem(targets, eiLoadedSnapshot.targetQuestionIds.split(",").filter(Boolean));
    eiSaving = false;
    if (editingItemId !== id) return; // closed, or another ticket opened, meanwhile
    if (problem) { setEiTargetsError(problem); eiTargetsInput.focus(); return; }
    changed.targetQuestionIds = targets;
  }
  eiSaving = true;
  const saveBtn = document.getElementById("ei-save");
  saveBtn.disabled = true;
  saveBtn.textContent = "Saving…";
  try {
    await updateItemDetails(editingItemId, changed);
  } catch (err) {
    await showAlert(describeSaveError(err, [
      { label: "Title", value: title, max: 200 },
      { label: "Description", value: desc, max: 10000 },
    ]));
    return;
  } finally {
    eiSaving = false;
    saveBtn.disabled = false;
    saveBtn.textContent = "Save changes";
  }
  closeEditItemModal();
});
document.getElementById("ei-comment-submit").addEventListener("click", () => {
  if (!editingItemId) return;
  const text = eiCommentInput.value;
  if (!text.trim()) return;
  eiDictation.halt();
  addItemComment(editingItemId, text);
  eiCommentInput.value = "";
});

// ── Attachments — a picked screenshot uploads immediately on selection
// (no separate "Attach" click to remember), same one-step feel as the
// comment box's own submit-on-click. See uploadItemAttachment above for
// the Storage write itself. ────────────────────────────────────────────
eiAttachmentsList.addEventListener("click", async (e) => {
  const btn = e.target.closest(".ei-attachment-remove-btn");
  if (!btn || !editingItemId) return;
  const item = allItems.find((i) => i.id === editingItemId);
  const att = item && (item.attachments || [])[Number(btn.dataset.idx)];
  if (!att) return;
  if (!(await showConfirmDialog(`Remove "${att.name || "this attachment"}"?`, { title: "Remove attachment", okLabel: "Remove", danger: true }))) return;
  const id = item.id;
  let remaining = null;
  // The dialog may have been closed, or the list redrawn, while the question was open.
  const row = [...eiAttachmentsList.querySelectorAll(".ei-attachment-remove-btn")].find((b) => b.dataset.path === (att.path || ""));
  await deleteFlow.run({
    key: `attachment/${id}/${att.path}`, button: row || null, row: row ? row.closest(".ei-attachment-item") : null,
    remove: async () => { remaining = await removeItemAttachment(id, att); },
    after: () => { patchLocalTicket(id, { attachments: remaining }); if (editingItemId === id) renderEiAttachments(); render(); },
    busyText: "Removing attachment…", doneText: "Attachment removed", failTitle: "Attachment not removed",
  });
});

// Screenshot-picker + screen-recording (getDisplayMedia + MediaRecorder, no
// third-party library) wiring, factored into one controller so it can be
// instantiated independently for the Edit item modal, the quick-comment
// modal (see the qc instance below) and the New Item modal (see the ni
// instance further down) — same "one factory, N independent instances"
// pattern createDictationController already uses for its three mic buttons,
// added here so attaching works from wherever a person actually taps
// (DrIEsKsdi3WrwXbUdMH6 and its duplicates: the old single Edit-modal-only
// Attachments block was too easy to miss entirely).
//
// Two modes:
// - `mode: "upload"` (the default, used by the Edit and quick-comment
//   modals) — `getItemId` is read fresh on every action (not captured once
//   at construction) so the instance always targets whichever item its own
//   modal currently has open, and a picked file/finished recording uploads
//   straight to Storage via uploadItemAttachment() the moment it's ready. A
//   recording in progress captures its own target id in `targetItemId` at
//   start time so it still uploads to the right item even if the modal is
//   closed (or reopened on a different item) before the user hits Stop.
// - `mode: "pending"` (used by the New Item modal) — there's no item id yet
//   at this point (the doc doesn't exist until the form is submitted), so
//   instead of uploading, a picked file/finished recording is just handed
//   to `onPendingFile(file, type)`, which the caller holds in local state
//   and uploads for real (via the same uploadItemAttachment(), reused
//   as-is) once it has a real item id back from creating the item.
function createAttachmentController({ getItemId, screenshotInput, recordBtn, hintEl, mode = "upload", onPendingFile }) {
  let recorder = null;
  // The picker's accepted types and multi-select come from one list
  // (item-attachments.js), so index.html's three inputs can't drift from it.
  screenshotInput.accept = ATTACHMENT_ACCEPT;
  screenshotInput.multiple = true;

  function setHint(msg) {
    if (!hintEl) return;
    hintEl.hidden = !msg;
    hintEl.textContent = msg || "";
  }
  function setRecordButtonState(recording) {
    recordBtn.classList.toggle("recording", recording);
    recordBtn.textContent = recording ? "⏹ Stop recording" : "⏺ Record screen";
  }

  // Either hands the file off to the caller unuploaded (pending mode) or
  // uploads it straight to Storage against a real item id (upload mode) —
  // shared by both the screenshot picker and the recording's onstop below
  // so neither duplicates the other's error handling/hint text.
  async function handleFile(file, type, idOverride) {
    if (mode === "pending") {
      onPendingFile(file, type);
      setHint("");
      return;
    }
    const id = idOverride !== undefined ? idOverride : getItemId();
    if (!id) return;
    const name = file.name || "file";
    setHint(`Uploading ${name}…`);
    try {
      await uploadItemAttachment(id, file, type);
    } catch (err) {
      await showAlert(`Couldn't upload ${name}: ` + (err && err.message ? err.message : err));
    } finally {
      setHint("");
    }
  }

  // Any image, video, PDF, text, zip or Office file — several at once
  // (item-attachments.js checkAttachmentFile). A file that can't be attached
  // is named and skipped; the rest still go.
  screenshotInput.addEventListener("change", async () => {
    const files = Array.from(screenshotInput.files || []);
    screenshotInput.value = "";
    if (!files.length) return;
    if (mode === "upload" && !getItemId()) return;
    const refused = [];
    for (const file of files) {
      const check = checkAttachmentFile(file);
      if (!check.ok) { refused.push(`${file.name || "That file"}: ${check.error}`); continue; }
      await handleFile(file, check.kind);
    }
    if (refused.length) await showAlert(refused.join("\n"));
  });

  async function startRecording() {
    if (mode === "upload" && !getItemId()) return;
    if (!navigator.mediaDevices || !navigator.mediaDevices.getDisplayMedia || !window.MediaRecorder) {
      // iPhone and iPad browsers can't record the screen from a web page.
      await showAlert("Screen recording isn't supported in this browser. Record it with your device's own screen recorder, then use Attach file to add the video.");
      return;
    }
    const targetItemId = mode === "upload" ? getItemId() : null;
    let stream;
    try {
      stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false });
    } catch (err) {
      // The user cancelled the browser's own share-picker — not an error.
      return;
    }
    const chunks = [];
    // Safari's MediaRecorder makes only MP4 and throws on a WebM request,
    // which is what left Record screen doing nothing there (ticket
    // AveRUvb8zcijYoamN2RN): ask for the first format this browser can make,
    // or let it choose.
    const askFor = window.MediaRecorder ? pickRecordingType((t) => MediaRecorder.isTypeSupported(t)) : "";
    let rec;
    try {
      rec = new MediaRecorder(stream, askFor ? { mimeType: askFor } : undefined);
    } catch (err) {
      stream.getTracks().forEach((t) => t.stop());
      await showAlert("This browser can't record the screen. Record it with your device's own screen recorder, then use Attach file to add the video.");
      return;
    }
    rec.ondataavailable = (e) => { if (e.data && e.data.size) chunks.push(e.data); };
    rec.onstop = async () => {
      stream.getTracks().forEach((t) => t.stop());
      setRecordButtonState(false);
      const mimeType = (rec.mimeType || askFor || "video/webm").split(";")[0];
      const blob = new Blob(chunks, { type: mimeType });
      const file = new File([blob], `screen-recording-${Date.now()}.${recordingExtension(mimeType)}`, { type: mimeType });
      const check = checkAttachmentFile(file);
      if (!check.ok) {
        setHint("");
        await showAlert(blob.size ? "That recording is too large (max 100 MB) — try a shorter one." : "The recording came out empty — try again.");
        return;
      }
      await handleFile(file, "video", targetItemId);
    };
    // The user can also end the capture from the browser's own "Stop
    // sharing" bar instead of this button — react the same way either path.
    stream.getVideoTracks()[0].addEventListener("ended", () => {
      if (rec.state !== "inactive") rec.stop();
    });
    recorder = rec;
    rec.start();
    setRecordButtonState(true);
    setHint("Recording your screen — click Stop recording when done.");
  }

  function stopRecording() {
    if (recorder && recorder.state !== "inactive") recorder.stop();
    recorder = null;
  }

  recordBtn.addEventListener("click", () => {
    if (recorder && recorder.state === "recording") stopRecording();
    else startRecording();
  });

  return { stopRecording };
}

const eiAttachments = createAttachmentController({
  getItemId: () => editingItemId,
  screenshotInput: eiAttachScreenshotInput,
  recordBtn: eiRecordScreenBtn,
  hintEl: eiAttachHint,
});
const qcAttachments = createAttachmentController({
  getItemId: () => quickCommentItemId,
  screenshotInput: document.getElementById("qc-attach-screenshot-input"),
  recordBtn: document.getElementById("qc-record-screen-btn"),
  hintEl: document.getElementById("qc-attach-hint"),
});

// ── Quick comment modal — comment-only, reached from the card's own small
// icon (bottom row, next to the category badge) instead of the pencil icon
// that opens the full Edit item modal above. Same addItemComment() write,
// just without pulling in title/desc/type/category editing at all.
let quickCommentItemId = null;
const qcBackdrop = document.getElementById("qc-backdrop");
const qcCommentInput = document.getElementById("qc-comment-input");
const qcNotesList = document.getElementById("qc-notes-list");
const qcTitle = document.getElementById("qc-title");
const qcComposer = document.getElementById("qc-composer");
const qcReadonlyHint = document.getElementById("qc-readonly-hint");
const qcSubmitBtn = document.getElementById("qc-submit");
const qcAttachmentsActions = document.getElementById("qc-attachments-actions");

// The card's comment icon carries a count, and tapping it used to open an
// empty box — so the number told you a conversation existed and the click
// then hid it. Everything already said on the ticket, Claude's notes
// included (where the reasoning for a change is recorded), was only
// reachable through the full Edit modal, which locked cards don't offer at
// all. Now the icon opens the thread it's counting.
function renderQcNotes() {
  if (!quickCommentItemId) return;
  const item = allItems.find((i) => i.id === quickCommentItemId);
  const notes = (item && item.notes) || [];
  // Newest first, same order as the Edit item modal's own list.
  qcNotesList.innerHTML = notes.length
    ? notes.slice().reverse().map(eiNoteRowHTML).join("")
    : '<p class="interface-row-empty">No comments yet.</p>';
  document.getElementById("qc-rejection-summary").innerHTML = rejectionSummaryHTML(item);
  document.getElementById("qc-steps").innerHTML = testStepsHTML(item);
  renderTicketFlow("qc-flow", item);
  document.getElementById("qc-standing").innerHTML = ticketStandingHTML(item);
  // The count in the title is read from the same array the card's badge
  // counts, so the two can't disagree.
  qcTitle.textContent = notes.length ? `Comments (${notes.length})` : "Comments";
}

function openQuickCommentModal(id, readOnly) {
  quickCommentItemId = id;
  qcCommentInput.value = "";
  renderQcNotes();
  qcComposer.hidden = !!readOnly;
  qcSubmitBtn.hidden = !!readOnly;
  qcReadonlyHint.hidden = !readOnly;
  // Attaching writes to the same locked-while-in-progress document the
  // composer does, so it's gated the same way.
  qcAttachmentsActions.hidden = !!readOnly;
  document.getElementById("qc-attach-hint").hidden = true;
  // The mic button lives inside #qc-composer, so hiding the composer takes
  // it with it — don't touch its own `hidden`, which is owned by the
  // dictation controller's "is speech recognition available" check and
  // would stay stuck off for every later card if this reached in.
  qcBackdrop.hidden = false;
  if (!readOnly) qcCommentInput.focus();
}
function closeQuickCommentModal() {
  qcDictation.halt();
  qcAttachments.stopRecording();
  qcBackdrop.hidden = true;
  quickCommentItemId = null;
}
document.getElementById("qc-close").addEventListener("click", closeQuickCommentModal);
document.getElementById("qc-cancel").addEventListener("click", closeQuickCommentModal);
qcBackdrop.addEventListener("click", (e) => { if (e.target === qcBackdrop) closeQuickCommentModal(); });
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && !qcBackdrop.hidden) closeQuickCommentModal();
});
qcSubmitBtn.addEventListener("click", () => {
  if (!quickCommentItemId) return;
  const text = qcCommentInput.value;
  if (!text.trim()) return;
  qcDictation.halt();
  addItemComment(quickCommentItemId, text);
  // Stays open, unlike before: this is a thread now, and the comment you
  // just wrote appears in it when the write comes back through the
  // listener. Closing on submit hid your own comment the instant you made
  // it, which is exactly the behaviour this card is about.
  qcCommentInput.value = "";
  qcCommentInput.dispatchEvent(new Event("input"));
  qcCommentInput.focus();
});


// ── Resolve with agent — guided chat for a blocked (incomplete) ticket ──
// Asks only about the ph-ticket-intake sections still missing from the
// description, one at a time (typed or dictated), writes each answer into
// its own section, and clears the blocked flag once all four are present.
// No comment thread is read or written; the description is the record.
let resolveItemId = null;
let resolveQueue = [];
let resolveBusy = false;
const rsBackdrop = document.getElementById("rs-backdrop");
const rsChat = document.getElementById("rs-chat");
const rsInput = document.getElementById("rs-input");
const rsSend = document.getElementById("rs-send");
const rsComposer = document.getElementById("rs-composer");

function rsSay(who, text) {
  const d = document.createElement("div");
  d.className = `rs-msg rs-msg-${who}`;
  d.textContent = text;
  rsChat.appendChild(d);
  rsChat.scrollTop = rsChat.scrollHeight;
}
function rsAsk() {
  const s = resolveQueue[0];
  rsSay("agent", s.question);
  rsInput.focus();
}
const ANSWER_STEP_KEY = "__build-answer";
// The choices of a question, as buttons in the chat: one click answers.
function rsOptions(options) {
  const row = document.createElement("div");
  row.className = "rs-options";
  for (const o of options) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = o.recommended ? "btn-primary rs-option" : "btn-ghost rs-option";
    b.textContent = o.recommended ? `${o.label} (recommended)` : o.label;
    b.addEventListener("click", () => {
      if (resolveBusy) return;
      row.querySelectorAll("button").forEach((x) => { x.disabled = true; });
      rsInput.value = o.label;
      submitResolveAnswer();
    });
    row.appendChild(b);
  }
  rsChat.appendChild(row);
  rsChat.scrollTop = rsChat.scrollHeight;
}
function openResolveModal(id, opts = {}) {
  const item = allItems.find((i) => i.id === id);
  if (!item) return;
  resolveItemId = id;
  rsChat.innerHTML = "";
  rsInput.value = "";
  resolveQueue = missingSections(item.desc);
  document.getElementById("rs-title").textContent = `${opts.answer ? "Answer" : "Resolve"}: ${item.title || "ticket"}`;
  rsBackdrop.hidden = false;
  if (opts.answer && isBlockedItem(item) && item.blocked.note) {
    resolveQueue = [{ key: ANSWER_STEP_KEY, heading: "Answer", question: "Your answer is saved on the ticket and the build restarts." }, ...resolveQueue];
    rsComposer.hidden = false; rsSend.hidden = false;
    // One clear question with choices to click: the senior model's own.
    const pq = personQuestion(item);
    if (pq) {
      rsSay("agent", pq.question);
      rsOptions(pq.options);
      rsSay("agent", "Pick one. Typing an answer instead is optional.");
      rsInput.focus();
      return;
    }
    rsSay("agent", `The build asked:\n${item.blocked.note}`);
    rsAsk();
    return;
  }
  if (!resolveQueue.length) {
    rsComposer.hidden = true; rsSend.hidden = true;
    rsSay("agent", "This ticket already has all four sections. Nothing to resolve.");
    return;
  }
  rsComposer.hidden = false; rsSend.hidden = false;
  rsSay("agent", `This ticket is missing: ${resolveQueue.map((s) => s.heading).join(", ")}. I'll ask about each, one at a time.`);
  rsAsk();
}
function closeResolveModal() {
  rsDictation.halt();
  rsBackdrop.hidden = true;
  resolveItemId = null;
  resolveQueue = [];
}
async function submitResolveAnswer() {
  if (!resolveItemId || resolveBusy || !resolveQueue.length) return;
  const text = rsInput.value.trim();
  if (!text) return;
  rsDictation.halt();
  const item = allItems.find((i) => i.id === resolveItemId);
  if (!item) return;
  resolveBusy = true;
  const section = resolveQueue[0];
  try {
    if (section.key === ANSWER_STEP_KEY) {
      const me = (auth.currentUser && auth.currentUser.email) || "viewer";
      const pid = item.projectId || GENERAL_PROJECT_ID;
      const project = projects.find((p) => p.id === pid);
      const locked = isTrainLocked(project);
      const held = await saveAnswered(item, {
        notes: arrayUnion({ author: me, text: `Answer to the build's question: ${text}`, at: new Date() }),
        blocked: null,
        blockedClearedAt: serverTimestamp(),
      }, locked);
      if (project && !locked) {
        notifyOptimisticClicks[pid] = Date.now();
        render();
        await writeNotifyRequest(pid, [resolveItemId]);
      }
      rsSay("user", text);
      rsInput.value = "";
      rsInput.dispatchEvent(new Event("input"));
      resolveQueue = resolveQueue.slice(1);
      rsSay("agent", held ? heldAnswerText(item, held, { paused: item.schedulePaused === true || (seriesOf(item, scheduleSeries) || {}).paused === true, ownerWhy: (ownerFireBlock(item, viewerFireState()) || {}).message }) : "Saved — the build for this ticket is starting again.");
      if (resolveQueue.length) {
        rsSay("agent", `This ticket is also missing: ${resolveQueue.map((s) => s.heading).join(", ")}.`);
        rsAsk();
      } else {
        rsComposer.hidden = true; rsSend.hidden = true;
      }
      return;
    }
    const desc = applyAnswers(item.desc, { [section.key]: text });
    const stillMissing = missingSections(desc);
    if (stillMissing.some((s) => s.key === section.key)) {
      rsSay("user", text);
      rsSay("agent", "That's a bit thin to build from — can you give me a little more detail?");
      rsInput.value = "";
      return;
    }
    const patch = { desc, updatedAt: serverTimestamp() };
    if (!stillMissing.length && !isModelHold(item.blocked)) patch.blocked = null; // the board lifts a model hold itself once an edit settles it
    await updateDoc(doc(db, "backlogItems", resolveItemId), patch);
    item.desc = desc;
    rsSay("user", text);
    rsInput.value = "";
    rsInput.dispatchEvent(new Event("input"));
    resolveQueue = stillMissing;
    if (stillMissing.length) {
      rsSay("agent", `Got it — saved under "${section.heading}".`);
      rsAsk();
    } else {
      rsComposer.hidden = true; rsSend.hidden = true;
      rsSay("agent", `Saved under "${section.heading}". All four sections are now filled in and the blocked flag is cleared — this ticket is ready to be marked DECIDED.`);
    }
  } catch (err) {
    rsSay("agent", `Couldn't save that: ${err && err.message ? err.message : err}. Try again.`);
  } finally {
    resolveBusy = false;
  }
}
document.getElementById("rs-close").addEventListener("click", closeResolveModal);
document.getElementById("rs-cancel").addEventListener("click", closeResolveModal);
rsBackdrop.addEventListener("click", (e) => { if (e.target === rsBackdrop) closeResolveModal(); });
document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !rsBackdrop.hidden) closeResolveModal(); });
rsSend.addEventListener("click", submitResolveAnswer);
rsInput.addEventListener("keydown", (e) => {
  if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); submitResolveAnswer(); }
});

// ── New Item modal ─────────────────────────────────────────────────────
// Title and category aren't asked for here — just a single description
// (typed or dictated). A short title is generated from it and the area
// is best-guessed the same way suggestCategory() already worked in the
// background before; both are placeholders Claude corrects with the real
// answer during its backlog sweep, not something worth interrupting quick
// capture to get right up front.
const niBackdrop = document.getElementById("ni-backdrop");

let activeNewItemProjectId = null;

// ── New Item modal — pending attachments ─────────────────────────────────
// This item has no Firestore doc yet while the modal is open, so a picked
// screenshot/finished recording can't go straight to uploadItemAttachment()
// the way the Edit and quick-comment modals do — see createAttachmentController's
// "pending" mode above. Held here as a plain {id, file, type} list, shown as
// its own small preview row (same ei-attachment-item classes/spirit as the
// Edit modal's real attachment rows, just without a thumbnail since nothing's
// uploaded yet), removable with its own × before saving. Actually uploaded,
// one at a time via the same uploadItemAttachment() everyone else uses, from
// the ni-submit handler below once item creation returns a real id.
let niPendingAttachments = [];
let niPendingIdSeq = 0;
const niPendingAttachmentsList = document.getElementById("ni-pending-attachments-list");

function formatAttachmentSize(bytes) {
  if (!bytes) return "";
  return bytes < 1024 * 1024 ? `${Math.round(bytes / 1024)} KB` : `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function niPendingAttachmentRowHTML(pending) {
  const kind = kindLabel(pending.type);
  const label = escapeHTML(pending.file.name || kind);
  const size = formatAttachmentSize(pending.file.size);
  return `<div class="ei-attachment-item">
    <div class="ei-attachment-meta">
      <span class="ei-attachment-name" title="${label}">${label}</span>
      <span class="ei-attachment-open-link">${escapeHTML(kind)}${size ? " · " + escapeHTML(size) : ""} — uploads once you save</span>
    </div>
    <button type="button" class="icon-btn ni-pending-attachment-remove-btn" data-id="${pending.id}" title="Remove attachment">&times;</button>
  </div>`;
}

function renderNiPendingAttachments() {
  if (!niPendingAttachmentsList) return;
  niPendingAttachmentsList.innerHTML = niPendingAttachments.map(niPendingAttachmentRowHTML).join("");
}

if (niPendingAttachmentsList) {
  niPendingAttachmentsList.addEventListener("click", (e) => {
    const btn = e.target.closest(".ni-pending-attachment-remove-btn");
    if (!btn) return;
    niPendingAttachments = niPendingAttachments.filter((p) => String(p.id) !== btn.dataset.id);
    renderNiPendingAttachments();
  });
}

const niAttachments = createAttachmentController({
  mode: "pending",
  screenshotInput: document.getElementById("ni-attach-screenshot-input"),
  recordBtn: document.getElementById("ni-record-screen-btn"),
  hintEl: document.getElementById("ni-attach-hint"),
  // Guards against a recording finished (onstop is async) after the modal
  // was already closed/cancelled — closeForm() hides the backdrop before
  // stopping any in-progress recording, so this discards it rather than
  // resurrecting a pending attachment for a form the user just cancelled.
  onPendingFile: (file, type) => {
    if (niBackdrop.hidden) return;
    niPendingAttachments.push({ id: ++niPendingIdSeq, file, type });
    renderNiPendingAttachments();
  },
});

// Live "X / max" readout for a bounded field, driven off the element's own
// maxLength (works for both <input maxlength> and <textarea maxlength>) —
// see firestore.rules for the actual caps this mirrors (desc 10000, title
// 200, project/interface/doc name 80-120, interface/doc contentMd 20000).
// Returns an update() the caller can invoke after setting .value
// programmatically (opening Edit item, opening a Docs modal, ...), since
// that doesn't fire an "input" event on its own.
function wireCharCount(el, counterEl) {
  if (!el || !counterEl) return () => {};
  const max = el.maxLength;
  function update() {
    const len = el.value.length;
    counterEl.textContent = max > 0 ? `${len} / ${max}` : "";
    counterEl.classList.toggle("char-count-warn", max > 0 && len >= max * 0.9 && len < max);
    counterEl.classList.toggle("char-count-limit", max > 0 && len >= max);
  }
  el.addEventListener("input", update);
  update();
  return update;
}

// firestore.rules rejects a write over one of its bounded-string caps with
// a bare 403 permission-denied — nothing in that error names the field or
// the limit. maxlength (plus the dictation clamp below) stops most of this
// at the source, but this is the last-resort net for whatever still gets
// through: look at exactly the fields the write just tried to save and, if
// one is actually over its own known cap, say so in plain language instead
// of surfacing "permission-denied" to someone who typed a long ticket.
function describeSaveError(err, checkedFields) {
  const over = (checkedFields || []).find((f) => typeof f.value === "string" && f.value.length > f.max);
  if (over) {
    return `${over.label} is ${over.value.length} characters — the limit is ${over.max}. Trim it down and try again.`;
  }
  const msg = (err && err.message) || String(err);
  return /permission[- ]denied/i.test(msg)
    ? "Couldn't save — the server rejected this write (permission-denied). If a field looks unusually long, that's the most likely reason; otherwise this may need a developer to look at firestore.rules."
    : `Couldn't save: ${msg}`;
}

// ── Duplicate-ticket check, New Item form only ───────────────────────────
// Three cards asking for the same thing ("make ticket attachments easier
// to find") were each independently investigated, built, PR'd, merged and
// deployed as three separate PRs in one night — nothing between a card
// being typed and it landing in Backlog ever compared what two cards were
// actually asking for. This is the creation-time half of that fix (see
// ROUTINE_INSTRUCTIONS.md for the packaging-time half, which re-checks
// right before a batch of Backlog items is sent off to be built). Plain
// keyword-overlap, not embeddings/AI — same spirit as suggestCategory()
// just above: a cheap, local, good-enough signal, not a final answer.
const SIMILARITY_STOPWORDS = new Set([
  "the", "and", "for", "with", "that", "this", "from", "are", "was", "were",
  "has", "have", "when", "then", "than", "into", "onto", "not", "but", "you",
  "your", "can", "will", "would", "could", "should", "also", "just", "its",
  "it's", "a", "an", "of", "to", "in", "on", "is", "it", "as", "be", "or",
  "if", "so", "we", "i", "please", "make", "add",
]);
function significantWords(text) {
  return (text || "")
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((w) => w.length > 2 && !SIMILARITY_STOPWORDS.has(w));
}
// Overlap coefficient (shared / smaller set), not Jaccard — a short new
// description that's entirely contained in a longer existing ticket should
// still read as a strong match, and Jaccard would dilute that with all the
// longer ticket's unrelated words.
function descSimilarity(a, b) {
  const wa = new Set(significantWords(a));
  const wb = new Set(significantWords(b));
  if (!wa.size || !wb.size) return 0;
  let shared = 0;
  wa.forEach((w) => { if (wb.has(w)) shared++; });
  return shared / Math.min(wa.size, wb.size);
}
const DUPLICATE_SIMILARITY_THRESHOLD = 0.6;
// "Open" here means still actively in play for this project — a ticket
// already live or archived isn't a duplicate risk, it's just prior art.
const OPEN_STATUSES_FOR_DUPLICATE_CHECK = ["backlog", "ready-for-testing", "ready-to-publish"];
function findLikelyDuplicate(projectId, desc) {
  let best = null, bestScore = 0;
  items
    .filter((i) => (i.projectId || GENERAL_PROJECT_ID) === projectId && OPEN_STATUSES_FOR_DUPLICATE_CHECK.includes(i.status))
    .forEach((i) => {
      const score = descSimilarity(desc, i.desc || "");
      if (score > bestScore) { bestScore = score; best = i; }
    });
  return bestScore >= DUPLICATE_SIMILARITY_THRESHOLD ? { item: best, score: bestScore } : null;
}

const TITLE_MAX = 70;
function generateTitle(desc) {
  const text = (desc || "").trim().replace(/\s+/g, " ");
  if (text.length <= TITLE_MAX) return text;
  const cut = text.slice(0, TITLE_MAX);
  const lastSpace = cut.lastIndexOf(" ");
  return (lastSpace > 0 ? cut.slice(0, lastSpace) : cut) + "…";
}

const updateNiDescCount = wireCharCount(document.getElementById("ni-desc-input"), document.getElementById("ni-desc-count"));

// ── New Item: voice-first capture (matches the Kanban prototype's "+ New
// task") ────────────────────────────────────────────────────────────────
// One Record button; when recording stops an agent fills Title, Description,
// Type and Area for the person to check before adding. The agent is a seam:
// niAgent.draft(transcript) returns (or resolves to) { title, desc, type,
// category }. Today it is the local stand-in below; a Claude call can
// replace niAgent.draft without touching the UI.
const NI_TITLE_MAX = 72;
const NI_CTA = { feature: "Create feature", bug: "Raise bug" };
const NI_HEADING = { feature: "New feature", bug: "New bug" };
const niEls = {
  title: document.getElementById("ni-title-input"),
  desc: document.getElementById("ni-desc-input"),
  category: document.getElementById("ni-category-select"),
  model: document.getElementById("ni-model-select"),
  heading: document.getElementById("ni-title"),
  submit: document.getElementById("ni-submit"),
  record: document.getElementById("ni-mic-btn"),
  recordIcon: document.getElementById("ni-record-icon"),
  recordLabel: document.getElementById("ni-record-label"),
  recordSub: document.getElementById("ni-record-sub"),
  live: document.getElementById("ni-voice-live"),
  transcript: document.getElementById("ni-transcript"),
  micError: document.getElementById("ni-mic-error"),
  agentBtn: document.getElementById("ni-agent-btn"),
};
niEls.category.innerHTML = CATEGORIES.map((c) => `<option value="${escapeHTML(c)}">${escapeHTML(c)}</option>`).join("");
niEls.category.value = "Uncategorised";
// The model suggestion beside the select (Flow 8/9), live as the ticket is
// typed or dictated. Auto (the default) takes it; picking Standard or
// Advanced is a choice the suggestion never overrides.
const niModelSuggest = document.getElementById("ni-model-suggest");
function updateNiModelSuggest() {
  if (!niModelSuggest) return;
  niModelSuggest.textContent = suggestionHint(modelSuggestionFor({ title: niEls.title.value, desc: niEls.desc.value, category: niEls.category.value }));
}
niEls.desc.addEventListener("input", updateNiModelSuggest);
niEls.title.addEventListener("input", updateNiModelSuggest);
niEls.category.addEventListener("change", updateNiModelSuggest);

function getNiType() {
  const active = document.querySelector("#ni-backdrop .type-opt.active");
  return active && active.dataset.type === "bug" ? "bug" : "feature";
}
// The primary button and the heading follow the type, instantly.
function syncNiCta() {
  const type = getNiType();
  niEls.submit.textContent = NI_CTA[type];
  niEls.heading.textContent = NI_HEADING[type];
}
function setNiType(type) {
  document.querySelectorAll("#ni-backdrop .type-opt").forEach((b) => b.classList.toggle("active", b.dataset.type === (type === "bug" ? "bug" : "feature")));
  syncNiCta();
}

function niSentenceCase(x) { return x.charAt(0).toUpperCase() + x.slice(1); }
// Local stand-in for the agent: tidy the transcript, strip the routing talk
// ("it's urgent", "assign it to…", "next release") and filler from the title.
function localAgentDraft(raw) {
  const text = String(raw || "").replace(/[‘’]/g, "'").replace(/\s+/g, " ").trim();
  const ROUTING = /\b(?:(?:it'?s |this is |make it |mark it as )?(?:(?:quite|very|really|pretty|extremely) )?(?:urgent|asap|high priority|low priority|medium priority|top priority|nice to have|no rush)|assign(?:ed)? (?:it |this )?to \w+|give (?:it|this) to \w+|(?:for |in |on )?(?:the )?(?:next|this|current) (?:release|sprint))\b[,.]?/gi;
  const sentences = text
    .split(/(?<=[.!?])\s+|\s+(?:and then|and also|also)\s+/i)
    .map((x) => x.replace(ROUTING, " ").replace(/\s+/g, " ").replace(/\s+([,.])/g, "$1").replace(/^[\s,]*(?:and|so|um+|uh+|okay|ok|right)[\s,]+/i, "").replace(/^[\s,]+|[\s,]+$/g, ""))
    .filter((x) => x.replace(/[^a-z]/gi, "").length > 3);
  const desc = sentences.length
    ? sentences.map((x) => niSentenceCase(x) + (/[.!?]$/.test(x) ? "" : ".")).join(" ")
    : niSentenceCase(text);
  let t = (sentences[0] || text)
    .replace(/^(so |ok(ay)? |right |um+ |uh+ )+/i, "")
    .replace(/^(we|i)('d| would)? (need|want|like|have) to (get |have )?/i, "")
    .replace(/^(can|could) (you|we|someone) (please )?/i, "")
    .replace(/^please /i, "")
    .replace(/^(there'?s|there is) an? (bug|issue|problem) (where|with|in|on) /i, "")
    .replace(/^it'?s an? (bug|issue) (where|with) /i, "")
    .replace(/^(add|create|make|raise) (a |an )?(ticket|item|task) (to |for |about )?/i, "")
    .replace(/^the /i, "")
    .replace(/[.!?,]+$/, "").trim();
  if (t.length > NI_TITLE_MAX) { t = t.slice(0, NI_TITLE_MAX); const sp = t.lastIndexOf(" "); if (sp > 0) t = t.slice(0, sp); }
  return { title: niSentenceCase(t), desc, type: suggestType(text), category: suggestCategory(text) };
}
const niAgent = { draft: (transcript) => localAgentDraft(transcript) };

let niAgentToken = 0;     // bumped by every reset so a late agent result never lands in a cleared form
let niAgentRunning = false;
let niTranscriptPending = false; // words recorded since the agent last filled the form
let niToastTimer = null;
function showNiToast(msg) {
  let el = document.getElementById("ni-toast");
  if (!el) {
    el = document.createElement("div");
    el.id = "ni-toast"; el.className = "ni-toast"; el.setAttribute("role", "status");
    document.body.appendChild(el);
  }
  el.textContent = msg;
  el.hidden = false;
  clearTimeout(niToastTimer);
  niToastTimer = setTimeout(() => { el.hidden = true; }, 4000);
}
function clearNiAgentMarks(name) {
  const sel = name ? `.ni-field[data-ni-field="${name}"]` : ".ni-field.ni-agent-filled";
  document.querySelectorAll(sel).forEach((el) => el.classList.remove("ni-agent-filled"));
}
function applyNiDraft(draft) {
  const filled = [];
  const mark = (name, ok) => { if (!ok) return; filled.push(name); document.querySelector(`.ni-field[data-ni-field="${name}"]`).classList.add("ni-agent-filled"); };
  clearNiAgentMarks();
  if (draft.title) niEls.title.value = draft.title.slice(0, niEls.title.maxLength);
  if (draft.desc) { niEls.desc.value = draft.desc.slice(0, niEls.desc.maxLength); autoGrow(niEls.desc); updateNiDescCount(); updateNiModelSuggest(); }
  setNiType(draft.type);
  if (draft.category && CATEGORIES.includes(draft.category)) niEls.category.value = draft.category;
  mark("title", !!draft.title); mark("desc", !!draft.desc); mark("type", true); mark("category", !!draft.category);
  return filled.length;
}

// The Record button's four faces.
function setRecordState(state, seconds) {
  const faces = {
    idle: ["mic", "Record item", "Say what needs doing"],
    recording: ["mic", "Stop recording", `Listening · ${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`],
    working: ["progress_activity", "Writing the ticket…", "Agent"],
    done: ["mic", "Record again", "Replaces the details below"],
  };
  const [icon, label, sub] = faces[state];
  niEls.recordIcon.textContent = icon;
  niEls.recordLabel.textContent = label;
  niEls.recordSub.textContent = sub;
  niEls.record.classList.toggle("working", state === "working");
}
let niRecordedOnce = false;
let niTimerId = null;
let niRecordStartedAt = 0;
function stopNiTimer() { if (niTimerId) { clearInterval(niTimerId); niTimerId = null; } }
function onNiRecordState(isListening, info) {
  if (isListening) {
    niRecordStartedAt = Date.now();
    niEls.live.hidden = false;
    niTranscriptPending = true;
    setRecordState("recording", 0);
    stopNiTimer();
    niTimerId = setInterval(() => setRecordState("recording", Math.floor((Date.now() - niRecordStartedAt) / 1000)), 1000);
    return;
  }
  stopNiTimer();
  const halted = !!(info && info.halted);
  if (!halted && !(info && info.text && info.text.trim()) && !niEls.micError.classList.contains("on")) {
    // Never fail silently: a run that ends with nothing heard says so.
    niEls.micError.textContent = "Nothing was heard — check the microphone and try again, or type the details below.";
    niEls.micError.classList.add("on");
  }
  setRecordState(niRecordedOnce ? "done" : "idle");
}
async function runNiAgent(text, { fromRecording } = {}) {
  const transcript = String(text || "").trim();
  if (!transcript || niAgentRunning) return;
  niAgentRunning = true;
  const token = niAgentToken;
  const panel = document.querySelector("#ni-backdrop .modal-panel");
  panel.classList.add("ni-agent-working");
  niEls.agentBtn.disabled = true;
  niEls.submit.disabled = true;
  if (fromRecording) setRecordState("working");
  try {
    const [draft] = await Promise.all([
      Promise.resolve(niAgent.draft(transcript)),
      new Promise((resolve) => setTimeout(resolve, DICTATION_TUNING.agentMs)),
    ]);
    if (token !== niAgentToken) return; // the form was closed or reset meanwhile
    const n = applyNiDraft(draft);
    niTranscriptPending = false;
    if (fromRecording) niRecordedOnce = true;
    showNiToast(`Agent filled in ${n} fields. Check them before creating`);
  } catch (err) {
    if (token === niAgentToken) {
      niEls.micError.textContent = "The agent couldn't write the ticket — fill in the details below instead.";
      niEls.micError.classList.add("on");
    }
  } finally {
    if (token === niAgentToken) {
      panel.classList.remove("ni-agent-working");
      niEls.agentBtn.disabled = false;
      if (!niSubmitting) niEls.submit.disabled = false;
      setRecordState(niRecordedOnce ? "done" : "idle");
    }
    niAgentRunning = false;
  }
}
// "Record again" replaces: a new run starts from an empty transcript. Registered
// before the dictation controller's own click handler so it runs first.
niEls.record.addEventListener("click", () => {
  if (niDictation.isListening && niDictation.isListening()) return;
  niEls.transcript.value = "";
  niEls.transcript.style.height = "";
});
document.getElementById("ni-agent-btn").addEventListener("click", () => {
  const typed = niEls.desc.value.trim();
  if (!typed) { niEls.desc.focus(); return; }
  runNiAgent(typed);
});
// Editing a field takes its "Agent" mark off: it is the person's text now.
niEls.title.addEventListener("input", () => clearNiAgentMarks("title"));
niEls.desc.addEventListener("input", () => clearNiAgentMarks("desc"));
niEls.category.addEventListener("change", () => clearNiAgentMarks("category"));

// OhKUnoGbpUAeJiXiLIvc: shared by openForm() and closeForm() so a blank
// form is guaranteed on every OPEN too, not just after a known close path —
// previously only closeForm() cleared these, which relied on every way of
// dismissing the modal (including submit-success) having actually run
// first; resetting again on open removes that assumption entirely.
function resetFormFields() {
  niAgentToken++;
  stopNiTimer();
  if (niEls.model) niEls.model.value = "auto";
  const niPoTest = document.getElementById("ni-po-test-checkbox");
  if (niPoTest) niPoTest.checked = false;
  niEls.title.value = "";
  niEls.desc.value = "";
  updateNiModelSuggest();
  niEls.desc.style.height = "";
  updateNiDescCount();
  niEls.transcript.value = "";
  niEls.transcript.style.height = "";
  niEls.live.hidden = true;
  niEls.category.value = "Uncategorised";
  clearNiAgentMarks();
  document.querySelector("#ni-backdrop .modal-panel").classList.remove("ni-agent-working");
  niEls.agentBtn.disabled = false;
  if (!niSubmitting) niEls.submit.disabled = false;
  niAgentRunning = false;
  niRecordedOnce = false;
  niTranscriptPending = false;
  setRecordState("idle");
  setNiType("feature");
  niDictation.clearError();
  niPendingAttachments = [];
  renderNiPendingAttachments();
}
// opts (personal agent boards): { chooseProject, epicKey } — a ticket raised
// from an Epic lane picks its project here and has that epic chosen.
const niProjectField = document.getElementById("ni-project-field");
const niProjectSelect = document.getElementById("ni-project-select");
const niEpicField = document.getElementById("ni-epic-field");
const niEpicSelect = document.getElementById("ni-epic-select");
function fillNiEpicOptions(projectId, chosen) {
  const list = [...kanbanEpics.values()]
    .filter((e) => e.key === chosen || (e.status !== "done" && (!e.project || e.project === projectId)))
    .sort((a, b) => String(a.title || "").localeCompare(String(b.title || "")));
  if (chosen && !list.some((e) => e.key === chosen)) list.unshift({ key: chosen, title: chosen });
  niEpicSelect.innerHTML = `<option value="">No epic</option>` + list.map((e) => `<option value="${escapeHTML(e.key)}">${escapeHTML(`${e.key} · ${e.title || e.key}`)}</option>`).join("");
  niEpicSelect.value = chosen || "";
}
niProjectSelect.addEventListener("change", () => {
  activeNewItemProjectId = niProjectSelect.value;
  fillNiEpicOptions(activeNewItemProjectId, niEpicSelect.value);
});
function openForm(projectId, opts = {}) {
  const frozenProject = projects.find((p) => p.id === projectId);
  if (isProjectFinalised(frozenProject)) { showAlert(finalisedMessage(frozenProject), { title: "Project is Finalised" }); return; }
  activeNewItemProjectId = projectId;
  resetFormFields();
  niProjectField.hidden = !opts.chooseProject;
  if (opts.chooseProject) {
    niProjectSelect.innerHTML = getRenderedProjects().filter((p) => !isProjectFinalised(p))
      .map((p) => `<option value="${escapeHTML(p.id)}">${escapeHTML(p.name)}</option>`).join("");
    niProjectSelect.value = projectId;
  }
  const withEpic = opts.epicKey !== undefined || currentGroupBy() === "epic";
  niEpicField.hidden = !withEpic;
  if (withEpic) { ensureKanbanEpics(); fillNiEpicOptions(projectId, isEpicKey(opts.epicKey) ? opts.epicKey : ""); }
  niBackdrop.hidden = false;
  niEls.title.focus();
}
function closeForm() {
  // Hidden flips first — niAttachments' onPendingFile checks it, so a
  // recording still finishing up (MediaRecorder's onstop is async) after
  // Cancel/close gets discarded instead of reappearing in an emptied list.
  niBackdrop.hidden = true;
  activeNewItemProjectId = null;
  niProjectField.hidden = true;
  niEpicField.hidden = true;
  niAttachments.stopRecording();
  // halt(), not stop(): a graceful stop left the session attached, so its
  // last final result could write back into the field just cleared below.
  niDictation.halt();
  resetFormFields();
}

document.getElementById("ni-cancel").addEventListener("click", closeForm);
document.getElementById("ni-close").addEventListener("click", closeForm);
niBackdrop.addEventListener("click", (e) => { if (e.target === niBackdrop) closeForm(); });
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && !niBackdrop.hidden) closeForm();
});

document.querySelectorAll("#ni-backdrop .type-opt").forEach((btn) => {
  btn.addEventListener("click", () => {
    setNiType(btn.dataset.type);
    clearNiAgentMarks("type");
  });
});

let niSubmitting = false;
document.getElementById("ni-submit").addEventListener("click", async () => {
  // A double-click (or Enter then click) used to create two tickets: the
  // first addDoc hadn't returned before the second click ran.
  if (niSubmitting) return;
  // Adding the ticket ends recording and releases the microphone. If the
  // agent hasn't filled in what was just said, it does so now (without the
  // "working" pause) so those words are what gets filed.
  niDictation.halt();
  if (niTranscriptPending && niEls.transcript.value.trim()) {
    applyNiDraft(await Promise.resolve(niAgent.draft(niEls.transcript.value.trim())));
    niTranscriptPending = false;
  }
  niSubmitting = true;
  const niSubmitBtn = document.getElementById("ni-submit");
  niSubmitBtn.disabled = true;
  try {
    await submitNewItem();
  } finally {
    niSubmitting = false;
    niSubmitBtn.disabled = false;
  }
});
async function submitNewItem() {
  const desc = niEls.desc.value.trim();
  const type = getNiType();
  // The person's own (or the agent's) Title and Area; generated only if left blank.
  const category = CATEGORIES.includes(niEls.category.value) && niEls.category.value !== "Uncategorised" ? niEls.category.value : suggestCategory(desc);
  const title = niEls.title.value.trim() || generateTitle(desc);
  if (!desc || !activeNewItemProjectId) {
    if (!desc) { niEls.desc.focus(); }
    return;
  }

  const dup = findLikelyDuplicate(activeNewItemProjectId, desc);
  if (dup) {
    const addAsComment = await showConfirmDialog(
      `This looks a lot like an existing open ticket: "${dup.item.title}". Add this as a comment on that ticket instead of creating a separate one?`,
      { okLabel: "Add as comment", cancelLabel: "Create separate ticket anyway" }
    );
    if (addAsComment) {
      // Anything already picked/recorded goes to the existing ticket
      // instead of being silently dropped — same upload, just targeting
      // dup.item.id rather than a newly-created item's id below.
      const pendingAttachments = niPendingAttachments.slice();
      await addItemComment(dup.item.id, desc);
      closeForm();
      for (const pending of pendingAttachments) {
        try {
          await uploadItemAttachment(dup.item.id, pending.file, pending.type);
        } catch (err) {
          const label = pending.file.name || kindLabel(pending.type);
          await showAlert(`The comment was added, but "${label}" couldn't be uploaded: ${err && err.message ? err.message : err}`);
        }
      }
      return;
    }
    // "Create separate ticket anyway" falls through to the normal add below —
    // the check is a nudge, not a block, since two cards can legitimately
    // share a lot of wording and still be genuinely different work.
  }

  // Captured before closeForm() resets niPendingAttachments back to [].
  const pendingAttachments = niPendingAttachments.slice();
  let newItemId;
  try {
    const epicKey = !niEpicField.hidden && isEpicKey(niEpicSelect.value) ? niEpicSelect.value : null;
    newItemId = await addItem(activeNewItemProjectId, title, desc, type, category, { model: niEls.model && niEls.model.value, epicKey, needsProductOwnerTest: document.getElementById("ni-po-test-checkbox")?.checked === true });
  } catch (err) {
    await showAlert(describeSaveError(err, [{ label: "Description", value: desc, max: 10000 }]));
    return;
  }
  closeForm();

  // The item now exists for real — upload whatever was picked/recorded
  // while the modal was still open, via the same uploadItemAttachment()
  // the Edit and quick-comment modals already use. The item itself is
  // already created and saved at this point regardless of what happens
  // here: a failed upload is reported, not rolled back — see
  // uploadItemAttachment/describeAttachmentUploadError for the mapped
  // Storage error text each failure below carries.
  if (pendingAttachments.length) {
    const failures = [];
    for (const pending of pendingAttachments) {
      try {
        await uploadItemAttachment(newItemId, pending.file, pending.type);
      } catch (err) {
        const label = pending.file.name || kindLabel(pending.type);
        failures.push(`${label}: ${err && err.message ? err.message : err}`);
      }
    }
    if (failures.length) {
      await showAlert(
        `The ticket was created, but ${failures.length === 1 ? "this attachment" : "these attachments"} couldn't be uploaded:\n\n${failures.join("\n")}\n\nOpen the ticket's own Edit → Attachments to retry.`
      );
    }
  }
}

// ── Feed in requirements (z1Q6fxo0yTjamxVMWQK5) ──────────────────────────
// A project's ⋮ menu action to bulk-create several Backlog items from one
// pasted block of text, previewing how they'd cluster into suggested build
// batches (build-batches.js's clusterBacklogItems — grouped by `category`,
// the board's existing proxy for "shared area/files", same signal a
// grooming pass already corrects) before anything is actually created, so
// a person can see what would ship together as one bunch and decide from
// there. Reuses the same generateTitle()/suggestCategory() pipeline as the
// single-item New Item form just above, just run once per pasted paragraph
// instead of once per submit.
const feedBackdrop = document.getElementById("feed-backdrop");
const feedTextInput = document.getElementById("feed-text-input");
const feedPreview = document.getElementById("feed-preview");
const feedSubmitBtn = document.getElementById("feed-submit");
let activeFeedProjectId = null;
let feedPreviewItems = null; // [{title, desc, type, category}] once previewed; null until "Preview batches"

function openFeedModal(projectId) {
  activeFeedProjectId = projectId;
  feedBackdrop.hidden = false;
  feedTextInput.value = "";
  feedPreview.hidden = true;
  feedPreviewItems = null;
  feedSubmitBtn.disabled = true;
  feedTextInput.focus();
}
function closeFeedModal() {
  feedBackdrop.hidden = true;
  activeFeedProjectId = null;
  feedPreviewItems = null;
}
document.getElementById("feed-cancel").addEventListener("click", closeFeedModal);
document.getElementById("feed-close").addEventListener("click", closeFeedModal);
feedBackdrop.addEventListener("click", (e) => { if (e.target === feedBackdrop) closeFeedModal(); });
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && !feedBackdrop.hidden) closeFeedModal();
});

function feedBatchHTML(batch) {
  const effortLabel = ["small", "medium", "large"]
    .filter((e) => batch.effortCounts[e])
    .map((e) => `${batch.effortCounts[e]} ${e}`)
    .join(", ");
  const priorityLabel = ["high", "medium", "low"]
    .filter((p) => batch.priorityCounts[p])
    .map((p) => `${batch.priorityCounts[p]} ${p}`)
    .join(", ");
  const summaryParts = [effortLabel, priorityLabel ? `${priorityLabel} priority` : ""].filter(Boolean).map(escapeHTML);
  const summaryHTML = summaryParts.length ? ` &middot; ${summaryParts.join(" &middot; ")}` : "";
  return `
    <div class="feed-batch">
      <div class="feed-batch-head">
        <span class="feed-batch-category">${escapeHTML(batch.category)}</span>
        <span class="feed-batch-count">${batch.count} item${batch.count === 1 ? "" : "s"}${summaryHTML}</span>
      </div>
      ${batch.items.map((i) => `
        <div class="feed-batch-item">
          <span class="feed-batch-item-priority feed-priority-${escapeHTML(i.priority)}">${escapeHTML(i.priority)}</span>
          <span class="feed-batch-item-effort feed-effort-${escapeHTML(i.effort)}">${escapeHTML(i.effort)}</span>
          <span class="feed-batch-item-title">${escapeHTML(i.title)}</span>
        </div>`).join("")}
    </div>`;
}

document.getElementById("feed-preview-btn").addEventListener("click", () => {
  const requirements = splitRequirementsText(feedTextInput.value);
  if (!requirements.length) {
    feedPreview.hidden = true;
    feedPreviewItems = null;
    feedSubmitBtn.disabled = true;
    showAlert("Paste at least one requirement first.");
    return;
  }
  // effort/priority computed here (not left to clusterBacklogItems' own
  // internal copies) so feed-submit below has real values to persist onto
  // the created cards instead of the preview's estimate being thrown away
  // the moment the modal closes (cwehxSMZv8noJQv5kB22).
  feedPreviewItems = requirements.map((desc) => {
    const draft = { title: generateTitle(desc), desc, type: "feature", category: suggestCategory(desc) };
    return { ...draft, effort: estimateEffort(draft), priority: estimatePriority(draft) };
  });
  const { batches } = clusterBacklogItems(feedPreviewItems);
  document.getElementById("feed-preview-count").textContent =
    `${feedPreviewItems.length} requirement${feedPreviewItems.length === 1 ? "" : "s"} into ${batches.length} batch${batches.length === 1 ? "" : "es"} — category and title are a best guess, correct either after creating`;
  document.getElementById("feed-batches-list").innerHTML = batches.map(feedBatchHTML).join("");
  feedPreview.hidden = false;
  feedSubmitBtn.disabled = false;
});

document.getElementById("feed-submit").addEventListener("click", async () => {
  if (!feedPreviewItems || !feedPreviewItems.length || !activeFeedProjectId) return;
  feedSubmitBtn.disabled = true;
  const projectId = activeFeedProjectId;
  const toCreate = feedPreviewItems.slice();
  try {
    for (const item of toCreate) {
      await addItem(projectId, item.title, item.desc, item.type, item.category, { effort: item.effort, priority: item.priority });
    }
  } catch (err) {
    await showAlert(`Some items may not have been created: ${err && err.message ? err.message : err}`);
    feedSubmitBtn.disabled = false;
    return;
  }
  closeFeedModal();
});

// ── New Project modal ───────────────────────────────────────────────────
// Defining an interface with another project used to be an option in this
// same modal (a checkbox that expanded a whole extra sub-form) — removed
// as an unnecessary step here: a project's interfaces are just as easily
// added later, one at a time, from its own Docs page, and Claude can wire
// one up on its own once both projects actually exist. This modal now only
// ever creates a plain project.
const npBackdrop = document.getElementById("np-backdrop");
const npProgramSelect = document.getElementById("np-program-select");
const npRepoFolderInput = document.getElementById("np-repo-folder-input");
const npRepoFolderNone = document.getElementById("np-repo-folder-none");

// The "no single folder" escape disables the text field rather than just
// ignoring it, so it's visually obvious which value will actually be saved.
npRepoFolderNone.addEventListener("change", () => {
  npRepoFolderInput.disabled = npRepoFolderNone.checked;
  if (npRepoFolderNone.checked) npRepoFolderInput.value = "";
});

// Shared by the New Project modal and the Docs page: handles the trailing
// "+ New program…" option by prompting for a name, creating it, then
// re-populating the select with the new program selected — or reverting to
// "No program" if the prompt is cancelled/left blank.
function wireProgramSelect(selectEl) {
  selectEl.addEventListener("change", async () => {
    if (selectEl.value !== "__new__") return;
    const name = ((await showPromptDialog("New program/product name:")) || "").trim();
    if (!name) { populateProgramSelect(selectEl, ""); return; }
    const newId = await createProgram(name);
    populateProgramSelect(selectEl, newId || "");
  });
}
wireProgramSelect(npProgramSelect);

// The trailing "+ New project…" option (fJ4kR2vTsWmXoP81nQeH) opens this
// same New Project modal instead of a separate ad hoc flow, so creating an
// interface with a project that doesn't exist yet no longer means
// cancelling out, using the top nav's own "+ New project", and starting
// the interface over. wireProjectSelectCreate below opens the modal with a
// callback that re-populates and re-selects this select once the project
// is actually created; a cancelled modal just leaves the select on
// whatever it reverts to (see wireProjectSelectCreate).
function populateProjectSelect(selectEl, excludeId, { offerCreate = false } = {}) {
  const opts = projects.filter((p) => p.id !== excludeId);
  selectEl.innerHTML =
    (opts.length ? opts.map((p) => `<option value="${escapeHTML(p.id)}">${escapeHTML(p.name)}</option>`).join("")
      : offerCreate ? "" : '<option value="">No other projects yet</option>') +
    (offerCreate ? '<option value="__new_project__">+ New project…</option>' : "");
}

// Shared by any project select that offers the trailing "+ New project…"
// option above: opens the real New Project modal, then re-populates and
// selects the newly created project once it exists. Reverts to the first
// real option (or blank) immediately, so the select never visibly sits on
// "+ New project…" while that modal is open.
function wireProjectSelectCreate(selectEl, excludeIdFn) {
  selectEl.addEventListener("change", () => {
    if (selectEl.value !== "__new_project__") return;
    const fallback = [...selectEl.options].find((o) => o.value && o.value !== "__new_project__");
    selectEl.value = fallback ? fallback.value : "";
    openProjectModal((newId) => {
      populateProjectSelect(selectEl, excludeIdFn(), { offerCreate: true });
      selectEl.value = newId;
    });
  });
}

const updateNpNameCount = wireCharCount(document.getElementById("np-name-input"), document.getElementById("np-name-count"));

// onCreated, when given, is called with the new project's id right after
// it's created — see wireProjectSelectCreate above. Not called if the
// modal is cancelled.
let npOnCreated = null;
function openProjectModal(onCreated) {
  npOnCreated = onCreated || null;
  npBackdrop.hidden = false;
  document.getElementById("np-name-input").value = "";
  updateNpNameCount();
  populateProgramSelect(npProgramSelect, "");
  document.getElementById("np-type-select").innerHTML = typeOptionsHTML("", { withEmpty: true });
  npRepoFolderInput.value = "";
  npRepoFolderInput.disabled = false;
  npRepoFolderNone.checked = false;
  document.getElementById("np-name-input").focus();
}
function closeProjectModal() { npBackdrop.hidden = true; npOnCreated = null; }

document.getElementById("new-project-btn").addEventListener("click", () => openProjectModal());
document.getElementById("np-cancel").addEventListener("click", closeProjectModal);
document.getElementById("np-close").addEventListener("click", closeProjectModal);
npBackdrop.addEventListener("click", (e) => { if (e.target === npBackdrop) closeProjectModal(); });
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && !npBackdrop.hidden) closeProjectModal();
});
document.getElementById("np-submit").addEventListener("click", async () => {
  const nameEl = document.getElementById("np-name-input");
  const name = nameEl.value.trim();
  if (!name) { nameEl.focus(); return; }
  const npTypeEl = document.getElementById("np-type-select");
  if (!ENTITY_TYPES.includes(npTypeEl.value)) {
    await showAlert("Choose a type: Platform or Internal operations.", { title: "Choose a type" });
    npTypeEl.focus();
    return;
  }

  // Required by default (see root CLAUDE.md → "Linking a new project to
  // GitHub") — nothing else ever sets repoFolder for a brand-new project,
  // and an unset one is exactly what let PR #185 write seven tickets'
  // files to the repo root instead of dsp-integration/.
  const wantsNoFolder = npRepoFolderNone.checked;
  const folder = npRepoFolderInput.value.trim().replace(/\/+$/, "");
  let repoFolderInfo;
  if (wantsNoFolder) {
    repoFolderInfo = { none: true };
  } else if (!folder) {
    await showAlert('Repo folder is required — enter the project\'s folder in rob_ph_demos, or tick "This project has no single folder" if that genuinely applies.');
    npRepoFolderInput.focus();
    return;
  } else if (!isValidRepoFolder(folder)) {
    await showAlert("Repo folder must be repo-root-relative, with no leading/trailing slash and no \"..\" (e.g. \"dsp-integration\").");
    npRepoFolderInput.focus();
    return;
  } else {
    const clash = projectWithRepoFolder(folder);
    if (clash) {
      await showAlert(`"${folder}" is already linked to project "${clash.name}" — two projects can't share one repo folder.`);
      npRepoFolderInput.focus();
      return;
    }
    repoFolderInfo = { folder };
  }

  const onCreated = npOnCreated;
  const programId = npProgramSelect.value !== "__new__" ? npProgramSelect.value : "";
  let newId;
  try {
    newId = await addProject(name, programId, repoFolderInfo, npTypeEl.value);
  } catch (err) {
    await showAlert(describeSaveError(err, [{ label: "Name", value: name, max: 80 }, { label: "Repo folder", value: folder, max: 80 }]));
    return;
  }
  closeProjectModal();
  if (onCreated) onCreated(newId);
});

// ── Archive page ────────────────────────────────────────────────────────
const archivePage = document.getElementById("archive-page");
const archiveFilterType = document.getElementById("archive-filter-type");
const archiveFilterCategory = document.getElementById("archive-filter-category");
archiveFilterCategory.innerHTML =
  '<option value="">All areas</option>' +
  CATEGORIES.map((c) => `<option value="${escapeHTML(c)}">${escapeHTML(c)}</option>`).join("");

function projectName(pid) {
  const p = projects.find((p) => p.id === pid);
  if (p) return p.name;
  return pid === GENERAL_PROJECT_ID ? "General" : pid;
}

function openArchivePage(pid) {
  closeAllSubPages();
  
  ensureArchivedItems();
  archiveProjectId = pid;
  archiveFilters = { type: "", category: "", search: "" };
  archiveFilterType.value = "";
  archiveFilterCategory.value = "";
  document.getElementById("projects-root").hidden = true;
  document.getElementById("board-page-header").hidden = true;
  archivePage.hidden = false;
  renderArchivePage();
}

function closeArchivePage() {
  archiveProjectId = null;
  archivePage.hidden = true;
  document.getElementById("projects-root").hidden = false;
  document.getElementById("board-page-header").hidden = false;
}

const archiveDateOf = (item) => (item.archivedAt && item.archivedAt.toDate ? item.archivedAt.toDate() : null);
let archiveList = null;
function getArchiveList() {
  if (!archiveList) {
    archiveList = createDocsList(document.getElementById("archive-grid"), {
      id: "archived-tickets", searchLabel: "Search title or description", emptyText: "No archived tickets match these filters.",
      columns: [
        { key: "type", header: "Type", width: 110, text: (i) => i.type || "", html: (i) => `<span class="badge badge-${escapeHTML(i.type)}">${i.type === "bug" ? "Bug" : "Feature"}</span>` },
        { key: "category", header: "Area", width: 170, text: (i) => i.category || "Uncategorised", html: (i) => `<span class="card-cat">${escapeHTML(i.category || "Uncategorised")}</span>` },
        { key: "title", header: "Ticket", flex: 1, minWidth: 260, text: (i) => `${i.title || ""} ${i.desc || ""}`,
          html: (i) => `<p class="archive-row-title">${escapeHTML(i.title)}</p><p class="archive-row-desc">${escapeHTML(i.desc)}</p>` },
        { key: "version", header: "Version", width: 110, text: (i) => (i.testVersion ? `v${i.testVersion}` : ""), html: (i) => (i.testVersion ? `v${escapeHTML(i.testVersion)}` : "—") },
        { key: "date", header: "Date", width: 130, text: (i) => { const d = archiveDateOf(i); return d ? d.toISOString() : ""; }, html: (i) => { const d = archiveDateOf(i); return d ? escapeHTML(d.toLocaleDateString()) : "—"; } },
        { key: "action", header: "", width: 110, sortable: false, text: () => "", html: (i) => `<button type="button" class="restore-btn" data-id="${escapeHTML(i.id)}">Restore</button>` },
      ],
    });
    document.getElementById("archive-grid").addEventListener("click", (e) => {
      const btn = e.target.closest(".restore-btn");
      if (btn) restoreItem(btn.dataset.id);
    });
  }
  return archiveList;
}

function renderArchivePage() {
  if (!archiveProjectId) return;
  document.getElementById("archive-page-project-name").textContent = projectName(archiveProjectId);

  let rows = allItems.filter(
    (i) => (i.projectId || GENERAL_PROJECT_ID) === archiveProjectId && i.status === "archived"
  );
  if (archiveFilters.type) rows = rows.filter((i) => i.type === archiveFilters.type);
  if (archiveFilters.category) rows = rows.filter((i) => i.category === archiveFilters.category);
  rows.sort((a, b) => (b.archivedAt && b.archivedAt.toMillis ? b.archivedAt.toMillis() : 0) - (a.archivedAt && a.archivedAt.toMillis ? a.archivedAt.toMillis() : 0));

  document.getElementById("archive-page-count").textContent =
    `${rows.length} ticket${rows.length === 1 ? "" : "s"}`;
  getArchiveList().setRows(rows);
}

archiveFilterType.addEventListener("change", () => {
  archiveFilters.type = archiveFilterType.value;
  renderArchivePage();
});
archiveFilterCategory.addEventListener("change", () => {
  archiveFilters.category = archiveFilterCategory.value;
  renderArchivePage();
});

// ── Testing loops page (project ⋮ menu; hm84opFjizq3vekk0fC1) ───────────
// Read-only, under the last 7 days' send-backs and rework hours by cause
// (9ClIN7yjQo8UPfizcstf): tickets with 2 or more counted send-backs in the last 30 days,
// their round, reasons and time from first build to approval. Same table
// component and page shell as Archived tickets. Includes archived tickets,
// so it loads them (ensureArchivedItems) like the archive page does.
//
// Its "retested" view (0I93kb0fqXL4Qr4qyzwv) is the list the Dashboard's
// Flow & blockers panel opens: every ticket not archived that went back
// through retesting at least once, with how many times (retestedRows, the
// same rows the tile counts), across every project. It is routed
// ("#testing-loops?view=retested", optionally "#testing-loops/<projectId>?…")
// so the dashboard can link to it and a reload keeps it; the project menu
// still opens the 30-day loops view for one project, unrouted as before.
const TESTING_LOOPS_ALL = "*all*";
const TESTING_LOOPS_VIEWS = {
  loops: {
    heading: "Testing loops", countHeader: "Send-backs",
    info: "Tickets sent back from testing twice or more in the last 30 days. A person's Failed testing, the train's tests and a review kick-back count together; taking a ticket off a release, a red main and a flaky test do not count.",
    empty: `No ticket was sent back twice or more in the last ${REPORT_DAYS} days.`,
  },
  retested: {
    heading: "Retested tickets", countHeader: "Times retested",
    info: "Tickets that went back through retesting: every ticket not archived that was sent back from testing at least once, most retested first. A person's Failed testing, the train's tests and a review kick-back count; taking a ticket off a release, a red main and a flaky test do not. The Dashboard's Flow & blockers counts the same tickets.",
    empty: "No ticket has been sent back from testing.",
  },
};
let testingLoopsList = null;
let testingLoopsListView = null;
const STATUS_LABELS = { backlog: "Backlog", "ready-for-testing": "Ready for Testing", "ready-to-publish": "Approved for Deployment", "published-live": "Merged to Main (Live)", archived: "Archived" };
function openTestingLoopsPage(pid, view = "loops") {
  closeAllSubPages();
  ensureArchivedItems();
  testingLoopsProjectId = pid || TESTING_LOOPS_ALL;
  testingLoopsView = TESTING_LOOPS_VIEWS[view] ? view : "loops";
  document.getElementById("projects-root").hidden = true;
  document.getElementById("board-page-header").hidden = true;
  document.getElementById("testing-loops-page").hidden = false;
  renderTestingLoopsPage();
}
// "#testing-loops[/<projectId>][?view=retested]": the routed way in (the
// Dashboard's link). openTestingLoopsPage closes every sub-page first, which
// clears the hash; put it back once it has run.
function testingLoopsRoute(hash) {
  const m = /^#testing-loops(?:\/([^?]*))?(?:\?(.*))?$/.exec(hash || "");
  if (!m) return null;
  const view = new URLSearchParams(m[2] || "").get("view");
  return { pid: m[1] ? decodeURIComponent(m[1]) : TESTING_LOOPS_ALL, view: TESTING_LOOPS_VIEWS[view] ? view : "loops" };
}
function openTestingLoopsRouteFromHash(hash) {
  const r = testingLoopsRoute(hash);
  if (!r) return;
  if (!sectionAllowed("agent-board")) { showAccessDenied("agent-board"); return; }
  const page = document.getElementById("testing-loops-page");
  if (page.hidden || testingLoopsProjectId !== r.pid || testingLoopsView !== r.view) openTestingLoopsPage(r.pid, r.view);
  setRouteHash(hash, { replace: true });
  updateTopbarTitle();
}
function closeTestingLoopsPage() {
  const page = document.getElementById("testing-loops-page");
  if (!page || page.hidden) { testingLoopsProjectId = null; return; }
  testingLoopsProjectId = null;
  page.hidden = true;
  document.getElementById("projects-root").hidden = false;
  document.getElementById("board-page-header").hidden = false;
}
function getTestingLoopsList() {
  // One list per view: the column header and empty text differ, so switching
  // view builds the list again in the same container.
  if (testingLoopsList && testingLoopsListView === testingLoopsView) return testingLoopsList;
  const v = TESTING_LOOPS_VIEWS[testingLoopsView];
  const allProjects = () => testingLoopsProjectId === TESTING_LOOPS_ALL;
  const pad = (n) => String(n == null ? -1 : n).padStart(14, "0");
  testingLoopsListView = testingLoopsView;
  testingLoopsList = createDocsList(document.getElementById("testing-loops-grid"), {
    id: "testing-loops", searchLabel: "Search title or reasons", emptyText: v.empty,
    columns: [
      { key: "title", header: "Ticket", flex: 1, minWidth: 220, text: (r) => `${r.title} ${allProjects() ? projectName(r.projectId || GENERAL_PROJECT_ID) : ""}`,
        html: (r) => `<a class="archive-row-title" href="#item-${escapeHTML(r.id)}">${escapeHTML(r.title || r.id)}</a><p class="archive-row-desc">${allProjects() ? `${escapeHTML(projectName(r.projectId || GENERAL_PROJECT_ID))} · ` : ""}${escapeHTML(STATUS_LABELS[r.status] || r.status)}</p>` },
      { key: "round", header: "Round", width: 100, text: (r) => pad(r.round),
        html: (r) => `<span class="round-chip round-chip-static${r.round >= LOOP_ROUND ? " round-chip-warn" : ""}"><span class="material-symbols-outlined" aria-hidden="true">replay</span>Round ${r.round}</span>` },
      { key: "recent", header: v.countHeader, width: 130, text: (r) => pad(r.recent), html: (r) => `${r.recent}${r.counted > r.recent ? ` <span class="archive-row-desc">(${r.counted} ever)</span>` : ""}` },
      { key: "reasons", header: "Reasons", flex: 1, minWidth: 260, text: (r) => r.reasons.join(" "),
        html: (r) => `<ol class="loop-reasons">${r.reasons.map((x) => `<li>${escapeHTML(x)}</li>`).join("")}</ol>` },
      { key: "toApproval", header: "First build → approval", width: 170, text: (r) => pad(r.buildToApprovalMs),
        html: (r) => (r.buildToApprovalMs != null ? escapeHTML(formatDuration(r.buildToApprovalMs)) : '<span class="archive-row-desc">Not approved yet</span>') },
      { key: "last", header: "Last sent back", width: 140, text: (r) => (r.lastAt ? r.lastAt.toISOString() : ""), html: (r) => (r.lastAt ? escapeHTML(r.lastAt.toLocaleDateString()) : "—") },
    ],
  });
  return testingLoopsList;
}
function renderTestingLoopsPage() {
  if (!testingLoopsProjectId) return;
  const v = TESTING_LOOPS_VIEWS[testingLoopsView];
  const all = testingLoopsProjectId === TESTING_LOOPS_ALL;
  document.getElementById("testing-loops-heading").textContent = v.heading;
  const info = document.getElementById("testing-loops-info");
  if (info) info.title = v.info;
  document.getElementById("testing-loops-project-name").textContent = all ? "All projects" : projectName(testingLoopsProjectId);
  const scoped = all ? allItems : allItems.filter((i) => (i.projectId || GENERAL_PROJECT_ID) === testingLoopsProjectId);
  const rows = testingLoopsView === "retested" ? retestedRows(scoped) : testingLoopRows(scoped);
  document.getElementById("testing-loops-count").textContent = `${rows.length} ticket${rows.length === 1 ? "" : "s"}`;
  document.getElementById("testing-loops-week").innerHTML = weeklyReworkHTML(scoped);
  getTestingLoopsList().setRows(rows);
}

// ── Flow page (project ⋮ menu; ZLGjnoYj8TVAQkIzn6Qz) ─────────────────────
// Read-only: Ready for Dev to Ready for Testing against the 1 hour target, the time in
// each stage, the tickets that missed it, rework by cause and the weeks before. The
// figures are flow-metrics.js's, the same get_flow_metrics returns over MCP. Routed:
// "#flow" for every project, "#flow/<projectId>" for one.
let flowMissedList = null;
let flowReady = false; // the shipped tickets are in
const FLOW_ROUTE = /^#flow(?:\/([^?/]+))?$/;
function openFlowPage(pid) {
  closeAllSubPages();
  flowProjectId = pid || TESTING_LOOPS_ALL;
  if (!flowReady) ensureArchivedItems().then(() => { flowReady = true; renderFlowPage(); });
  document.getElementById("projects-root").hidden = true;
  document.getElementById("board-page-header").hidden = true;
  document.getElementById("flow-page").hidden = false;
  setRouteHash(flowProjectId === TESTING_LOOPS_ALL ? "#flow" : `#flow/${encodeURIComponent(flowProjectId)}`, { replace: true });
  updateTopbarTitle();
  renderFlowPage();
}
function openFlowRouteFromHash(hash) {
  if (!sectionAllowed("agent-board")) { showAccessDenied("agent-board"); return; }
  const m = FLOW_ROUTE.exec(hash);
  const pid = m[1] ? decodeURIComponent(m[1]) : TESTING_LOOPS_ALL;
  if (document.getElementById("flow-page").hidden || flowProjectId !== pid) openFlowPage(pid);
}
function closeFlowPage() {
  const page = document.getElementById("flow-page");
  flowProjectId = null;
  if (!page || page.hidden) return;
  page.hidden = true;
  document.getElementById("projects-root").hidden = false;
  document.getElementById("board-page-header").hidden = false;
}
document.getElementById("flow-project").addEventListener("change", (e) => openFlowPage(e.target.value));
function getFlowMissedList() {
  const pad = (n) => String(n == null ? -1 : n).padStart(14, "0");
  flowMissedList = flowMissedList || createDocsList(document.getElementById("flow-missed-grid"), {
    id: "flow-missed", searchLabel: "Search title or cause", emptyText: "Every ticket built in the last 7 days made it within 1 hour.",
    columns: [
      { key: "title", header: "Ticket", flex: 1, minWidth: 220, text: (r) => `${r.title} ${projectName(r.projectId || GENERAL_PROJECT_ID)}`,
        html: (r) => `<a class="archive-row-title" href="#item-${escapeHTML(r.id)}">${escapeHTML(r.title || r.id)}</a><p class="archive-row-desc">${flowProjectId === TESTING_LOOPS_ALL ? `${escapeHTML(projectName(r.projectId || GENERAL_PROJECT_ID))} · ` : ""}${r.complex ? "Complex" : "Standard"}${r.slices ? ` · ${r.slices} slices` : ""}${r.estimated ? " · estimated" : ""}</p>` },
      { key: "minutes", header: "Ready for Dev → Testing", width: 190, text: (r) => pad(r.minutes), html: (r) => escapeHTML(formatMinutes(r.minutes)) },
      { key: "why", header: "Took longest", flex: 1, minWidth: 220, text: (r) => r.why, html: (r) => `${escapeHTML(r.why)}${r.whyMinutes ? ` <span class="archive-row-desc">${escapeHTML(formatMinutes(r.whyMinutes))}</span>` : ""}` },
      { key: "built", header: "Ready for Testing", width: 170, text: (r) => pad(r.builtAt), html: (r) => escapeHTML(sydneyTime(r.builtAt)) },
    ],
  });
  return flowMissedList;
}
function renderFlowPage() {
  if (!flowProjectId) return;
  const all = flowProjectId === TESTING_LOOPS_ALL;
  const select = document.getElementById("flow-project");
  const options = [[TESTING_LOOPS_ALL, "All projects"], ...getRenderedProjects().map((p) => [p.id, p.name || p.id])];
  if (!options.some(([id]) => id === flowProjectId)) options.push([flowProjectId, projectName(flowProjectId)]);
  // Not while it is open: rebuilding the options would close it.
  if (document.activeElement !== select || select.options.length !== options.length) select.innerHTML = options.map(([id, name]) => `<option value="${escapeHTML(id)}">${escapeHTML(name)}</option>`).join("");
  select.value = flowProjectId;
  document.getElementById("flow-missed-grid").hidden = !flowReady;
  if (!flowReady) {
    document.getElementById("flow-body").innerHTML = '<p class="flow-empty" role="status">Loading…</p>';
    for (const id of ["flow-missed-title", "flow-tail"]) document.getElementById(id).innerHTML = "";
    return;
  }
  const scoped = all ? allItems : allItems.filter((i) => (i.projectId || GENERAL_PROJECT_ID) === flowProjectId);
  const report = flowReport(scoped);
  document.getElementById("flow-body").innerHTML = flowTilesHTML(report)
    + flowSectionTitle("Ready for Dev to Ready for Testing", "groups") + flowGroupsHTML(report)
    + flowSectionTitle("Time in each stage", "stages") + flowStagesHTML(report);
  document.getElementById("flow-missed-title").innerHTML = flowSectionTitle("Over 1 hour", "missed");
  getFlowMissedList().setRows(report.missed);
  document.getElementById("flow-tail").innerHTML = flowSectionTitle("Rework by cause", "causes") + weeklyReworkHTML(scoped)
    + flowSectionTitle("Week by week", "trend") + flowTrendHTML(report);
}

// ── Builds by model page (project ⋮ menu; Flow 8/9, CCPnRjXOH4YMsfy3C49r) ──
// Read-only: the last 30 days of this project's tickets grouped by the model
// that built them (builtByModel), with how many testing rounds and rebuilds
// they took, so the automatic model choice can be judged. Same table
// component and page shell as Testing loops.
let buildsByModelList = null;
const BUILDS_BY_MODEL_DAYS = 30;
function openBuildsByModelPage(pid) {
  closeAllSubPages();
  ensureArchivedItems();
  buildsByModelProjectId = pid;
  document.getElementById("projects-root").hidden = true;
  document.getElementById("board-page-header").hidden = true;
  document.getElementById("builds-by-model-page").hidden = false;
  renderBuildsByModelPage();
}
function closeBuildsByModelPage() {
  const page = document.getElementById("builds-by-model-page");
  if (!page || page.hidden) { buildsByModelProjectId = null; return; }
  buildsByModelProjectId = null;
  page.hidden = true;
  document.getElementById("projects-root").hidden = false;
  document.getElementById("board-page-header").hidden = false;
}
function getBuildsByModelList() {
  if (!buildsByModelList) {
    const pad = (n) => String(n == null ? -1 : Math.round(n * 10)).padStart(14, "0");
    buildsByModelList = createDocsList(document.getElementById("builds-by-model-grid"), {
      id: "builds-by-model", searchLabel: "Search model", emptyText: `No ticket here recorded the model that built it in the last ${BUILDS_BY_MODEL_DAYS} days.`,
      columns: [
        { key: "model", header: "Built on", flex: 1, minWidth: 200, text: (r) => r.model, html: (r) => `<code>${escapeHTML(r.model)}</code>` },
        { key: "tickets", header: "Tickets", width: 110, text: (r) => pad(r.tickets), html: (r) => `${r.tickets}${r.advanced ? ` <span class="archive-row-desc">(${r.advanced} Advanced)</span>` : ""}` },
        { key: "rounds", header: "Testing rounds", width: 150, text: (r) => pad(r.rounds), html: (r) => String(r.rounds) },
        { key: "perTicket", header: "Rounds per ticket", width: 160, text: (r) => pad(r.roundsPerTicket), html: (r) => String(r.roundsPerTicket) },
        { key: "rebuilds", header: "Rebuilds", width: 120, text: (r) => pad(r.rebuilds), html: (r) => String(r.rebuilds) },
      ],
    });
  }
  return buildsByModelList;
}
function renderBuildsByModelPage() {
  if (!buildsByModelProjectId) return;
  document.getElementById("builds-by-model-project-name").textContent = projectName(buildsByModelProjectId);
  const rows = buildsByModel(allItems.filter((i) => (i.projectId || GENERAL_PROJECT_ID) === buildsByModelProjectId), Date.now(), BUILDS_BY_MODEL_DAYS);
  document.getElementById("builds-by-model-count").textContent = `${rows.length} model${rows.length === 1 ? "" : "s"}`;
  getBuildsByModelList().setRows(rows.map((r) => ({ ...r, id: r.model })));
}

// ── Past projects page (top-level — whole projects, not one ticket) ──────
// Projects off the board, by how they got there (go-live-core.js): Released and
// Completed ones reopen through the server, an Archived (dropped) one is restored.
const archivedProjectsPage = document.getElementById("archived-projects-page");

function openArchivedProjectsPage() {
  closeAllSubPages();
  
  ensureArchivedItems();
  document.getElementById("projects-root").hidden = true;
  document.getElementById("board-page-header").hidden = true;
  archivedProjectsPage.hidden = false;
  renderArchivedProjectsPage();
}
function closeArchivedProjectsPage() {
  archivedProjectsPage.hidden = true;
  document.getElementById("projects-root").hidden = false;
  document.getElementById("board-page-header").hidden = false;
}

const PAST_PROJECTS = [
  { state: "released", grid: "released-projects-grid", when: "Released", word: "released" },
  { state: "completed", grid: "completed-projects-grid", when: "Completed", word: "completed" },
  { state: "archived", grid: "archived-projects-grid", when: "Archived", word: "archived" },
];
const pastProjectLists = {};
const pastProjectDate = (p) => (p.archivedAt && p.archivedAt.toDate ? p.archivedAt.toDate() : null);
function getPastProjectsList({ state, grid, when, word }) {
  if (!pastProjectLists[state]) {
    const reopen = state !== "archived";
    pastProjectLists[state] = createDocsList(document.getElementById(grid), {
      id: `${word}-projects`, searchLabel: `Search ${word} projects`, emptyText: `No ${word} projects.`,
      columns: [
        { key: "name", header: "Project", flex: 1, minWidth: 220, text: (p) => p.name || "", html: (p) => escapeHTML(p.name) },
        ...(state === "released" ? [{ key: "release", header: "Release", width: 190, text: (p) => p.completion.releaseLabel || "", html: (p) => `<span class="badge badge-status-published">${escapeHTML(projectStateLabel(p))}</span>` }] : []),
        { key: "active", header: "Active items", width: 150, text: (p) => String(activeItemCountForProject(p.id)).padStart(6, "0"),
          html: (p) => { const n = activeItemCountForProject(p.id); return `${n} active item${n === 1 ? "" : "s"}`; } },
        { key: "closed", header: when, width: 140, text: (p) => (pastProjectDate(p) ? pastProjectDate(p).toISOString() : ""),
          html: (p) => (pastProjectDate(p) ? escapeHTML(pastProjectDate(p).toLocaleDateString()) : "—") },
        { key: "action", header: "", width: 110, sortable: false, text: () => "", html: (p) => (reopen
          ? `<button type="button" class="restore-btn reopen-project-btn" data-admin-only data-project-id="${escapeHTML(p.id)}">Reopen</button>`
          : `<button type="button" class="restore-btn restore-project-btn" data-project-id="${escapeHTML(p.id)}">Restore</button>`) },
      ],
    });
    document.getElementById(grid).addEventListener("click", (e) => {
      const btn = e.target.closest(".restore-project-btn, .reopen-project-btn");
      if (btn) (reopen ? reopenProject : restoreProject)(btn.dataset.projectId);
    });
  }
  return pastProjectLists[state];
}

function renderArchivedProjectsPage() {
  const rows = projects.filter((p) => p.archived);
  document.getElementById("archived-projects-count").textContent =
    `${rows.length} project${rows.length === 1 ? "" : "s"}`;
  for (const x of PAST_PROJECTS) getPastProjectsList(x).setRows(rows.filter((p) => projectState(p) === x.state));
}

// Reached from the Settings page now, not the nav drawer — see the
// "Archived projects" docs-block in faq-settings-page.
document.getElementById("fa-open-archived-projects-btn").addEventListener("click", () => { closeFaqSettingsPage(); openArchivedProjectsPage(); });

// ── Docs page (per-project requirements + interfaces with other projects) ─
const docsPage = document.getElementById("docs-page");
const docsReadmeInput = document.getElementById("docs-readme-input");
const docsRequirementsInput = document.getElementById("docs-requirements-input");
const docsRoutinePromptInput = document.getElementById("docs-routine-prompt-input");
const docsFaqAutoFlagInput = document.getElementById("docs-faq-auto-flag");
const docsProgramSelect = document.getElementById("docs-program-select");
const docsDescriptionInput = document.getElementById("docs-description-input");
const docsTypeSelect = document.getElementById("docs-type-select");
docsTypeSelect.addEventListener("change", async () => {
  if (!docsProjectId || !ENTITY_TYPES.includes(docsTypeSelect.value)) return;
  if (!(await requireConceptEditor())) { renderDocsPage(); return; }
  try {
    await setDoc(doc(db, "projects", docsProjectId), { type: docsTypeSelect.value, updatedAt: serverTimestamp() }, { merge: true });
  } catch (err) {
    await showAlert(describeSaveError(err, []));
  }
});
const docsRepoFolderInput = document.getElementById("docs-repo-folder-input");
const docsRepoFolderNone = document.getElementById("docs-repo-folder-none");
docsRepoFolderNone.addEventListener("change", () => {
  docsRepoFolderInput.disabled = docsRepoFolderNone.checked;
  if (docsRepoFolderNone.checked) docsRepoFolderInput.value = "";
});
// Not wireProgramSelect() — unlike the New Project modal (where the choice
// isn't persisted until "Create project"), a program picked here needs to
// be saved onto the existing project doc immediately, including one
// created inline via "+ New program…".
docsProgramSelect.addEventListener("change", async () => {
  if (!docsProjectId) return;
  if (docsProgramSelect.value === "__new__") {
    const name = ((await showPromptDialog("New program/product name:")) || "").trim();
    if (!name) { populateProgramSelect(docsProgramSelect, ""); return; }
    const newId = await createProgram(name);
    populateProgramSelect(docsProgramSelect, newId || "");
    if (newId) await setProjectProgram(docsProjectId, newId);
    return;
  }
  setProjectProgram(docsProjectId, docsProgramSelect.value);
});
// Same persist-immediately shape as the program picker above, minus the
// inline create — releases are created on the Releases page. Assigning a
// release is what gates this project's approved FAQ proposals on that
// release going live (functions/index.js promoteFaqRevisionIfReady).
const docsReleaseSelect = document.getElementById("docs-release-select");
docsReleaseSelect.addEventListener("change", () => {
  if (!docsProjectId) return;
  setProjectRelease(docsProjectId, docsReleaseSelect.value);
});
document.getElementById("docs-origin-concept-link").addEventListener("click", (e) => {
  e.preventDefault();
  const origin = concepts.find((c) => c.status === "promoted" && c.promotedProjectId === docsProjectId);
  if (origin) openConceptDetailPage(origin.id);
});
document.getElementById("docs-open-releases-btn").addEventListener("click", () => openReleasesPage());

function openDocsPage(pid) {
  if (!pageAllowed("project-docs")) return;
  closeAllSubPages();
  ensureLazy("projectDocs");
  ensureLazy("concepts");
  docsProjectId = pid;
  docsTab = "general";
  docsEditing.clear();
  document.getElementById("projects-root").hidden = true;
  document.getElementById("board-page-header").hidden = true;
  docsPage.hidden = false;
  renderDocsPage();
  loadProjectDocs(pid);
}

let docsFocusInterface = "";
let docsOpenedByRoute = false;
function closeDocsPage() {
  docsOpenedByRoute = false;
  docsFocusInterface = "";
  docsProjectId = null;
  docsPage.hidden = true;
  document.getElementById("projects-root").hidden = false;
  document.getElementById("board-page-header").hidden = false;
}

function interfaceRowHTML(f, anchorId) {
  const other = endpointOther(f, anchorId);
  const contentPreview = f.contentMd
    ? `<div class="interface-row-content">${escapeHTML(f.contentMd)}</div>`
    : `<p class="interface-row-empty" style="margin:8px 0 0;">No contract written yet.</p>`;
  const moves = (f.history || []).length;
  return `
    <div class="interface-row" data-id="${f.id}" data-anchor-id="${escapeHTML(anchorId)}">
      <div class="interface-row-top">
        <div>
          <div class="interface-row-title">${escapeHTML(f.name)}</div>
          <div class="interface-row-with">with <b>${escapeHTML(endpointName(other))}</b>${other && other.type === "concept" ? " (concept)" : ""}${moves ? ` &middot; re-pointed ${moves}&times;` : ""}</div>
          ${isMirror(f) ? `<div class="docs-row-chips">${mirrorChipHTML(f)}</div>` : ""}
        </div>
        <div class="interface-row-actions">${interfaceActionsHTML(f, anchorId)}</div>
      </div>
      ${contentPreview}
    </div>`;
}

function renderDocsPage() {
  if (!docsProjectId) return;
  if (docsFocusInterface && interfaces.some((i) => i.id === docsFocusInterface)) {
    const focus = docsFocusInterface;
    docsFocusInterface = "";
    queueMicrotask(() => openInterfaceModal(focus, docsProjectId));
  }
  const project = projects.find((p) => p.id === docsProjectId);
  document.getElementById("docs-page-project-name").textContent = project ? project.name : projectName(docsProjectId);
  const originBlock = document.getElementById("docs-origin-concept");
  const origin = concepts.find((c) => c.status === "promoted" && c.promotedProjectId === docsProjectId);
  originBlock.hidden = !origin;
  if (origin) document.getElementById("docs-origin-concept-link").textContent = origin.name || "Origin concept";
  if (document.activeElement !== docsTypeSelect) {
    const pt = typeOf(project);
    docsTypeSelect.innerHTML = typeOptionsHTML(pt, { withEmpty: !pt });
  }
  if (document.activeElement !== docsProgramSelect) {
    populateProgramSelect(docsProgramSelect, project ? project.programId || "" : "");
  }
  if (document.activeElement !== docsReleaseSelect) {
    populateReleaseSelect(docsReleaseSelect, project ? project.releaseId || "" : "");
  }
  // Requirements and README load lazily from projects/{id}/docs/*; until
  // they have, the boxes stay disabled so a blank one can't be saved over
  // the real text.
  const readmeText = projectDocText.get(`${docsProjectId}/readme`);
  const reqText = projectDocText.get(`${docsProjectId}/requirements`);
  const docLoadError = projectDocLoadError.get(docsProjectId);
  const docsLoaded = readmeText !== undefined && reqText !== undefined;
  for (const el of [docsReadmeInput, docsRequirementsInput]) el.disabled = !docsLoaded;
  for (const id of ["docs-readme-save", "docs-requirements-save"]) document.getElementById(id).disabled = !docsLoaded;
  // A box a docs sync writes from a repo file is read-only: no Save, and
  // the chip replaces the "keep in sync" hint. Unsynced boxes work as before.
  const startHereId = project && project.startHereDocId;
  for (const [kind, input, save] of [["readme", docsReadmeInput, "docs-readme-save"], ["requirements", docsRequirementsInput, "docs-requirements-save"]]) {
    const sourcePath = projectDocSource.get(`${docsProjectId}/${kind}`) || null;
    const mirrored = isMirror({ sourcePath });
    input.readOnly = mirrored;
    input.classList.toggle("mirror-readonly", mirrored);
    document.getElementById(save).hidden = mirrored;
    document.getElementById(`docs-${kind}-hint`).hidden = mirrored;
    const chipEl = document.getElementById(`docs-${kind}-mirror`);
    chipEl.hidden = !mirrored;
    chipEl.innerHTML = mirrored ? mirrorChipHTML({ sourcePath }) + openInGithubHTML({ sourcePath }) : "";
    document.getElementById(`docs-${kind}-start`).innerHTML = startHereId === kind ? startHereChipHTML() : "";
  }
  if (document.activeElement !== docsReadmeInput) {
    docsReadmeInput.value = docsLoaded ? readmeText : (docLoadError ? `Couldn't load the README: ${docLoadError}` : "Loading…");
  }
  if (document.activeElement !== docsRequirementsInput) {
    docsRequirementsInput.value = docsLoaded ? reqText : (docLoadError ? `Couldn't load the Requirements: ${docLoadError}` : "Loading…");
  }
  if (document.activeElement !== docsRoutinePromptInput) {
    docsRoutinePromptInput.value = (project && project.routinePromptMd) || "";
  }
  docsFaqAutoFlagInput.checked = !!(project && project.faqAutoFlagOnLive);
  if (document.activeElement !== docsDescriptionInput) {
    docsDescriptionInput.value = (project && project.description) || "";
  }
  if (document.activeElement !== docsRepoFolderInput) {
    docsRepoFolderNone.checked = !!(project && project.repoFolderNotApplicable);
    docsRepoFolderInput.value = (project && project.repoFolder) || "";
    docsRepoFolderInput.disabled = docsRepoFolderNone.checked;
  }
  // Ownership: read-only, straight from the code owners file (ownership-view.js).
  document.getElementById("docs-ownership-summary").textContent = ownershipSummary(project);
  document.getElementById("docs-ownership-unowned").textContent = unownedLine();
  docsOwnershipList().setRows(ownershipRows(docsProjectId));
  // Required tools and the project's own Routine (Flow 8/9).
  const docsConnectorsInput = document.getElementById("docs-connectors-input");
  if (docsConnectorsInput && document.activeElement !== docsConnectorsInput) {
    docsConnectorsInput.value = Array.isArray(project && project.requiredConnectors) ? project.requiredConnectors.join("\n") : "";
  }
  // Members (project membership): who sees this project. Admins only.
  const membersBlock = document.getElementById("docs-members-block");
  if (membersBlock) {
    membersBlock.hidden = !isConsoleAdmin();
    const boxes = memberBoxes(project);
    const ownerEl = document.getElementById("docs-members-owner");
    const listEl = document.getElementById("docs-members-input");
    const roleEls = { deploymentOwner: "docs-role-deploy", technicalApprover: "docs-role-tech", productOwner: "docs-role-product" };
    const editing = [ownerEl, listEl, ...Object.values(roleEls).map((id) => document.getElementById(id))].includes(document.activeElement);
    if (!editing) {
      ownerEl.value = boxes.owner;
      listEl.value = boxes.contributors;
      // Approval roles (5IrenAlxufZqgRYWz2Dn).
      for (const [role, id] of Object.entries(roleEls)) document.getElementById(id).value = normRoleEmail(project && project[ROLE_FIELDS[role]]) || "";
    }
    if (isConsoleAdmin()) fillMemberPeopleList();
  }
  const routineBlock = document.getElementById("docs-routine-block");
  if (routineBlock) {
    routineBlock.hidden = !isConsoleAdmin();
    const boundMs = project && project.routineBoundAt && typeof project.routineBoundAt.toMillis === "function" ? project.routineBoundAt.toMillis() : NaN;
    document.getElementById("docs-routine-status").textContent = Number.isFinite(boundMs)
      ? `A project Routine is set (since ${new Date(boundMs).toLocaleString()}). Its builds, reviews and deploys fire on it.`
      : "No project Routine: fires use the clicker's own Routine, or the shared one.";
  }
  // Why the board's Requirements/README may be behind the repo, shown on the
  // page the chip opens. Created here so it needs no markup of its own.
  const nameEl = document.getElementById("docs-page-project-name");
  const headingEl = nameEl && (nameEl.closest("h2") || nameEl);
  let syncBanner = document.getElementById("docs-sync-banner");
  if (!syncBanner && headingEl && headingEl.parentNode) {
    syncBanner = document.createElement("div");
    syncBanner.id = "docs-sync-banner";
    syncBanner.className = "docs-sync-banner";
    headingEl.parentNode.insertBefore(syncBanner, headingEl.nextSibling);
  }
  if (syncBanner) {
    const behind = docsBehindInfo(project);
    syncBanner.hidden = !behind;
    syncBanner.textContent = behind ? `${behind.label || "Docs behind main"} — ${behind.text} The repo file is the source of truth; run the project's docs sync (or fix the cause above) to bring this copy up to date.` : "";
  }
  applyDocsTab();
  renderDocsMarkdownViews();
  const rows = interfacesForProject(docsProjectId);
  docsInterfacesList().setRows(rows.map((f) => ({ ...f, anchorId: docsProjectId })));
  const docRows = docsForProject(docsProjectId);
  const ordered = orderProjectDocs(docRows, project);
  docsDocumentsList().setRows([
    ...(ordered.startHere ? [{ ...ordered.startHere, startHere: true }] : []),
    ...ordered.current, ...ordered.superseded,
  ]);
  docsRevisionsList().setRows(docsRevisionRows(docsProjectId));
}

// ── Docs page tabs, reading views and lists (the PH restyle) ─────────────
let docsTab = "general";
const docsEditing = new Set();
const DOCS_TABS = ["general", "ownership", "readme", "requirements", "documents", "interfaces", "revisions"];

function applyDocsTab() {
  document.querySelectorAll("#docs-page [data-docs-tab]").forEach((el) => {
    if (el.classList.contains("docs-tab")) return;
    el.classList.toggle("docs-tab-off", el.dataset.docsTab !== docsTab);
  });
  document.querySelectorAll("#docs-tabs .docs-tab").forEach((b) => {
    const on = b.dataset.tab === docsTab;
    b.classList.toggle("active", on);
    b.setAttribute("aria-selected", on ? "true" : "false");
  });
}

function renderDocsMarkdownViews() {
  for (const kind of ["readme", "requirements"]) {
    const input = document.getElementById(`docs-${kind}-input`);
    const view = document.getElementById(`docs-${kind}-view`);
    const block = view.closest(".docs-block");
    const mirrored = input.readOnly;
    const editing = docsEditing.has(kind) && !mirrored && !input.disabled;
    block.classList.toggle("docs-editing", editing);
    const btn = document.getElementById(`docs-${kind}-edit`);
    btn.hidden = mirrored;
    btn.textContent = editing ? "Done" : "Edit";
    btn.disabled = input.disabled;
    const text = input.disabled ? input.value : projectDocText.get(`${docsProjectId}/${kind}`);
    view.innerHTML = text
      ? (input.disabled ? `<p class="interface-row-empty">${escapeHTML(text)}</p>` : renderMarkdown(text))
      : `<p class="interface-row-empty">No ${kind === "readme" ? "README" : "requirements"} written yet.</p>`;
  }
}
document.getElementById("docs-tabs").addEventListener("click", (e) => {
  const b = e.target.closest(".docs-tab");
  if (!b || !DOCS_TABS.includes(b.dataset.tab)) return;
  docsTab = b.dataset.tab;
  if (docsTab === "revisions") { docsRevisionsByProject.delete(docsProjectId); loadDocsRevisions(docsProjectId); }
  applyDocsTab();
});
for (const kind of ["readme", "requirements"]) {
  document.getElementById(`docs-${kind}-edit`).addEventListener("click", () => {
    if (docsEditing.has(kind)) docsEditing.delete(kind); else docsEditing.add(kind);
    renderDocsMarkdownViews();
    if (docsEditing.has(kind)) document.getElementById(`docs-${kind}-input`).focus();
  });
}

let docsListsCache = null;
function docsLists() {
  if (docsListsCache) return docsListsCache;
  const preview = (t, n = 160) => { const x = String(t || "").replace(/\s+/g, " ").trim(); return x.length > n ? x.slice(0, n) + "…" : x; };
  docsListsCache = {
    documents: createDocsList(document.getElementById("docs-extra-docs-list"), {
      id: "documents", searchLabel: "Search documents", emptyText: "No additional documents yet.",
      columns: [
        { key: "name", header: "Document", flex: 2, text: (d) => d.name || "",
          html: (d) => `<div class="interface-row-title">${d.startHere ? '<span class="material-symbols-outlined docs-start-icon">flag</span>' : ""}${escapeHTML(d.name)}</div>` +
            `<div class="docs-row-chips">${d.startHere ? startHereChipHTML() : ""}${isMirror(d) ? mirrorChipHTML(d) : ""}</div>` +
            (d.startHere && d.statusNote ? `<p class="docs-status-note">${escapeHTML(d.statusNote)}</p>` : "") },
        { key: "status", header: "Status", width: 120, text: (d) => (d.status && d.status !== "current" ? d.status : "current"),
          html: (d) => `<span class="docs-status-chip">${escapeHTML(d.status && d.status !== "current" ? d.status : "current")}</span>` },
        { key: "excerpt", header: "Content", flex: 3, text: (d) => d.contentMd || "",
          html: (d) => d.contentMd ? `<span class="docs-cell-preview">${escapeHTML(preview(d.contentMd))}</span>` : '<span class="interface-row-empty">No content written yet.</span>' },
        { key: "actions", header: "", width: 96, sortable: false, text: () => "",
          html: (d) => `<div class="interface-row-actions">${isMirror(d) ? openInGithubHTML(d) : `<button type="button" class="icon-btn doc-edit-btn" data-id="${escapeHTML(d.id)}" title="Edit" aria-label="Edit">&#9998;</button>`}<button type="button" class="icon-btn doc-delete-btn" data-id="${escapeHTML(d.id)}" title="Remove" aria-label="Remove">&times;</button></div>` },
      ],
    }),
    interfaces: createDocsList(document.getElementById("docs-interfaces-list"), {
      id: "interfaces", searchLabel: "Search interfaces", emptyText: "No interfaces defined with another project or concept yet.",
      columns: [
        { key: "name", header: "Interface", flex: 2, text: (f) => f.name || "",
          html: (f) => `<div class="interface-row-title">${escapeHTML(f.name)}</div>${isMirror(f) ? `<div class="docs-row-chips">${mirrorChipHTML(f)}</div>` : ""}` },
        { key: "with", header: "With", flex: 1, text: (f) => endpointName(endpointOther(f, f.anchorId)) || "",
          html: (f) => { const o = endpointOther(f, f.anchorId); return `<b>${escapeHTML(endpointName(o))}</b>${o && o.type === "concept" ? " (concept)" : ""}${(f.history || []).length ? ` &middot; re-pointed ${(f.history || []).length}&times;` : ""}`; } },
        { key: "excerpt", header: "Contract", flex: 3, text: (f) => f.contentMd || "",
          html: (f) => f.contentMd ? `<span class="docs-cell-preview">${escapeHTML(preview(f.contentMd))}</span>` : '<span class="interface-row-empty">No contract written yet.</span>' },
        { key: "actions", header: "", width: 96, sortable: false, text: () => "",
          html: (f) => `<div class="interface-row-actions">${interfaceActionsHTML(f, f.anchorId)}</div>` },
      ],
    }),
    ownership: createDocsList(document.getElementById("docs-ownership-list"), {
      id: "ownership", searchLabel: "Search paths", emptyText: "No paths in the code owners file for this project.", columns: OWNERSHIP_COLUMNS,
    }),
    revisions: createDocsList(document.getElementById("docs-revisions-list"), {
      id: "revisions", searchLabel: "Search revisions", emptyText: "No revisions recorded for this project yet.",
      columns: [
        { key: "name", header: "Document", flex: 2, text: (r) => r.name || r.target || "", html: (r) => escapeHTML(r.name || r.target || "(unnamed)") },
        { key: "target", header: "Kind", width: 150, text: (r) => r.target || "", html: (r) => `<span class="docs-status-chip">${escapeHTML(r.target || "")}</span>` },
        { key: "at", header: "Replaced", width: 180, text: (r) => String(r.atMs || 0).padStart(15, "0"),
          html: (r) => escapeHTML(r.atMs ? new Date(r.atMs).toLocaleString() : "") },
        { key: "by", header: "By", flex: 1, text: (r) => r.replacedByEmail || "", html: (r) => escapeHTML(r.replacedByEmail || "") },
        { key: "via", header: "Via", width: 110, text: (r) => r.replacedVia || "", html: (r) => escapeHTML(r.replacedVia || "") },
        { key: "chars", header: "Characters", width: 120, text: (r) => String(r.chars || 0).padStart(9, "0"), html: (r) => escapeHTML(String(r.chars == null ? "" : r.chars)) },
      ],
    }),
  };
  return docsListsCache;
}
const docsDocumentsList = () => docsLists().documents;
const docsInterfacesList = () => docsLists().interfaces;
const docsRevisionsList = () => docsLists().revisions;
const docsOwnershipList = () => docsLists().ownership;

// Revisions are read over REST with a field mask: contentMd (up to 200k
// characters a row) never comes down just to draw a list.
const docsRevisionsByProject = new Map();
async function loadDocsRevisions(pid) {
  if (!pid || docsRevisionsByProject.has(pid)) return;
  docsRevisionsByProject.set(pid, []);
  try {
    const byProject = { fieldFilter: { field: { fieldPath: "projectId" }, op: "EQUAL", value: { stringValue: pid } } };
    // A non-admin reads only the revisions of documents they can see, and
    // rules are not filters: the query names the targets firestore.rules'
    // revisionVisible() lets a project member read (IQWYNe5Izp2woiYNZyT9).
    const scopedTargets = { fieldFilter: { field: { fieldPath: "target" }, op: "IN", value: { arrayValue: { values: ["project.requirementsMd", "project.readmeMd", "projectDoc", "projectDoc.deleted"].map((t) => ({ stringValue: t })) } } } };
    const docs = await restRunQuery({
      from: [{ collectionId: "docRevisions" }],
      where: SCOPED_BOARD ? { compositeFilter: { op: "AND", filters: [byProject, scopedTargets] } } : byProject,
      select: { fields: ["target", "name", "projectId", "chars", "replacedAt", "replacedByEmail", "replacedVia"].map((f) => ({ fieldPath: f })) },
      limit: 300,
    });
    docsRevisionsByProject.set(pid, docs.map((d) => {
      const r = { id: d.name.split("/").pop(), ...restFields(d.fields) };
      r.atMs = tsToMs(r.replacedAt);
      return r;
    }).sort((a, b) => b.atMs - a.atMs));
  } catch (err) {
    docsRevisionsByProject.delete(pid);
    console.warn("backlog-tracker: couldn't load doc revisions", err);
  }
  if (docsProjectId === pid) renderDocsPage();
}
function docsRevisionRows(pid) { return docsRevisionsByProject.get(pid) || []; }

document.getElementById("docs-description-save").addEventListener("click", async () => {
  if (!docsProjectId) return;
  const text = docsDescriptionInput.value.trim();
  try {
    await setDoc(doc(db, "projects", docsProjectId), {
      description: text || deleteField(), updatedAt: serverTimestamp(),
    }, { merge: true });
  } catch (err) {
    await showAlert(describeSaveError(err, [{ label: "Description", value: text, max: 300 }]));
  }
});

document.getElementById("docs-repo-folder-save").addEventListener("click", async () => {
  if (!docsProjectId) return;
  const wantsNoFolder = docsRepoFolderNone.checked;
  const folder = docsRepoFolderInput.value.trim().replace(/\/+$/, "");
  if (wantsNoFolder) {
    await setProjectRepoFolder(docsProjectId, { none: true });
    return;
  }
  if (!folder) {
    await showAlert('Enter this project\'s repo folder, or tick "This project has no single folder".');
    docsRepoFolderInput.focus();
    return;
  }
  if (!isValidRepoFolder(folder)) {
    await showAlert("Repo folder must be repo-root-relative, with no leading/trailing slash and no \"..\" (e.g. \"dsp-integration\").");
    docsRepoFolderInput.focus();
    return;
  }
  const clash = projectWithRepoFolder(folder, docsProjectId);
  if (clash) {
    await showAlert(`"${folder}" is already linked to project "${clash.name}" — two projects can't share one repo folder.`);
    docsRepoFolderInput.focus();
    return;
  }
  try {
    await setProjectRepoFolder(docsProjectId, { folder });
  } catch (err) {
    await showAlert(describeSaveError(err, [{ label: "Repo folder", value: folder, max: 80 }]));
  }
});

// Required tools (Flow 8/9): connector names, one per line. They go into
// every build fire as the session's first check (functions/index.js →
// requiredToolsBlock).
function parseConnectorLines(text) {
  const names = String(text || "").split(/\r?\n|,/).map((x) => x.trim()).filter(Boolean);
  const bad = names.find((x) => !/^[A-Za-z0-9][A-Za-z0-9 ._-]{0,60}$/.test(x));
  if (bad) return { error: `"${bad}" isn't a tool name: use letters, digits, spaces, dots, dashes or underscores.` };
  const list = names.filter((x, i, a) => a.indexOf(x) === i);
  if (list.length > 10) return { error: "At most 10 required tools." };
  return { list };
}
document.getElementById("docs-connectors-save").addEventListener("click", async () => {
  if (!docsProjectId) return;
  const input = document.getElementById("docs-connectors-input");
  const parsed = parseConnectorLines(input.value);
  if (parsed.error) { await showAlert(parsed.error); input.focus(); return; }
  try {
    await setDoc(doc(db, "projects", docsProjectId), {
      requiredConnectors: parsed.list.length ? parsed.list : deleteField(), updatedAt: serverTimestamp(),
    }, { merge: true });
  } catch (err) {
    await showAlert(describeSaveError(err, [{ label: "Required tools", value: parsed.list.join("\n"), max: 10 }]));
  }
});

// Members (project membership, IQWYNe5Izp2woiYNZyT9): only an admin edits
// the list (firestore.rules); the owner is always one of the members.
let memberPeopleFilled = false;
async function fillMemberPeopleList() {
  if (memberPeopleFilled) return;
  memberPeopleFilled = true;
  try {
    const snap = await getDocs(collection(db, "memberDirectory"));
    const list = document.getElementById("docs-members-people");
    if (list) list.innerHTML = snap.docs.map((d) => `<option value="${escapeHTML(d.id)}"></option>`).join("");
  } catch (_) { memberPeopleFilled = false; /* the boxes still take any address */ }
}
document.getElementById("docs-members-save").addEventListener("click", async () => {
  if (!docsProjectId || !isConsoleAdmin()) return;
  const f = memberFields(document.getElementById("docs-members-owner").value, document.getElementById("docs-members-input").value);
  // Approval roles (5IrenAlxufZqgRYWz2Dn): each holder is also made a
  // member, since they must see the project to approve or deploy it.
  const roleInputs = { deploymentOwner: "docs-role-deploy", technicalApprover: "docs-role-tech", productOwner: "docs-role-product" };
  const roles = {};
  for (const [role, id] of Object.entries(roleInputs)) {
    const raw = document.getElementById(id).value.trim();
    const parsed = raw ? parseEmailLines(raw) : { emails: [], invalid: [] };
    if (parsed.invalid.length || parsed.emails.length > 1) f.invalid.push(raw);
    roles[role] = parsed.emails[0] || null;
  }
  if (f.invalid.length) { await showAlert(`Not an email address: ${f.invalid.slice(0, 5).join(", ")}`); return; }
  const memberEmails = membersWithRoles(f.memberEmails, roles);
  if (f.tooMany || new Set([...f.memberEmails, ...Object.values(roles).filter(Boolean)]).size > 200) { await showAlert("A project can have up to 200 members."); return; }
  const roleFields = Object.fromEntries(Object.entries(roles).map(([role, e]) => [ROLE_FIELDS[role], e]));
  try {
    await updateDoc(doc(db, "projects", docsProjectId), { memberEmails, projectOwnerEmail: f.projectOwnerEmail, ...roleFields, updatedAt: serverTimestamp() });
  } catch (err) {
    await showAlert(describeSaveError(err, []));
  }
});

// The project's own Routine (Flow 8/9): write-only. The URL and token go to
// projectRoutineBindings/{projectId}, which firestore.rules lets an admin set
// or delete and nobody read; the project doc only records when it was set.
document.getElementById("docs-routine-save").addEventListener("click", async () => {
  if (!docsProjectId || !isConsoleAdmin()) return;
  const urlEl = document.getElementById("docs-routine-url");
  const tokenEl = document.getElementById("docs-routine-token");
  const fireUrl = urlEl.value.trim();
  const token = tokenEl.value.trim();
  if (!/^https:\/\/api\.anthropic\.com\/./.test(fireUrl)) { await showAlert("The fire URL must be a Routine API trigger on https://api.anthropic.com/."); urlEl.focus(); return; }
  if (!token) { await showAlert("Paste the trigger's token too."); tokenEl.focus(); return; }
  try {
    await setDoc(doc(db, "projectRoutineBindings", docsProjectId), { fireUrl, token, boundAt: serverTimestamp(), boundByEmail: (auth.currentUser && auth.currentUser.email) || null });
    await setDoc(doc(db, "projects", docsProjectId), { routineBoundAt: serverTimestamp(), updatedAt: serverTimestamp() }, { merge: true });
    urlEl.value = "";
    tokenEl.value = "";
  } catch (err) {
    await showAlert(describeSaveError(err, []));
  }
});
document.getElementById("docs-routine-clear").addEventListener("click", async () => {
  if (!docsProjectId || !isConsoleAdmin()) return;
  if (!(await showConfirmDialog("Its builds, reviews and deploys go back to the clicker's own Routine, or the shared one.", { title: "Remove the project Routine?", okLabel: "Remove", danger: true }))) return;
  const pid = docsProjectId;
  await deleteFlow.run({
    key: `projectRoutineBindings/${pid}`, button: document.getElementById("docs-routine-clear"),
    remove: () => runTransaction(db, async (tx) => {
      tx.delete(doc(db, "projectRoutineBindings", pid));
      tx.set(doc(db, "projects", pid), { routineBoundAt: deleteField(), updatedAt: serverTimestamp() }, { merge: true });
    }),
    busyText: "Removing Routine…", doneText: "Project Routine removed", failTitle: "Routine not removed",
  });
});

// Re-reads docs/{kind}.sourcePath just before a save, so a box that became a
// mirror while the page was open is refused too. Nothing is written then.
async function refuseIfDocBoxMirrored(kind, label) {
  const key = `${docsProjectId}/${kind}`;
  try {
    const snap = await getDoc(doc(db, "projects", docsProjectId, "docs", kind));
    if (snap.exists()) projectDocSource.set(key, (snap.data() || {}).sourcePath || null);
  } catch (_) { /* fall back to what the page already knows */ }
  const refusal = mirrorEditRefusal({ name: label, sourcePath: projectDocSource.get(key) });
  if (!refusal) return false;
  renderDocsPage();
  await showAlert(refusal);
  return true;
}
document.getElementById("docs-readme-save").addEventListener("click", async () => {
  if (!docsProjectId) return;
  if (await refuseIfDocBoxMirrored("readme", "README")) return;
  setProjectReadme(docsProjectId, docsReadmeInput.value);
});
document.getElementById("docs-requirements-save").addEventListener("click", async () => {
  if (!docsProjectId) return;
  if (await refuseIfDocBoxMirrored("requirements", "Requirements")) return;
  setProjectRequirements(docsProjectId, docsRequirementsInput.value);
});
document.getElementById("docs-routine-prompt-save").addEventListener("click", () => {
  if (!docsProjectId) return;
  setProjectRoutinePrompt(docsProjectId, docsRoutinePromptInput.value);
});
docsFaqAutoFlagInput.addEventListener("change", () => {
  if (!docsProjectId) return;
  setProjectFaqAutoFlag(docsProjectId, docsFaqAutoFlagInput.checked);
});
document.getElementById("docs-interfaces-list").addEventListener("click", (e) => {
  const editBtn = e.target.closest(".interface-edit-btn");
  if (editBtn) { openInterfaceModal(editBtn.dataset.id, editBtn.dataset.anchorId); return; }
  const delBtn = e.target.closest(".interface-delete-btn");
  if (delBtn) { deleteInterface(delBtn.dataset.id, delBtn); return; }
});
document.getElementById("docs-extra-docs-list").addEventListener("click", (e) => {
  const editBtn = e.target.closest(".doc-edit-btn");
  if (editBtn) { openDocModal(editBtn.dataset.id); return; }
  const delBtn = e.target.closest(".doc-delete-btn");
  if (delBtn) { confirmDeleteProjectDoc(delBtn.dataset.id, delBtn); return; }
});
async function confirmDeleteProjectDoc(id, button) {
  const d = projectDocs.find((x) => x.id === id);
  await deleteDocument("projectDocs", id, {
    ask: [d && isMirror(d) ? mirrorDeleteWarning(d) : `Delete the document "${(d && d.name) || "this document"}"? This can't be undone.`, { title: "Delete document" }],
    what: "Document", button,
  });
}

// ── Additional document modal — shared "add" and "edit" flow, anchored to
// whichever project's Docs page it was opened from (a project doc, unlike
// an interface, only ever belongs to one project). ─────────────────────
const docBackdrop = document.getElementById("doc-backdrop");
const docNameInput = document.getElementById("doc-name-input");
const docContentInput = document.getElementById("doc-content-input");
const updateDocContentCount = wireCharCount(docContentInput, document.getElementById("doc-content-count"));

function openDocModal(docId) {
  editingDocId = docId || null;
  docBackdrop.hidden = false;
  if (editingDocId) {
    const d = projectDocs.find((x) => x.id === editingDocId);
    document.getElementById("doc-title").textContent = "Edit document";
    docNameInput.value = d ? d.name : "";
    docContentInput.value = d ? d.contentMd || "" : "";
  } else {
    document.getElementById("doc-title").textContent = "New document";
    docNameInput.value = "";
    docContentInput.value = "";
  }
  updateDocContentCount();
  docNameInput.focus();
}
function closeDocModal() { docBackdrop.hidden = true; editingDocId = null; }

document.getElementById("docs-add-doc-btn").addEventListener("click", () => openDocModal(null));
document.getElementById("doc-cancel").addEventListener("click", closeDocModal);
document.getElementById("doc-close").addEventListener("click", closeDocModal);
docBackdrop.addEventListener("click", (e) => { if (e.target === docBackdrop) closeDocModal(); });
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && !docBackdrop.hidden) closeDocModal();
});
document.getElementById("doc-submit").addEventListener("click", async () => {
  const name = docNameInput.value.trim();
  if (!name) { docNameInput.focus(); return; }
  const content = docContentInput.value;
  if (editingDocId) {
    const refusal = mirrorEditRefusal(projectDocs.find((x) => x.id === editingDocId));
    if (refusal) { await showAlert(refusal); return; }
  }
  try {
    if (editingDocId) {
      await updateProjectDoc(editingDocId, name, content);
    } else {
      if (!docsProjectId) return;
      await addProjectDoc(docsProjectId, name, content);
    }
  } catch (err) {
    await showAlert(describeSaveError(err, [
      { label: "Name", value: name, max: 120 },
      { label: "Content", value: content, max: 20000 },
    ]));
    return;
  }
  closeDocModal();
});

// ── Interface modal — shared "add" (from Docs page) and "edit" flow ──────
const ifBackdrop = document.getElementById("if-backdrop");
const ifOtherProject = document.getElementById("if-other-project");
const ifNameInput = document.getElementById("if-name-input");
const ifContentInput = document.getElementById("if-content-input");
const updateIfContentCount = wireCharCount(ifContentInput, document.getElementById("if-content-count"));

// `anchorProjectId` is only used in "new" mode (no interfaceId) — it's
// whichever project the modal was launched from (the Docs page's own
// project, or a project's "⋮" menu directly), independent of whether the
// Docs page itself happens to be open. Kept as its own variable rather
// than reusing docsProjectId so launching this from the options menu never
// has to first open (or silently mutate the state of) the Docs page.
let ifAnchorProjectId = null;

// Every project (except archived ones) and every active concept, apart from
// the anchor itself, grouped; values are "project:<id>" / "concept:<id>".
function populateEndpointSelect(selectEl, excludeId, selected, { offerCreate = false } = {}) {
  const ps = projects.filter((p) => p.id !== excludeId && (!p.archived || selected === `project:${p.id}`));
  const cs = concepts.filter((c) => c.id !== excludeId && (c.status !== "promoted" || selected === `concept:${c.id}`));
  const opt = (v, label) => `<option value="${escapeHTML(v)}"${v === selected ? " selected" : ""}>${escapeHTML(label)}</option>`;
  selectEl.innerHTML =
    (ps.length ? `<optgroup label="Projects">${ps.map((p) => opt(`project:${p.id}`, p.name)).join("")}</optgroup>` : "") +
    (cs.length ? `<optgroup label="Concepts">${cs.map((c) => opt(`concept:${c.id}`, c.name)).join("")}</optgroup>` : "") +
    (offerCreate ? '<option value="__new_project__">+ New project…</option>' : "");
}
// The typed endpoint for a bare id: a concept if one has it, else a project.
function endpointRef(id) {
  return { type: concepts.some((c) => c.id === id) ? "concept" : "project", id };
}
function parseEndpointValue(v) {
  const i = (v || "").indexOf(":");
  return i < 0 ? null : { type: v.slice(0, i), id: v.slice(i + 1) };
}
ifOtherProject.addEventListener("change", () => {
  if (ifOtherProject.value !== "__new_project__") return;
  const fallback = [...ifOtherProject.options].find((o) => o.value && o.value !== "__new_project__");
  ifOtherProject.value = fallback ? fallback.value : "";
  openProjectModal((newId) => {
    populateEndpointSelect(ifOtherProject, ifAnchorProjectId, `project:${newId}`, { offerCreate: true });
  });
});

// `anchorId` is the project or concept whose page the modal was launched
// from (its id is unique across both). It is the fixed end; the select
// picks the other. In edit mode the select re-points the other end.
function openInterfaceModal(interfaceId, anchorId) {
  editingInterfaceId = interfaceId || null;
  ensureLazy("concepts");
  ifBackdrop.hidden = false;
  document.querySelector("label[for='if-other-project']").hidden = false;
  ifOtherProject.hidden = false;
  if (editingInterfaceId) {
    const f = interfaces.find((x) => x.id === editingInterfaceId);
    const anchor = anchorId || (f ? interfaceEndpoints(f)[0].id : null);
    ifAnchorProjectId = anchor;
    document.getElementById("if-title").textContent = "Edit interface";
    const other = f ? endpointOther(f, anchor) : null;
    populateEndpointSelect(ifOtherProject, anchor, other ? `${other.type}:${other.id}` : "");
    ifNameInput.value = f ? f.name : "";
    ifContentInput.value = f ? f.contentMd || "" : "";
  } else {
    ifAnchorProjectId = anchorId || null;
    document.getElementById("if-title").textContent = "New interface";
    populateEndpointSelect(ifOtherProject, ifAnchorProjectId, "", { offerCreate: true });
    ifNameInput.value = "";
    ifContentInput.value = "";
  }
  updateIfContentCount();
  // A mirror (sourcePath set by a sync) opens read-only with a link to its file.
  const mirrored = !!(editingInterfaceId && isMirror(interfaces.find((x) => x.id === editingInterfaceId)));
  ifNameInput.readOnly = ifContentInput.readOnly = mirrored;
  ifContentInput.classList.toggle("mirror-readonly", mirrored);
  ifOtherProject.disabled = mirrored;
  document.getElementById("if-submit").hidden = mirrored;
  const mirrorEl = document.getElementById("if-mirror-note");
  mirrorEl.hidden = !mirrored;
  mirrorEl.innerHTML = mirrored ? (() => { const f = interfaces.find((x) => x.id === editingInterfaceId); return mirrorChipHTML(f) + openInGithubHTML(f); })() : "";
  if (!mirrored) ifNameInput.focus();
}
function closeInterfaceModal() { ifBackdrop.hidden = true; editingInterfaceId = null; ifAnchorProjectId = null; }

document.getElementById("docs-add-interface-btn").addEventListener("click", () => openInterfaceModal(null, docsProjectId));
document.getElementById("concept-add-interface-btn").addEventListener("click", () => { if (conceptDetailId) openInterfaceModal(null, conceptDetailId); });
document.getElementById("if-cancel").addEventListener("click", closeInterfaceModal);
document.getElementById("if-close").addEventListener("click", closeInterfaceModal);
ifBackdrop.addEventListener("click", (e) => { if (e.target === ifBackdrop) closeInterfaceModal(); });
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && !ifBackdrop.hidden) closeInterfaceModal();
});
document.getElementById("if-submit").addEventListener("click", async () => {
  const name = ifNameInput.value.trim();
  if (!name) { ifNameInput.focus(); return; }
  const content = ifContentInput.value;
  if (editingInterfaceId) {
    const refusal = mirrorEditRefusal(interfaces.find((x) => x.id === editingInterfaceId));
    if (refusal) { await showAlert(refusal); return; }
  }
  try {
    const other = parseEndpointValue(ifOtherProject.value);
    const anchorEp = ifAnchorProjectId ? endpointRef(ifAnchorProjectId) : null;
    if (editingInterfaceId) {
      const f = interfaces.find((x) => x.id === editingInterfaceId);
      let eps = null;
      if (f && other && anchorEp) {
        const cur = endpointOther(f, ifAnchorProjectId);
        if (!cur || cur.id !== other.id) eps = [anchorEp, other];
      }
      await updateInterface(editingInterfaceId, name, content, eps);
    } else {
      if (!other || !anchorEp) return;
      await addInterface(name, [anchorEp, other], content);
    }
  } catch (err) {
    await showAlert(describeSaveError(err, [
      { label: "Name", value: name, max: 120 },
      { label: "Contract content", value: content, max: 20000 },
    ]));
    return;
  }
  closeInterfaceModal();
});

// ── Concept Incubator ────────────────────────────────────────────────────
// A home for early-stage ideas that need more shape before they earn
// official project status — its own top-level `concepts` collection,
// deliberately separate from `projects`/`backlogItems` so it never shows up
// on the pipeline board (see firestore.rules `match /concepts/{conceptId}`
// and the root CLAUDE.md's "Live Visitor Profile and Display Types" section
// for the same "two separate things sharing one board" pattern this
// follows). Reading needs only sign-in; adding, editing, commenting on or
// promoting a concept needs editor access, same [data-editor-only]
// convention as the Skills page above.
const conceptIncubatorPage = document.getElementById("concept-incubator-page");
const conceptDetailPage = document.getElementById("concept-detail-page");

async function requireConceptEditor() {
  if (!(await requireFaqEditor())) return false;
  if (currentConsoleRole() === "viewer" || !canEditSection("concepts")) {
    await showAlert("You have read-only access to this console, so you can't add, edit, comment on or promote concepts. An admin can change your role in User Management → Users.");
    return false;
  }
  return true;
}

document.getElementById("concept-type-select").addEventListener("change", async (e) => {
  if (!conceptDetailId || !ENTITY_TYPES.includes(e.target.value)) return;
  if (!(await requireConceptEditor())) { renderConceptDetailPage(); return; }
  try {
    await setDoc(doc(db, "concepts", conceptDetailId), { type: e.target.value, updatedAt: serverTimestamp() }, { merge: true });
  } catch (err) {
    await showAlert(describeSaveError(err, []));
  }
});

function conceptStatusLabel(c) { return c.status === "promoted" ? "Promoted" : "Active"; }

async function addConcept(name, type) {
  const email = (auth.currentUser && auth.currentUser.email) || null;
  const ref = await addDoc(conceptsRef, {
    name: name.trim(),
    type,
    readmeMd: "",
    requirementsMd: "",
    comments: [],
    status: "active",
    promotedProjectId: null,
    promotedAt: null,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
    ...(email ? { createdByEmail: email } : {}),
    ...newConceptAccess(),
  });
  return ref.id;
}

async function setConceptReadme(id, md) {
  await setDoc(doc(db, "concepts", id), { readmeMd: md, updatedAt: serverTimestamp() }, { merge: true });
}
// Empty input clears it. Up to 300 characters, matching firestore.rules.
async function setConceptDescription(id, text) {
  const t = (text || "").trim();
  try {
    await setDoc(doc(db, "concepts", id), { description: t || deleteField(), updatedAt: serverTimestamp() }, { merge: true });
  } catch (err) {
    await showAlert(describeSaveError(err, [{ label: "Description", value: t, max: 300 }]));
  }
}
async function setConceptRequirements(id, md) {
  await setDoc(doc(db, "concepts", id), { requirementsMd: md, updatedAt: serverTimestamp() }, { merge: true });
}
// `at` is a plain client Date, not serverTimestamp() — same reason
// addItemComment above uses one: Firestore rejects a serverTimestamp()
// sentinel inside an arrayUnion element.
// Empty input clears the link. https only, matching firestore.rules.
async function setConceptArtifact(id, url) {
  const raw = (url || "").trim();
  if (raw && !/^https:\/\//i.test(raw)) { await showAlert("The artifact link must start with https://"); return; }
  await setDoc(doc(db, "concepts", id), {
    artifactUrl: raw || null,
    artifactUpdatedAt: raw ? serverTimestamp() : null,
    updatedAt: serverTimestamp(),
  }, { merge: true });
}
async function addConceptComment(id, text) {
  const trimmed = (text || "").trim();
  if (!trimmed) return;
  await updateDoc(doc(db, "concepts", id), {
    comments: arrayUnion({ author: "viewer", text: trimmed, at: new Date() }),
    updatedAt: serverTimestamp(),
  });
}
async function deleteConcept(c, { button, after } = {}) {
  return deleteDocument("concepts", c.id, {
    ask: [`Delete the concept "${c.name}"? This can't be undone.`, { title: "Delete concept" }],
    what: "Concept", button, after,
  });
}

// One-click promote: carries the concept's README/requirements across onto a
// brand-new project, picks and links its repo folder (root CLAUDE.md →
// "Linking a new project to GitHub" — the folder itself is committed by the
// first ticket that lands, since the browser can't write to GitHub), raises
// and marks the concept promoted (no tickets are raised; Backlog starts empty). The writes aren't one batch — a project with no
// concept pointing at it yet is harmless, and a re-click of Promote would
// just create a second project, which is why the concept's own detail page
// hides Promote the moment `status` flips (see renderConceptDetailPage).
// Program and release are optional and settable later from the Docs page.
// Returns { projectId, folder, tickets: [{id, title, kind}], ticketError }.
function promoteFolderFor(name) {
  return pickRepoFolder(name, [...RESERVED_ROOT_FOLDERS, ...projects.map((p) => p.repoFolder).filter(Boolean)]);
}
const RESERVED_ROOT_FOLDERS = ["backlog-tracker", "faq", "docs", "shared", "scripts", "menu-board-demo", "dsp-integration", "visitor-profile", "brands-suppliers-assets", "github", "node_modules", "functions", "public"];
async function promoteConceptToProject(conceptId, name, programId, releaseId, onProgress, chosenType) {
  const concept = concepts.find((c) => c.id === conceptId);
  if (!concept) return null;
  // The concept's type carries over; only a concept saved before types
  // existed lets the person choose one here.
  const type = typeOf(concept) || chosenType;
  if (!ENTITY_TYPES.includes(type)) throw new Error("Choose a type (Platform or Internal operations) before promoting.");
  const progress = typeof onProgress === "function" ? onProgress : () => {};
  const folder = promoteFolderFor(name);
  progress("Creating project…");
  const data = {
    name: name.trim(),
    type,
    createdAt: serverTimestamp(),
    repoFolder: folder,
    deployBranch: deployBranchForFolder(folder),
    ...newProjectMembership(),
  };
  if (programId) data.programId = programId;
  if (releaseId) data.releaseId = releaseId;
  const ref = await addDoc(projectsRef, data);
  // The concept's text becomes the new project's Requirements / README in
  // projects/{id}/docs/* (not fields on the project doc).
  if (concept.requirementsMd) await setProjectRequirements(ref.id, concept.requirementsMd);
  if (concept.readmeMd) await setProjectReadme(ref.id, concept.readmeMd);
  // Additional documents a demote carried onto the concept go back on.
  for (const d of Array.isArray(concept.documents) ? concept.documents : []) {
    await addProjectDoc(ref.id, d.name || "Untitled", d.contentMd || "");
  }
  // Every interface the concept had now joins the new project, with the
  // move recorded on the interface.
  await repointInterfaces({ type: "concept", id: conceptId }, { type: "project", id: ref.id }, "concept promoted to project");
  await setDoc(doc(db, "concepts", conceptId), {
    type,
    status: "promoted",
    promotedProjectId: ref.id,
    promotedAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  }, { merge: true });
  // No tickets are raised here (3 Nov 2026): auto-splitting the concept's text
  // filed dozens of junk tickets for work already live. The Backlog starts
  // empty and tickets are filed deliberately afterwards.
  const tickets = [];
  const ticketError = null;
  return { projectId: ref.id, folder, tickets, ticketError };
}

// Demote a project back to a concept: the concept takes the project's README,
// Requirements and additional documents, every interface re-points to it,
// then the project is archived (never deleted — its tickets and revision
// history stay with it). Order matters for recovery: the concept exists
// before anything is moved, and the project is archived last, so a failure
// part-way leaves a live project and a harmless extra concept.
async function demoteProjectToConcept(projectId) {
  const project = projects.find((p) => p.id === projectId);
  if (!project) return null;
  await loadProjectDocs(projectId);
  if (projectDocLoadError.get(projectId)) throw new Error(`Couldn't read the project's documents: ${projectDocLoadError.get(projectId)}`);
  const readmeMd = projectDocText.get(`${projectId}/readme`) || "";
  const requirementsMd = projectDocText.get(`${projectId}/requirements`) || "";
  const documents = docsForProject(projectId).map((d) => ({ name: d.name || "", contentMd: d.contentMd || "" }));
  const total = readmeMd.length + requirementsMd.length + documents.reduce((n, d) => n + d.name.length + d.contentMd.length, 0);
  if (total > 700000) throw new Error(`The project's documents total ${total} characters, too many to carry in one concept (limit about 700000). Trim them first.`);
  const email = (auth && auth.currentUser && auth.currentUser.email) || null;
  const ref = await addDoc(conceptsRef, {
    name: project.name, status: "active", readmeMd, requirementsMd, documents,
    ...(typeOf(project) ? { type: typeOf(project) } : {}),
    comments: [{ author: "viewer", text: `Demoted from project "${project.name}" (${projectId}). Its interfaces now point here; the archived project keeps its tickets and revision history.`, at: new Date() }],
    demotedFromProjectId: projectId, createdByEmail: email,
    ...newConceptAccess(),
    createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
  });
  await repointInterfaces({ type: "project", id: projectId }, { type: "concept", id: ref.id }, "project demoted to concept");
  await setDoc(doc(db, "projects", projectId), {
    archived: true, archivedAt: serverTimestamp(), demotedToConceptId: ref.id, updatedAt: serverTimestamp(),
  }, { merge: true });
  return ref.id;
}

document.getElementById("docs-demote-btn").addEventListener("click", async () => {
  if (!docsProjectId) return;
  if (!(await requireConceptEditor())) return;
  const pid = docsProjectId;
  const open = activeItemCountForProject(pid);
  const msg = `Demote "${projectName(pid)}" to a concept? Its README, Requirements and documents are copied to a new concept, its interfaces re-point to that concept, and the project is archived (nothing is deleted).` +
    (open ? `\n\nIt still has ${open} open ticket${open === 1 ? "" : "s"}; they stay on the archived project.` : "");
  if (!(await showConfirmDialog(msg, { title: "Demote to concept", okLabel: "Demote" }))) return;
  try {
    const conceptId = await demoteProjectToConcept(pid);
    closeDocsPage();
    if (conceptId) openConceptDetailPage(conceptId);
  } catch (err) {
    await showAlert(describeSaveError(err, []));
  }
});

function openConceptIncubatorPage() {
  if (!pageAllowed("concepts")) return;
  closeAllSubPages();
  ensureLazy("concepts");
  document.getElementById("projects-root").hidden = true;
  document.getElementById("board-page-header").hidden = true;
  conceptIncubatorPage.hidden = false;
  setRouteHash("#concept-incubator");
  updateTopbarTitle();
  renderConceptIncubatorPage();
}
function closeConceptIncubatorPage() {
  conceptIncubatorPage.hidden = true;
  document.getElementById("projects-root").hidden = false;
  document.getElementById("board-page-header").hidden = false;
}

// URL-routed as #concept-<conceptId> (see openConceptRouteFromHash), so a
// concept's docs page can be linked to and reloaded.
function openConceptDetailPage(id) {
  if (!pageAllowed("concepts")) return;
  const target = `#concept-${encodeURIComponent(id)}`;
  const arrivedByLink = window.location.hash === target;
  closeAllSubPages();
  ensureLazy("concepts", "conceptCritiques");
  conceptDetailId = id;
  document.getElementById("projects-root").hidden = true;
  document.getElementById("board-page-header").hidden = true;
  conceptDetailPage.hidden = false;
  setRouteHash(target, { replace: arrivedByLink });
  renderConceptDetailPage();
}
function closeConceptDetailPage() {
  conceptDictation.halt();
  conceptDetailId = null;
  conceptDetailPage.hidden = true;
  document.getElementById("projects-root").hidden = false;
  document.getElementById("board-page-header").hidden = false;
}

function conceptCardHTML(c) {
  const updated = formatSkillUpdatedAt(c.updatedAt);
  const meta = [conceptStatusLabel(c)];
  if (updated) meta.push(`updated ${updated}`);
  const artifactHref = c.artifactUrl ? safeHttpUrl(c.artifactUrl) : "";
  // The landing page (artifact) is the primary view; the README
  // documentation is the secondary CTA, hidden when there is no artifact
  // because the card click already opens it then.
  const artifactLink = artifactHref
    ? `<a class="concept-artifact-card-link concept-readme-card-link" href="#" role="button">View README documentation</a>`
    : "";
  const rel = conceptRelease(c.id);
  const relNum = rel ? `<div class="concept-release-num" title="Release ${escapeHTML(releaseLabel(rel))}">${escapeHTML(rel.version || rel.name || "")}</div>` : "";
  return `
    <div class="skill-card concept-card${rel ? " has-release" : ""}" data-id="${c.id}" data-artifact-href="${escapeHTML(artifactHref)}"${c.description ? ` title="${escapeHTML(c.description)}"` : ""} style="cursor:pointer;">
      <div class="skill-card-top">
        ${relNum}
        <div class="concept-card-main">
          <div class="skill-card-name">${escapeHTML(c.name || "")} ${typeBadgeHTML(c, escapeHTML)}</div>
          <div class="skill-card-meta">${escapeHTML(meta.join(" · "))}</div>
          ${artifactLink}
        </div>
        <div class="skill-card-actions" data-editor-only>
          <button type="button" class="icon-btn concept-delete-icon-btn" data-id="${c.id}" title="Delete" aria-label="Delete ${escapeHTML(c.name || "concept")}"><span class="material-symbols-outlined">delete</span></button>
        </div>
      </div>
    </div>`;
}

// The hero system map: rebuilt whenever projects, concepts, interfaces or
// releases change, so a new interface contract adds a line with no code change.
let systemMapModel = null;
// The visible window of the map. Default is the whole map, which the SVG's
// viewBox scales to the container width on load and on every resize, so the
// page never scrolls sideways; zoom and pan only move this window.
// null means the whole map, whatever size the layout gave it at this width.
let systemMapView = null;
const systemMapFit = () => fitViewBox(systemMapModel);
// The Internal operations map is bigger than the page: by default it is drawn at
// a readable size and scrolls sideways inside its own frame. "Fit the whole map"
// (or zooming out) shows all of it at once instead.
let internalMapWhole = false;
const internalMapScrolls = () => systemMapType === TYPE_INTERNAL && !internalMapWhole && !systemMapView;
function setSystemMapView(vb) {
  systemMapView = vb;
  const v = vb || systemMapFit();
  const svg = document.querySelector("#system-map-canvas svg");
  if (svg) svg.setAttribute("viewBox", `${v.x} ${v.y} ${v.w} ${v.h}`);
  const canvas = document.getElementById("system-map-canvas");
  const internal = systemMapType === TYPE_INTERNAL;
  canvas.classList.toggle("intmap-frame", internal && !internalMapWhole);
  canvas.classList.toggle("intmap-scrolls", internalMapScrolls());
  if (svg) svg.style.minWidth = internal && !internalMapWhole ? `${Math.round(systemMapModel.layout.w * INTERNAL_SCALE)}px` : "";
}
// Which of the two maps is showing: Platform (the PH platform map, pinned and
// saved) or Internal operations (a fixed layout, js/internal-map.js). Remembered
// per browser only; the choice is a convenience, not shared state.
let systemMapType = TYPE_PLATFORM;
try { if (localStorage.getItem("bt-system-map-type") === TYPE_INTERNAL) systemMapType = TYPE_INTERNAL; } catch (_) { /* private mode */ }
function setSystemMapType(type) {
  if (!ENTITY_TYPES.includes(type) || type === systemMapType) return;
  systemMapType = type;
  try { localStorage.setItem("bt-system-map-type", type); } catch (_) { /* private mode */ }
  systemMapView = null;
  internalMapWhole = false;
  renderSystemMap();
}
function renderSystemMap() {
  const canvas = document.getElementById("system-map-canvas");
  const page = document.getElementById("concept-incubator-page");
  if (!canvas || !page || page.hidden) return;
  const internal = systemMapType === TYPE_INTERNAL;
  document.querySelectorAll("#system-map-type [data-map-type]").forEach((b) => {
    const on = b.dataset.mapType === systemMapType;
    b.classList.toggle("active", on);
    b.setAttribute("aria-pressed", String(on));
  });
  // Re-arrange and History act on the shared saved map: admins only.
  const sharedOnly = { "system-map-rearrange": true, "system-map-history-btn": true };
  for (const id of ["system-map-release", "system-map-rearrange", "system-map-history-btn"]) {
    const el = document.getElementById(id);
    el.hidden = internal || (SCOPED_BOARD && !!sharedOnly[id]);
    const lbl = document.querySelector(`label[for="${id}"]`);
    if (lbl) lbl.hidden = internal;
  }
  if (internal || SCOPED_BOARD) document.getElementById("system-map-history").hidden = true;
  if (internal) {
    document.getElementById("system-map-legend").innerHTML = internalLegendHTML();
    systemMapModel = buildInternalMap({ projects, concepts });
    systemMapLayoutMode = "internal";
    canvas.innerHTML = internalMapHTML(systemMapModel, { canOpen: sectionAllowed });
    setSystemMapView(systemMapView);
    hideSystemMapTip();
    return;
  }
  const sel = document.getElementById("system-map-release");
  const chosen = sel.value;
  const opts = ['<option value="">All releases</option>'].concat(
    releasesInVersionOrder().map((r) => `<option value="${escapeHTML(r.id)}">${escapeHTML(`Release ${r.version || r.name}${r.name && r.version ? ` — ${r.name}` : ""}`)}</option>`));
  const html = opts.join("");
  if (sel.dataset.sig !== html) { sel.innerHTML = html; sel.dataset.sig = html; sel.value = chosen; }
  document.getElementById("system-map-legend").innerHTML = systemMapLegendHTML();
  // The layout depends on the width available, so it is redone on resize.
  // Saved positions are pinned, so only a node with no saved place is placed.
  const width = canvas.clientWidth || window.innerWidth;
  const mode = systemMapModeFor(width);
  const pinned = systemMapRearranging ? null : (systemMapSaved && systemMapSaved.pinned && systemMapSaved.pinned[mode]) || null;
  systemMapModel = layoutSystemMap(buildSystemMap({ projects, concepts, interfaces, releases }), { width, pinned });
  systemMapLayoutMode = systemMapModel.layout.mode;
  canvas.innerHTML = systemMapHTML(systemMapModel, { release: sel.value, viewBox: systemMapView });
  hideSystemMapTip();
  canvas.classList.remove("intmap-frame", "intmap-scrolls");
  scheduleSystemMapSave();
}
let systemMapLayoutMode = null;
let systemMapRearranging = false;

// Save what the drawing now says as the new pinned layout, with a revision of
// the minimal diff. Only an editor writes, only once the saved state has
// loaded, and only when something actually differs - so every open tab
// converges on one layout instead of each laying the map out for itself.
// A scoped member (not an admin) never saves: their map holds only the nodes
// they can see, so saving it would log every hidden node as removed.
const systemMapEditor = () => { const r = document.documentElement.dataset.consoleRole; return !SCOPED_BOARD && !!r && r !== "viewer"; };
let systemMapSaveTimer = null;
let systemMapSaving = false;
function scheduleSystemMapSave() {
  if (systemMapType !== TYPE_PLATFORM) return;
  if (systemMapSaved === undefined || !systemMapEditor()) return;
  clearTimeout(systemMapSaveTimer);
  systemMapSaveTimer = setTimeout(() => saveSystemMapLayout(), 1200);
}
async function writeSystemMapState({ model, mode, pinned, reason, changes, prev }) {
  const me = (auth.currentUser && auth.currentUser.email) || null;
  const state = { pinned: { ...((systemMapSaved && systemMapSaved.pinned) || {}), [mode]: pinned }, snapshot: mapSnapshot(model), updatedAt: serverTimestamp(), updatedByEmail: me, rev: ((systemMapSaved && systemMapSaved.rev) || 0) + 1 };
  const batch = writeBatch(db);
  batch.set(systemMapLayoutRef, state);
  if (changes.length) {
    batch.set(doc(systemMapRevisionsRef), { at: serverTimestamp(), authorEmail: me, reason, mode, rev: state.rev, changes: changes.slice(0, 100), changeCount: changes.length, prevPinned: prev });
  }
  await batch.commit();
}
async function saveSystemMapLayout() {
  if (systemMapType !== TYPE_PLATFORM) return;
  if (systemMapSaving || !systemMapModel || !systemMapEditor() || systemMapSaved === undefined || systemMapRearranging) return;
  const model = systemMapModel;
  const mode = model.layout.mode;
  const pinned = pinnedLayout(model);
  const saved = systemMapSaved;
  const prevPins = (saved && saved.pinned && saved.pinned[mode]) || null;
  const snap = mapSnapshot(model);
  const changes = saved
    ? diffSystemMap(saved.snapshot || { nodes: {}, edges: {} }, snap, (prevPins && prevPins.nodes) || {}, pinned.nodes)
    : [{ op: "baseline", type: "map", id: "map", label: `Baseline: ${Object.keys(snap.nodes).length} nodes, ${Object.keys(snap.edges).length} lines` }];
  const pinsChanged = !prevPins || JSON.stringify(prevPins.nodes) !== JSON.stringify(pinned.nodes) || prevPins.cy !== pinned.cy || prevPins.hn !== pinned.hn;
  if (!changes.length && !pinsChanged) return;
  systemMapSaving = true;
  try {
    await writeSystemMapState({ model, mode, pinned, reason: describeChanges(changes), changes, prev: prevPins || null });
  } catch (err) {
    console.warn("system map layout not saved", err);
  } finally { systemMapSaving = false; }
}

// Re-arrange: the one action that lays everything out afresh, and saves it.
async function rearrangeSystemMap() {
  if (systemMapType !== TYPE_PLATFORM) return;
  if (!systemMapEditor() || !systemMapModel) return;
  const mode = systemMapModel.layout.mode;
  const prev = (systemMapSaved && systemMapSaved.pinned && systemMapSaved.pinned[mode]) || null;
  const fresh = layoutSystemMap(buildSystemMap({ projects, concepts, interfaces, releases }), { width: document.getElementById("system-map-canvas").clientWidth || window.innerWidth });
  const pinned = pinnedLayout(fresh);
  const changes = diffSystemMap(mapSnapshot(fresh), mapSnapshot(fresh), (prev && prev.nodes) || {}, pinned.nodes);
  systemMapSaving = true;
  try {
    await writeSystemMapState({ model: fresh, mode, pinned, reason: "Re-arrange", changes: changes.length ? changes : [{ op: "move", type: "map", id: "map", label: "Re-arranged the whole map" }], prev });
  } catch (err) { console.warn("re-arrange failed", err); } finally { systemMapSaving = false; }
  renderSystemMap();
}

// Roll the pinned positions back to what they were before a revision. Nodes
// and lines follow the board's data, so only positions can be rolled back.
async function rollbackSystemMap(revId) {
  if (systemMapType !== TYPE_PLATFORM) return;
  if (!systemMapEditor()) return;
  const snap = await getDoc(doc(systemMapRevisionsRef, revId));
  if (!snap.exists()) return;
  const r = snap.data();
  if (!r.prevPinned) return;
  const mode = r.mode;
  const cur = (systemMapSaved && systemMapSaved.pinned && systemMapSaved.pinned[mode]) || { nodes: {} };
  const changes = diffSystemMap({ nodes: {}, edges: {} }, { nodes: {}, edges: {} }, cur.nodes, r.prevPinned.nodes);
  const moves = Object.keys(r.prevPinned.nodes).filter((id) => cur.nodes[id] && (cur.nodes[id].x !== r.prevPinned.nodes[id].x || cur.nodes[id].y !== r.prevPinned.nodes[id].y))
    .map((id) => ({ op: "move", type: "node", id, label: id, from: cur.nodes[id], to: r.prevPinned.nodes[id] }));
  const me = (auth.currentUser && auth.currentUser.email) || null;
  const rev = ((systemMapSaved && systemMapSaved.rev) || 0) + 1;
  const batch = writeBatch(db);
  batch.set(systemMapLayoutRef, { ...(systemMapSaved || {}), pinned: { ...((systemMapSaved && systemMapSaved.pinned) || {}), [mode]: r.prevPinned }, updatedAt: serverTimestamp(), updatedByEmail: me, rev });
  batch.set(doc(systemMapRevisionsRef), { at: serverTimestamp(), authorEmail: me, reason: `Rolled back revision ${r.rev}`, mode, rev, changes: (moves.length ? moves : changes).slice(0, 100), changeCount: moves.length || changes.length, prevPinned: cur });
  await batch.commit();
  await renderSystemMapHistory();
}

async function renderSystemMapHistory() {
  const box = document.getElementById("system-map-history");
  if (!box || box.hidden || SCOPED_BOARD) return;
  const snap = await getDocs(query(systemMapRevisionsRef, orderBy("at", "desc")));
  const rows = snap.docs.slice(0, 20).map((d) => ({ id: d.id, ...d.data({ serverTimestamps: "estimate" }) }));
  const when = (t) => (t && t.toDate ? t.toDate().toLocaleString("en-GB") : "");
  box.innerHTML = rows.length ? rows.map((r) => `<div class="sysmap-rev">
      <div class="sysmap-rev-head"><strong>Revision ${escapeHTML(String(r.rev || ""))}</strong> <span>${escapeHTML(when(r.at))} · ${avatarHTML(r.authorEmail, 24)} ${escapeHTML(r.authorEmail || "unknown")} · ${escapeHTML(r.mode || "")}</span>
        ${r.prevPinned ? `<button type="button" class="restore-btn sysmap-rollback" data-rev-id="${escapeHTML(r.id)}" data-editor-only>Roll back positions</button>` : ""}</div>
      <div class="sysmap-rev-reason">${escapeHTML(r.reason || "")}</div>
      <ul>${(r.changes || []).slice(0, 12).map((c) => `<li>${escapeHTML(describeChanges([c], 1))}</li>`).join("")}${(r.changeCount || 0) > 12 ? `<li>+${r.changeCount - 12} more</li>` : ""}</ul>
    </div>`).join("") : '<p class="empty-hint">No revisions yet.</p>';
}
document.getElementById("system-map-rearrange").addEventListener("click", () => {
  if (window.confirm("Re-arrange lays out the whole map afresh and saves it. Every node may move. Continue?")) rearrangeSystemMap();
});
document.getElementById("system-map-history-btn").addEventListener("click", () => {
  const box = document.getElementById("system-map-history");
  box.hidden = !box.hidden;
  renderSystemMapHistory();
});
document.getElementById("system-map-history").addEventListener("click", (e) => {
  const b = e.target.closest(".sysmap-rollback");
  if (b && window.confirm("Roll the pinned positions back to before this revision?")) rollbackSystemMap(b.dataset.revId);
});
{
  let resizeTimer = null;
  window.addEventListener("resize", () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
      const canvas = document.getElementById("system-map-canvas");
      const page = document.getElementById("concept-incubator-page");
      if (!canvas || !page || page.hidden || !systemMapModel) return;
      if (systemMapModeFor(canvas.clientWidth || window.innerWidth) === systemMapLayoutMode) return;
      systemMapView = null; // a different layout has a different size: show it whole
      renderSystemMap();
    }, 150);
  });
}
// iPad: rotation, Split View and the side menu opening or closing change the
// canvas width without always firing a window resize (and the first render can
// run while the page is still laid out at width 0), so watch the canvas itself.
if (typeof ResizeObserver === "function") {
  let lastW = 0;
  new ResizeObserver(() => {
    const canvas = document.getElementById("system-map-canvas");
    const page = document.getElementById("concept-incubator-page");
    if (!canvas || !page || page.hidden) { lastW = 0; return; }
    const w = canvas.clientWidth;
    if (!w || w === lastW) return;
    const first = !lastW;
    lastW = w;
    if (!systemMapModel || first || systemMapModeFor(w) !== systemMapLayoutMode) { systemMapView = null; renderSystemMap(); }
  }).observe(document.getElementById("system-map-canvas"));
}
document.getElementById("system-map-release").addEventListener("change", renderSystemMap);
document.getElementById("system-map-type").addEventListener("click", (e) => {
  const b = e.target.closest("[data-map-type]");
  if (b) setSystemMapType(b.dataset.mapType);
});
function zoomSystemMap(factor, fx = 0.5, fy = 0.5) {
  if (systemMapType === TYPE_INTERNAL && !systemMapView && internalMapWhole === factor > 1) {
    // Between the whole map and the readable size: one step, no window to move.
    internalMapWhole = !internalMapWhole;
    setSystemMapView(null);
    return;
  }
  const v = systemMapView || systemMapFit();
  setSystemMapView(zoomViewBox(v, factor, v.x + v.w * fx, v.y + v.h * fy, systemMapFit()));
}
document.getElementById("system-map-zoom-in").addEventListener("click", () => zoomSystemMap(1.4));
document.getElementById("system-map-zoom-out").addEventListener("click", () => zoomSystemMap(1 / 1.4));
document.getElementById("system-map-fit").addEventListener("click", () => { internalMapWhole = systemMapType === TYPE_INTERNAL; setSystemMapView(null); });
document.getElementById("system-map-canvas").addEventListener("wheel", (e) => {
  if (!e.ctrlKey && !e.metaKey) return; // plain scrolling still scrolls the page
  const svg = e.target.closest("svg");
  if (!svg) return;
  e.preventDefault();
  const r = svg.getBoundingClientRect();
  zoomSystemMap(e.deltaY < 0 ? 1.2 : 1 / 1.2, (e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height);
}, { passive: false });
// Drag to pan (only moves anything once zoomed in).
{
  let drag = null;
  const canvasEl = document.getElementById("system-map-canvas");
  canvasEl.addEventListener("pointerdown", (e) => {
    const svg = e.target.closest("svg");
    if (!svg || e.button !== 0) return;
    if (e.pointerType === "touch" && internalMapScrolls()) return; // a finger scrolls the frame itself
    drag = { left: canvasEl.scrollLeft, sx: e.clientX, sy: e.clientY, view: systemMapView || systemMapFit(), w: svg.getBoundingClientRect().width, moved: false };
  });
  window.addEventListener("pointermove", (e) => {
    if (!drag) return;
    const dx = e.clientX - drag.sx;
    const dy = e.clientY - drag.sy;
    if (Math.abs(dx) + Math.abs(dy) > 4) drag.moved = true;
    if (!drag.moved) return;
    if (internalMapScrolls()) { canvasEl.scrollLeft = drag.left - dx; return; }
    const k = drag.view.w / drag.w;
    setSystemMapView(clampViewBox({ ...drag.view, x: drag.view.x - dx * k, y: drag.view.y - dy * k }, systemMapFit()));
  });
  window.addEventListener("pointerup", () => {
    if (drag && drag.moved) canvasEl.dataset.justPanned = "1";
    drag = null;
  });
  // A touch the browser takes over for scrolling ends in pointercancel, never pointerup.
  window.addEventListener("pointercancel", () => { drag = null; });
}
// Instant tooltips (ticket tbaqBOALxMLRtaDtHrYs): one element shared by every
// node and line, filled synchronously on pointer-over from the live model and
// tickets - no timer, so no delay. Styled like Retail Media Insights' `.pg-tip`.
const systemMapTip = document.createElement("div");
systemMapTip.className = "sysmap-tip";
systemMapTip.setAttribute("role", "tooltip");
systemMapTip.hidden = true;
document.body.appendChild(systemMapTip);
let systemMapTipTarget = null;
function hideSystemMapTip() { systemMapTip.hidden = true; systemMapTipTarget = null; }
function placeSystemMapTip(x, y) {
  const vw = document.documentElement.clientWidth;
  const w = Math.min(320, vw - 16);
  systemMapTip.style.width = w + "px";
  const th = Math.min(systemMapTip.offsetHeight, window.innerHeight - 16);
  const left = Math.max(8, Math.min(x + 14, vw - w - 8));
  let top = y + 16;
  if (top + th > window.innerHeight - 8) top = y - th - 12;
  systemMapTip.style.left = left + "px";
  systemMapTip.style.top = Math.max(8, Math.min(top, window.innerHeight - th - 8)) + "px";
}
function showSystemMapTip(target, x, y) {
  if (!systemMapModel) return false;
  const nodeEl = target.closest("[data-tip-node]");
  const edgeEl = nodeEl ? null : target.closest("[data-tip-edge]");
  const el = nodeEl || edgeEl;
  if (!el) { hideSystemMapTip(); return false; }
  if (systemMapTipTarget !== el) {
    systemMapTip.innerHTML = systemMapType === TYPE_INTERNAL ? internalTipHTML(systemMapModel, nodeEl.dataset.tipNode) : nodeEl
      ? nodeTipHTML(systemMapModel, nodeEl.dataset.tipNode, ticketCounts(items))
      : edgeTipHTML(systemMapModel, Number(edgeEl.dataset.tipEdge));
    systemMapTipTarget = el;
  }
  systemMapTip.hidden = !systemMapTip.innerHTML;
  placeSystemMapTip(x, y);
  return !systemMapTip.hidden;
}
{
  const canvasEl = document.getElementById("system-map-canvas");
  canvasEl.addEventListener("pointermove", (e) => { if (e.pointerType !== "touch") showSystemMapTip(e.target, e.clientX, e.clientY); });
  canvasEl.addEventListener("pointerleave", hideSystemMapTip);
  canvasEl.addEventListener("focusin", (e) => { const r = e.target.getBoundingClientRect(); showSystemMapTip(e.target, r.left + r.width / 2, r.bottom); });
  canvasEl.addEventListener("focusout", hideSystemMapTip);
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") hideSystemMapTip(); });
  document.addEventListener("pointerdown", (e) => { if (!e.target.closest("#system-map-canvas")) hideSystemMapTip(); });
}
function systemMapActivate(target, touch) {
  const canvasEl = document.getElementById("system-map-canvas");
  if (canvasEl.dataset.justPanned) { delete canvasEl.dataset.justPanned; return; }
  if (systemMapType === TYPE_INTERNAL) {
    const el = target.closest("[data-node-id]");
    const n = el && systemMapModel && systemMapModel.byId[el.dataset.nodeId];
    if (!n) { if (touch) { const r = target.getBoundingClientRect(); showSystemMapTip(target, r.left + r.width / 2, r.top + r.height / 2); } return; }
    hideSystemMapTip();
    if (n.opens) window.location.hash = n.opens; // applyRouteFromHash opens the section
    else if (n.kind === "bridge") setSystemMapType(TYPE_PLATFORM); // a bridge opens the Platform map
    else if (n.kind === "concept") openConceptDetailPage(n.id);
    else if (n.kind === "project") openDocsPage(n.id);
    return;
  }
  // Touch: the first tap shows the tooltip, a second tap on the same thing opens it.
  if (touch) {
    const el = target.closest("[data-tip-node],[data-tip-edge]");
    if (el && systemMapTipTarget !== el) { const r = el.getBoundingClientRect(); showSystemMapTip(target, r.left + r.width / 2, r.top + r.height / 2); return; }
    hideSystemMapTip();
  }
  const edge = target.closest("[data-interface-id]");
  if (edge) { openInterfaceModal(edge.dataset.interfaceId, edge.dataset.anchorId); return; }
  const node = target.closest("[data-node-id]");
  if (!node) return;
  const n = systemMapModel && systemMapModel.byId[node.dataset.nodeId];
  if (!n) return;
  const href = n.href ? safeHttpUrl(n.href) : "";
  if (href) window.open(href, "_blank", "noopener");
  else if (n.kind === "concept" && !n.isProject) openConceptDetailPage(n.id);
  else openDocsPage(n.id);
}
document.getElementById("system-map-canvas").addEventListener("click", (e) => systemMapActivate(e.target, e.pointerType === "touch"));
document.getElementById("system-map-canvas").addEventListener("keydown", (e) => {
  if (e.key === "Enter" || e.key === " ") { e.preventDefault(); systemMapActivate(e.target); }
});

function renderConceptIncubatorPage() {
  renderSystemMap();
  // Earliest release first; concepts with no release come after, keeping the
  // query's updatedAt-desc order within each group (Array.sort is stable).
  const rank = new Map(releasesInVersionOrder().map((r, i) => [r.id, i]));
  const orderOf = (c) => { const r = conceptRelease(c.id); return r ? rank.get(r.id) : Infinity; };
  // Promoted concepts are kept (reachable from the project's "Origin concept"
  // link) but no longer shown as tiles, so a promoted idea isn't listed twice.
  const typeFilterEl = document.getElementById("concept-type-filter");
  if (!typeFilterEl.options.length) typeFilterEl.innerHTML = typeOptionsHTML("all", { filter: true });
  const sorted = concepts.filter((c) => c.status !== "promoted" && matchesTypeFilter(c, typeFilterEl.value)).sort((a, b) => {
    const oa = orderOf(a), ob = orderOf(b);
    return oa === ob ? 0 : oa < ob ? -1 : 1;
  });
  document.getElementById("concept-incubator-count").textContent = `${sorted.length} concept${sorted.length === 1 ? "" : "s"}`;
  document.getElementById("concept-incubator-list").innerHTML = sorted.map(conceptCardHTML).join("");
  document.getElementById("concept-incubator-empty").hidden = sorted.length > 0;
}

// A promoted concept is read-only from here on — its README/requirements
// live on as the project's own copies, which is what a person or a Routine
// session should actually be editing past this point.
document.getElementById("concept-access-save").addEventListener("click", async () => {
  if (!conceptDetailId || !isConsoleAdmin()) return;
  const parsed = parseEmailLines(document.getElementById("concept-access-input").value);
  if (parsed.invalid.length) { await showAlert(`Not an email address: ${parsed.invalid.slice(0, 5).join(", ")}`); return; }
  if (parsed.emails.length > 200) { await showAlert("A concept can be shared with up to 200 people."); return; }
  try {
    await updateDoc(doc(db, "concepts", conceptDetailId), { accessEmails: parsed.emails, updatedAt: serverTimestamp() });
  } catch (err) {
    await showAlert(describeSaveError(err, []));
  }
});
function renderConceptDetailPage() {
  if (!conceptDetailId) return;
  const c = concepts.find((x) => x.id === conceptDetailId);
  if (!c) return;
  document.getElementById("concept-detail-name").textContent = c.name || "";
  document.getElementById("concept-detail-status-badge").textContent = conceptStatusLabel(c);

  const promotedHint = document.getElementById("concept-detail-promoted-hint");
  const readonly = c.status === "promoted";
  if (readonly) {
    const p = projects.find((x) => x.id === c.promotedProjectId);
    promotedHint.hidden = false;
    promotedHint.innerHTML = p
      ? `Promoted to project <b>${escapeHTML(p.name)}</b> — its own Docs page is now the source of truth.`
      : "Promoted to a project — its own Docs page is now the source of truth.";
  } else {
    promotedHint.hidden = true;
  }

  // Access (project membership): concepts are private to admins; an admin
  // grants people here. Critiques are read in the console by admins only.
  const accessBlock = document.getElementById("concept-access-block");
  accessBlock.hidden = !isConsoleAdmin();
  const accessInput = document.getElementById("concept-access-input");
  if (document.activeElement !== accessInput) accessInput.value = (Array.isArray(c.accessEmails) ? c.accessEmails : []).join("\n");
  const critiquesBlock = document.getElementById("concept-critiques-block");
  if (critiquesBlock) critiquesBlock.hidden = SCOPED_BOARD;

  const conceptTypeSel = document.getElementById("concept-type-select");
  if (document.activeElement !== conceptTypeSel) {
    conceptTypeSel.innerHTML = typeOptionsHTML(typeOf(c), { withEmpty: !typeOf(c) });
  }
  conceptTypeSel.disabled = readonly;
  const descInput = document.getElementById("concept-description-input");
  if (document.activeElement !== descInput) descInput.value = c.description || "";
  descInput.disabled = readonly;
  document.getElementById("concept-description-save").hidden = readonly;
  const readmeInput = document.getElementById("concept-readme-input");
  if (document.activeElement !== readmeInput) readmeInput.value = c.readmeMd || "";
  readmeInput.disabled = readonly;
  const reqInput = document.getElementById("concept-requirements-input");
  if (document.activeElement !== reqInput) reqInput.value = c.requirementsMd || "";
  reqInput.disabled = readonly;
  const artifactInput = document.getElementById("concept-artifact-input");
  if (document.activeElement !== artifactInput) artifactInput.value = c.artifactUrl || "";
  artifactInput.disabled = readonly;
  const artifactHref = c.artifactUrl ? safeHttpUrl(c.artifactUrl) : "";
  const artifactLink = document.getElementById("concept-artifact-link");
  artifactLink.hidden = !artifactHref;
  if (artifactHref) artifactLink.href = artifactHref;
  document.getElementById("concept-artifact-save").hidden = readonly;
  document.getElementById("concept-readme-save").hidden = readonly;
  document.getElementById("concept-requirements-save").hidden = readonly;
  document.getElementById("concept-promote-block").hidden = readonly;
  document.getElementById("concept-composer").hidden = readonly;
  document.getElementById("concept-comment-submit").hidden = readonly;
  document.getElementById("concept-delete-btn").hidden = readonly;

  const cIfaces = interfacesForEndpoint(c.id);
  document.getElementById("concept-interfaces-list").innerHTML = cIfaces.length
    ? cIfaces.map((f) => interfaceRowHTML(f, c.id)).join("")
    : '<p class="interface-row-empty">No interfaces yet.</p>';
  const carried = Array.isArray(c.documents) ? c.documents : [];
  document.getElementById("concept-docs-block").hidden = !carried.length;
  document.getElementById("concept-docs-list").innerHTML = carried.map((d) => `
    <div class="interface-row"><div class="interface-row-top"><div class="interface-row-title">${escapeHTML(d.name || "")}</div></div>
    <div class="interface-row-content">${escapeHTML(d.contentMd || "")}</div></div>`).join("");

  renderConceptCritiques();
  const notes = (c.comments || []).slice().reverse();
  document.getElementById("concept-notes-list").innerHTML = notes.length
    ? notes.map(eiNoteRowHTML).join("")
    : '<p class="interface-row-empty">No discussion yet.</p>';
}

// ── Concept critiques ────────────────────────────────────────────────────
// A critique is one reviewer's structured review of a concept (see
// concept-critiques.js for the shape and the synthesis). Accepting a
// recommended adjustment appends it to the concept's Requirements (or README)
// under "Critique adjustments", first recording the text it replaces in
// docRevisions so the change can be read back and reversed.
let critiqueSynthOpen = false;

function critiquesOfConcept(id) { return conceptCritiques.filter((k) => k.conceptId === id); }
function critiqueList(label, items) {
  return items && items.length ? `<h4>${label}</h4><ul>${items.map((t) => `<li>${escapeHTML(t)}</li>`).join("")}</ul>` : "";
}
const CRITIQUE_STATE_LABEL = { pending: "Pending", accepted: "Accepted", rejected: "Rejected" };

function critiqueCardHTML(k) {
  const recs = (k.recommendations || []).map((r) => {
    const st = r.status || "pending";
    const buttons = st === "pending"
      ? `<span data-editor-only><button type="button" class="btn-primary critique-decide" data-id="${k.id}" data-rec="${escapeHTML(r.id)}" data-decision="accepted">Accept</button> <button type="button" class="btn-outline critique-decide" data-id="${k.id}" data-rec="${escapeHTML(r.id)}" data-decision="rejected">Reject</button></span>`
      : `<span class="critique-rec-state">${CRITIQUE_STATE_LABEL[st] || st}${r.decidedBy ? ` by ${escapeHTML(r.decidedBy)}` : ""}${r.target ? ` · applied to ${r.target === "readmeMd" ? "README" : "Requirements"}` : ""}</span>`;
    return `<div class="critique-rec"><span class="critique-rec-text">${escapeHTML(r.text)}</span>${buttons}</div>`;
  }).join("");
  const status = k.status === "addressed" ? "Addressed" : k.status === "dismissed" ? "Dismissed" : "Open";
  return `<div class="critique-card" data-id="${k.id}">
    <div class="critique-card-head">
      <b>${escapeHTML(critiqueRoleOf(k))}</b>
      <span class="critique-verdict ${escapeHTML(k.verdict || "")}">${escapeHTML(VERDICT_LABEL[k.verdict] || k.verdict || "")}</span>
      <span class="critique-verdict">${status}</span>
      <span class="critique-meta">${escapeHTML(k.reviewer || "")} · ${escapeHTML(formatNoteAt(k.createdAt))}${k.reviewedRevision ? ` · reviewed text ${escapeHTML(k.reviewedRevision.fingerprint || "")}` : ""}</span>
    </div>
    ${k.summary ? `<p class="ei-note-text">${escapeHTML(k.summary)}</p>` : ""}
    ${critiqueList("Strongest arguments for", k.argumentsFor)}
    ${critiqueList("Strongest arguments against", k.argumentsAgainst)}
    ${critiqueList("Assumptions challenged", k.assumptions)}
    ${recs ? `<h4>Recommended changes</h4>${recs}` : ""}
  </div>`;
}

function synthesisHTML(syn) {
  const who = (list) => escapeHTML([...new Set(list.map((s) => s.role))].join(", "));
  const kindLabel = { verdict: "Verdict", "argument-for": "For", "argument-against": "Against", assumption: "Assumption", recommendation: "Recommendation" };
  const agree = syn.agreement.length
    ? `<ul>${syn.agreement.map((a) => `<li><b>${kindLabel[a.kind] || a.kind}:</b> ${escapeHTML(a.text)} <span class="critique-meta">(${who(a.supporters)})</span></li>`).join("")}</ul>`
    : '<p class="interface-row-empty">No point has been raised by more than one reviewer yet.</p>';
  const disagree = syn.disagreement.length
    ? `<ul>${syn.disagreement.map((d) => d.kind === "verdict"
      ? `<li>${escapeHTML(d.text)} ${d.positions.map((p) => `<span class="critique-meta">${escapeHTML(VERDICT_LABEL[p.verdict])}: ${escapeHTML(p.roles.join(", "))}.</span>`).join(" ")}</li>`
      : `<li><b>Contested:</b> ${escapeHTML(d.text)} <span class="critique-meta">(for: ${who(d.for)}; against: ${who(d.against)})</span></li>`).join("")}</ul>`
    : '<p class="interface-row-empty">No disagreement.</p>';
  const adj = syn.adjustments.length
    ? `<ul>${syn.adjustments.map((a) => `<li>${escapeHTML(a.text)} <span class="critique-meta">(${who(a.supporters)}) · ${CRITIQUE_STATE_LABEL[a.state]}</span></li>`).join("")}</ul>`
    : '<p class="interface-row-empty">No recommended adjustments.</p>';
  const c = syn.verdictCounts;
  const roles = syn.byRole.map((r) => `${escapeHTML(r.role)} (${r.critiques})`).join(", ");
  return `<div><h4>Verdicts</h4><p>${syn.total} critique${syn.total === 1 ? "" : "s"}: ${c["will-work"]} will work, ${c.conditional} conditional, ${c["wont-work"]} won't work.</p>
    <p class="critique-meta">By role: ${roles || "none"}</p>
    <h4>Points of agreement</h4>${agree}<h4>Points of disagreement</h4>${disagree}<h4>Recommended adjustments</h4>${adj}</div>`;
}

function renderConceptCritiques() {
  if (!conceptDetailId) return;
  const c = concepts.find((x) => x.id === conceptDetailId);
  if (!c) return;
  const mine = critiquesOfConcept(conceptDetailId);
  const filterEl = document.getElementById("critique-role-filter");
  const current = filterEl.value;
  const roles = [...new Map(mine.map((k) => [critiqueRoleKey(k.role), critiqueRoleOf(k)])).entries()];
  filterEl.innerHTML = '<option value="">All roles</option>' + roles.map(([key, label]) => `<option value="${escapeHTML(key)}">${escapeHTML(label)}</option>`).join("");
  filterEl.value = roles.some(([key]) => key === current) ? current : "";
  document.getElementById("critique-role-options").innerHTML = roleSuggestions(conceptCritiques).map((r) => `<option value="${escapeHTML(r)}"></option>`).join("");
  const shown = mine.filter((k) => !filterEl.value || critiqueRoleKey(k.role) === filterEl.value);
  document.getElementById("critique-count").textContent = `${shown.length} critique${shown.length === 1 ? "" : "s"}`;
  document.getElementById("concept-critique-add-btn").hidden = false;
  document.getElementById("concept-critiques-list").innerHTML = shown.length
    ? shown.map(critiqueCardHTML).join("")
    : '<p class="interface-row-empty">No critiques yet.</p>';
  document.getElementById("concept-synthesis").innerHTML = critiqueSynthOpen
    ? (shown.length ? synthesisHTML(synthesiseCritiques(mine, { role: filterEl.value ? roles.find(([key]) => key === filterEl.value)[1] : null })) : "")
    : "";
  document.getElementById("critique-synth-btn").textContent = critiqueSynthOpen ? "Hide synthesis" : "Synthesise";
}

async function addConceptCritique(conceptId, f) {
  const c = concepts.find((x) => x.id === conceptId);
  const email = (auth.currentUser && auth.currentUser.email) || "viewer";
  const recommendations = cleanCritiqueList(f.recs).map((text, i) => ({ id: `r${i + 1}`, text, status: "pending" }));
  await addDoc(conceptCritiquesRef, {
    conceptId,
    role: (f.role || "").trim().slice(0, CRITIQUE_LIMITS.role),
    reviewer: email,
    verdict: f.verdict,
    summary: "",
    argumentsFor: cleanCritiqueList(f.for),
    argumentsAgainst: cleanCritiqueList(f.against),
    assumptions: cleanCritiqueList(f.assumptions),
    recommendations,
    status: critiqueStatus(recommendations),
    reviewedRevision: { fingerprint: textFingerprint(c && c.readmeMd, c && c.requirementsMd), conceptUpdatedAt: c && c.updatedAt && c.updatedAt.toDate ? c.updatedAt.toDate().toISOString() : null },
    via: "board",
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
}

// Accept applies the adjustment to the concept; reject changes nothing in the
// concept. Either way the decision, who made it and when stay on the critique.
async function decideCritiqueRecommendation(critiqueId, recId, decision) {
  const k = conceptCritiques.find((x) => x.id === critiqueId);
  if (!k) return;
  const c = concepts.find((x) => x.id === k.conceptId);
  const email = (auth.currentUser && auth.currentUser.email) || "viewer";
  const rec = (k.recommendations || []).find((r) => r.id === recId);
  if (!rec || rec.status !== "pending") return;
  let target = null, revisionId = null;
  if (decision === "accepted") {
    if (!c || c.status === "promoted") { await showAlert("This concept has been promoted, so its README and Requirements are read-only here. Apply the change on the project's Docs page instead."); return; }
    target = "requirementsMd";
    const before = c[target] || "";
    const source = `${critiqueRoleOf(k)} critique`;
    if (before) {
      const rev = await addDoc(docRevisionsRef, {
        target: `concept.${target}`, conceptId: c.id, name: c.name || "", contentMd: before, chars: before.length,
        replacedAt: serverTimestamp(), replacedByEmail: email.toLowerCase(), via: "board",
      });
      revisionId = rev.id;
    }
    await setDoc(doc(db, "concepts", c.id), { [target]: applyAdjustment(before, rec.text, source), updatedAt: serverTimestamp() }, { merge: true });
  }
  const recommendations = k.recommendations.map((r) => r.id === recId
    ? { ...r, status: decision, decidedBy: email, decidedAt: new Date(), ...(target ? { target } : {}), ...(revisionId ? { revisionId } : {}) }
    : r);
  await setDoc(doc(db, "conceptCritiques", critiqueId), { recommendations, status: critiqueStatus(recommendations), updatedAt: serverTimestamp() }, { merge: true });
}

const critiqueForm = document.getElementById("concept-critique-form");
const lines = (id) => document.getElementById(id).value.split("\n");
document.getElementById("concept-critique-add-btn").addEventListener("click", async () => {
  if (!(await requireConceptEditor())) return;
  critiqueForm.hidden = !critiqueForm.hidden;
});
document.getElementById("critique-cancel").addEventListener("click", () => { critiqueForm.hidden = true; });
document.getElementById("critique-submit").addEventListener("click", async () => {
  if (!conceptDetailId) return;
  if (!(await requireConceptEditor())) return;
  const f = {
    role: document.getElementById("critique-role-input").value,
    verdict: document.getElementById("critique-verdict-select").value,
    for: lines("critique-for-input"), against: lines("critique-against-input"),
    assumptions: lines("critique-assumptions-input"), recs: lines("critique-recs-input"),
  };
  if (!f.for.concat(f.against, f.assumptions, f.recs).some((t) => t.trim())) { await showAlert("Add at least one argument, assumption or recommendation."); return; }
  try {
    await addConceptCritique(conceptDetailId, f);
  } catch (err) {
    await showAlert(describeSaveError(err, [{ label: "Role", value: f.role, max: CRITIQUE_LIMITS.role }]));
    return;
  }
  for (const id of ["critique-role-input", "critique-for-input", "critique-against-input", "critique-assumptions-input", "critique-recs-input"]) document.getElementById(id).value = "";
  critiqueForm.hidden = true;
});
document.getElementById("critique-role-filter").addEventListener("change", renderConceptCritiques);
document.getElementById("critique-synth-btn").addEventListener("click", () => { critiqueSynthOpen = !critiqueSynthOpen; renderConceptCritiques(); });
document.getElementById("concept-critiques-list").addEventListener("click", async (e) => {
  const btn = e.target.closest(".critique-decide");
  if (!btn) return;
  if (!(await requireConceptEditor())) return;
  btn.disabled = true;
  try {
    await decideCritiqueRecommendation(btn.dataset.id, btn.dataset.rec, btn.dataset.decision);
  } catch (err) {
    btn.disabled = false;
    await showAlert(describeSaveError(err, []));
  }
});

document.getElementById("concept-incubator-btn").addEventListener("click", () => { closeNavDrawer(); openConceptIncubatorPage(); });
const PROMOTED_CONCEPT_KEPT = "This concept was promoted to a project, so it is kept as that project's history and can't be deleted.";
document.getElementById("concept-incubator-list").addEventListener("click", async (e) => {
  const delBtn = e.target.closest(".concept-delete-icon-btn");
  if (delBtn) {
    if (!(await requireConceptEditor())) return;
    const c = concepts.find((x) => x.id === delBtn.dataset.id);
    if (!c) return;
    if (c.status === "promoted") { await showAlert(PROMOTED_CONCEPT_KEPT, { title: "This concept can't be deleted" }); return; }
    await deleteConcept(c, { button: delBtn });
    return;
  }
  const readmeLink = e.target.closest(".concept-readme-card-link");
  if (readmeLink) {
    e.preventDefault();
    openConceptDetailPage(readmeLink.closest(".concept-card").dataset.id);
    return;
  }
  const card = e.target.closest(".concept-card");
  if (!card) return;
  if (card.dataset.artifactHref) window.open(card.dataset.artifactHref, "_blank", "noopener");
  else openConceptDetailPage(card.dataset.id);
});

document.getElementById("concept-interfaces-list").addEventListener("click", (e) => {
  const editBtn = e.target.closest(".interface-edit-btn");
  if (editBtn) { openInterfaceModal(editBtn.dataset.id, editBtn.dataset.anchorId); return; }
  const delBtn = e.target.closest(".interface-delete-btn");
  if (delBtn) { deleteInterface(delBtn.dataset.id, delBtn); return; }
});
document.getElementById("concept-description-save").addEventListener("click", async () => {
  if (!conceptDetailId) return;
  if (!(await requireConceptEditor())) return;
  setConceptDescription(conceptDetailId, document.getElementById("concept-description-input").value);
});
document.getElementById("concept-readme-save").addEventListener("click", async () => {
  if (!conceptDetailId) return;
  if (!(await requireConceptEditor())) return;
  setConceptReadme(conceptDetailId, document.getElementById("concept-readme-input").value);
});
document.getElementById("concept-artifact-save").addEventListener("click", async () => {
  if (!conceptDetailId) return;
  if (!(await requireConceptEditor())) return;
  setConceptArtifact(conceptDetailId, document.getElementById("concept-artifact-input").value);
});
document.getElementById("concept-requirements-save").addEventListener("click", async () => {
  if (!conceptDetailId) return;
  if (!(await requireConceptEditor())) return;
  setConceptRequirements(conceptDetailId, document.getElementById("concept-requirements-input").value);
});
document.getElementById("concept-comment-submit").addEventListener("click", async () => {
  if (!conceptDetailId) return;
  if (!(await requireConceptEditor())) return;
  const input = document.getElementById("concept-comment-input");
  const text = input.value;
  if (!text.trim()) return;
  conceptDictation.halt();
  await addConceptComment(conceptDetailId, text);
  input.value = "";
});
document.getElementById("concept-delete-btn").addEventListener("click", async () => {
  if (!conceptDetailId) return;
  if (!(await requireConceptEditor())) return;
  const c = concepts.find((x) => x.id === conceptDetailId);
  if (!c) return;
  if (c.status === "promoted") { await showAlert(PROMOTED_CONCEPT_KEPT, { title: "This concept can't be deleted" }); return; }
  await deleteConcept(c, {
    button: document.getElementById("concept-delete-btn"),
    after: () => { if (conceptDetailId === c.id) { closeConceptDetailPage(); openConceptIncubatorPage(); } },
  });
});

// ── New concept modal — name only; README/requirements/discussion are
// filled in afterward from the concept's own detail page, same "one quick
// step" shape as the New Project modal. ─────────────────────────────────
const ncBackdrop = document.getElementById("nc-backdrop");
const updateNcNameCount = wireCharCount(document.getElementById("nc-name-input"), document.getElementById("nc-name-count"));
function openConceptModal() {
  ncBackdrop.hidden = false;
  document.getElementById("nc-name-input").value = "";
  document.getElementById("nc-type-select").innerHTML = typeOptionsHTML("", { withEmpty: true });
  document.getElementById("nc-type-error").hidden = true;
  updateNcNameCount();
  document.getElementById("nc-name-input").focus();
}
function closeConceptModal() { ncBackdrop.hidden = true; }
document.getElementById("concept-add-btn").addEventListener("click", async () => {
  if (!(await requireConceptEditor())) return;
  openConceptModal();
});
document.getElementById("nc-type-select").addEventListener("change", () => { document.getElementById("nc-type-error").hidden = true; });
document.getElementById("nc-cancel").addEventListener("click", closeConceptModal);
document.getElementById("nc-close").addEventListener("click", closeConceptModal);
ncBackdrop.addEventListener("click", (e) => { if (e.target === ncBackdrop) closeConceptModal(); });
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && !ncBackdrop.hidden) closeConceptModal();
});
document.getElementById("nc-submit").addEventListener("click", async () => {
  const nameEl = document.getElementById("nc-name-input");
  const name = nameEl.value.trim();
  if (!name) { nameEl.focus(); return; }
  const ncTypeEl = document.getElementById("nc-type-select");
  if (!ENTITY_TYPES.includes(ncTypeEl.value)) {
    document.getElementById("nc-type-error").hidden = false;
    ncTypeEl.focus();
    return;
  }
  let newId;
  try {
    newId = await addConcept(name, ncTypeEl.value);
  } catch (err) {
    await showAlert(describeSaveError(err, [{ label: "Name", value: name, max: 120 }]));
    return;
  }
  closeConceptModal();
  openConceptDetailPage(newId);
});

// ── Promote-to-project modal — same fields/validation as the New Project
// modal (a "pc-" prefix keeps their ids apart), plus the release this
// ticket asked a promotion to assign. ────────────────────────────────────
const pcBackdrop = document.getElementById("pc-backdrop");
const pcProgramSelect = document.getElementById("pc-program-select");
const pcReleaseSelect = document.getElementById("pc-release-select");
const updatePcNameCount = wireCharCount(document.getElementById("pc-name-input"), document.getElementById("pc-name-count"));
let pcConceptId = null;

let pcBusy = false;
function updatePcFolderHint() {
  const v = document.getElementById("pc-name-input").value.trim();
  document.getElementById("pc-folder-hint").textContent = v ? `Repo folder: ${promoteFolderFor(v)}/` : "";
}
function setPcBusy(busy, message) {
  pcBusy = busy;
  const btn = document.getElementById("pc-submit");
  btn.disabled = busy;
  btn.innerHTML = busy ? '<span class="notify-claude-spinner" aria-hidden="true"></span> Promoting…' : "Promote";
  document.getElementById("pc-cancel").disabled = busy;
  document.getElementById("pc-close").disabled = busy;
  const st = document.getElementById("pc-progress");
  st.hidden = !busy;
  st.textContent = busy ? (message || "") : "";
}

function openPromoteConceptModal(conceptId) {
  const c = concepts.find((x) => x.id === conceptId);
  if (!c) {
    showAlert("This concept isn't loaded, so it can't be promoted. Reload the page and try again.", { title: "Can't promote" });
    return;
  }
  pcConceptId = conceptId;
  pcBackdrop.hidden = false;
  setPcBusy(false);
  const nameEl = document.getElementById("pc-name-input");
  nameEl.value = c.name || "";
  const pcType = document.getElementById("pc-type-select");
  pcType.innerHTML = typeOptionsHTML(typeOf(c), { withEmpty: !typeOf(c) });
  pcType.disabled = !!typeOf(c);
  updatePcNameCount();
  updatePcFolderHint();
  populateProgramSelect(pcProgramSelect, "");
  populateReleaseSelect(pcReleaseSelect, "");
  nameEl.focus();
}
// Closing is blocked while a promotion is running: the pop-up is the only
// place its progress and outcome show.
function closePromoteConceptModal() { if (pcBusy) return; pcBackdrop.hidden = true; pcConceptId = null; }

document.getElementById("concept-promote-btn").addEventListener("click", async () => {
  if (!conceptDetailId) return;
  if (!(await requireConceptEditor())) return;
  openPromoteConceptModal(conceptDetailId);
});
document.getElementById("pc-cancel").addEventListener("click", closePromoteConceptModal);
document.getElementById("pc-close").addEventListener("click", closePromoteConceptModal);
pcBackdrop.addEventListener("click", (e) => { if (e.target === pcBackdrop) closePromoteConceptModal(); });
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && !pcBackdrop.hidden) closePromoteConceptModal();
});
document.getElementById("pc-name-input").addEventListener("input", updatePcFolderHint);
document.getElementById("pc-name-input").addEventListener("keydown", (e) => {
  if (e.key === "Enter" && !e.isComposing) { e.preventDefault(); document.getElementById("pc-submit").click(); }
});
// Same inline "+ New program…" handling as docsProgramSelect — unlike the
// New Project modal, this select's value has to already be a real program
// id (or empty) by the time pc-submit validates, so "__new__" is resolved
// the moment it's picked rather than passed through.
pcProgramSelect.addEventListener("change", async () => {
  if (pcProgramSelect.value !== "__new__") return;
  const name = ((await showPromptDialog("New program/product name:")) || "").trim();
  if (!name) { populateProgramSelect(pcProgramSelect, ""); return; }
  const newId = await createProgram(name);
  populateProgramSelect(pcProgramSelect, newId || "");
});
document.getElementById("pc-submit").addEventListener("click", async () => {
  if (!pcConceptId) return;
  const nameEl = document.getElementById("pc-name-input");
  const name = nameEl.value.trim();
  if (!name) { nameEl.focus(); return; }

  const programId = pcProgramSelect.value !== "__new__" ? pcProgramSelect.value : "";
  const releaseId = pcReleaseSelect.value || "";
  const pcTypeEl = document.getElementById("pc-type-select");
  if (!ENTITY_TYPES.includes(pcTypeEl.value)) {
    await showAlert("Choose a type: Platform or Internal operations.", { title: "Choose a type" });
    pcTypeEl.focus();
    return;
  }
  const conceptId = pcConceptId;
  if (pcBusy) return;
  setPcBusy(true, "Creating project…");
  let result;
  try {
    result = await promoteConceptToProject(conceptId, name, programId, releaseId, (m) => setPcBusy(true, m), document.getElementById("pc-type-select").value);
  } catch (err) {
    setPcBusy(false);
    await showAlert(describeSaveError(err, [{ label: "Project name", value: name, max: 80 }]));
    return;
  }
  setPcBusy(false);
  if (!result) {
    await showAlert("This concept isn't loaded any more, so nothing was created. Reload the page and try again.", { title: "Couldn't promote" });
    return;
  }
  closePromoteConceptModal();
  await showAlert(
    `"${name}" is now a project, with repo folder "${result.folder}/" linked (the folder itself appears in the repo when its first ticket lands).\n\n` +
    "Its Backlog is empty: file tickets deliberately, for example from drafts on the concept thread.\n\nProgram and release can be set later from the project's Docs page.",
    { title: "Project created" });
});
// The concept comment box's own mic is wired up further down, with the
// other three dictation controllers — see the note on SpeechRecognitionCtor.

// ── Releases page ─────────────────────────────────────────────────────────
// Every release, in version order (earliest first). Reading needs only sign-in
// (firestore.rules isBoardReader on `releases`); creating one needs editor
// access, same gate as the Skills page below. Go live is an admin's and
// one-way: it starts the release's documentation (goLiveRelease above); once
// that is approved, its help articles (functions/release-help.js). A live
// release offers it again only while one of its Platform projects is active.
const releasesPage = document.getElementById("releases-page");

function openReleasesPage() {
  if (!pageAllowed("releases")) return;
  ensureLazy("concepts");
  closeAllSubPages();
  document.getElementById("projects-root").hidden = true;
  document.getElementById("board-page-header").hidden = true;
  releasesPage.hidden = false;
  setRouteHash("#releases");
  updateTopbarTitle();
  renderReleasesPage();
}
function closeReleasesPage() {
  releasesPage.hidden = true;
  document.getElementById("projects-root").hidden = false;
  document.getElementById("board-page-header").hidden = false;
}

async function requireReleaseEditor() {
  if (!(await requireFaqEditor())) return false;
  if (currentConsoleRole() === "viewer" || !canEditSection("releases")) {
    await showAlert("You have read-only access to this console, so you can't create or edit releases. An admin can change your role in User Management → Users.");
    return false;
  }
  return true;
}

// Go live: a draft, or a live one with a Platform project active again; never
// while its documentation is being written.
function canGoLive(r) {
  if (r.goLive && r.goLive.status === "writing") return false;
  return r.status !== "live" || planRelease(r, projects).finishing.length > 0;
}
const RELEASE_DOCS_LABELS = { writing: "Being written", failed: "Not written", "awaiting-approval": "Waiting for approval", approved: "Approved" };
const releaseDocsText = (r) => (r.goLive && RELEASE_DOCS_LABELS[r.goLive.status]) || "";
function releaseDocsHTML(r) {
  const g = r.goLive || {}, label = releaseDocsText(r);
  if (!label) return "—";
  const badge = `<span class="badge ${g.status === "approved" ? "badge-status-published" : g.status === "failed" ? "badge-needs-review" : "badge-status-draft"}">${label}</span>`;
  if (g.status === "failed") return `${badge} <span class="info-tip" tabindex="0" role="note" aria-label="${escapeHTML(g.error || "")}" data-tip="${escapeHTML(g.error || "")}"><span class="material-symbols-outlined" aria-hidden="true">info</span></span>`;
  return badge + (g.status === "awaiting-approval" && g.kanbanKey ? ` <a href="#staff-kanban/ticket/${encodeURIComponent(g.kanbanKey)}">${escapeHTML(g.kanbanKey)}</a>` : "");
}

function releaseHelpHTML(r) {
  const label = helpLabel(r), h = r.helpArticles || {}, own = label && !/documentation/.test(label);
  if (!label) return "—";
  const cls = own && h.status === "on-website" ? "badge-status-published" : own && h.status === "failed" ? "badge-needs-review" : "badge-status-draft";
  return `<span class="badge ${cls}">${escapeHTML(label)}</span>`
    + (own && h.status === "awaiting-approval" && h.kanbanKey ? ` <a href="#staff-kanban/ticket/${encodeURIComponent(h.kanbanKey)}">${escapeHTML(h.kanbanKey)}</a>` : "");
}

let releasesList = null;
function releaseCells(r) {
  const liveOn = r.madeLiveAt && r.madeLiveAt.toDate ? r.madeLiveAt.toDate().toLocaleDateString() : "";
  const isLive = r.status === "live";
  const current = currentLiveRelease();
  const isCurrent = !!(current && current.id === r.id);
  const projectCount = projects.filter((p) => p.releaseId === r.id && projectState(p) !== "archived").length;
  const conceptCount = releaseConceptIds(r).length;
  return { liveOn, isLive, isCurrent, projectCount, conceptCount };
}
function getReleasesList() {
  if (!releasesList) {
    releasesList = createDocsList(document.getElementById("releases-grid"), {
      id: "releases", searchLabel: "Search releases", emptyText: "No releases yet.",
      columns: [
        { key: "name", header: "Release", flex: 1, minWidth: 200, text: (r) => r.name || "",
          html: (r) => `<a href="#" class="release-edit-link" data-release-id="${escapeHTML(r.id)}">${escapeHTML(r.name || "")}</a>` },
        { key: "version", header: "Version", width: 95, text: (r) => r.version || "", html: (r) => (r.version ? escapeHTML(r.version) : "—") },
        { key: "status", header: "Status", width: 235, text: (r) => RELEASE_STATUS_LABELS[r.status] || r.status || "",
          html: (r) => { const c = releaseCells(r); return `<span class="badge ${c.isLive ? "badge-status-published" : "badge-status-draft"}">${escapeHTML(RELEASE_STATUS_LABELS[r.status] || r.status || "")}</span>${c.liveOn ? ` <span class="field-hint">${escapeHTML(c.isCurrent ? `current · ${c.liveOn}` : c.liveOn)}</span>` : ""}`; } },
        { key: "action", header: "", width: 230, sortable: false, text: () => "",
          html: (r) => (r.status === "live" ? `<button type="button" class="restore-btn release-audit-btn" data-release-id="${escapeHTML(r.id)}">Help Centre audit</button> ` : "")
            + (canGoLive(r) ? `<button type="button" class="restore-btn release-go-live-btn" data-release-id="${escapeHTML(r.id)}" data-admin-only>${r.goLive && r.goLive.status === "failed" ? "Retry" : "Go live"}</button>` : "") },
        { key: "docs", header: "Documentation", width: 240, text: (r) => releaseDocsText(r), html: (r) => releaseDocsHTML(r) },
        { key: "help", header: "Help articles", width: 230, text: (r) => helpLabel(r), html: (r) => releaseHelpHTML(r) },
        { key: "projects", header: "Projects", width: 170, text: (r) => String(releaseCells(r).projectCount).padStart(6, "0"),
          html: (r) => { const c = releaseCells(r); return `${c.projectCount} project${c.projectCount === 1 ? "" : "s"}${c.conceptCount ? `, ${c.conceptCount} concept${c.conceptCount === 1 ? "" : "s"}` : ""}`; } },
        { key: "created", header: "Created", width: 130, text: (r) => (r.createdAt && r.createdAt.toDate ? r.createdAt.toDate().toISOString() : ""),
          html: (r) => escapeHTML(r.createdAt && r.createdAt.toDate ? r.createdAt.toDate().toLocaleDateString() : "—") },
      ],
    });
  }
  return releasesList;
}

function renderReleasesPage() {
  const rows = releasesInVersionOrder();
  document.getElementById("releases-count").textContent = `${rows.length} release${rows.length === 1 ? "" : "s"}`;
  getReleasesList().setRows(rows);
}

// One place every releases update (REST prime or listener) lands, so every
// view that shows a release stays current: this page, the Docs page's
// picker, and the article editor's two binding pickers (re-populated with
// their CURRENT value, so an unsaved choice survives a live update).
function onReleasesChanged() {
  render();
  if (staffKanban && !staffKanbanPage.hidden) staffKanban.refresh();
  renderSystemMap();
  if (releasesPage && !releasesPage.hidden) renderReleasesPage();
  renderSettingsGrids();
  if (conceptIncubatorPage && !conceptIncubatorPage.hidden) renderConceptIncubatorPage();
  if (docsProjectId) renderDocsPage();
  if (faqArticleEditorPage && !faqArticleEditorPage.hidden) {
    [faIntroducedReleaseSelect, faRemovedReleaseSelect].forEach((sel) => {
      if (document.activeElement !== sel) populateReleaseSelect(sel, sel.value, { emptyLabel: "Not set" });
    });
  }
}

// ── Release editor — one modal for both "+ New release" and clicking a
// release's name. Projects are assigned through projects/{id}.releaseId (a
// project is in one release); concepts (roadmap items) through the release's
// own `conceptIds` list, and a concept sits in one release at a time, so
// ticking it here takes it out of any other release that held it.
function releaseConceptIds(r) { return Array.isArray(r && r.conceptIds) ? r.conceptIds : []; }
function conceptRelease(conceptId) {
  return releases.find((r) => releaseConceptIds(r).includes(conceptId)) || null;
}
const releaseEditorBackdrop = document.getElementById("release-editor-backdrop");
let releaseEditingId = null;
function releaseCheckListHTML(rows, checkedFn, kind, otherLabelFn) {
  if (!rows.length) return `<p class="field-hint">None yet.</p>`;
  return rows.map((x) => {
    const other = otherLabelFn(x);
    return `<label class="release-check"><input type="checkbox" data-kind="${kind}" value="${escapeHTML(x.id)}"${checkedFn(x) ? " checked" : ""}> <span>${escapeHTML(x.name || "")}</span>${other ? ` <span class="field-hint">${escapeHTML(other)}</span>` : ""}</label>`;
  }).join("");
}
function openReleaseEditor(id) {
  ensureLazy("concepts");
  const r = id ? releases.find((x) => x.id === id) : null;
  if (id && !r) return;
  releaseEditingId = id || null;
  document.getElementById("release-editor-title").textContent = r ? "Edit release" : "New release";
  document.getElementById("release-editor-name").value = r ? r.name || "" : "";
  document.getElementById("release-editor-version").value = r ? r.version || "" : "";
  document.getElementById("release-editor-save").textContent = r ? "Save changes" : "Create release";
  const relName = (rid) => { const o = releases.find((x) => x.id === rid); return o ? `in ${releaseLabel(o)}` : ""; };
  const ps = projects.filter((p) => !p.archived).slice().sort((a, b) => (a.name || "").localeCompare(b.name || ""));
  document.getElementById("release-editor-projects").innerHTML = releaseCheckListHTML(
    ps, (p) => !!r && p.releaseId === r.id, "project",
    (p) => (p.releaseId && (!r || p.releaseId !== r.id) ? relName(p.releaseId) : ""));
  const cs = concepts.filter((c) => c.status !== "promoted");
  document.getElementById("release-editor-concepts").innerHTML = releaseCheckListHTML(
    cs, (c) => !!r && releaseConceptIds(r).includes(c.id), "concept",
    (c) => { const o = conceptRelease(c.id); return o && (!r || o.id !== r.id) ? relName(o.id) : ""; });
  releaseEditorBackdrop.hidden = false;
  document.getElementById("release-editor-name").focus();
}
function closeReleaseEditor() { releaseEditorBackdrop.hidden = true; releaseEditingId = null; }
document.getElementById("release-editor-close").addEventListener("click", closeReleaseEditor);
document.getElementById("release-editor-cancel").addEventListener("click", closeReleaseEditor);
releaseEditorBackdrop.addEventListener("click", (e) => { if (e.target === releaseEditorBackdrop) closeReleaseEditor(); });

async function saveReleaseEditor() {
  const name = document.getElementById("release-editor-name").value.trim();
  const version = document.getElementById("release-editor-version").value.trim();
  if (!name) { await showAlert("A release needs a name."); return; }
  if (name.length > 120 || version.length > 40) {
    await showAlert("Keep the name to 120 characters and the version to 40.");
    return;
  }
  const checked = (kind) => Array.from(releaseEditorBackdrop.querySelectorAll(`input[data-kind="${kind}"]:checked`)).map((el) => el.value);
  const projectIds = checked("project");
  const conceptIds = checked("concept");
  const saveBtn = document.getElementById("release-editor-save");
  saveBtn.disabled = true;
  try {
    const email = (auth.currentUser && auth.currentUser.email) || null;
    let id = releaseEditingId;
    if (id) {
      await updateDoc(doc(db, "releases", id), {
        name, version: version || null, conceptIds,
        updatedAt: serverTimestamp(), ...(email ? { updatedByEmail: email } : {}),
      });
    } else {
      id = await createRelease(name, version);
      await updateDoc(doc(db, "releases", id), { conceptIds });
    }
    // A concept belongs to one release: take the ticked ones out of any other.
    for (const other of releases) {
      if (other.id === id) continue;
      const kept = releaseConceptIds(other).filter((cid) => !conceptIds.includes(cid));
      if (kept.length !== releaseConceptIds(other).length) await updateDoc(doc(db, "releases", other.id), { conceptIds: kept });
    }
    for (const p of projects) {
      if (p.archived) continue; // not listed above: a Released project stays in its release
      const inRelease = p.releaseId === id;
      if (projectIds.includes(p.id) && !inRelease) await setProjectRelease(p.id, id);
      else if (!projectIds.includes(p.id) && inRelease) await setProjectRelease(p.id, null);
    }
    closeReleaseEditor();
  } catch (err) {
    console.error("backlog-tracker: couldn't save release", err);
    await showAlert(`Couldn't save the release: ${err && err.code ? err.code : err}`);
  } finally {
    saveBtn.disabled = false;
  }
}
document.getElementById("release-editor-save").addEventListener("click", saveReleaseEditor);

document.getElementById("releases-add-btn").addEventListener("click", async () => {
  if (!(await requireReleaseEditor())) return;
  openReleaseEditor(null);
});

document.getElementById("releases-grid").addEventListener("click", async (e) => {
  const link = e.target.closest(".release-edit-link");
  if (link) {
    e.preventDefault();
    if (await requireReleaseEditor()) openReleaseEditor(link.dataset.releaseId);
    return;
  }
  const auditBtn = e.target.closest(".release-audit-btn");
  if (auditBtn) { openReleaseAuditPage(auditBtn.dataset.releaseId); return; }
  const btn = e.target.closest(".release-go-live-btn");
  if (btn && releases.some((x) => x.id === btn.dataset.releaseId)) goLiveRelease(btn.dataset.releaseId);
});

// ── Release audit (#releases/<id>/audit) ─────────────────────────────────
// What the audit Routine proposed for one release, as a single batch:
// updates and new-article drafts (faqArticles.pendingRevision with
// sourceReleaseId), retire flags (faqArticles.retireProposal) and questions for
// the Answer Engine, under the release's five steps from Go live to the
// website. A row is reviewed side by side, edited or rejected; everything left
// is approved at once, by the account owner only (functions/release-help.js,
// POST /mcp/go-live/help-approve). The record and log live in
// releaseAudits/{releaseId}, which the server writes.
const releaseAuditPage = document.getElementById("release-audit-page");
let auditReleaseId = null;
let auditDoc = null;
let auditUnsub = null;
let auditOwner = false; // the account owner is looking: they get Approve
let auditBusy = false;
const auditSelected = new Set();

function openReleaseAuditPage(releaseId) {
  if (!pageAllowed("releases")) return;
  ensureLazy("faqCategories", "faqArticles");
  closeAllSubPages();
  auditReleaseId = releaseId;
  auditDoc = null;
  auditSelected.clear();
  document.getElementById("projects-root").hidden = true;
  document.getElementById("board-page-header").hidden = true;
  releaseAuditPage.hidden = false;
  setRouteHash(`#releases/${encodeURIComponent(releaseId)}/audit`);
  signedInAsOwner().then((yes) => { auditOwner = yes; renderReleaseAuditPage(); });
  if (auditUnsub) auditUnsub();
  auditUnsub = onSnapshot(doc(db, "releaseAudits", releaseId), (snap) => {
    auditDoc = snap.exists() ? snap.data({ serverTimestamps: "estimate" }) : null;
    renderReleaseAuditPage();
  }, (err) => { console.error("backlog-tracker: release audit listener", err); renderReleaseAuditPage(); });
  renderReleaseAuditPage();
}
function closeReleaseAuditPage() {
  if (!releaseAuditPage || releaseAuditPage.hidden) return;
  releaseAuditPage.hidden = true;
  if (auditUnsub) { auditUnsub(); auditUnsub = null; }
  auditReleaseId = null;
  document.getElementById("projects-root").hidden = false;
  document.getElementById("board-page-header").hidden = false;
}

function auditTimeText(v) {
  const ms = v && typeof v.toMillis === "function" ? v.toMillis() : Date.parse(String(v));
  return Number.isFinite(ms) ? new Date(ms).toLocaleString() : "";
}

function renderReleaseAuditPage() {
  if (!releaseAuditPage || releaseAuditPage.hidden || !auditReleaseId) return;
  const release = releases.find((r) => r.id === auditReleaseId), a = auditDoc || {}, st = a.status;
  document.getElementById("ra-title").textContent = `Help Centre audit${release ? ` — ${releaseLabel(release)}` : ""}`;
  const rows = classifyAudit(faqArticles, auditReleaseId), counts = auditCounts(rows);
  const finished = st === "publishing" || st === "published";
  const total = finished ? (a.articles || []).length : rows.length;
  document.getElementById("ra-count").textContent = `${total} ${finished ? "" : "proposed "}change${total === 1 ? "" : "s"}`;
  document.getElementById("ra-stages").innerHTML = stagesHTML(releaseStages(release, auditDoc));

  const ticket = st === "awaiting-approval" && a.kanbanKey ? ` <a href="#staff-kanban/ticket/${encodeURIComponent(a.kanbanKey)}">${escapeHTML(a.kanbanKey)}</a>` : "";
  document.getElementById("ra-status").innerHTML = (a.sessionUrl && (st === "running" || st === "failed") ? `<a href="${escapeHTML(a.sessionUrl)}" target="_blank" rel="noopener">Open session ↗</a>` : "")
    + (a.summary ? `<p>${escapeHTML(a.summary)}</p>` : "")
    + (st === "publishing" && a.errorMessage ? `<p role="status">${escapeHTML(a.errorMessage)}</p>` : "")
    + ((a.notes || []).length ? `<ul>${a.notes.map((x) => `<li>${escapeHTML(x)}</li>`).join("")}</ul>` : "")
    + ((a.websiteWaiting || []).length && st === "published" ? `<p>Not on the website yet: ${escapeHTML(a.websiteWaiting.join(", "))}.</p>` : "")
    + (rows.length && !finished ? `<p>${counts.update} update${counts.update === 1 ? "" : "s"}, ${counts.new} new article${counts.new === 1 ? "" : "s"}, ${counts.retire} to retire${ticket ? ` —${ticket}` : ""}</p>` : "");

  // By hand: a live release whose documentation is approved, or that has none.
  const docs = release && release.goLive && release.goLive.status;
  const start = document.getElementById("ra-start");
  start.hidden = !(release && release.status === "live" && (!docs || docs === "approved") && !["requested", "running", "written", "publishing"].includes(st));
  start.textContent = st === "failed" ? "Retry" : st ? "Write them again" : "Write the help articles";
  document.getElementById("ra-approval").innerHTML = approveBarHTML(auditDoc, rows.length, auditOwner);
  const approveBtn = document.getElementById("ra-approve-all");
  if (approveBtn) approveBtn.disabled = auditBusy;
  document.getElementById("ra-bulk").hidden = finished || !rows.length;

  const batch = document.getElementById("ra-batch"), kinds = ["update", "new", "retire"];
  if (finished) {
    const said = { published: "Published", rejected: "Rejected", skipped: "Left as it was" };
    batch.innerHTML = kinds.map((k) => {
      const group = (a.articles || []).filter((i) => i.kind === k);
      return group.length ? `<h3>${escapeHTML(k === "retire" ? "Retired articles" : k === "new" ? "New articles" : "Changed articles")} (${group.length})</h3>` + group.map((i) =>
        `<div class="ra-row"><strong>${escapeHTML(i.title)}</strong><span class="badge ${i.state === "published" ? "badge-status-published" : "badge-status-draft"}">${escapeHTML(k === "retire" && i.state === "published" ? "Retired" : said[i.state] || "Being published")}</span>${i.note ? `<div class="ra-note">${escapeHTML(i.note)}</div>` : ""}</div>`).join("") : "";
    }).join("") || '<p class="ra-note">Nothing needed changing.</p>';
  } else if (!rows.length) {
    batch.innerHTML = '<p class="ra-note">No help articles are proposed.</p>';
  } else {
    batch.innerHTML = kinds.map((k) => {
      const group = rows.filter((r) => r.kind === k);
      if (!group.length) return "";
      return `<h3>${escapeHTML(AUDIT_KIND_LABELS[k])} (${group.length})</h3>` + group.map((r) => {
        const art = r.article, id = escapeHTML(art.id);
        return `<div class="ra-row" data-article-id="${id}" data-kind="${k}">
          <label><input type="checkbox" class="ra-pick" data-article-id="${id}" data-kind="${k}"${auditSelected.has(`${k}:${art.id}`) ? " checked" : ""}> <strong>${escapeHTML(k === "retire" ? art.title : art.pendingRevision.title || art.title)}</strong></label>
          <div class="ra-note">${escapeHTML(r.reason || "(no reason given)")}</div>
          <div class="ra-actions">
            ${k === "retire" ? `<a class="restore-btn" href="https://personalisationhub.com/support-centre/article.html?id=${encodeURIComponent(art.id)}" target="_blank" rel="noopener">Open the article ↗</a>` : `<button type="button" class="restore-btn ra-review" data-article-id="${id}">${k === "new" ? "Read it" : "Review side by side"}</button>`}
            ${k === "retire" ? "" : `<button type="button" class="restore-btn ra-edit" data-article-id="${id}" data-editor-only>Edit</button>`}
            <button type="button" class="restore-btn ra-reject" data-article-id="${id}" data-kind="${k}" data-editor-only>Reject</button>
          </div>
        </div>`;
      }).join("");
    }).join("");
  }
  document.getElementById("ra-coverage").innerHTML = questionsHTML(auditDoc) + coverageHTML(auditDoc, faqArticles);

  const log = sortedLog(auditDoc);
  document.getElementById("ra-log").innerHTML = log.length
    ? `<div class="ra-scroll"><table class="ra-log-table"><thead><tr><th>When</th><th>Event</th><th>Article</th><th>By</th><th>Note</th></tr></thead><tbody>${log.map((e) =>
        `<tr><td>${escapeHTML(auditTimeText(e.at))}</td><td>${escapeHTML(AUDIT_LOG_LABELS[e.type] || e.type || "")}</td><td>${escapeHTML(e.title || "")}</td><td>${escapeHTML(e.by || "")}</td><td>${escapeHTML(e.note || "")}</td></tr>`).join("")}</tbody></table></div>`
    : `<p class="ra-note">Nothing logged yet.</p>`;
  const checked = auditDoc && Array.isArray(auditDoc.checked) ? auditDoc.checked : [];
  if (checked.length) {
    document.getElementById("ra-log").innerHTML += `<details><summary>What was checked (${checked.length})</summary><ul>${checked.map((c) => `<li>${escapeHTML(typeof c === "string" ? c : `${c.title || c.id || ""}${c.outcome ? ` — ${c.outcome}` : ""}`)}</li>`).join("")}</ul></details>`;
  }
}

// Reject one proposal: the live article stays as it is. A draft the audit made
// is deleted; one that was there before goes back to being that draft.
async function rejectAuditItem(kind, id) {
  const a = faqArticles.find((x) => x.id === id), p = a && (kind === "retire" ? a.retireProposal : a.pendingRevision);
  if (!p) return;
  const log = (type, note) => logReleaseAudit(p.sourceReleaseId, { type, articleId: id, title: p.title || a.title, note });
  if (kind === "retire") { await setDoc(doc(db, "faqArticles", id), { retireProposal: deleteField(), needsReview: false, updatedAt: serverTimestamp() }, { merge: true }); await log("retire-rejected"); return; }
  if (p.isNew && !p.reused) { await deleteOnServer("faqArticles", id); dropFromList("faqArticles"); await log("rejected", "New article draft deleted"); return; }
  await setDoc(doc(db, "faqArticles", id), { pendingRevision: deleteField(), needsReview: false, updatedAt: serverTimestamp() }, { merge: true });
  await log("rejected");
}

async function rejectSelected() {
  if (!(await requireFaqEditor())) return;
  const picks = Array.from(auditSelected).map((k) => { const i = k.indexOf(":"); return { kind: k.slice(0, i), id: k.slice(i + 1) }; });
  if (!picks.length) { await showAlert("Tick the changes to reject first."); return; }
  if (!(await showConfirmDialog(`Reject ${picks.length} proposed change${picks.length === 1 ? "" : "s"}? The live articles stay as they are and new-article drafts are deleted.`, { title: "Reject selected", okLabel: "Reject", danger: true }))) return;
  for (const p of picks) {
    try { await rejectAuditItem(p.kind, p.id); } catch (err) { console.error("backlog-tracker: audit reject failed", err); await showAlert(`Couldn't reject one change: ${err && err.code ? err.code : err}`); break; }
  }
  auditSelected.clear();
}

// What was on screen is what is approved: the server refuses a set written, or an article edited, since.
async function approveReleaseHelp() {
  if (auditBusy || !auditDoc) return;
  const body = { releaseId: auditReleaseId, attempt: auditDoc.attempt, seen: seenStamps(auditDoc, faqArticles) };
  const what = approveText(auditDoc, classifyAudit(faqArticles, auditReleaseId).length);
  if (!(await showConfirmDialog(`Put ${what} on personalisationhub.com now?`, { title: "Approve all", okLabel: "Approve all" }))) return;
  auditBusy = true; renderReleaseAuditPage();
  try { await goLiveApi("help-approve", body); } catch (err) { await showAlert((err && err.message) || String(err), { title: "Not approved" }); }
  auditBusy = false; renderReleaseAuditPage();
}
async function startReleaseHelp() {
  const id = auditReleaseId, again = auditDoc && auditDoc.status && auditDoc.status !== "failed";
  if (again && !(await showConfirmDialog("Read this release's articles again? What still waits for approval is brought up to date. Nothing on the website changes until it is approved.", { title: "Write them again", okLabel: "Start" }))) return;
  try { await goLiveApi("help-start", { releaseId: id }); } catch (err) { await showAlert((err && err.message) || String(err), { title: "Help articles" }); }
}

releaseAuditPage.addEventListener("change", (e) => {
  const pick = e.target.closest(".ra-pick");
  if (!pick) return;
  const key = `${pick.dataset.kind}:${pick.dataset.articleId}`;
  if (pick.checked) auditSelected.add(key); else auditSelected.delete(key);
});
releaseAuditPage.addEventListener("click", async (e) => {
  const review = e.target.closest(".ra-review");
  if (review) { openFaqRevisionReviewPage(review.dataset.articleId); return; }
  const edit = e.target.closest(".ra-edit");
  if (edit) { openFaqArticleEditorPage(edit.dataset.articleId, { pendingRevision: true }); return; }
  if (e.target.closest("#ra-approve-all")) { approveReleaseHelp(); return; }
  if (e.target.closest("#ra-start")) { startReleaseHelp(); return; }
  const btn = e.target.closest(".ra-reject");
  if (!btn) return;
  if (!(await requireFaqEditor())) return;
  const a = faqArticles.find((x) => x.id === btn.dataset.articleId);
  if (!(await showConfirmDialog(`Reject the change to "${a ? a.title : "this article"}"? The live article stays as it is.`, { title: "Reject", okLabel: "Reject", danger: true }))) return;
  try { await rejectAuditItem(btn.dataset.kind, btn.dataset.articleId); } catch (err) { console.error(err); await showAlert(`Couldn't reject it: ${err && err.code ? err.code : err}`); }
});
document.getElementById("ra-reject-selected").addEventListener("click", rejectSelected);
document.getElementById("ra-back").addEventListener("click", () => openReleasesPage());
// ── Skills page ───────────────────────────────────────────────────────────
// An organisation-wide, shared library of packaged instructions any team
// member's AI agent can pull in over MCP (list_skills/get_skill/
// upload_skill/update_skill/delete_skill in functions/mcp-server.js) —
// unlike a project doc or interface above, a skill belongs to no project at
// all. Reading the page needs only sign-in (firestore.rules' isBoardReader
// on `skills`); adding, editing or deleting a skill needs editor access,
// gated below by requireSkillEditor() the same way FAQ writes are gated by
// requireFaqEditor(), plus an explicit currentConsoleRole() check since a
// viewer is otherwise still "signed in" and would only find out their write
// was rejected from a raw firestore.rules permission-denied.
const skillsPage = document.getElementById("skills-page");

// ── Staff Kanban (#staff-kanban) ─────────────────────────────────────────
// The human task board (kanban-staff-board/REQUIREMENTS.md). Its code lives
// in js/kanban/ and is loaded the first time the page opens, so the Agent
// Board's own load is unchanged. Sub-routes: #staff-kanban (the board),
// #staff-kanban/report?<filters>, #staff-kanban/performance?month=,
// #staff-kanban/settings and
// #staff-kanban/ticket/<PH key> (one ticket, opened over the board).
function loadStaffKanban() {
  if (staffKanban) return Promise.resolve(staffKanban);
  if (!staffKanbanLoading) {
    staffKanbanLoading = import("./kanban/kanban-page.js").then(({ mountStaffKanban }) => {
      staffKanban = mountStaffKanban({
        root: staffKanbanPage, db, storage, auth,
        me: normEmail(auth.currentUser && auth.currentUser.email),
        role: () => (canEditSection("staff-kanban") ? currentConsoleRole() : "viewer"),
        releases: () => releases,
        projects: () => projects,
        interfaces: () => interfaces,
        confirm: (message, opts) => showConfirmDialog(message, opts),
        // A ticket's ⋮ menu and its agent context, read-only (ticket-context-view.js).
        toggleMenu: toggleOptionMenu,
        openContext: (key, from, opts) => { closeAllOptionMenus(); return ticketContextView.open(key, from, opts); },
        // The question bank's review ticket: its approve panel (question-review.js).
        questionReview: (el, opts) => import("./question-review.js").then((m) => m.mountQuestionReview(el, { db, isOwner: signedInAsOwner, apiHeaders: consoleApiHeaders, ...opts })),
        go: (sub, params) => {
          const qs = params ? new URLSearchParams(params).toString() : "";
          setRouteHash(`#staff-kanban${sub ? "/" + sub : ""}${qs ? "?" + qs : ""}`);
          applyRouteFromHash();
        },
      });
      return staffKanban;
    }).catch((err) => { staffKanbanLoading = null; throw err; });
  }
  return staffKanbanLoading;
}
function openStaffKanbanPage(sub, params) {
  if (!pageAllowed("staff-kanban")) return;
  if (staffKanbanPage.hidden) closeAllSubPages();
  document.getElementById("projects-root").hidden = true;
  document.getElementById("board-page-header").hidden = true;
  staffKanbanPage.hidden = false;
  const qs = params ? params.toString() : "";
  setRouteHash(`#staff-kanban${sub ? "/" + sub : ""}${qs ? "?" + qs : ""}`);
  updateTopbarTitle();
  loadStaffKanban().then((k) => { if (!staffKanbanPage.hidden) k.show(sub, params || new URLSearchParams()); })
    .catch((err) => { console.error("backlog-tracker: couldn't load Staff Kanban", err); showAlert("Staff Kanban couldn't load. Reload the page and try again."); });
}
function openStaffKanbanRouteFromHash(hash) {
  const rest = hash.slice("#staff-kanban".length).replace(/^\//, "");
  const [sub, qs] = rest.split("?");
  // "ticket/PH-123" is one ticket's own address (KB-LINK-1): the page opens it.
  openStaffKanbanPage(["report", "performance", "settings"].includes(sub) || /^ticket(\/|$)/.test(sub) ? sub : "", new URLSearchParams(qs || ""));
}
function closeStaffKanbanPage() {
  if (staffKanbanPage.hidden) return;
  staffKanbanPage.hidden = true;
  if (staffKanban) staffKanban.hide();
  document.getElementById("projects-root").hidden = false;
  document.getElementById("board-page-header").hidden = false;
}

function openSkillsPage() {
  if (!pageAllowed("skills")) return;
  closeAllSubPages();
  ensureLazy("skills");
  document.getElementById("projects-root").hidden = true;
  document.getElementById("board-page-header").hidden = true;
  skillsPage.hidden = false;
  setRouteHash("#skills");
  updateTopbarTitle();
  renderSkillsPage();
}
function closeSkillsPage() {
  skillsPage.hidden = true;
  document.getElementById("projects-root").hidden = false;
  document.getElementById("board-page-header").hidden = false;
}

async function requireSkillEditor() {
  if (!(await requireFaqEditor())) return false;
  if (currentConsoleRole() === "viewer" || !canEditSection("skills")) {
    await showAlert("You have read-only access to this console, so you can't add, edit or delete skills. An admin can change your role in User Management → Users.");
    return false;
  }
  return true;
}

function skillFileBlockHTML(f) {
  return `
    <div class="skill-file-block">
      <div class="skill-file-path">${escapeHTML(f.path || "")}</div>
      <pre class="skill-file-content">${escapeHTML(f.content || "")}</pre>
    </div>`;
}

function formatSkillUpdatedAt(v) {
  if (!v || typeof v.toDate !== "function") return "";
  try { return v.toDate().toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" }); } catch { return ""; }
}

function skillOwningTeamBadgeHTML(s) {
  if (!s.owningTeam) return "";
  return `<span class="skill-owning-team-badge">${escapeHTML(s.owningTeam)}</span>`;
}

// Periodic skill-review nudge (eKslgrwgRJtoxyx0oNSV) — a day-cadence-only
// approximation of mcp-server.js's own skillReviewStatus (which also counts
// tickets shipped since the last review): deliberately not reimplementing
// that half here, so the "how due-ness is decided" logic lives in exactly
// one place rather than two that could quietly drift apart. This badge is
// a hint to look, not the authoritative answer — list_skills/get_skill over
// MCP (or a look at the field values themselves) is that.
const SKILL_REVIEW_DEFAULT_CADENCE_DAYS = 60;
function skillReviewBadgeHTML(s) {
  const baseline = s.lastReviewedAt || s.createdAt;
  if (!baseline || typeof baseline.toDate !== "function") return "";
  const days = Math.floor((Date.now() - baseline.toDate().getTime()) / 86400000);
  const cadence = Number.isFinite(s.reviewCadenceDays) ? s.reviewCadenceDays : SKILL_REVIEW_DEFAULT_CADENCE_DAYS;
  if (days < cadence) return "";
  return `<span class="skill-review-due-badge" title="${s.lastReviewedAt ? "Last reviewed" : "Created"} ${escapeHTML(String(days))} days ago — also checks tickets shipped since then over MCP (list_skills/get_skill)">Review due &middot; ${days}d</span>`;
}

// Skill feedback loop (Gcc30u2bQEJwEdUTN6X8) — one entry per real miss
// tagged against this skill (see mcp-server.js's report_skill_miss/
// reportSkillMiss below); `misses` arrives on the skill doc itself via the
// existing live `skills` listener, so this needs no separate fetch the way
// change history's docRevisions lookup does.
function skillMissRowHTML(m) {
  const meta = [m.source, m.phase, m.ticketId ? `item ${m.ticketId}` : "", m.prNumber ? `PR #${m.prNumber}` : "", m.reportedByEmail]
    .filter(Boolean).join(" · ");
  return `<div class="skill-miss-row">
    <div class="skill-miss-meta">${escapeHTML(meta)} &middot; ${escapeHTML(formatNoteAt(m.at))}</div>
    <p class="skill-miss-text">${escapeHTML(m.text)}</p>
  </div>`;
}

function skillCardHTML(s) {
  const files = Array.isArray(s.files) ? s.files : [];
  const misses = Array.isArray(s.misses) ? s.misses.slice().reverse() : [];
  const meta = [`v${s.version || "?"}`, `${files.length} file${files.length === 1 ? "" : "s"}`];
  const updated = formatSkillUpdatedAt(s.updatedAt);
  if (updated) meta.push(`updated ${updated}`);
  return `
    <div class="skill-card" data-id="${s.id}">
      <div class="skill-card-top">
        <div>
          <div class="skill-card-name">${escapeHTML(s.name || "")} ${skillOwningTeamBadgeHTML(s)} ${skillReviewBadgeHTML(s)}</div>
          <div class="skill-card-meta">${escapeHTML(meta.join(" · "))} · <code>${escapeHTML(s.slug || "")}</code></div>
          <div class="skill-card-summary">${escapeHTML(s.summary || "")}</div>
        </div>
        <div class="skill-card-actions" data-editor-only>
          <button type="button" class="icon-btn skill-edit-btn" data-id="${s.id}" title="Edit"><span class="material-symbols-outlined">edit</span></button>
          <button type="button" class="icon-btn skill-delete-btn" data-id="${s.id}" title="Delete" aria-label="Delete ${escapeHTML(s.name || s.slug || "skill")}"><span class="material-symbols-outlined">delete</span></button>
        </div>
      </div>
      <details class="skill-card-files">
        <summary>View files (${files.length})</summary>
        ${files.map(skillFileBlockHTML).join("")}
      </details>
      <div class="skill-card-history">
        <button type="button" class="btn-ghost skill-history-toggle-btn" data-id="${s.id}">Change history</button>
        <div class="skill-history-panel" data-id="${s.id}" hidden></div>
      </div>
      <div class="skill-card-misses">
        <details${misses.length ? "" : " class=\"skill-misses-empty\""}>
          <summary>Misses (${misses.length})<span class="field-hint" style="display:inline;margin:0 0 0 6px;">— real gaps a build or review found this skill should have prevented</span></summary>
          ${misses.length ? misses.map(skillMissRowHTML).join("") : '<p class="interface-row-empty">No misses reported yet.</p>'}
        </details>
        <button type="button" class="btn-ghost skill-report-miss-btn" data-id="${s.id}">Report a miss</button>
        <button type="button" class="btn-ghost skill-mark-reviewed-btn" data-id="${s.id}" title="${s.lastReviewedAt ? `Last reviewed ${formatSkillUpdatedAt(s.lastReviewedAt)}` : "Never explicitly reviewed"}">Mark reviewed</button>
      </div>
    </div>`;
}

function renderSkillsPage() {
  const sorted = skills.slice().sort((a, b) => String(a.name || "").localeCompare(String(b.name || "")));
  document.getElementById("skills-count").textContent = `${sorted.length} skill${sorted.length === 1 ? "" : "s"}`;
  document.getElementById("skills-list").innerHTML = sorted.map(skillCardHTML).join("");
  document.getElementById("skills-empty").hidden = sorted.length > 0;
}

// ── Skill change history (eKFIGtskqbnUTqUTBFBl) ──────────────────────────
// Every MCP-originated skill write (upload_skill/update_skill/delete_skill
// in functions/mcp-server.js) already records what it replaced to
// docRevisions; functions/index.js's onSkillWritten trigger backfills the
// same trail for a write made directly from this console (which can't write
// docRevisions itself — firestore.rules denies it from the browser). Either
// way, this renders it: newest-replaced-first, with a per-revision diff
// against whatever state came right after it (the next-newer revision, or —
// for the most recent one — the skill's current live files).
//
// Fetched lazily (on first expand) and cached per skillId for the life of
// the page load — renderSkillsPage() rebuilds #skills-list wholesale on
// every Firestore update, which would otherwise mean a silent refetch (and
// the panel snapping shut) every time anyone anywhere edits any skill.
const skillHistoryCache = new Map(); // skillId -> revisions[] (newest-replaced-first) | { error }

function formatSkillHistoryAt(v) {
  if (!v || typeof v.toDate !== "function") return "unknown time";
  try { return v.toDate().toLocaleString(undefined, { year: "numeric", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" }); } catch { return "unknown time"; }
}

// Parses a docRevisions doc's contentMd back into a {path,content}[] file
// set — "skill" target stores the files array directly (see
// recordDocRevision call sites in mcp-server.js/index.js); a
// "skill.deleted" revision (not shown on a live card, since the skill it
// describes no longer has one) wraps it in {name,slug,summary,version,files}.
function skillRevisionFiles(rev) {
  try {
    const parsed = JSON.parse(rev.contentMd || "[]");
    if (Array.isArray(parsed)) return parsed;
    if (parsed && Array.isArray(parsed.files)) return parsed.files;
  } catch { /* fall through */ }
  return [];
}

function skillHistoryRowHTML(rev, idx, id) {
  const who = rev.replacedByEmail || "unknown";
  const when = formatSkillHistoryAt(rev.replacedAt);
  const via = rev.via === "console" ? "console" : "MCP agent";
  return `
    <div class="skill-history-row">
      <div class="skill-history-row-meta">${escapeHTML(who)} &middot; ${escapeHTML(when)} &middot; via ${escapeHTML(via)}</div>
      <button type="button" class="btn-ghost skill-history-diff-btn" data-id="${escapeHTML(id)}" data-index="${idx}">View changes</button>
      <div class="skill-history-diff" data-id="${escapeHTML(id)}" data-index="${idx}" hidden></div>
    </div>`;
}

function renderSkillHistoryPanel(id) {
  const panel = document.querySelector(`.skill-history-panel[data-id="${CSS.escape(id)}"]`);
  if (!panel) return;
  const cached = skillHistoryCache.get(id);
  if (!cached) { panel.innerHTML = '<p class="field-hint">Loading…</p>'; return; }
  if (cached.error) { panel.innerHTML = `<p class="field-hint">Couldn't load history: ${escapeHTML(cached.error)}</p>`; return; }
  if (!cached.length) { panel.innerHTML = '<p class="field-hint">No recorded changes yet.</p>'; return; }
  panel.innerHTML = cached.map((rev, idx) => skillHistoryRowHTML(rev, idx, id)).join("");
}

async function toggleSkillHistory(id) {
  const panel = document.querySelector(`.skill-history-panel[data-id="${CSS.escape(id)}"]`);
  if (!panel) return;
  if (!panel.hidden) { panel.hidden = true; return; }
  panel.hidden = false;
  if (skillHistoryCache.has(id)) { renderSkillHistoryPanel(id); return; }
  panel.innerHTML = '<p class="field-hint">Loading…</p>';
  try {
    // A non-admin's query names the target so firestore.rules can prove it
    // (revisionVisible: skill revisions are every member's).
    const snap = await getDocs(SCOPED_BOARD
      ? query(docRevisionsRef, where("skillId", "==", id), where("target", "==", "skill"))
      : query(docRevisionsRef, where("skillId", "==", id)));
    const revisions = snap.docs
      .map((d) => ({ id: d.id, ...d.data() }))
      .filter((r) => r.target === "skill") // "skill.deleted" belongs to no live card
      .sort((a, b) => (b.replacedAt?.toMillis?.() ?? 0) - (a.replacedAt?.toMillis?.() ?? 0));
    skillHistoryCache.set(id, revisions);
  } catch (err) {
    skillHistoryCache.set(id, { error: err instanceof Error ? err.message : String(err) });
  }
  renderSkillHistoryPanel(id);
}

// A revision's "before" state is its own file set; its "after" state is
// whatever replaced it — the next-newer revision's "before", or, for the
// newest revision, the skill's current live files.
function toggleSkillHistoryDiff(btn) {
  const id = btn.dataset.id;
  const idx = Number(btn.dataset.index);
  const revisions = skillHistoryCache.get(id);
  if (!Array.isArray(revisions) || !revisions[idx]) return;
  const panel = document.querySelector(`.skill-history-diff[data-id="${CSS.escape(id)}"][data-index="${idx}"]`);
  if (!panel) return;
  if (!panel.hidden) { panel.hidden = true; return; }
  const oldFiles = skillRevisionFiles(revisions[idx]);
  const newFiles = idx > 0 ? skillRevisionFiles(revisions[idx - 1]) : (skills.find((s) => s.id === id)?.files || []);
  panel.innerHTML = skillFileSetDiffHTML(oldFiles, newFiles);
  panel.hidden = false;
}

// Line-level diff for a skill file's plain-text content, built on the same
// lcsDiff() longest-common-subsequence engine the FAQ revision reviewer
// (renderFaqRevisionChanges/wordDiffHTML, further below) already uses —
// just over lines instead of words, since a word-level diff collapses
// every newline in a source file into a single space on render, which
// would make a code/markdown diff unreadable.
function lineDiffHTML(oldText, newText) {
  const a = String(oldText || "").split("\n");
  const b = String(newText || "").split("\n");
  return lcsDiff(a, b).map(([op, line]) => {
    const cls = op === "eq" ? "diffline-eq" : op === "del" ? "diffline-del" : "diffline-ins";
    const marker = op === "eq" ? " " : op === "del" ? "−" : "+";
    return `<div class="diffline ${cls}"><span class="diffline-marker">${marker}</span><span class="diffline-text">${escapeHTML(line) || "&nbsp;"}</span></div>`;
  }).join("");
}

// Per-file added/removed/changed diff across two {path,content}[] file
// sets — used to show what one skill revision actually changed, whichever
// two snapshots are being compared (see toggleSkillHistoryDiff above).
function skillFileSetDiffHTML(oldFiles, newFiles) {
  const oldMap = new Map((oldFiles || []).map((f) => [f.path, f.content || ""]));
  const newMap = new Map((newFiles || []).map((f) => [f.path, f.content || ""]));
  const paths = Array.from(new Set([...oldMap.keys(), ...newMap.keys()])).sort();
  const blocks = [];
  for (const p of paths) {
    const oldC = oldMap.has(p) ? oldMap.get(p) : undefined;
    const newC = newMap.has(p) ? newMap.get(p) : undefined;
    if (oldC === undefined) {
      blocks.push(`<div class="skill-diff-file"><div class="skill-diff-file-path">${escapeHTML(p)} <span class="skill-diff-badge skill-diff-badge-added">added</span></div>${lineDiffHTML("", newC)}</div>`);
    } else if (newC === undefined) {
      blocks.push(`<div class="skill-diff-file"><div class="skill-diff-file-path">${escapeHTML(p)} <span class="skill-diff-badge skill-diff-badge-removed">removed</span></div>${lineDiffHTML(oldC, "")}</div>`);
    } else if (oldC !== newC) {
      blocks.push(`<div class="skill-diff-file"><div class="skill-diff-file-path">${escapeHTML(p)} <span class="skill-diff-badge skill-diff-badge-changed">changed</span></div>${lineDiffHTML(oldC, newC)}</div>`);
    }
  }
  if (!blocks.length) return '<p class="field-hint">No file changes in this revision (only name/summary/version/owning team changed).</p>';
  return blocks.join("");
}

document.getElementById("skills-list").addEventListener("click", (e) => {
  const editBtn = e.target.closest(".skill-edit-btn");
  if (editBtn) { openSkillModal(editBtn.dataset.id); return; }
  const delBtn = e.target.closest(".skill-delete-btn");
  if (delBtn) { deleteSkillWithConfirm(delBtn.dataset.id, delBtn); return; }
  const historyBtn = e.target.closest(".skill-history-toggle-btn");
  if (historyBtn) { toggleSkillHistory(historyBtn.dataset.id); return; }
  const diffBtn = e.target.closest(".skill-history-diff-btn");
  if (diffBtn) { toggleSkillHistoryDiff(diffBtn); return; }
  const reportMissBtn = e.target.closest(".skill-report-miss-btn");
  if (reportMissBtn) { reportSkillMiss(reportMissBtn.dataset.id); return; }
  const markReviewedBtn = e.target.closest(".skill-mark-reviewed-btn");
  if (markReviewedBtn) { markSkillReviewed(markReviewedBtn.dataset.id); return; }
});

// Periodic skill-review nudge (eKslgrwgRJtoxyx0oNSV) — the console's own
// way to clear skillReviewBadgeHTML's nudge, alongside mcp-server.js's
// mark_skill_reviewed (an agent's own way to do the same thing over MCP).
// Any signed-in member may do this, same reasoning as reportSkillMiss above
// — deciding a skill still looks current isn't an edit to its content.
async function markSkillReviewed(id) {
  const s = skills.find((x) => x.id === id);
  if (!s) return;
  if (!(await showConfirmDialog(`Mark "${s.name || s.slug}" as reviewed today? This clears its review-due nudge and resets the clock.`, { title: "Mark reviewed", okLabel: "Mark reviewed" }))) return;
  await updateDoc(doc(db, "skills", id), {
    lastReviewedAt: serverTimestamp(),
    lastReviewedByEmail: (auth.currentUser && auth.currentUser.email) || null,
  });
}

// Skill feedback loop (Gcc30u2bQEJwEdUTN6X8) — the console's own way to tag
// a miss, alongside mcp-server.js's report_skill_miss (an agent's own way
// to do the same thing over MCP, e.g. from the Deploy flow's skill review —
// see ROUTINE_INSTRUCTIONS.md's "Report skill misses" step). Any signed-in
// member may report one (read-level access, not gated behind
// requireSkillEditor — tagging a real gap isn't the same act as editing a
// skill's own content), same arrayUnion shape either route writes so the
// two sources merge into one running list on the skill doc.
async function reportSkillMiss(id) {
  const s = skills.find((x) => x.id === id);
  if (!s) return;
  const result = await showFieldDialog({
    title: `Report a miss — ${s.name || s.slug || ""}`,
    message: "What did this skill fail to prevent or get right? Appended to its running misses list for the owning team to review — this never changes the skill's own content.",
    fields: [
      { id: "text", label: "What went wrong", multiline: true, rows: 4 },
      { id: "source", label: "Found via", type: "select", options: [{ value: "review", label: "Review finding" }, { value: "build", label: "Build failure" }] },
      { id: "phase", label: "Phase (optional)", type: "select", options: [{ value: "", label: "Unspecified" }, { value: "build", label: "Build" }, { value: "deploy", label: "Deploy" }] },
      { id: "ticketId", label: "Backlog item id (optional)" },
    ],
    okLabel: "Report",
  });
  if (result === null) return;
  const text = (result.text || "").trim();
  if (!text) return;
  await updateDoc(doc(db, "skills", id), {
    misses: arrayUnion({
      text, source: result.source || "review", phase: result.phase || null,
      ticketId: (result.ticketId || "").trim() || null, prNumber: null, projectId: null,
      reportedByEmail: (auth.currentUser && auth.currentUser.email) || null, reportedVia: "console", at: new Date(),
    }),
    lastMissAt: serverTimestamp(),
  });
}

async function deleteSkillWithConfirm(id, button) {
  if (!(await requireSkillEditor())) return;
  const s = skills.find((x) => x.id === id);
  const label = s ? s.name : "this skill";
  await deleteDocument("skills", id, {
    ask: [`Delete "${label}"? This can't be undone from the console (a developer can still recover it from docRevisions).`, { title: "Delete skill" }],
    what: "Skill", button,
  });
}

// ── Add/Edit skill modal ─────────────────────────────────────────────────
const skillBackdrop = document.getElementById("skill-backdrop");
const skillNameInput = document.getElementById("skill-name-input");
const skillSlugInput = document.getElementById("skill-slug-input");
const skillVersionInput = document.getElementById("skill-version-input");
const skillSummaryInput = document.getElementById("skill-summary-input");
const skillOwningTeamInput = document.getElementById("skill-owning-team-input");
const skillFilesList = document.getElementById("skill-files-list");
const skillFileRowTemplate = document.getElementById("skill-file-row-template").textContent;
const updateSkillNameCount = wireCharCount(skillNameInput, document.getElementById("skill-name-count"));
const updateSkillSummaryCount = wireCharCount(skillSummaryInput, document.getElementById("skill-summary-count"));
let editingSkillId = null;

function createSkillFileRow(path, content) {
  const wrap = document.createElement("div");
  wrap.innerHTML = skillFileRowTemplate.trim();
  const row = wrap.firstElementChild;
  const pathInput = row.querySelector(".skill-file-path-input");
  const contentInput = row.querySelector(".skill-file-content-input");
  pathInput.value = path || "";
  contentInput.value = content || "";
  contentInput.maxLength = 100000;
  wireCharCount(contentInput, row.querySelector(".skill-file-content-count"));
  row.querySelector(".skill-file-remove-btn").addEventListener("click", () => {
    // Always leave at least one row — an empty modal with no way to add a
    // file back would be a dead end, not a convenience.
    if (skillFilesList.children.length <= 1) { pathInput.value = ""; contentInput.value = ""; return; }
    row.remove();
  });
  return row;
}

document.getElementById("skill-add-file-btn").addEventListener("click", () => {
  skillFilesList.appendChild(createSkillFileRow("", ""));
});

function readSkillFilesFromModal() {
  return Array.from(skillFilesList.querySelectorAll(".skill-file-row")).map((row) => ({
    path: row.querySelector(".skill-file-path-input").value.trim(),
    content: row.querySelector(".skill-file-content-input").value,
  })).filter((f) => f.path || f.content);
}

function openSkillModal(skillId) {
  editingSkillId = skillId || null;
  skillBackdrop.hidden = false;
  skillFilesList.innerHTML = "";
  if (editingSkillId) {
    const s = skills.find((x) => x.id === editingSkillId);
    document.getElementById("skill-modal-title").textContent = "Edit skill";
    skillNameInput.value = s ? s.name || "" : "";
    skillSlugInput.value = s ? s.slug || "" : "";
    skillSlugInput.disabled = true;
    document.getElementById("skill-slug-hint").textContent = "Slug can't be changed once a skill is created — delete and re-add it under a new slug instead.";
    skillVersionInput.value = s ? s.version || "" : "";
    skillSummaryInput.value = s ? s.summary || "" : "";
    skillOwningTeamInput.value = s ? s.owningTeam || "" : "";
    const files = s && Array.isArray(s.files) && s.files.length ? s.files : [{ path: "", content: "" }];
    files.forEach((f) => skillFilesList.appendChild(createSkillFileRow(f.path, f.content)));
  } else {
    document.getElementById("skill-modal-title").textContent = "New skill";
    skillNameInput.value = "";
    skillSlugInput.value = "";
    skillSlugInput.disabled = false;
    document.getElementById("skill-slug-hint").textContent = "Lowercase letters, numbers and hyphens only — must be unique. Can't be changed once a skill is created.";
    skillVersionInput.value = "1.0.0";
    skillSummaryInput.value = "";
    skillOwningTeamInput.value = "";
    skillFilesList.appendChild(createSkillFileRow("SKILL.md", ""));
  }
  updateSkillNameCount();
  updateSkillSummaryCount();
  skillNameInput.focus();
}
function closeSkillModal() { skillBackdrop.hidden = true; editingSkillId = null; }

document.getElementById("skills-add-btn").addEventListener("click", async () => {
  if (!(await requireSkillEditor())) return;
  openSkillModal(null);
});
document.getElementById("skill-cancel").addEventListener("click", closeSkillModal);
document.getElementById("skill-close").addEventListener("click", closeSkillModal);
skillBackdrop.addEventListener("click", (e) => { if (e.target === skillBackdrop) closeSkillModal(); });
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && !skillBackdrop.hidden) closeSkillModal();
});
document.getElementById("skill-submit").addEventListener("click", async () => {
  if (!(await requireSkillEditor())) return;
  const name = skillNameInput.value.trim();
  if (!name) { skillNameInput.focus(); return; }
  const summary = skillSummaryInput.value.trim();
  if (!summary) { skillSummaryInput.focus(); return; }
  const version = skillVersionInput.value.trim();
  if (!version) { skillVersionInput.focus(); return; }
  const owningTeam = skillOwningTeamInput.value.trim() || null;
  const files = readSkillFilesFromModal();
  if (!files.length) { await showAlert("Add at least one file."); return; }
  for (const f of files) {
    if (!f.path) { await showAlert("Every file needs a path (e.g. SKILL.md)."); return; }
    if (f.content.length > 100000) { await showAlert(`${f.path} is ${f.content.length} characters — the limit is 100,000. Trim it down and try again.`); return; }
  }
  const editorEmail = auth.currentUser ? auth.currentUser.email : null;
  try {
    if (editingSkillId) {
      // lastWriteVia flags this as a console write so functions/index.js's
      // onSkillWritten trigger knows to record the file set it replaced to
      // docRevisions itself — an MCP write (update_skill) already does that
      // synchronously and tags itself "mcp" instead, so the trigger can tell
      // the two apart and never records the same change twice.
      await setDoc(doc(db, "skills", editingSkillId), {
        name, summary, version, owningTeam, files, updatedAt: serverTimestamp(), updatedByEmail: editorEmail, lastWriteVia: "console",
      }, { merge: true });
    } else {
      const slug = skillSlugInput.value.trim().toLowerCase();
      if (!slug || !/^[a-z0-9-]+$/.test(slug)) { skillSlugInput.focus(); await showAlert("Slug must be lowercase letters, numbers and hyphens only."); return; }
      if (skills.some((s) => s.slug === slug)) { skillSlugInput.focus(); await showAlert(`A skill with slug "${slug}" already exists.`); return; }
      await addDoc(skillsRef, {
        name, slug, summary, version, owningTeam, files,
        createdVia: "console",
        lastWriteVia: "console",
        createdByEmail: editorEmail, updatedByEmail: editorEmail,
        createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    await showAlert(describeSaveError(err, [
      { label: "Name", value: name, max: 120 },
      { label: "Summary", value: summary, max: 400 },
    ]));
    return;
  }
  closeSkillModal();
});

// ── VOICE DICTATION — New Item description, and (per a viewer request on
// the comment-modal-restyle ticket, "support the ability to record ... as
// we do with all the other fields") every comment box too: quick comment
// and the Edit item modal's own comment field. ──────────────────────────
// Same approach as the Claude Artifact Prototype Pipeline board: the Web
// Speech API runs entirely in the browser, feature-detected and hidden
// where unsupported. suggestType()/suggestCategory() (used only for the
// New Item field) are plain keyword heuristics — a starting point, not a
// final answer, same as manually picking the toggle/dropdown.
// A `const`, so it is in the temporal dead zone until this line runs: a
// createDictationController() call placed ABOVE this line throws
// "Cannot access 'SpeechRecognitionCtor' before initialization" at module
// evaluation and stops everything after it (25 Sep 2026 — see the note by
// the controllers below, and test/app-boots.test.mjs). Create controllers
// below this line only.
const SpeechRecognitionCtor = window.SpeechRecognition || window.webkitSpeechRecognition;

// Android Chrome's SpeechRecognition duplicates/triples text under
// continuous:true, so Android chains one-utterance sessions instead
// (useContinuousMode() in dictation-results.js, which also catches an
// Android device whose user agent doesn't say so). Everywhere else gets one
// real continuous session instead of chained one-shot ones, which is what
// was dropping the start of the next phrase on desktop Chrome.

// Per-viewer dictation preferences — plain localStorage, same spirit as
// bt-collapsed-projects elsewhere in this file. Never written to
// Firestore, so nothing here is shared between teammates.
function dictationLangPref() {
  try { return localStorage.getItem("bt-dictation-lang") || "en-GB"; } catch (err) { return "en-GB"; }
}
function dictationEnginePref() {
  try {
    const v = localStorage.getItem("bt-dictation-engine");
    return v === "cloud" || v === "local" ? v : "auto";
  } catch (err) { return "auto"; }
}

// Product vocabulary Chrome's on-device engine can be biased toward via
// SpeechRecognitionPhrase (Chrome 142+) — the terms this console's own
// users actually say that a general-purpose recognizer mangles, plus
// whatever this board currently calls its own projects/categories so a
// rename here keeps the list current with no separate maintenance.
function buildDictationPhrases() {
  const base = [
    "Personalisation Hub", "HQ Admin", "Retail Admin", "menu board", "playlist",
    "display type", "DSP", "Firestore", "Firebase", "backlog", "deploy train",
    "Ready for Testing", "Merged to Main", "help centre", "FAQ", "Claude",
  ];
  const names = (typeof projects !== "undefined" ? projects : []).map((p) => p.name).filter(Boolean);
  return Array.from(new Set([...base, ...names, ...CATEGORIES]));
}

// Cloud-engine misses on this team's own vocabulary that spoken-punctuation
// and sentence-casing alone don't fix — matched case-insensitively,
// replaced with the correctly-cased term.
const DICTATION_CORRECTIONS = [
  [/\bpersonalization\b/gi, "Personalisation"],
  [/\bh\s*q\s*admin\b/gi, "HQ Admin"],
  [/\bback\s*log\b/gi, "backlog"],
  [/\bmenu\s*bored\b/gi, "menu board"],
  [/\bfire\s*store\b/gi, "Firestore"],
  [/\bd\s*s\s*p\b/gi, "DSP"],
  [/\bplay\s*list\b/gi, "playlist"],
];

// Spoken punctuation Chrome's recognizer transcribes as literal words —
// longest phrases first so "new paragraph" doesn't get eaten by "new line".
const DICTATION_PUNCTUATION = [
  [/\bnew paragraph\b/gi, "\n\n"],
  [/\bnew line\b/gi, "\n"],
  [/\bfull stop\b/gi, "."],
  [/\bcomma\b/gi, ","],
  [/\bquestion mark\b/gi, "?"],
  [/\bexclamation mark\b/gi, "!"],
];

// Turns one finalized SpeechRecognition result into text ready to append.
// Applied to finalized speech only — interim text is left raw so it
// doesn't visibly rewrite itself mid-utterance. Deliberately does NOT
// capitalize anything yet — a continuous session finalizes one sentence
// across several separate results, and capitalizing each result's own
// start here would wrongly capitalize every mid-sentence continuation
// ("Hello world" + "how are you" becoming "Hello world How are you").
// Capitalization needs to know what precedes this segment, so it's
// capitalizeDictated()'s job, applied by the caller once this segment is
// actually being appended to committed/session text.
function postProcessFinalSegment(raw) {
  let text = raw;
  for (const [pattern, replacement] of DICTATION_PUNCTUATION) text = text.replace(pattern, replacement);
  for (const [pattern, replacement] of DICTATION_CORRECTIONS) text = text.replace(pattern, replacement);
  text = text.replace(/[ \t]+/g, " ").replace(/ *\n */g, "\n").trim();
  // Spoken punctuation words are naturally preceded by a space in speech
  // ("admin full stop" → "admin ."), which the symbol swap above carries
  // straight through — drop it so it reads "admin." rather than "admin .".
  text = text.replace(/[ \t]+([.,!?])/g, "$1");
  return text;
}

// Capitalizes `text`'s own internal sentence starts (after ".", "!", "?" or
// a newline within it), plus its very first letter — but only when `before`
// (whatever precedes it: baseline + committed so far) is empty or itself
// ends a sentence. Keeps a mid-sentence continuation lowercase instead of
// capitalizing it just because it happened to arrive as its own finalized
// result.
function capitalizeDictated(text, before) {
  if (!text) return text;
  let result = text.replace(/([.!?]\s+|\n+)([a-z])/g, (m, lead, letter) => lead + letter.toUpperCase());
  const startsNewSentence = !before || /[.!?]\s*$/.test(before) || /\n$/.test(before);
  if (startsNewSentence) result = result.charAt(0).toUpperCase() + result.slice(1);
  return result;
}

// Appends `addition` to `base`, inserting a separating space only when
// `base` is non-empty, doesn't already end in whitespace, and `addition`
// doesn't itself open with closing punctuation (a spoken "full stop" that
// arrived at the start of the next result must attach to the word before
// it, not float as " ."). This is what keeps a user's own typed line
// breaks intact across dictation restarts, instead of the old
// baseline.replace(/\s+/g," ") that flattened them.
function joinDictated(base, addition) {
  if (!addition) return base;
  if (!base || /\s$/.test(base) || /^[.,!?]/.test(addition)) return base + addition;
  return base + " " + addition;
}

// `follow` is for live dictation: once the box hits its height cap, keep the
// newest words in view (scroll the box to its end, and the page just enough
// that the box's bottom edge is on screen) instead of leaving the top showing.
// Sized from the visual viewport so the on-screen keyboard on mobile counts.
function autoGrow(el, follow) {
  el.style.height = "auto";
  const viewH = (window.visualViewport && window.visualViewport.height) || window.innerHeight;
  const max = Math.max(120, Math.round(viewH * 0.55));
  const next = Math.min(el.scrollHeight, max);
  el.style.height = next + "px";
  el.style.overflowY = el.scrollHeight > max ? "auto" : "hidden";
  if (follow) {
    el.scrollTop = el.scrollHeight;
    if (typeof el.scrollIntoView === "function") el.scrollIntoView({ block: "nearest" });
  }
}

function suggestType(text) {
  const t = (text || "").toLowerCase();
  const bugWords = ["bug", "broken", "doesn't work", "does not work", "crash", "error", "fail", "wrong", "glitch", "stuck", "not working", "issue"];
  return bugWords.some((w) => t.includes(w)) ? "bug" : "feature";
}

function suggestCategory(text) {
  const t = (text || "").toLowerCase();
  const rules = [
    { cat: "Pricing & Offers", words: ["price", "pricing", "rrp", "offer", "discount", "local override"] },
    { cat: "Product Assets", words: ["magic edit", "crop", "brush", "background removal", "remove background", "enhance", "asset", "video", "image", "photo"] },
    { cat: "PH Website", words: ["personalisationhub.com", "ph website", "website page", "website copy", "ph-website"] },
    { cat: "Retail Admin", words: ["retail admin", "store", "stock"] },
    { cat: "HQ Admin", words: ["hq admin", "grid", "table", "column", "settings", "scheduling", "targeting"] },
    { cat: "Backend / Infrastructure", words: ["cloud function", "backend", "firebase", "deploy", "server"] },
  ];
  for (const r of rules) { if (r.words.some((w) => t.includes(w))) return r.cat; }
  return "Uncategorised";
}

// One instance of this per dictated field (New Item description, quick
// comment, Edit item comment) — each gets its own independent
// recognition/listening/stopRequested/silentRestartStreak state via this
// closure, instead of one shared set of module-level variables that only
// one field at a time could use (and activeDictationHalt keeps it to one
// microphone at a time).
// Plain inline SVG rather than the 🎤/⏹ emoji this used to show — emoji
// glyphs render as a different size/color/style per OS and font, which is
// what made the mic button look inconsistent with everything else in the
// app (and with the flat, monochrome stop-square most other AI products'
// own voice input uses, including Claude's — RydDfOtFBQocQMsGSdsb). A
// filled rounded square inside the button's own circular background (see
// .mic-btn.listening's red fill) reads the same way theirs does: an
// unambiguous "recording — tap to stop".
const MIC_ICON_SVG = '<svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor" aria-hidden="true" focusable="false"><path d="M12 15a3.5 3.5 0 0 0 3.5-3.5v-5a3.5 3.5 0 0 0-7 0v5A3.5 3.5 0 0 0 12 15z"/><path d="M18.5 11.5a1 1 0 0 0-2 0 4.5 4.5 0 0 1-9 0 1 1 0 0 0-2 0 6.5 6.5 0 0 0 5.5 6.42V20H9a1 1 0 0 0 0 2h6a1 1 0 0 0 0-2h-2v-2.08a6.5 6.5 0 0 0 5.5-6.42z"/></svg>';
const STOP_ICON_SVG = '<svg viewBox="0 0 24 24" width="14" height="14" fill="currentColor" aria-hidden="true" focusable="false"><rect x="6" y="6" width="12" height="12" rx="2.5"/></svg>';

// Timings for keeping a dictation run alive (20 Oct 2026, "it cuts off and
// stops listening after a while"). Overridable only so
// test/dictation.test.mjs can run them in milliseconds.
const DICTATION_TUNING = Object.assign({
  // Words shown as interim text that the engine then never finalizes for
  // this long are committed by us and the session is recycled. iOS Safari
  // is known to go quiet mid-session with no end or error event (the mic
  // indicator stays on, nothing more is transcribed — WebAudio/web-speech-api
  // issue 96); Chrome finalizes within a second or two of a pause, so this
  // only ever fires on an engine that has stalled.
  stallMs: 4000,
  // No recognition event at all (result, sound, speech, start) for this
  // long: the session is presumed hung and is quietly replaced. Costs
  // nothing in real silence, which Chrome ends by itself well before this.
  idleRecycleMs: 20000,
  // After the user types in the field mid-dictation, listening resumes
  // this long after the last keystroke.
  typingResumeMs: 1200,
  // How long a stop click waits for the engine's last final result.
  stopGraceMs: 3000,
  // Gap between releasing the permission-probe stream and the recogniser
  // claiming the mic (see requestMicAndListen).
  probeReleaseMs: 250,
  tickMs: 1000,
  // How long the New Item agent shows "Writing the ticket…" before filling in.
  agentMs: 450,
}, (typeof window !== "undefined" && window.__btDictationTuning) || {});

// The most recent dictation events across every field, newest last —
// `__btDictationLog` in the browser console shows exactly how a run ended
// (which error code, which restart) when someone reports it stopping.
const dictationLog = [];
if (typeof window !== "undefined") window.__btDictationLog = dictationLog;
function dlog(field, msg) {
  dictationLog.push(`${new Date().toISOString().slice(11, 23)} ${field} ${msg}`);
  if (dictationLog.length > 200) dictationLog.shift();
}

// One microphone at a time. Chrome runs a single recognition per page and
// aborts the older one when another starts, which two fields' restart
// loops would then fight over forever. Starting any field halts the last.
let activeDictationHalt = null;

// `customMic`: the button draws its own states (the New Item Record button),
// so the controller only toggles .listening / aria-pressed on it and leaves
// its markup and title alone. `onState(listening)` fires when a run starts
// and when it ends. `onStop(text, { halted })` — halted is true when the
// owner ended the run (submit, close), not the person clicking stop.
function createDictationController({ textareaEl, micBtn, hintEl, errorEl, onStop, onState, customMic, charCountUpdate }) {
  const field = (micBtn && micBtn.id) || "mic";
  let recognition = null;
  let listening = false;
  // The probe stream is out and the recogniser is about to start.
  let starting = false;
  // Distinguishes an automatic end (the browser closed the session on its
  // own — silence timeout, cloud-session limit, a network hiccup, a stall)
  // from one the user actually asked for (clicking the mic again, closing
  // the form, submitting). ONLY the latter ends dictation: once the mic is
  // on it stays on until the user says otherwise. Reported live (16 Sep and
  // again 20 Oct 2026): dictation "keeps pausing", "cuts off after a while".
  let stopRequested = false;
  // Consecutive automatic restarts that produced not one result. Used ONLY
  // to surface a soft "not hearing anything" hint — never a stop.
  let silentRestartStreak = 0;
  // Consecutive "network" errors. Chrome reports a real outage and a
  // transient cloud-session hiccup with the same code, so a couple are
  // ridden out via restart before it's treated as fatal.
  let networkErrorStreak = 0;
  // Consecutive start() calls that threw, and consecutive "not-allowed" /
  // "audio-capture" errors on a run whose microphone had already worked.
  // Both are retried with a fresh instance a few times before giving up.
  let startFailStreak = 0;
  let refusedStreak = 0;
  let runHadAudio = false;
  let softHintOn = false;
  // Everything dictated so far in this run, carried across the automatic
  // restarts. baseline is whatever was already in the field the moment
  // the user clicked the mic (or last typed into it mid-run).
  let baseline = "";
  let committed = "";
  // The last finalized segment committed. Android's and iOS WebKit's
  // continuous modes are both known to redeliver a prior final result after
  // their own internal restarts — a final that is exactly the segment just
  // committed is dropped rather than doubled.
  let lastFinalKey = "";
  // Turns each session's result events into finals to commit, folding the
  // cumulative finals Android sends ("add", "add a new", "add a new epic")
  // into one (dictation-results.js). lastSegStart: where the segment this
  // session committed last begins in `committed` (-1: none yet), so a final
  // that carries it further can take its place.
  const reader = createResultReader();
  let lastSegStart = -1;
  // Where the segment lastFinalKey names begins: a redelivered final adopts
  // it as this session's last segment, so a cumulative final after it
  // replaces it rather than writing it out again.
  let lastKeyStart = -1;
  // This session's words not yet finalized, exactly as shown in the field,
  // and when they last changed. A session that ends (or stalls) without
  // finalizing them commits them as they are — nothing the user saw
  // appear is ever taken back by a restart.
  let interim = "";
  let interimAt = 0;
  let lastEventAt = 0;
  let sessionStartedAt = 0;
  let heardSomething = false;
  // What onerror asked onend to do instead of an immediate same-instance
  // restart: { fresh: true, delay: ms }.
  let restartPlan = null;
  let lastRendered = null;
  let restartTimer = null;
  let stopWatchdog = null;
  let startTimer = null;
  let tickTimer = null;
  // Chrome 142+ rejects phrases on an engine that doesn't support them via
  // an async "phrases-not-supported" error rather than a thrown exception
  // — once seen, stop trying so every restart doesn't repeat it.
  let phrasesUnsupported = false;
  // Screen Wake Lock. A phone left to idle while someone dictates turns its
  // screen off, and the moment it does the browser suspends the page and
  // recognition dies with it. Held for as long as the mic is on; the
  // browser drops it whenever the page is hidden, so it is re-requested
  // when the page comes back (onVisibilityChange).
  let wakeLock = null;
  let wakeWanted = false;
  // Set when a session ended while the page was hidden: no restart is
  // attempted against a suspended page; the run resumes on visibility.
  let suspendedWhileHidden = false;
  // True while halt() is ending the run, so onStop/onState can tell the
  // owner closing or submitting from the person's own stop click.
  let haltingNow = false;

  function showError(msg) {
    softHintOn = false;
    if (!errorEl) return;
    if (!msg) { errorEl.textContent = ""; errorEl.classList.remove("on"); return; }
    errorEl.textContent = msg;
    errorEl.classList.add("on");
  }
  // Same line as showError, but flagged so the next real result clears it
  // — informational only, never a stop.
  function showSoftHint(msg) { showError(msg); softHintOn = true; }

  function render(liveText) {
    let next = joinDictated(joinDictated(baseline, committed), (liveText || "").trim());
    // Assigning .value from script bypasses the textarea's maxlength, so
    // clamp here — otherwise a long dictation ran past the field's
    // firestore.rules bound and only failed later as a bare 403.
    if (textareaEl.maxLength > 0 && next.length > textareaEl.maxLength) {
      next = next.slice(0, textareaEl.maxLength);
      showError(`Reached the ${textareaEl.maxLength}-character limit for this field.`);
    }
    textareaEl.value = next;
    lastRendered = next;
    autoGrow(textareaEl, true);
    if (charCountUpdate) charCountUpdate();
  }

  // One finalized result → committed text, exactly once. `replaces`: it
  // takes the place of this session's last segment (see `reader`).
  function commitFinal(rawTranscript, replaces) {
    const before = replaces && lastSegStart >= 0 ? committed.slice(0, lastSegStart) : committed;
    const processed = capitalizeDictated(postProcessFinalSegment(rawTranscript || ""), joinDictated(baseline, before));
    if (!processed) return;
    const key = processed.toLowerCase();
    if (!replaces && key === lastFinalKey) { lastSegStart = lastKeyStart; return; }
    lastFinalKey = key;
    lastSegStart = lastKeyStart = before.length;
    committed = joinDictated(before, processed);
  }
  function commitInterim() {
    const pending = interim;
    interim = "";
    const settled = reader.settle(pending);
    if (settled) commitFinal(settled.text, settled.replaces);
  }

  // Detach an instance's handlers before anything else touches it, so a
  // stop()/abort() on it can never re-enter our own onend (an unguarded
  // version once spun into thousands of instances off a single restart).
  function detach(instance) {
    if (!instance) return;
    instance.onend = null; instance.onerror = null; instance.onresult = null;
    instance.onstart = null; instance.onaudiostart = null; instance.onsoundstart = null; instance.onspeechstart = null;
  }
  // Drop the current instance and release its microphone straight away.
  // abort(), not stop(): with the handlers detached there is nobody left
  // to receive a final result, and abort() frees the mic without waiting.
  function discard() {
    const r = recognition;
    recognition = null;
    if (r) { detach(r); try { r.abort(); } catch (err) {} }
  }

  async function acquireWakeLock() {
    if (!wakeWanted || wakeLock || !navigator.wakeLock || typeof navigator.wakeLock.request !== "function") return;
    try {
      const lock = await navigator.wakeLock.request("screen");
      if (!wakeWanted) { try { await lock.release(); } catch (err) {} return; }
      wakeLock = lock;
      lock.addEventListener("release", () => { if (wakeLock === lock) wakeLock = null; });
    } catch (err) {
      // Refused — page not visible, battery saver, or a policy. Dictation
      // still works; the screen just isn't held on.
    }
  }
  function releaseWakeLock() {
    const lock = wakeLock;
    wakeLock = null;
    if (lock) { try { lock.release(); } catch (err) {} }
  }

  function createRecognition() {
    const engine = dictationEnginePref();
    const useLocal = engine === "local";
    const r = new SpeechRecognitionCtor();
    // Chrome's on-device engine only ships an en-US model, so "On-device"
    // always means en-US; "Auto"/"cloud" use the per-viewer language,
    // defaulting to en-GB (Chrome's cloud recogniser is measurably worse on
    // British accents/spellings when told to expect US English).
    r.lang = useLocal ? "en-US" : dictationLangPref();
    if (useLocal && "processLocally" in r) {
      r.processLocally = true;
      if (!phrasesUnsupported && "phrases" in r && typeof window.SpeechRecognitionPhrase === "function") {
        try {
          r.phrases = buildDictationPhrases().map((p) => new SpeechRecognitionPhrase(p, 4));
        } catch (err) { /* not supported here — onerror catches the async case too */ }
      }
    }
    // continuous:true is a known bad actor on Android Chrome (speech
    // tripled, then dead around 10s), so Android chains one-utterance
    // sessions; everywhere else one continuous session, restarted in onend
    // whenever the browser ends it on its own. beginSession() sets it again
    // before every start, in case this run has since caught the engine
    // sending cumulative finals.
    r.continuous = useContinuousMode();
    r.interimResults = true;
    r.maxAlternatives = 1;
    // Every handler checks it still belongs to the live instance: a
    // replaced instance's late events are ignored, never written.
    const mine = () => r === recognition;
    const touch = () => { if (mine()) lastEventAt = Date.now(); };
    r.onstart = touch;
    r.onsoundstart = touch;
    r.onspeechstart = touch;
    r.onaudiostart = () => { if (!mine()) return; lastEventAt = Date.now(); runHadAudio = true; };
    r.onresult = (e) => {
      if (!mine()) return;
      heardSomething = true;
      runHadAudio = true;
      silentRestartStreak = 0;
      networkErrorStreak = 0;
      refusedStreak = 0;
      lastEventAt = Date.now();
      if (softHintOn) showError("");
      // Walks from e.resultIndex (the first result that changed since the
      // last event, Google's own Web Speech demo pattern), committing each
      // final exactly once and folding Android's cumulative ones.
      const { finals, interim: interimText } = reader.read(e);
      for (const f of finals) commitFinal(f.text, f.replaces);
      if (interimText !== interim) { interim = interimText; interimAt = Date.now(); }
      render(interim);
    };
    r.onerror = (e) => {
      if (!mine()) return;
      const code = e && e.error;
      dlog(field, `error ${code}`);
      const hidden = typeof document !== "undefined" && document.visibilityState === "hidden";
      if (code === "not-allowed" || code === "service-not-allowed" || code === "audio-capture") {
        if (hidden) {
          // A hidden page (screen off, app switched) loses the mic and is
          // told so with these same codes — not a real denial. onend parks
          // the run until the page is visible again.
          suspendedWhileHidden = true;
          return;
        }
        if (runHadAudio && refusedStreak < 3) {
          // The mic worked earlier in this run, so this is not a denial:
          // a restart outside the click gesture (Safari), or the device
          // briefly busy. Try again on a fresh instance after a beat.
          refusedStreak++;
          restartPlan = { fresh: true, delay: 500 * refusedStreak };
          return;
        }
        showError(code === "audio-capture"
          ? "No microphone could be accessed — check it isn't in use by another app, then tap the mic again."
          : runHadAudio
            ? "The browser paused dictation — tap the mic to carry on."
            : "Microphone access is blocked for this page — check your browser's site permissions and try again.");
        stopRequested = true;
      } else if (code === "network") {
        networkErrorStreak++;
        if (networkErrorStreak >= 3) {
          showError("Dictation needs an internet connection to convert speech to text — check your connection and try again.");
          stopRequested = true;
        } else {
          restartPlan = { fresh: true, delay: 300 * networkErrorStreak };
        }
      } else if (code === "language-not-supported") {
        showError(`Dictation isn't available for ${r.lang} in this browser — switch the engine in Settings.`);
        stopRequested = true;
      } else if (code === "phrases-not-supported") {
        // Not fatal — drop phrase biasing for the rest of this run.
        phrasesUnsupported = true;
        restartPlan = { fresh: true, delay: 0 };
      } else if (code === "no-speech" || code === "aborted") {
        // Expected/transient: "no-speech" is the browser's own silence
        // timeout; "aborted" means something else took the recogniser.
        // onend restarts unless the user asked to stop.
      } else if (code) {
        showError(`Dictation stopped (${code}) — you can keep typing instead.`);
        stopRequested = true;
      }
    };
    r.onend = () => {
      if (!mine()) return;
      dlog(field, `end after ${Date.now() - sessionStartedAt}ms${heardSomething ? "" : " (nothing heard)"}`);
      // Anything shown but never finalized is kept, not dropped.
      if (interim) { commitInterim(); render(""); }
      if (stopRequested || !listening) { stopListening(); return; }
      if (suspendedWhileHidden || (typeof document !== "undefined" && document.visibilityState === "hidden")) {
        // The page is hidden — screen off or app switched — which is why
        // the session ended; a restart now would only fail the same way.
        suspendedWhileHidden = true;
        return;
      }
      if (!heardSomething) {
        silentRestartStreak++;
        if (silentRestartStreak >= 3) showSoftHint("Still listening, but not hearing anything yet — check the mic isn't muted or in use by another app.");
      }
      const plan = restartPlan;
      restartPlan = null;
      if (plan) { scheduleRestart(plan.delay, plan.fresh); return; }
      // The browser ended this session on its own but nobody asked to stop
      // — restart the SAME instance, synchronously: every millisecond
      // between its end and our start is speech nobody hears, and reusing
      // one instance is what iOS Safari needs (a new instance created
      // outside the click gesture is the one it refuses). Only a session
      // that died almost instantly with nothing heard waits a beat first,
      // so a broken engine can't spin flat out.
      const lived = Date.now() - sessionStartedAt;
      if (heardSomething || lived >= 1000) beginSession(false);
      else scheduleRestart(600, true);
    };
    return r;
  }

  // Start (or restart) one recognition session within the current run.
  // `fresh` replaces the instance; otherwise the ended one is reused.
  function beginSession(fresh) {
    if (!listening || stopRequested) return;
    if (restartTimer) { clearTimeout(restartTimer); restartTimer = null; }
    if (fresh || !recognition) {
      discard();
      recognition = createRecognition();
    }
    heardSomething = false;
    interim = "";
    reader.reset();
    lastSegStart = -1;
    recognition.continuous = useContinuousMode();
    sessionStartedAt = lastEventAt = Date.now();
    try {
      recognition.start();
      startFailStreak = 0;
      dlog(field, `start${fresh ? " (new instance)" : ""}`);
    } catch (err) {
      // InvalidStateError (the old session hadn't finished ending) or a
      // refusal. A fresh instance after a beat usually clears it.
      startFailStreak++;
      dlog(field, `start threw ${err && err.name} (${startFailStreak})`);
      if (startFailStreak >= 3) {
        showError("Dictation didn't start — tap the mic to try again, or keep typing.");
        stopListening();
        return;
      }
      scheduleRestart(400 * startFailStreak, true);
    }
  }
  function scheduleRestart(delay, fresh) {
    if (restartTimer) clearTimeout(restartTimer);
    // Nothing should write while we wait — drop the instance now.
    if (fresh) discard();
    restartTimer = setTimeout(() => {
      restartTimer = null;
      beginSession(fresh);
    }, delay);
  }

  // A once-a-second check that the session is still alive (see
  // DICTATION_TUNING): stalled interim text is committed and the session
  // replaced; a session silent of every event is replaced quietly.
  function tick() {
    if (!listening || stopRequested || suspendedWhileHidden || restartTimer || !recognition) return;
    const now = Date.now();
    if (interim && now - interimAt >= DICTATION_TUNING.stallMs) {
      dlog(field, "stalled with unfinalized words — committing and restarting");
      commitInterim();
      render("");
      beginSession(true);
    } else if (now - lastEventAt >= DICTATION_TUNING.idleRecycleMs) {
      dlog(field, "no events — restarting");
      beginSession(true);
    }
  }

  function startRun() {
    starting = false;
    if (listening) return;
    listening = true;
    stopRequested = false;
    restartPlan = null;
    silentRestartStreak = 0;
    networkErrorStreak = 0;
    startFailStreak = 0;
    refusedStreak = 0;
    runHadAudio = false;
    baseline = textareaEl.value;
    committed = "";
    lastFinalKey = "";
    interim = "";
    micBtn.classList.add("listening");
    if (!customMic) {
      micBtn.innerHTML = STOP_ICON_SVG; // unambiguous "tap to stop", not just a color change
      micBtn.title = "Stop dictation";
      micBtn.setAttribute("aria-label", "Stop dictation");
    }
    micBtn.setAttribute("aria-pressed", "true");
    if (onState) onState(true);
    if (hintEl) hintEl.classList.add("on");
    tickTimer = setInterval(tick, DICTATION_TUNING.tickMs);
    // Plain start(): the browser opens and processes the microphone
    // itself. 1.5.47 fed a getUserMedia track via start(MediaStreamTrack)
    // instead, and dictation got worse — Google's own guidance is not to
    // pre-process audio before its recogniser. Gone.
    beginSession(true);
  }

  // Ends the run: the instance is discarded (its microphone released
  // there and then), every timer cleared, the button reset.
  function stopListening() {
    const wasListening = listening;
    listening = false;
    starting = false;
    stopRequested = false;
    restartPlan = null;
    wakeWanted = false;
    suspendedWhileHidden = false;
    interim = "";
    releaseWakeLock();
    if (restartTimer) { clearTimeout(restartTimer); restartTimer = null; }
    if (stopWatchdog) { clearTimeout(stopWatchdog); stopWatchdog = null; }
    if (startTimer) { clearTimeout(startTimer); startTimer = null; }
    if (tickTimer) { clearInterval(tickTimer); tickTimer = null; }
    discard();
    if (activeDictationHalt === halt) activeDictationHalt = null;
    micBtn.classList.remove("listening");
    if (!customMic) {
      micBtn.innerHTML = MIC_ICON_SVG;
      micBtn.title = "Dictate";
      micBtn.setAttribute("aria-label", "Dictate");
    }
    micBtn.setAttribute("aria-pressed", "false");
    if (hintEl) hintEl.classList.remove("on");
    if (softHintOn) showError("");
    if (wasListening) dlog(field, "stopped");
    if (wasListening && onState) onState(false, { halted: haltingNow, text: textareaEl.value });
    if (wasListening && onStop && textareaEl.value.trim()) onStop(textareaEl.value, { halted: haltingNow });
  }

  // Chrome won't reliably prompt for microphone permission from inside
  // SpeechRecognition alone — asking via getUserMedia first forces a real
  // permission prompt (or a real, specific error) before handing off. The
  // probe stream is released straight away; SpeechRecognition opens the
  // microphone itself.
  function requestMicAndListen() {
    showError("");
    if (activeDictationHalt && activeDictationHalt !== halt) activeDictationHalt();
    activeDictationHalt = halt;
    starting = true;
    // Inside the click gesture, before anything async — the surest place
    // for a wake-lock request to be honoured.
    wakeWanted = true;
    acquireWakeLock();
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) { startRun(); return; }
    navigator.mediaDevices.getUserMedia({ audio: true }).then((stream) => {
      stream.getTracks().forEach((t) => t.stop());
      if (!starting) return; // halted while the permission prompt was up
      // Give the OS time to release the probe's hold on the mic before the
      // recogniser claims it (Android Chrome otherwise "listens" in red but
      // never transcribes a word).
      startTimer = setTimeout(() => { startTimer = null; if (starting) startRun(); }, DICTATION_TUNING.probeReleaseMs);
    }).catch((err) => {
      starting = false;
      wakeWanted = false;
      releaseWakeLock();
      if (activeDictationHalt === halt) activeDictationHalt = null;
      const name = err && err.name;
      dlog(field, `getUserMedia ${name}`);
      let msg = "Microphone access didn't start — you can still type instead.";
      if (name === "NotAllowedError" || name === "PermissionDeniedError") {
        msg = "Microphone access is blocked for this page — check your browser's site permissions, then try again.";
      } else if (name === "NotFoundError" || name === "DevicesNotFoundError") {
        msg = "No microphone was found on this device.";
      } else if (name === "NotReadableError") {
        msg = "The microphone is in use by another app — close it, then try again.";
      } else if (name === "SecurityError") {
        msg = "Microphone access needs a secure (https) page — it isn't available here.";
      }
      showError(msg);
    });
  }

  // Hard stop for when the field's owner is done with it (comment or ticket
  // submitted, modal closed): the instance is discarded with its handlers
  // detached, so nothing can write back into a field that is about to be
  // cleared, and the microphone is released immediately. Also cancels a
  // start still waiting on the permission probe. The words already in the
  // field — interim ones included — are what the owner reads and submits.
  function halt() {
    if (starting && !listening) {
      starting = false;
      wakeWanted = false;
      releaseWakeLock();
      if (startTimer) { clearTimeout(startTimer); startTimer = null; }
      if (activeDictationHalt === halt) activeDictationHalt = null;
      return;
    }
    if (!listening) return;
    haltingNow = true;
    try { stopListening(); } finally { haltingNow = false; }
  }
  // The user's own stop click: ask the engine to finalize what it heard,
  // then end. Uses stop(), not abort(), so the utterance in flight lands.
  function stop() {
    if (!listening) { halt(); return; }
    if (stopRequested) { stopListening(); return; } // second click while finishing
    if (restartTimer || suspendedWhileHidden || !recognition) {
      if (interim) { commitInterim(); render(""); }
      stopListening();
      return;
    }
    stopRequested = true;
    try { recognition.stop(); } catch (err) { stopListening(); return; }
    // If the engine never delivers that end event, keep what was shown and
    // don't leave the button stuck on red.
    stopWatchdog = setTimeout(() => {
      stopWatchdog = null;
      if (!listening) return;
      if (interim) { commitInterim(); render(""); }
      stopListening();
    }, DICTATION_TUNING.stopGraceMs);
  }

  if (!SpeechRecognitionCtor) {
    // OhKUnoGbpUAeJiXiLIvc: keep the icon visible but disabled rather than
    // hidden, so "why is the mic gone" can't happen on a browser without
    // Web Speech support.
    micBtn.hidden = false;
    micBtn.disabled = true;
    micBtn.title = "Dictation isn't supported in this browser — Chrome or Edge support it, or you can just type instead.";
    showError("Dictation isn't supported in this browser — Chrome or Edge support it, or you can just type instead.");
    return { stop, halt, clearError: () => showError("") };
  }
  micBtn.hidden = false;
  if (!customMic) micBtn.innerHTML = MIC_ICON_SVG;
  micBtn.setAttribute("aria-pressed", "false");
  micBtn.addEventListener("click", () => {
    if (listening) { stop(); return; }
    if (starting) { halt(); return; } // second click while the permission prompt is up
    requestMicAndListen();
  });
  // Typing into the field mid-dictation used to be overwritten by the next
  // result, which re-rendered baseline + dictated text over the edit. Now
  // the edit wins: the field as it stands becomes the new baseline, the
  // session in flight is dropped (so its words aren't appended twice), and
  // listening resumes once the typing pauses.
  textareaEl.addEventListener("input", () => {
    if (!listening || stopRequested || textareaEl.value === lastRendered) return;
    baseline = textareaEl.value;
    committed = "";
    interim = "";
    lastFinalKey = "";
    lastSegStart = -1;
    lastRendered = textareaEl.value;
    scheduleRestart(DICTATION_TUNING.typingResumeMs, true);
  });
  // Page hidden → visible again while the mic is on: take the wake lock
  // back and, if the session died while hidden, resume it — the user never
  // asked to stop. Does nothing on the way OUT (desktop Chrome keeps
  // recognising in a background tab; only a session that ended is parked).
  function onVisibilityChange() {
    if (!listening || document.visibilityState !== "visible") return;
    acquireWakeLock();
    if (suspendedWhileHidden) {
      suspendedWhileHidden = false;
      beginSession(true);
    }
  }
  if (typeof document !== "undefined") document.addEventListener("visibilitychange", onVisibilityChange);
  // Leaving the page (reload, navigation, tab closed) releases the mic.
  if (typeof window !== "undefined") window.addEventListener("pagehide", halt);
  return { stop, halt, clearError: () => showError(""), isListening: () => listening || starting };
}

// The New Item Record button. It listens into the read-only live transcript
// (not the Description); when the person stops, the agent fills the fields.
const niDictation = createDictationController({
  textareaEl: niEls.transcript,
  micBtn: niEls.record,
  customMic: true,
  errorEl: niEls.micError,
  onState: onNiRecordState,
  onStop: (text, info) => { if (!(info && info.halted)) runNiAgent(text, { fromRecording: true }); },
});
const qcDictation = createDictationController({
  textareaEl: qcCommentInput,
  micBtn: document.getElementById("qc-mic-btn"),
  hintEl: document.getElementById("qc-listening-hint"),
  errorEl: document.getElementById("qc-mic-error"),
});
const rsDictation = createDictationController({
  textareaEl: document.getElementById("rs-input"),
  micBtn: document.getElementById("rs-mic-btn"),
  hintEl: document.getElementById("rs-listening-hint"),
  errorEl: document.getElementById("rs-mic-error"),
});
const eiDictation = createDictationController({
  textareaEl: eiCommentInput,
  micBtn: document.getElementById("ei-mic-btn"),
  hintEl: document.getElementById("ei-listening-hint"),
  errorEl: document.getElementById("ei-mic-error"),
});
// The Concept Incubator's comment box. It was created next to that page's
// own code (~1,200 lines above) when the page shipped on 25 Sep 2026 — above
// SpeechRecognitionCtor's declaration — and the resulting ReferenceError
// stopped this module at that point: every top-level statement below it,
// including the drawer's Releases/Skills/FAQ/Settings click handlers, never
// ran, and the hamburger menu was dead on every device from 08:04 to the
// next deploy. Every dictation controller is created here, after that
// const, for that reason; test/app-boots.test.mjs imports this module
// under a stub DOM and fails if evaluation stops early again.
const conceptDictation = createDictationController({
  textareaEl: document.getElementById("concept-comment-input"),
  micBtn: document.getElementById("concept-mic-btn"),
  hintEl: document.getElementById("concept-listening-hint"),
  errorEl: document.getElementById("concept-mic-error"),
});
// Aidan's chat panel (yvnAPPAW9ROLrNwJceyn, js/aidan-chat.js): the same
// dictation as every other mic here. When the member stops, what they said
// is sent to Aidan (a stop by closing the panel sends nothing).
let aidanChat = null;
const aidanChatDictation = createDictationController({
  textareaEl: document.getElementById("aidan-chat-input"),
  micBtn: document.getElementById("aidan-chat-mic"),
  customMic: true,
  hintEl: document.getElementById("aidan-chat-listening-hint"),
  errorEl: document.getElementById("aidan-chat-mic-error"),
  onStop: (text, info) => { if (!(info && info.halted) && aidanChat) aidanChat.sendFromVoice(text); },
});
aidanChat = initAidanChat({
  apiHeaders: consoleApiHeaders,
  dictation: aidanChatDictation,
  member: () => (auth.currentUser && auth.currentUser.email) || "",
});
niEls.desc.addEventListener("input", (e) => {
  autoGrow(e.target);
});

// ── FAQ / Help Center admin ────────────────────────────────────────────
// Global, not per-project — the consumer-facing Help Center (repo root
// `faq/`, published via GitHub Pages) reads faqCategories/faqArticles
// straight from this same Firestore project, so saving here is what keeps
// that public page current. `projectId` on an article is optional and
// exists so a project's own feature work can eventually flag the FAQs
// that need updating when it ships (see backlog-tracker/README.md) — that
// automation isn't built yet, so "Needs review" here is a manual flag for
// now, same spirit as the rest of this app's prototype-stage features.
const faqCategoriesRef = collection(db, "faqCategories");
const faqArticlesRef = collection(db, "faqArticles");
const FAQ_PUBLIC_BASE_URL = "https://personalisationhub.com/support-centre/";

let faqCategories = [];
let faqArticles = [];
// Support › Documentation (docCategories / docArticles, members only). The
// article editor below edits both libraries: faLibrary says which one the
// open article belongs to ("faq" = Help Centre, "docs" = Documentation).
let docCategories = [];
let docArticles = [];
let faLibrary = "faq";
function libArticles() { return faLibrary === "docs" ? docArticles : faqArticles; }
function libArticlesCollection() { return faLibrary === "docs" ? "docArticles" : "faqArticles"; }
let editingFaqArticleId = null; // null while adding, an id while editing
let faqSlugManuallyEdited = false;

function faqCategoryName(id) {
  const c = faqCategories.find((c) => c.id === id);
  return c ? c.name : "Uncategorised";
}

// Hidden from the website (3HabqHlC4WwL137CYTv1): a category, folder or
// article with hiddenFromWebsite stays out of the Support Centre, the export
// and the public help search, but the Support Inbox still answers from it.
// A category hides every folder and article under it. Same rule as
// functions/faq-feed.js hiddenCategoryIds / isHiddenFromWebsite.
function faqCategoryHiddenFromWebsite(id) {
  const seen = new Set();
  let c = faqCategories.find((x) => x.id === id);
  while (c && !seen.has(c.id)) {
    if (c.hiddenFromWebsite === true) return true;
    seen.add(c.id);
    const parentId = c.parentId;
    c = parentId ? faqCategories.find((x) => x.id === parentId) : null;
  }
  return false;
}
function faqArticleHiddenFromWebsite(a) {
  return !!a && (a.hiddenFromWebsite === true || faqCategoryHiddenFromWebsite(a.categoryId));
}
const FAQ_HIDDEN_ICON_HTML = '<span class="material-symbols-outlined faq-hidden-icon" title="Hidden from the website" aria-label="Hidden from the website">visibility_off</span>';

// The current icon is always included even if it falls outside
// FAQ_CATEGORY_ICONS — see that constant's own comment for why.
function faqCategoryIconOptionsHTML(selectedIcon) {
  const icons = (selectedIcon && !FAQ_CATEGORY_ICONS.includes(selectedIcon))
    ? [selectedIcon, ...FAQ_CATEGORY_ICONS]
    : FAQ_CATEGORY_ICONS;
  return icons.map((icon) =>
    `<option value="${escapeHTML(icon)}"${icon === selectedIcon ? " selected" : ""}>${escapeHTML(icon)}</option>`
  ).join("");
}

function slugify(s) {
  return String(s || "").trim().toLowerCase()
    .replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
}

// Mirrors faq/js/faq-data.js's renderBodyMd exactly (kept as two small
// copies rather than a shared import, same isolation-by-design choice
// this repo already makes between backlog-tracker and menu-board-demo —
// the admin's "View live" preview and the public render must produce the
// same output, so if one changes, change the other too). Article bodies
// come in one of two shapes, told apart by a leading "<": legacy
// markdown-ish text (from before this editor existed) or real HTML from
// the rich-text (Quill) editor below. Real HTML is sanitized with
// DOMPurify before ever touching innerHTML — Firestore's write rules on
// faqArticles are wide open, so this field is never trusted just because
// it "should" have come through this editor.
// Mirrors faq/js/faq-data.js's own ALLOWED_IFRAME_HOSTS/installIframeAllowlist
// exactly — see that file's comment for why: without this, an iframe pasted
// straight into Firestore (faqArticles' write rules are wide open) could
// point at any host, since DOMPurify's default allowlist excludes iframe
// entirely and doesn't restrict `src` by domain for tags it does allow.
// Quill's built-in video format only ever normalizes a pasted link to a
// youtube.com/vimeo.com embed URL, so those are the only hosts this admin
// preview legitimately needs to render either.
const ALLOWED_IFRAME_HOSTS = ["www.youtube.com", "www.youtube-nocookie.com", "player.vimeo.com"];
let iframeAllowlistInstalled = false;
function installIframeAllowlist(purify) {
  if (iframeAllowlistInstalled) return;
  iframeAllowlistInstalled = true;
  purify.addHook("uponSanitizeElement", (node, data) => {
    if (data.tagName !== "iframe") return;
    let host = "";
    try { host = new URL(node.getAttribute("src") || "", window.location.href).hostname; } catch { host = ""; }
    if (!ALLOWED_IFRAME_HOSTS.includes(host)) node.remove();
  });
}

function renderFaqBodyMd(content) {
  const trimmed = (content || "").trim();
  if (trimmed.startsWith("<")) {
    if (!window.DOMPurify) return escapeHTML(trimmed);
    installIframeAllowlist(window.DOMPurify);
    return window.DOMPurify.sanitize(trimmed, { ADD_TAGS: ["iframe"], ADD_ATTR: ["allowfullscreen", "frameborder"] });
  }
  return renderLegacyFaqMarkdown(content);
}

function renderLegacyFaqMarkdown(md) {
  const lines = escapeHTML(md || "").split(/\r?\n/);
  let html = "";
  let inList = false;
  const closeList = () => { if (inList) { html += "</ul>"; inList = false; } };
  for (const raw of lines) {
    const line = raw.trim();
    if (!line) { closeList(); continue; }
    if (line.startsWith("## ")) { closeList(); html += `<h3>${line.slice(3)}</h3>`; continue; }
    if (line.startsWith("- ")) {
      if (!inList) { html += "<ul>"; inList = true; }
      html += `<li>${line.slice(2).replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")}</li>`;
      continue;
    }
    closeList();
    html += `<p>${line.replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")}</p>`;
  }
  closeList();
  return html;
}


// ── FAQ editor sign-in ──────────────────────────────────────────────────
// faqCategories / faqArticles feed the PUBLIC help centre, so unlike every
// other collection on this board their write rules require a signed-in
// Google account on the editor allowlist (see firestore.rules →
// isFaqEditor). The board itself stays open; only the FAQ pages ask for a
// sign-in, and only when you try to change something. Requires the Google
// provider to be enabled under Authentication → Sign-in method in the
// Firebase console for backlog-tracker-e4ed2 (one-time manual step).
let faqUser = null;
onAuthStateChanged(auth, (user) => {
  faqUser = user && user.emailVerified ? user : null;
  renderFaqAuthBars();
});
async function faqSignIn() {
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: "select_account" });
  try {
    await signInWithPopup(auth, provider);
  } catch (err) {
    console.error("backlog-tracker: FAQ sign-in failed", err);
    await showAlert(`Sign-in failed: ${err && err.code ? err.code : err}. If the code is auth/operation-not-allowed, enable the Google sign-in provider for backlog-tracker-e4ed2 in the Firebase console.`);
  }
}
async function faqSignOut() { await signOut(auth); await clearFirestoreLocalCache(); }
// Every FAQ write goes through this. Returns true when a signed-in editor is
// present; otherwise offers the sign-in and returns false so the caller
// aborts instead of hitting a permission-denied error from Firestore.
async function requireFaqEditor() {
  if (faqUser) return true;
  await faqSignIn();
  if (faqUser) return true;
  await showAlert("Sign in with an allowlisted Google account to edit help-centre content.");
  return false;
}
function renderFaqAuthBars() {
  document.querySelectorAll("[data-faq-auth]").forEach((bar) => {
    bar.innerHTML = faqUser
      ? `<span class="faq-auth-status">Editing as <strong>${escapeHTML(faqUser.email || "")}</strong></span> <button type="button" class="btn-ghost btn-small" data-faq-signout>Sign out</button>`
      : `<span class="faq-auth-status">Read-only — sign in to edit the help centre.</span> <button type="button" class="btn-primary btn-small" data-faq-signin>Sign in with Google</button>`;
  });
}
document.addEventListener("click", (e) => {
  if (e.target.closest("[data-faq-signin]")) faqSignIn();
  if (e.target.closest("[data-faq-signout]")) faqSignOut();
});

async function addFaqCategory(name, icon) {
  if (!(await requireFaqEditor())) return;
  const order = faqCategories.length ? Math.max(...faqCategories.map((c) => c.order || 0)) + 1 : 0;
  await addDoc(faqCategoriesRef, {
    name: name.trim(), icon: (icon || "help").trim(), description: "", order,
    createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
  });
}

async function saveFaqCategory(id, name, icon, description, hiddenFromWebsite) {
  if (!(await requireFaqEditor())) return;
  await setDoc(doc(db, "faqCategories", id), {
    name: name.trim(), icon: (icon || "help").trim(), description: (description || "").trim(),
    ...(typeof hiddenFromWebsite === "boolean" ? { hiddenFromWebsite } : {}),
    updatedAt: serverTimestamp(),
  }, { merge: true });
}

async function deleteFaqCategoryIfEmpty(id, button) {
  if (!(await requireFaqEditor())) return false;
  if (faqArticles.some((a) => a.categoryId === id)) {
    await showAlert("This category still has articles in it — move or delete those first.", { title: "Not deleted" });
    return false;
  }
  // Same tombstone as an article (see faqTombstoneIn below): the Freshdesk
  // seed creates categories too, and would otherwise bring a deleted one back.
  const c = faqCategories.find((x) => x.id === id);
  return deleteDocument("faqCategories", id, {
    ask: [`Delete "${(c && c.name) || "this category"}"? This can't be undone.`, { title: "Delete category" }],
    what: "Category", button,
    more: (tx) => faqTombstoneIn(tx, "faqDeletedCategories", id, { name: (c && c.name) || "" }),
  });
}

// Returns the saved article's id (the one passed in, or the newly-created
// doc's id) so a caller that stays on the editor page after saving — see
// submitFaqArticleFromEditor — knows which article it's now editing.
async function saveFaqArticle(id, data) {
  if (!(await requireFaqEditor())) return null;
  const colName = libArticlesCollection();
  if (id) {
    await setDoc(doc(db, colName, id), { ...data, updatedAt: serverTimestamp() }, { merge: true });
    return id;
  }
  const siblings = faLibrary === "docs" ? docArticles.filter((a) => a.categoryId === data.categoryId) : faqArticles;
  const order = siblings.length ? Math.max(...siblings.map((a) => a.order || 0)) + 1 : 0;
  const ref = await addDoc(collection(db, colName), { ...data, order, createdAt: serverTimestamp(), updatedAt: serverTimestamp() });
  return ref.id;
}

// Deleting writes a tombstone (faqDeletedArticles/<id>) with the removal of
// the article. seed-faq-data.js and faq-sync.js both refuse to recreate a
// tombstoned id, which is what finally stops a deleted article coming back
// on the next deploy or repo → Firestore sync: on 25 Sep 2026 the seed's
// insert-only create() ran on every deploy the pipeline dispatched after a
// train (its "manual dispatch only" gate matched those too) and resurrected
// five deleted Freshdesk articles, five separate times. The tombstone is
// permanent by design (firestore.rules: an editor may create or refresh
// one, nobody may delete one); restoring an article deliberately means
// removing its tombstone with the service account first.
// In the same commit as the delete, so neither can happen without the other.
function faqTombstoneIn(tx, collectionName, id, extra) {
  tx.set(doc(db, collectionName, id), {
    ...extra,
    deletedAt: serverTimestamp(),
    deletedBy: (auth.currentUser && auth.currentUser.email) || null,
  });
}
// Asks, deletes, and resolves true once the article has really gone.
async function deleteFaqArticle(id, { button = null, ask = null, after = null } = {}) {
  if (!(await requireFaqEditor())) return false;
  // Documentation has no export or seed to resurrect a document, so no tombstone.
  const inDocs = faLibrary === "docs";
  const a = (inDocs ? docArticles : faqArticles).find((x) => x.id === id);
  return deleteDocument(inDocs ? "docArticles" : "faqArticles", id, {
    ask: ask || [`Delete "${(a && a.title) || (inDocs ? "this document" : "this article")}"? This can't be undone.`, { title: inDocs ? "Delete document" : "Delete article" }],
    what: inDocs ? "Document" : "Article", button, after,
    more: inDocs ? null : (tx) => faqTombstoneIn(tx, "faqDeletedArticles", id, { title: (a && a.title) || "", categoryId: (a && a.categoryId) || "" }),
  });
}

async function toggleFaqArticleStatus(id) {
  if (!(await requireFaqEditor())) return;
  const a = faqArticles.find((a) => a.id === id);
  if (!a) return;
  const next = a.status === "published" ? "draft" : "published";
  await setDoc(doc(db, "faqArticles", id), {
    status: next, updatedAt: serverTimestamp(),
    ...(next === "published" ? { publishedAt: serverTimestamp() } : {}),
  }, { merge: true });
}

async function toggleFaqArticleReview(id) {
  if (!(await requireFaqEditor())) return;
  const a = faqArticles.find((a) => a.id === id);
  if (!a) return;
  await setDoc(doc(db, "faqArticles", id), { needsReview: !a.needsReview, updatedAt: serverTimestamp() }, { merge: true });
}

const startFaqCategoriesListener = () => onSnapshot(query(faqCategoriesRef, orderBy("order", "asc")), (snap) => {
  markLive("faqCategories", snap);
  faqCategories = withoutDeleted("faqCategories", snap.docs.map((d) => ({ id: d.id, ...d.data({ serverTimestamps: "estimate" }) })));
  if (!faqArticlesPage.hidden) renderFaqArticlesPage();
  refreshQuestionBank();
}, onListenerError("faqCategories"));

const startFaqArticlesListener = () => onSnapshot(query(faqArticlesRef, orderBy("order", "asc")), (snap) => {
  markLive("faqArticles", snap);
  faqArticles = withoutDeleted("faqArticles", snap.docs.map((d) => ({ id: d.id, ...d.data({ serverTimestamps: "estimate" }) })));
  if (!faqArticlesPage.hidden) renderFaqArticlesPage();
  if (!faqRevisionReviewPage.hidden) renderFaqRevisionReviewPage();
  renderReleaseAuditPage();
  refreshQuestionBank();
  resolvePendingFaqArticleRoute();
  resolvePendingFaqReviewRoute();
}, onListenerError("faqArticles"));
// Documentation's two collections: listeners only (no REST prime), so the
// document bodies are downloaded once, when the page or a document opens.
const startDocCategoriesListener = () => onSnapshot(query(collection(db, "docCategories"), orderBy("order", "asc")), (snap) => {
  markLive("docCategories", snap);
  docCategories = withoutDeleted("docCategories", snap.docs.map((d) => ({ id: d.id, ...d.data({ serverTimestamps: "estimate" }) })));
  refreshDocumentationViews();
}, onListenerError("docCategories"));
const startDocArticlesListener = () => onSnapshot(query(collection(db, "docArticles"), orderBy("order", "asc")), (snap) => {
  markLive("docArticles", snap);
  docArticles = withoutDeleted("docArticles", snap.docs.map((d) => ({ id: d.id, ...d.data({ serverTimestamps: "estimate" }) })));
  refreshDocumentationViews();
  resolvePendingDocRoute();
}, onListenerError("docArticles"));
lazyStarters.docCategories = startDocCategoriesListener;
lazyStarters.docArticles = startDocArticlesListener;
const _primeFaqCategories = lazyStarters.faqCategories, _primeFaqArticles = lazyStarters.faqArticles;
lazyStarters.faqCategories = () => { _primeFaqCategories(); startFaqCategoriesListener(); };
lazyStarters.faqArticles = () => { _primeFaqArticles(); startFaqArticlesListener(); };

// Split into "Settings" (categories) and "FAQ Management" (articles) — two
// separate hamburger-menu destinations, each its own page — rather than
// one combined "FAQ Center" page.
const faqSettingsPage = document.getElementById("faq-settings-page");
const faqArticlesPage = document.getElementById("faq-articles-page");
const faCategorySelect = document.getElementById("fa-category-select");
const faProjectSelect = document.getElementById("fa-project-select");
// Reuses the same programs collection/helpers a project's own "Program/
// Product" grouping already uses (populateProgramSelect, createProgram,
// wireProgramSelect — see "Programs/Products" above) rather than inventing
// a second, parallel product/program taxonomy just for articles.
const faProgramSelect = document.getElementById("fa-program-select");
wireProgramSelect(faProgramSelect);
// Picking a project first is a free hint at the right program — default to
// it (once) so an editor isn't left to look the program up separately, same
// spirit as the "require a program" check in submitFaqArticleFromEditor.
// Only fires when the program field is still unset, so it never clobbers a
// program the editor already chose (including on load, before this listens
// for further changes) or the article's own already-saved value.
faProjectSelect.addEventListener("change", () => {
  if (faProgramSelect.value) return;
  const project = projects.find((p) => p.id === faProjectSelect.value);
  if (project && project.programId) populateProgramSelect(faProgramSelect, project.programId);
});
// Release binding — which release an article first applies to, and which
// release (if any) it stops applying from. Both optional; blank means
// open-ended on that side (see articleAppliesToRelease). Populated from the
// same releases the Releases page manages, via populateReleaseSelect.
const faIntroducedReleaseSelect = document.getElementById("fa-introduced-release-select");
const faRemovedReleaseSelect = document.getElementById("fa-removed-release-select");

// ── Settings: a sub-menu of five pages, each an AG Grid table ─────────────
// Routes are #settings/<page> (settings-section.js); "#settings" opens the
// first page. The Releases and Skills managers keep their own pages, reached
// from the Manage buttons on their Settings page.
const DEFAULT_SETTINGS_KEY = "user-management";
const SETTINGS_GRID_IDS = {
  projects: "settings-projects-grid", releases: "settings-releases-grid", bindings: "settings-bindings-grid",
  skills: "settings-skills-grid", automations: "settings-automations-grid",
};
const settingsGrids = {};
let settingsPage = DEFAULT_SETTINGS_KEY;
let phaseBindings = null; // settings/phaseSkillBindings, { build: [], deploy: [] }
const sCell = (v) => (v ? escapeHTML(v) : "&mdash;");
function settingsGrid(key, opts) {
  if (!settingsGrids[key]) settingsGrids[key] = createDocsList(document.getElementById(SETTINGS_GRID_IDS[key]), { id: `settings-${key}`, ...opts });
  return settingsGrids[key];
}
function renderSettingsGrids() {
  // By id, not the faqSettingsPage const: the projects listener can call this before that const is initialised.
  if (document.getElementById("faq-settings-page").hidden) return;
  const plural = (n, w) => `${n} ${w}${n === 1 ? "" : "s"}`;
  if (settingsPage === "projects") {
    const rows = projectRows(projects, { typeOf });
    document.getElementById("settings-projects-count").textContent = plural(rows.length, "project");
    settingsGrid("projects", { searchLabel: "Filter projects", emptyText: "No projects yet.", columns: [
      { key: "name", header: "Project", flex: 2, text: (r) => r.name, html: (r) => `<strong>${escapeHTML(r.name)}</strong>` },
      { key: "description", header: "Description", flex: 3, text: (r) => r.description, html: (r) => sCell(r.description) },
      { key: "type", header: "Type", width: 170, text: (r) => r.type, html: (r) => typeBadgeHTML({ type: r.type }, escapeHTML) },
      { key: "repo", header: "Repository folder", flex: 2, text: (r) => r.repoFolder || r.repoNote,
        html: (r) => r.repoFolder ? `<a href="https://github.com/offline2online/rob_ph_demos/tree/main/${encodeURI(r.repoFolder)}" target="_blank" rel="noopener"><code>${escapeHTML(r.repoFolder)}</code></a>` : sCell(r.repoNote) },
      { key: "releaseGroup", header: "Release group", width: 170, text: (r) => releaseGroupNameOf(r.id), html: (r) => sCell(releaseGroupNameOf(r.id)) },
    ] }).setRows(rows);
    renderReleaseGroupsSettings();
  } else if (settingsPage === "releases") {
    const rows = releaseRows(releases, projects, { compare: compareReleases });
    document.getElementById("settings-releases-count").textContent = plural(rows.length, "release");
    settingsGrid("releases", { searchLabel: "Filter releases", emptyText: "No releases yet.", columns: [
      { key: "version", header: "Version", width: 110, text: (r) => r.version, html: (r) => sCell(r.version) },
      { key: "name", header: "Name", flex: 2, text: (r) => r.name, html: (r) => `<strong>${escapeHTML(r.name)}</strong>` },
      { key: "created", header: "Created", width: 130, text: (r) => r.created, html: (r) => sCell(r.created) },
      { key: "madeLive", header: "Made live", width: 130, text: (r) => r.madeLive, html: (r) => sCell(r.madeLive) },
      { key: "status", header: "Status", width: 120, text: (r) => r.status, html: (r) => `<span class="badge ${r.status === "Live" ? "badge-status-published" : "badge-status-draft"}">${escapeHTML(r.status)}</span>` },
      { key: "projects", header: "Projects", width: 110, text: (r) => String(r.projectCount), html: (r) => String(r.projectCount) },
    ] }).setRows(rows);
  } else if (settingsPage === "skills") {
    settingsGrid("bindings", { searchLabel: "Filter bindings", emptyText: "No skills are bound to a phase.", columns: [
      { key: "phase", header: "Phase", width: 120, text: (r) => r.phase, html: (r) => escapeHTML(r.phase) },
      { key: "skill", header: "Skill", flex: 2, text: (r) => r.name, html: (r) => `<strong>${escapeHTML(r.name)}</strong>` },
      { key: "slug", header: "Identifier", flex: 2, text: (r) => r.slug, html: (r) => `<code>${escapeHTML(r.slug)}</code>` },
    ] }).setRows(bindingRows(phaseBindings, skills, projects));
    const rows = skillRows(skills);
    document.getElementById("settings-skills-count").textContent = plural(rows.length, "skill");
    settingsGrid("skills", { searchLabel: "Filter skills", emptyText: "No skills yet.", columns: [
      { key: "name", header: "Skill", flex: 2, text: (r) => r.name, html: (r) => `<strong>${escapeHTML(r.name)}</strong>` },
      { key: "slug", header: "Identifier", flex: 2, text: (r) => r.slug, html: (r) => `<code>${escapeHTML(r.slug)}</code>` },
      { key: "summary", header: "Summary", flex: 3, text: (r) => r.summary, html: (r) => sCell(r.summary) },
      { key: "version", header: "Version", width: 100, text: (r) => r.version, html: (r) => sCell(r.version) },
      { key: "fileCount", header: "Files", width: 90, text: (r) => String(r.files), html: (r) => String(r.files) },
      { key: "team", header: "Owning team", width: 150, text: (r) => r.team, html: (r) => sCell(r.team) },
    ] }).setRows(rows);
  } else if (settingsPage === "automations") {
    settingsGrid("automations", { searchLabel: "Filter automations", columns: [
      { key: "name", header: "Automation", width: 170, text: (r) => r.name, html: (r) => `<strong>${escapeHTML(r.name)}</strong>` },
      { key: "trigger", header: "Trigger", flex: 2, text: (r) => r.trigger, html: (r) => escapeHTML(r.trigger) },
      { key: "does", header: "What it does", flex: 3, text: (r) => r.does, html: (r) => escapeHTML(r.does) },
      { key: "skills", header: "Skills", flex: 2, text: (r) => r.skills, html: (r) => r.skills === "None" ? "&mdash;" : `<code>${escapeHTML(r.skills)}</code>` },
      { key: "binding", header: "Binding", width: 150, text: (r) => r.binding, html: (r) => escapeHTML(r.binding) },
    ] }).setRows(automationRows(phaseBindings));
  }
}
// ── Settings → Projects: release groups (admin only) ──────────────────────
// releaseGroups/{id} {name, deployBranch, projectIds[], createdAt} plus each
// member's projects/{id}.releaseGroupId. Create, add or remove a project —
// all refused while a train involved has tickets on it (groupEditRefusal),
// because a move would strand those tickets on the other branch.
function releaseGroupNameOf(pid) {
  const g = groupedProject(pid).releaseGroup;
  return g ? g.name : "";
}
function projectNameOf(pid) {
  return (projects.find((p) => p.id === pid) || {}).name || pid;
}
function releaseGroupStatus(text, isError) {
  const el = document.getElementById("release-group-status");
  if (!el) return;
  el.hidden = !text;
  el.textContent = text || "";
  el.classList.toggle("release-group-status-error", !!isError);
}
function renderReleaseGroupsSettings() {
  const host = document.getElementById("settings-release-groups");
  if (!host) return;
  const admin = isConsoleAdmin();
  const newBtn = document.getElementById("release-group-new-btn");
  if (newBtn) newBtn.hidden = !admin;
  const countEl = document.getElementById("settings-release-groups-count");
  if (countEl) countEl.textContent = `${releaseGroupsList.length} group${releaseGroupsList.length === 1 ? "" : "s"}`;
  const firstSel = document.getElementById("release-group-first-project");
  const ungrouped = projects.filter((p) => !p.archived && !releaseGroupNameOf(p.id));
  if (firstSel) firstSel.innerHTML = ungrouped.map((p) => `<option value="${escapeHTML(p.id)}">${escapeHTML(p.name || p.id)}</option>`).join("");
  if (!releaseGroupsList.length) {
    host.innerHTML = `<p class="release-group-empty">No release groups. Every project has its own train.</p>`;
    return;
  }
  host.innerHTML = releaseGroupsList.slice().sort((a, b) => String(a.name || "").localeCompare(String(b.name || ""))).map((g) => {
    const members = (Array.isArray(g.projectIds) ? g.projectIds : []).map((pid) => `<span class="release-group-member">${escapeHTML(projectNameOf(pid))}${admin
      ? `<button type="button" class="icon-btn release-group-remove-btn" data-group-id="${escapeHTML(g.id)}" data-project-id="${escapeHTML(pid)}" aria-label="Remove ${escapeHTML(projectNameOf(pid))} from ${escapeHTML(g.name || g.id)}" title="Remove from this group"><span class="material-symbols-outlined" aria-hidden="true">close</span></button>`
      : ""}</span>`).join("");
    const add = admin && ungrouped.length
      ? `<span class="release-group-add"><select class="release-group-add-select" data-group-id="${escapeHTML(g.id)}" aria-label="Project to add to ${escapeHTML(g.name || g.id)}">${ungrouped.map((p) => `<option value="${escapeHTML(p.id)}">${escapeHTML(p.name || p.id)}</option>`).join("")}</select>
         <button type="button" class="btn-ghost release-group-add-btn" data-group-id="${escapeHTML(g.id)}">Add project</button></span>`
      : "";
    return `<div class="release-group-row" data-group-id="${escapeHTML(g.id)}">
      <div class="release-group-head"><strong>${escapeHTML(g.name || g.id)}</strong> <code>${escapeHTML(g.deployBranch || "")}</code></div>
      <div class="release-group-members">${members || `<span class="release-group-empty">No projects</span>`}${add}</div>
    </div>`;
  }).join("");
}
// What a change would move: the group's shared train and the project's own.
function releaseGroupRefusal(group, pid) {
  const busy = [];
  if (group) busy.push({ label: `${group.name || group.id}'s shared train`, count: trainLoad(items, group.projectIds || []) });
  const project = projects.find((p) => p.id === pid);
  if (project && !(group && (group.projectIds || []).includes(pid))) {
    busy.push({ label: `${project.name || pid}'s own train`, count: trainLoad(items, [pid]) });
  }
  return groupEditRefusal(busy);
}
async function addProjectToReleaseGroup(groupId, pid) {
  if (!isConsoleAdmin()) return;
  const group = releaseGroupsList.find((g) => g.id === groupId);
  if (!group || !pid) return;
  if (releaseGroupNameOf(pid)) { releaseGroupStatus(`${projectNameOf(pid)} is already in a release group.`, true); return; }
  const refusal = releaseGroupRefusal(group, pid);
  if (refusal) { releaseGroupStatus(refusal, true); return; }
  const batch = writeBatch(db);
  batch.set(doc(db, "releaseGroups", groupId), { projectIds: [...(group.projectIds || []), pid], updatedAt: serverTimestamp() }, { merge: true });
  batch.set(doc(db, "projects", pid), { releaseGroupId: groupId }, { merge: true });
  await batch.commit();
  releaseGroupStatus(`${projectNameOf(pid)} now ships with ${group.name || groupId}.`);
}
async function removeProjectFromReleaseGroup(groupId, pid, button) {
  if (!isConsoleAdmin()) return;
  const group = releaseGroupsList.find((g) => g.id === groupId);
  if (!group) return;
  const refusal = releaseGroupRefusal(group, pid);
  if (refusal) { releaseGroupStatus(refusal, true); return; }
  const left = (group.projectIds || []).filter((id) => id !== pid);
  await deleteFlow.run({
    key: `releaseGroups/${groupId}/${pid}`, button, row: button ? button.closest(".release-group-member") : null,
    remove: () => runTransaction(db, async (tx) => {
      // Back on its own deployBranch, which was never changed.
      tx.set(doc(db, "projects", pid), { releaseGroupId: deleteField() }, { merge: true });
      tx.set(doc(db, "releaseGroups", groupId), { projectIds: left, updatedAt: serverTimestamp() }, { merge: true });
    }),
    after: () => releaseGroupStatus(`${projectNameOf(pid)} has its own train again.`),
    busyText: "Removing project…", doneText: "Project removed from the group", failTitle: "Project not removed",
  });
}
async function createReleaseGroup(name, branch, pid) {
  if (!isConsoleAdmin()) return;
  const cleanName = String(name || "").trim();
  if (!cleanName) { releaseGroupStatus("Give the group a name.", true); return; }
  if (!isValidGroupBranch(branch)) { releaseGroupStatus("The branch must look like deploy/name (lower case, digits and dashes).", true); return; }
  if (releaseGroupsList.some((g) => g.deployBranch === branch) || projects.some((p) => p.deployBranch === branch)) {
    releaseGroupStatus(`${branch} is already another train's branch.`, true); return;
  }
  if (!pid) { releaseGroupStatus("Choose the group's first project.", true); return; }
  const refusal = releaseGroupRefusal(null, pid);
  if (refusal) { releaseGroupStatus(refusal, true); return; }
  const ref = doc(collection(db, "releaseGroups"));
  const batch = writeBatch(db);
  batch.set(ref, { name: cleanName, deployBranch: branch, projectIds: [pid], createdAt: serverTimestamp() });
  batch.set(doc(db, "projects", pid), { releaseGroupId: ref.id }, { merge: true });
  await batch.commit();
  document.getElementById("release-group-new-form").hidden = true;
  releaseGroupStatus(`Created ${cleanName}. Add the projects that ship with ${projectNameOf(pid)}.`);
}
document.getElementById("release-group-new-btn")?.addEventListener("click", () => {
  const form = document.getElementById("release-group-new-form");
  form.hidden = !form.hidden;
  releaseGroupStatus("");
});
document.getElementById("release-group-new-cancel")?.addEventListener("click", () => {
  document.getElementById("release-group-new-form").hidden = true;
});
document.getElementById("release-group-new-form")?.addEventListener("submit", (e) => {
  e.preventDefault();
  createReleaseGroup(document.getElementById("release-group-name").value, document.getElementById("release-group-branch").value.trim(), document.getElementById("release-group-first-project").value)
    .catch((err) => releaseGroupStatus(`Couldn't create the group: ${err.message || err}`, true));
});
document.getElementById("settings-release-groups")?.addEventListener("click", (e) => {
  const rm = e.target.closest(".release-group-remove-btn");
  if (rm) {
    removeProjectFromReleaseGroup(rm.dataset.groupId, rm.dataset.projectId, rm)
      .catch((err) => releaseGroupStatus(`Couldn't remove it: ${err.message || err}`, true));
    return;
  }
  const add = e.target.closest(".release-group-add-btn");
  if (add) {
    const sel = add.parentElement.querySelector(".release-group-add-select");
    addProjectToReleaseGroup(add.dataset.groupId, sel && sel.value)
      .catch((err) => releaseGroupStatus(`Couldn't add it: ${err.message || err}`, true));
  }
});

async function loadPhaseBindings() {
  try {
    const snap = await getDoc(doc(db, "settings", "phaseSkillBindings"));
    phaseBindings = snap.exists() ? snap.data() : { build: [], deploy: [] };
  } catch (err) {
    console.error("Failed to load phase skill bindings:", err);
    phaseBindings = phaseBindings || { build: [], deploy: [] };
  }
  renderSettingsGrids();
}
function settingsPageOpenable(k) { return canView(accessLevels, sectionForSettingsPage(k)) && (k !== "user-management" || isConsoleAdmin()); }
function showSettingsPage(key, sub) {
  if (!settingsPageOpenable(key)) key = SETTINGS_PAGES.map((p) => p.key).find(settingsPageOpenable) || FALLBACK_SETTINGS_PAGE;
  settingsPage = SETTINGS_PAGES.some((p) => p.key === key) ? key : DEFAULT_SETTINGS_KEY;
  faqSettingsPage.querySelectorAll("[data-settings-pane]").forEach((el) => { el.hidden = el.dataset.settingsPane !== settingsPage; });
  faqSettingsPage.querySelectorAll("[data-settings-page]").forEach((b) => {
    const on = b.dataset.settingsPage === settingsPage;
    b.setAttribute("aria-selected", String(on));
    b.tabIndex = on ? 0 : -1;
  });
  if (settingsPage === "user-management") {
    showUserManagementTab(UM_TABS.includes(sub) ? sub : umTab);
    setRouteHash(`#settings/user-management/${umTab}`);
    updateTopbarTitle();
    return;
  }
  if (settingsPage === "skills" || settingsPage === "automations") { ensureLazy("skills"); loadPhaseBindings(); }
  if (settingsPage === "support") loadSupportSettings();
  if (settingsPage === "routine") loadRoutineSetupPage();
  if (settingsPage === "integrations") { loadMyAgentConnections(); if (isConsoleAdmin()) { loadMediaKeys(); loadPartnerCentral(); } }
  setRouteHash(settingsHash(settingsPage));
  updateTopbarTitle();
  renderSettingsGrids();
}
function openFaqSettingsPage(sub, umSub) {
  if (!pageAllowed("settings")) return;
  closeAllSubPages();
  ensureLazy("faqCategories", "faqArticles", "concepts");
  document.getElementById("projects-root").hidden = true;
  document.getElementById("board-page-header").hidden = true;
  faqSettingsPage.hidden = false;
  showSettingsPage(sub, umSub);
}
function closeFaqSettingsPage() {
  faqSettingsPage.hidden = true;
  closeTeamAddModal();
  document.getElementById("projects-root").hidden = false;
  document.getElementById("board-page-header").hidden = false;
}
document.getElementById("settings-submenu").addEventListener("click", (e) => {
  const b = e.target.closest("[data-settings-page]");
  if (b) showSettingsPage(b.dataset.settingsPage);
});
document.getElementById("settings-submenu").addEventListener("keydown", (e) => {
  if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
  const tabs = [...document.querySelectorAll("#settings-submenu [data-settings-page]")].filter((t) => t.offsetParent !== null);
  const i = tabs.indexOf(document.activeElement);
  if (i < 0) return;
  const next = tabs[(i + (e.key === "ArrowRight" ? 1 : tabs.length - 1)) % tabs.length];
  next.focus(); next.click();
});
document.getElementById("settings-manage-releases-btn").addEventListener("click", () => openReleasesPage());
document.getElementById("settings-manage-skills-btn").addEventListener("click", () => openSkillsPage());

// ── Settings → Dictation ─────────────────────────────────────────────────
// Per-browser only (bt-dictation-lang/bt-dictation-engine, read by
// createDictationController above) — nothing here is written to Firestore
// or shared between teammates.
(function wireDictationSettings() {
  const langSelect = document.getElementById("dictation-lang-select");
  const engineSelect = document.getElementById("dictation-engine-select");
  const installBtn = document.getElementById("dictation-install-btn");
  const statusEl = document.getElementById("dictation-install-status");
  if (!langSelect || !engineSelect) return;
  langSelect.value = dictationLangPref();
  engineSelect.value = dictationEnginePref();
  langSelect.addEventListener("change", () => {
    try { localStorage.setItem("bt-dictation-lang", langSelect.value); } catch (err) {}
  });
  engineSelect.addEventListener("change", () => {
    try { localStorage.setItem("bt-dictation-engine", engineSelect.value); } catch (err) {}
  });
  if (!installBtn) return;
  installBtn.addEventListener("click", async () => {
    if (!SpeechRecognitionCtor || typeof SpeechRecognitionCtor.available !== "function") {
      statusEl.textContent = "This browser doesn't support on-device dictation.";
      return;
    }
    installBtn.disabled = true;
    try {
      const status = await SpeechRecognitionCtor.available({ langs: ["en-US"], processLocally: true });
      if (status === "unavailable") {
        statusEl.textContent = "On-device dictation isn't available for this browser.";
      } else if (status === "available") {
        statusEl.textContent = 'Already installed — pick "On-device" above to use it.';
      } else {
        statusEl.textContent = "Installing on-device pack…";
        await SpeechRecognitionCtor.install({ langs: ["en-US"], processLocally: true });
        statusEl.textContent = 'Installed — pick "On-device" above to use it.';
      }
    } catch (err) {
      statusEl.textContent = `Couldn't install the on-device pack: ${err && err.message ? err.message : "unknown error"}`;
    } finally {
      installBtn.disabled = false;
    }
  });
})();

// ── Profile photos ────────────────────────────────────────────────────────
// avatars/{email}.jpg in Storage + consoleUsers/{email}.photoUrl/photoUpdatedAt
// (see avatar.js for how one photo reaches every place a person appears).
// A listener per email, started the first time avatarHTML() meets it: any
// member may read a single consoleUsers doc, and the snapshot is what makes a
// photo uploaded in another tab or browser appear here without a reload.
const avatarWatchers = new Set();
function watchAvatarMember(email) {
  const e = normEmail(email);
  if (!e || avatarWatchers.has(e)) return;
  avatarWatchers.add(e);
  onSnapshot(doc(db, "consoleUsers", e),
    (snap) => setAvatarMember(e, snap.exists() ? snap.data() : null),
    () => { /* not readable (not signed in yet, or not a member) — initials stay */ });
}
setUnknownMemberHandler(watchAvatarMember);

// The account owner is admitted by firestore.rules without a consoleUsers row
// (the `owner` custom claim — isOwnerAccount there, isOwnerUser in
// auth-gate.js), and updateDoc() cannot write a row that does not exist.
// No address is named here: ownership is the claim on the signed-in token.
async function signedInAsOwner() {
  try {
    const r = auth.currentUser ? await auth.currentUser.getIdTokenResult() : null;
    return !!(r && r.claims && r.claims.owner === true);
  } catch { return false; }
}

// Saves photoUrl/photoUpdatedAt on consoleUsers/{e}. Looks for the row FIRST
// rather than inferring "missing" from an update's error code and the
// cached console role: the first fix (1083b14) did that, and an owner still
// got "you aren't on the team list" after it shipped. With no row, an owner's
// own row is created (firestore.rules lets an owner create any valid row).
// mcpEnabled stays TRUE: functions/mcp-server.js cuts agent access for any
// row with mcpEnabled false, owners included, and with no row the owner's
// agent had access — creating the row must not take it away.
async function saveMemberPhotoFields(e, fields) {
  const ref = doc(db, "consoleUsers", e);
  let exists = null;
  try { exists = (await getDoc(ref)).exists(); } catch (err) { console.warn("backlog-tracker: couldn't read own consoleUsers row", err); }
  const me = normEmail(auth.currentUser && auth.currentUser.email);
  if (exists === false) {
    if (!(e === me && await signedInAsOwner())) {
      throw Object.assign(new Error("no consoleUsers row"), { code: "no-member-row" });
    }
    await setDoc(ref, { email: e, role: "admin", mcpEnabled: true, createdAt: serverTimestamp(), createdBy: e, ...fields });
    return;
  }
  await updateDoc(ref, fields);
}

// Only a confirmed missing row is reported as "not on the team list"; any
// other refusal names its code so the next report says what actually failed.
function photoSaveError(err) {
  const code = err && err.code;
  if (code === "no-member-row") return new Error("Couldn't save the photo: you aren't on the console's team list, so there is no profile to attach it to. Ask an admin to add you under User Management → Users.");
  if (code === "permission-denied") return new Error("Couldn't save the photo: the console refused the change (permission-denied). Reload the page and try again; if it persists, report it with this message.");
  return new Error(`Couldn't save the photo: ${(err && err.message) || String(err)}${code ? ` (${code})` : ""}`);
}

// Asks, then takes the photo off the member's record, and only then deletes the file: the record is
// what every page shows, so a failure leaves the photo as it was, never a broken picture.
async function removeMemberPhoto(email, button) {
  const e = normEmail(email);
  const mine = e === normEmail(auth.currentUser && auth.currentUser.email);
  const m = getAvatarMember(e) || teamRowsCache.find((x) => normEmail(x.email || x.id) === e);
  if (!(m && m.photoUrl)) { await showAlert(`${mine ? "You have" : `${email} has`} no uploaded photo to remove.`, { title: "No photo" }); return false; }
  if (!(await showConfirmDialog(`Remove ${mine ? "your" : `${email}'s`} photo? The picture is deleted for good. ${mine ? "Your" : "Their"} Google photo or initials show instead.`, { title: "Remove photo", okLabel: "Remove", danger: true }))) return false;
  let fileLeft = false;
  return deleteFlow.run({
    key: `avatars/${e}`, button,
    remove: async () => {
      await runTransaction(db, async (tx) => { tx.update(doc(db, "consoleUsers", e), { photoUrl: "", photoUpdatedAt: serverTimestamp() }); });
      try { await deleteObject(storageRef(storage, `avatars/${e}.jpg`)); }
      catch (err) {
        if (err && err.code === "storage/object-not-found") return;
        fileLeft = true;
        console.warn("backlog-tracker: couldn't delete avatar file", err);
      }
    },
    after: () => setAvatarMember(e, { ...m, photoUrl: "" }),
    busyText: "Removing photo…", failTitle: "Photo not removed", kept: "The photo is still there",
    doneText: () => (fileLeft ? "Photo removed. Its file couldn't be deleted; the next upload replaces it." : "Photo removed"),
  });
}

async function setMemberPhoto(email, file) {
  const e = normEmail(email);
  const path = `avatars/${e}.jpg`;
  const problem = checkAvatarFile(file);
  if (problem) throw new Error(problem);
  let blob;
  try { blob = await avatarBlobFromFile(file); } catch { throw new Error("Couldn't read that image. Try a JPEG or PNG."); }
  const fileRef = storageRef(storage, path);
  try { await uploadBytes(fileRef, blob, { contentType: "image/jpeg" }); }
  catch (err) { throw new Error(`Couldn't upload the photo: ${err && err.code === "storage/unauthorized" ? "you can only change your own photo." : (err && err.message) || err}`); }
  let url;
  try { url = await getDownloadURL(fileRef); }
  catch (err) {
    // The download URL is a read, which needs the member's console claim; a token
    // minted before they were added lacks it. Refresh once and retry.
    if (!(err && err.code === "storage/unauthorized")) throw err;
    try { await auth.currentUser.getIdToken(true); url = await getDownloadURL(fileRef); }
    catch { throw new Error("Couldn't finish the upload: your sign-in is out of date. Sign out and back in, then try again."); }
  }
  try { await saveMemberPhotoFields(e, { photoUrl: url, photoUpdatedAt: serverTimestamp() }); }
  catch (err) { throw photoSaveError(err); }
}

function pickAvatarFile(onFile) {
  const input = document.createElement("input");
  input.type = "file"; input.accept = "image/*"; input.hidden = true;
  input.addEventListener("change", () => { const f = input.files && input.files[0]; input.remove(); if (f) onFile(f); });
  document.body.appendChild(input);
  input.click();
}

// ── Own name (first + last) ───────────────────────────────────────────────
// Saved on consoleUsers/{me} as firstName, lastName and displayName, which is
// what the Settings → Users table's Name column shows.
function renderProfileName() {
  const m = getAvatarMember(normEmail(auth.currentUser && auth.currentUser.email));
  const f = document.getElementById("profile-first-name");
  const l = document.getElementById("profile-last-name");
  if (!f || !l || f === document.activeElement || l === document.activeElement) return;
  f.value = (m && m.firstName) || "";
  l.value = (m && m.lastName) || "";
}
function showProfileNameStatus(msg, isError) {
  const el = document.getElementById("profile-name-status");
  if (!el) return;
  el.textContent = msg; el.hidden = !msg; el.classList.toggle("is-error", !!isError);
}
document.getElementById("profile-name-form")?.addEventListener("submit", async (ev) => {
  ev.preventDefault();
  const me = normEmail(auth.currentUser && auth.currentUser.email);
  if (!me) return;
  const firstName = document.getElementById("profile-first-name").value.trim();
  const lastName = document.getElementById("profile-last-name").value.trim();
  showProfileNameStatus("Saving…", false);
  try {
    await saveMemberPhotoFields(me, { firstName, lastName, displayName: [firstName, lastName].filter(Boolean).join(" ") });
    showProfileNameStatus("Name saved.", false);
  } catch (err) {
    const code = err && err.code;
    showProfileNameStatus(code === "no-member-row"
      ? "Couldn't save your name: you aren't on the console's team list. Ask an admin to add you under User Management → Users."
      : `Couldn't save your name: ${(err && err.message) || err}${code ? ` (${code})` : ""}`, true);
  }
});

function renderProfileMenuPhoto() {
  renderProfileName();
  const me = normEmail(auth.currentUser && auth.currentUser.email);
  const btn = document.getElementById("profile-btn-avatar");
  if (btn && me) btn.innerHTML = avatarHTML(me, 32);
  const face = document.getElementById("profile-photo-face");
  if (face && me) face.innerHTML = avatarHTML(me, 40);
  const m = getAvatarMember(me);
  const label = document.getElementById("profile-photo-label");
  if (label) label.textContent = m && m.photoUrl ? "Change photo" : "Upload photo";
  const rm = document.getElementById("profile-photo-remove");
  if (rm) rm.hidden = !(m && m.photoUrl);
}
function showProfilePhotoError(msg) {
  const el = document.getElementById("profile-photo-error");
  if (el) { el.textContent = msg; el.hidden = !msg; }
}
document.getElementById("profile-photo-upload")?.addEventListener("click", () => {
  showProfilePhotoError("");
  pickAvatarFile(async (file) => {
    const me = auth.currentUser && auth.currentUser.email;
    if (!me) return;
    try { await setMemberPhoto(me, file); } catch (err) { showProfilePhotoError(err && err.message ? err.message : String(err)); }
  });
});
document.getElementById("profile-photo-remove")?.addEventListener("click", async (ev) => {
  const btn = ev.currentTarget;
  showProfilePhotoError("");
  const me = auth.currentUser && auth.currentUser.email;
  if (!me) return;
  if (await removeMemberPhoto(me, btn)) renderProfileMenuPhoto();
});
onAuthStateChanged(auth, (user) => {
  if (!user || !user.email) return;
  setAvatarSelf(user.email, user.photoURL);
  renderProfileMenuPhoto();
  watchAvatarMember(user.email);
});
// Any photo change (this tab or another) repaints the avatars; the menu's
// button label and Remove visibility follow the own-row snapshot.
document.addEventListener("avatar-row-changed", renderProfileMenuPhoto);

// ── User Management → Users ────────────────────────────────────────
//
// One list that decides two things at once: who may open this console in a
// browser, and whose AI agent may connect to it over MCP. Both resolve to
// the same consoleUsers doc (id = lowercased email) — firestore.rules reads
// it for every browser read/write, and functions/mcp-server.js re-reads it
// on every single agent call, so removing someone here cuts off both halves
// at once rather than whenever a token happens to expire.
//
// Writing this collection needs the admin role (firestore.rules isAdmin);
// the whole block is hidden for everyone else by [data-admin-only] in
// styles.css, and the rules refuse it regardless if that markup is edited.
const CONSOLE_ROLE_LABELS = { admin: "Admin", editor: "Editor", viewer: "Viewer" };
const MCP_SERVER_URL = `${window.location.origin}/mcp`;

function currentConsoleRole() { return document.documentElement.dataset.consoleRole || "editor"; }
function isConsoleAdmin() { return currentConsoleRole() === "admin"; }

// ── Permissions: who the signed-in person is, and the matrix page ──────────
// Two listeners feed `accessLevels`: the person's own consoleUsers row (a
// self-read the rules always allow) for roleId, and the roles collection (any
// member may read) for what each role may do.
function recomputeAccess() {
  if (!accessRowLoaded || !accessRolesLoaded) return;
  const role = accessSelfRoleId ? accessRoles.find((r) => r.id === accessSelfRoleId) : null;
  accessLevels = effectiveLevels(currentConsoleRole(), role || null);
  applyAccessStyles();
  enforceAccessNow();
  renderDashboardIfOpen();
}
// Re-check whatever is on screen against the levels that just arrived (or
// changed), so a restriction applies without a reload.
function enforceAccessNow() {
  const sec = sectionForHash(window.location.hash);
  if (sec && !sectionAllowed(sec)) {
    if (sec === "agent-board") returnToBoard(); else showAccessDenied(sec);
    return;
  }
  if (!faqSettingsPage.hidden) showSettingsPage(settingsPage);
  if (!rolePage.hidden && !isConsoleAdmin()) showAccessDenied("user-management");
  if (navShell) navShell.syncActive();
}
onAuthStateChanged(auth, (user) => {
  if (!user || !user.email) return;
  const me = normEmail(user.email);
  onSnapshot(doc(db, "consoleUsers", me), (snap) => {
    accessSelfRoleId = snap.exists() ? (snap.data().roleId || "") : "";
    accessRowLoaded = true;
    setAgentConsoleGroupBy(snap.exists() ? ((snap.data().agentConsole || {}).groupBy || null) : null);
    recomputeAccess();
  }, (err) => { console.warn("backlog-tracker: couldn't read own role", err); });
  onSnapshot(collection(db, "roles"), (snap) => {
    accessRoles = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    accessRolesLoaded = true;
    recomputeAccess();
  }, (err) => { console.warn("backlog-tracker: couldn't read roles", err); });
});

// (The per-role permissions editor is the role page: see openRolePage below.)
document.getElementById("access-denied-go")?.addEventListener("click", (e) => {
  const h = e.currentTarget.dataset.hash;
  document.getElementById("access-denied-page").hidden = true;
  // "#board" goes through returnToBoard, which shows the board and keeps that
  // address (a plain hash change to #board only closes an open sub-page).
  if (h && h !== "#board") window.location.hash = h; else returnToBoard();
});

// The console-side endpoints on mcp-server.js authenticate with a Firebase
// ID token in a header of its own — deliberately NOT "Authorization", so a
// sign-in token and an agent's MCP token can never be mistaken for each
// other on the way in.
async function consoleApiHeaders() {
  const user = auth.currentUser;
  if (!user) throw new Error("Not signed in.");
  return { "X-Firebase-ID-Token": await user.getIdToken(), "Content-Type": "application/json" };
}

// Relative time ("2 hours ago") for Admin > Users; the exact time goes in a tooltip.
function tsToMs(v) { return v && typeof v.toMillis === "function" ? v.toMillis() : 0; }
function relativeAgo(ms) {
  if (!ms) return "Never";
  const s = Math.max(0, Math.floor((Date.now() - ms) / 1000));
  const units = [["year", 31536000], ["month", 2592000], ["day", 86400], ["hour", 3600], ["minute", 60]];
  for (const [name, secs] of units) {
    if (s >= secs) { const n = Math.floor(s / secs); return `${n} ${name}${n === 1 ? "" : "s"} ago`; }
  }
  return "Just now";
}
let teamRowsCache = [];
let usersGrid = null;     // { api, setRows, search, selected } once AG Grid has loaded
let usersGridLoading = null;

function showUsersGridError(msg) {
  const el = document.getElementById("um-grid-error");
  if (!el) return;
  el.textContent = msg || ""; el.hidden = !msg;
}

function renderTeamList() {
  const rows = userRows(teamRowsCache, auth.currentUser && auth.currentUser.email);
  const count = document.getElementById("um-count");
  if (count) count.innerHTML = `<b>${rows.length}</b> ${rows.length === 1 ? "User" : "Users"}`;
  if (usersGrid) usersGrid.setRows(rows);
  renderRolesGrid();
}

function updateBulkBar(selected) {
  const bar = document.getElementById("um-bulk");
  if (!bar) return;
  bar.hidden = !selected.length;
  document.getElementById("um-bulk-count").textContent = `${selected.length} selected`;
}

// Role change from the grid (one row inline, or the selected rows in bulk).
async function changeUserRoles(emails, role) {
  if (!CONSOLE_ROLE_LABELS[role]) return;
  showUsersGridError("");
  try {
    for (const email of emails) await saveTeamMember(email, { role });
  } catch (err) {
    showUsersGridError(`Couldn't change that role: ${err && err.message ? err.message : err}`);
  }
  await loadTeamMembers();
}

// Deactivate = the existing `disabled` flag: the console and the MCP server
// both already refuse a disabled member on every call. Their row stays.
async function setUsersActive(emails, active) {
  showUsersGridError("");
  try {
    for (const email of emails) {
      await saveTeamMember(email, { disabled: !active });
      if (!active) await revokeQuietly(email);
    }
  } catch (err) {
    showUsersGridError(`Couldn't update those users: ${err && err.message ? err.message : err}`);
  }
  await loadTeamMembers();
}

async function ensureUsersGrid() {
  const host = document.getElementById("um-grid");
  if (usersGrid || !host) return;
  if (!usersGridLoading) {
    usersGridLoading = mountUsersGrid(host, {
      roleLabels: CONSOLE_ROLE_LABELS,
      relativeAgo,
      onRoleChange: changeUserRoles,
      onManage: openTeamManagePanel,
      onSelection: updateBulkBar,
      getRoles: () => rolesCache,
      onAssignedRoleChange: assignUserRole,
    }).then((g) => { usersGrid = g; }).catch((err) => {
      usersGridLoading = null;
      console.error("Failed to load the users grid:", err);
      showUsersGridError("Couldn't load the users table. Reload the page to try again.");
    });
  }
  await usersGridLoading;
}

async function loadTeamMembers() {
  if (!isConsoleAdmin()) return;
  showUsersGridError("");
  try {
    await ensureUsersGrid();
    const snap = await getDocs(collection(db, "consoleUsers"));
    const rows = [];
    snap.forEach((d) => { rows.push(Object.assign({ id: d.id }, d.data())); setAvatarMember(d.id, d.data()); });
    teamRowsCache = rows;
    renderTeamList();
  } catch (err) {
    console.error("Failed to load console users:", err);
    showUsersGridError("Couldn't load the user list.");
  }
}

document.getElementById("um-search")?.addEventListener("input", (e) => { if (usersGrid) usersGrid.search(e.target.value); });
const umBulkRole = document.getElementById("um-bulk-role");
if (umBulkRole) umBulkRole.innerHTML = Object.entries(CONSOLE_ROLE_LABELS).map(([v, l]) => `<option value="${v}">${l}</option>`).join("");
const selectedUserEmails = () => (usersGrid ? usersGrid.selected().map((r) => r.email) : []);
document.getElementById("um-bulk-apply")?.addEventListener("click", () => changeUserRoles(selectedUserEmails(), umBulkRole.value));
document.getElementById("um-bulk-deactivate")?.addEventListener("click", async () => {
  const emails = selectedUserEmails();
  if (!emails.length) return;
  if (!(await showConfirmDialog(`Deactivate ${emails.length} user${emails.length === 1 ? "" : "s"}? They lose access to the board and any connected agent immediately. You can reactivate them later.`))) return;
  await setUsersActive(emails, false);
});
document.getElementById("um-bulk-reactivate")?.addEventListener("click", () => setUsersActive(selectedUserEmails(), true));

// ── Roles (internal IAM roles) ───────────────────────────────────────────
// `roles` docs: { name, description, createdAt, updatedAt, updatedBy }.
// A person's assignment is consoleUsers.roleId (separate from the
// admin/editor/viewer access level). Rules cannot count users, so the
// "can't delete a role in use" check is made here from the loaded members.
let rolesCache = [];
let rolesGrid = null;
let rolesGridLoading = null;
function showRolesError(msg) {
  const el = document.getElementById("roles-error");
  if (!el) return;
  el.textContent = msg || ""; el.hidden = !msg;
}
function renderRolesGrid() {
  const rows = roleRows(rolesCache, teamRowsCache);
  const count = document.getElementById("roles-count");
  if (count) count.innerHTML = `<b>${rows.length}</b> ${rows.length === 1 ? "Role" : "Roles"}`;
  if (rolesGrid) rolesGrid.setRows(rows);
  if (usersGrid) usersGrid.api.refreshCells({ columns: ["roleId"], force: true });
}
async function saveRole(id, fields) {
  const by = (auth.currentUser && auth.currentUser.email) || null;
  if (id) { await updateDoc(doc(db, "roles", id), Object.assign({}, fields, { updatedAt: serverTimestamp(), updatedBy: by })); return id; }
  const ref = await addDoc(collection(db, "roles"), Object.assign({}, fields, { createdAt: serverTimestamp(), updatedAt: serverTimestamp(), updatedBy: by }));
  return ref.id;
}
let loadRolesInFlight = null;
function loadRoles() {
  if (!isConsoleAdmin()) return Promise.resolve();
  if (!loadRolesInFlight) loadRolesInFlight = loadRolesOnce().finally(() => { loadRolesInFlight = null; });
  return loadRolesInFlight;
}
async function loadRolesOnce() {
  showRolesError("");
  try {
    if (!rolesGrid && !rolesGridLoading) {
      rolesGridLoading = mountRolesGrid(document.getElementById("roles-grid"), {
        relativeAgo, onEdit: editRole, onClone: cloneRole, onDelete: deleteRole,
      }).then((g) => { rolesGrid = g; }).catch((err) => {
        rolesGridLoading = null;
        console.error("Failed to load the roles grid:", err);
        showRolesError("Couldn't load the roles table. Reload the page to try again.");
      });
    }
    await rolesGridLoading;
    const snap = await getDocs(collection(db, "roles"));
    let list = [];
    snap.forEach((d) => list.push(Object.assign({ id: d.id }, d.data())));
    if (!list.length) {
      // First admin visit: seed the default roles once.
      for (const r of DEFAULT_ROLES) await saveRole(null, r);
      const again = await getDocs(collection(db, "roles"));
      list = [];
      again.forEach((d) => list.push(Object.assign({ id: d.id }, d.data())));
    }
    rolesCache = list;
    const us = await getDocs(collection(db, "consoleUsers"));
    const members = [];
    us.forEach((d) => members.push(Object.assign({ id: d.id }, d.data())));
    teamRowsCache = members;
    renderRolesGrid();
  } catch (err) {
    console.error("Failed to load roles:", err);
    showRolesError("Couldn't load the roles.");
  }
}
async function assignUserRole(email, roleId) {
  showUsersGridError("");
  try { await saveTeamMember(email, { roleId: roleId || "" }); }
  catch (err) { showUsersGridError(`Couldn't assign that role: ${err && err.message ? err.message : err}`); }
  await loadTeamMembers();
}
async function roleDialog({ title, okLabel, name, description, exceptId }) {
  let msg = "";
  for (;;) {
    const v = await showFieldDialog({
      title, message: msg, okLabel,
      fields: [
        { id: "name", label: "Role name", value: name || "", placeholder: "e.g. Support" },
        { id: "description", label: "Description", value: description || "", multiline: true, rows: 3, placeholder: "What this role is for" },
      ],
    });
    if (!v) return null;
    const err = roleNameError(v.name, rolesCache, exceptId);
    if (!err) return { name: trimmedRoleName(v.name), description: String(v.description || "").trim().slice(0, 300) };
    msg = err; name = v.name; description = v.description;
  }
}
async function createRole() {
  const v = await roleDialog({ title: "Create role", okLabel: "Create" });
  if (!v) return;
  try { await saveRole(null, v); } catch (err) { showRolesError(`Couldn't create the role: ${err.message || err}`); }
  await loadRoles();
}
function editRole(id) { openRolePage(id); }
async function cloneRole(id) {
  const r = rolesCache.find((x) => x.id === id);
  if (!r) return;
  const v = await roleDialog({ title: "Clone role", okLabel: "Clone", name: cloneName(r.name, rolesCache), description: r.description });
  if (!v) return;
  try { await saveRole(null, v); } catch (err) { showRolesError(`Couldn't clone the role: ${err.message || err}`); }
  await loadRoles();
}
async function deleteRole(id) {
  const r = rolesCache.find((x) => x.id === id);
  if (!r) return;
  const inUse = teamRowsCache.filter((m) => m.roleId === id).length;
  if (inUse) {
    await openDialog({ title: "Role in use", message: `${r.name} is assigned to ${inUse} user${inUse === 1 ? "" : "s"}. Reassign ${inUse === 1 ? "them" : "those users"} on the Users page before deleting this role.`, okLabel: "OK", showCancel: false });
    return;
  }
  if (await deleteDocument("roles", id, { ask: [`Delete the role "${r.name}"? This can't be undone.`, { title: "Delete role" }], what: "Role" })) await loadRoles();
}
document.getElementById("roles-create")?.addEventListener("click", createRole);
document.getElementById("roles-search")?.addEventListener("input", (e) => { if (rolesGrid) rolesGrid.search(e.target.value); });

// ── Settings → User Management: Users / Roles sub-tabs, and the role page ──
// Permissions are edited only on a role's own page (#settings/user-management/roles/<id>).
let umTab = "users";
function showUserManagementTab(tab) {
  umTab = UM_TABS.includes(tab) ? tab : "users";
  const pane = faqSettingsPage.querySelector('[data-settings-pane="user-management"]');
  pane.querySelectorAll("[data-um-panel]").forEach((p) => { p.hidden = p.dataset.umPanel !== umTab; });
  pane.querySelectorAll("[data-um-tab]").forEach((b) => {
    const on = b.dataset.umTab === umTab;
    b.classList.toggle("active", on);
    b.setAttribute("aria-selected", String(on));
  });
  if (umTab === "users") loadRoles().then(loadTeamMembers);
  else loadRoles();
}
UM_TABS.forEach((t) => {
  document.getElementById(`um-tab-${t}`).addEventListener("click", () => { showUserManagementTab(t); setRouteHash(`#settings/user-management/${t}`); updateTopbarTitle(); });
});

const rolePage = document.getElementById("role-detail-page");
let rolePageId = "";
function closeRolePage() {
  if (rolePage.hidden) return;
  rolePage.hidden = true;
  rolePageId = "";
  document.getElementById("projects-root").hidden = false;
  document.getElementById("board-page-header").hidden = false;
}
const findRole = (id) => rolesCache.find((x) => x.id === id) || accessRoles.find((x) => x.id === id);
function renderRolePage() {
  const r = findRole(rolePageId);
  if (!r) { document.getElementById("role-detail-title").textContent = "Role not found"; return; }
  const locked = isAdminRole(r);
  document.getElementById("role-detail-title").textContent = r.name || "Role";
  const nameEl = document.getElementById("role-name");
  const descEl = document.getElementById("role-description");
  nameEl.value = r.name || ""; descEl.value = r.description || "";
  nameEl.disabled = locked; descEl.disabled = locked;
  document.getElementById("role-locked-note").hidden = !locked;
  document.getElementById("role-save").disabled = locked;
  const levels = roleLevels(r);
  document.getElementById("role-permissions").innerHTML = PERMISSION_GROUPS.map((g) => `<div class="role-group"><h3>${escapeHTML(g.label)}</h3>${g.keys.map((k) => {
    const s = SECTIONS.find((x) => x.key === k);
    const opts = LEVELS.map((l) => `<option value="${l}"${l === levels[k] ? " selected" : ""}>${LEVEL_LABELS[l]}</option>`).join("");
    return `<div class="role-perm-row"><label for="role-perm-${k}">${escapeHTML(s.label)}</label><select class="um-role-select" id="role-perm-${k}" data-perm-section="${k}"${locked ? ' disabled title="The Admin role always has full access."' : ""}>${opts}</select></div>`;
  }).join("")}</div>`).join("");
  document.getElementById("role-error").hidden = true;
  document.getElementById("role-status").textContent = "";
  roleSavedState = roleFormState();
  syncRoleSave();
}
// Save role is enabled only while the name, description or a permission
// differs from the saved role (and never for the locked Admin role).
let roleSavedState = "";
function roleFormState() {
  return JSON.stringify([document.getElementById("role-name").value, document.getElementById("role-description").value,
    ...[...rolePage.querySelectorAll("select[data-perm-section]")].map((sel) => sel.value)]);
}
function syncRoleSave() {
  const r = findRole(rolePageId);
  document.getElementById("role-save").disabled = !r || isAdminRole(r) || roleFormState() === roleSavedState;
}
rolePage.addEventListener("input", syncRoleSave);
rolePage.addEventListener("change", syncRoleSave);
async function openRolePage(id) {
  if (!pageAllowed("user-management") || !isConsoleAdmin()) return;
  closeAllSubPages();
  document.getElementById("projects-root").hidden = true;
  document.getElementById("board-page-header").hidden = true;
  rolePage.hidden = false;
  rolePageId = id;
  setRouteHash(`#settings/user-management/roles/${encodeURIComponent(id)}`);
  updateTopbarTitle();
  const had = !!findRole(id);
  renderRolePage();
  await loadRoles();
  // Re-render only if the role wasn't known yet: a second render would drop what is being typed.
  if (!had && rolePageId === id) renderRolePage();
}
document.getElementById("role-back-btn").addEventListener("click", () => openFaqSettingsPage("user-management", "roles"));
document.getElementById("role-save").addEventListener("click", async () => {
  const r = findRole(rolePageId);
  const err = document.getElementById("role-error");
  if (!r || isAdminRole(r) || !isConsoleAdmin()) return;
  const name = trimmedRoleName(document.getElementById("role-name").value);
  const nameErr = roleNameError(name, rolesCache, r.id);
  if (nameErr) { err.textContent = nameErr; err.hidden = false; return; }
  const permissions = {};
  rolePage.querySelectorAll("select[data-perm-section]").forEach((sel) => { permissions[sel.dataset.permSection] = sel.value; });
  try {
    await saveRole(r.id, { name, description: String(document.getElementById("role-description").value || "").trim().slice(0, 300), permissions });
    err.hidden = true;
    await loadRoles();
    renderRolePage();
    document.getElementById("role-status").textContent = "Role saved.";
  } catch (e) {
    err.textContent = `Couldn't save the role: ${e && e.message ? e.message : e}`; err.hidden = false;
  }
});

// ── Promote › Brand Guidelines (#promote/brand-guidelines) ───────────────
// Read-only. The text is two board documents that mirror
// backlog-tracker/promote/*.md (board-docs.json), found by mirrorKey; the repo
// file wins, so there is nothing to edit here. Agents read the same documents
// over MCP (list_project_documents / get_project_document).
const promotePage = document.getElementById("promote-page");
const leadsPage = document.getElementById("leads-page");
const prospectsPage = document.getElementById("prospects-page");
const funnelPage = document.getElementById("funnel-page");
const licencesPage = document.getElementById("licences-page");
const supportPage = document.getElementById("support-page");
const documentationPage = document.getElementById("documentation-page");
const questionBankPage = document.getElementById("question-bank-page");
let promotePageKey = "";
let promotePartnerSlug = ""; // a partner page under Brand Guidelines, or ""
let promoteMarketSlug = ""; // a market page under Brand Guidelines, or ""
// Lazily loaded Promote pages (Leads, Prospects, Conversion Funnel). A page
// whose code failed to load or draw used to stay blank, or the menu item
// seemed to do nothing, with no word why: Leads and Prospects on Rob's iPad
// (7 Nov 2026), then the Conversion Funnel (10 Nov 2026). Now the page says
// so, with the browser's own error text so it can be reported, and Try again.
// A failed import is remembered by the browser for the life of the page, so
// Try again asks for the module under a fresh URL.
const pageRetries = {};
const pageRetrySuffix = (key) => (pageRetries[key] ? `?retry=${pageRetries[key]}` : "");
function clearPageLoadError(page) {
  const old = page && page.querySelector(".page-load-error");
  if (old) old.remove();
}
function showPageLoadError(page, label, err, retry) {
  console.error(`backlog-tracker: ${label} couldn't open`, err);
  if (!page) { showAlert(`${label} couldn't open on this device. ${(err && err.message) || err}`); return; }
  page.hidden = false;
  clearPageLoadError(page);
  const box = document.createElement("div");
  box.className = "page-load-error";
  box.setAttribute("role", "alert");
  const h = document.createElement("p");
  h.className = "page-load-error-title";
  h.textContent = `${label} couldn't open on this device.`;
  const detail = document.createElement("p");
  detail.className = "page-load-error-detail";
  detail.textContent = `${(err && err.name) || "Error"}: ${(err && err.message) || String(err)}`;
  const where = document.createElement("p");
  where.className = "page-load-error-where";
  where.textContent = navigator.userAgent;
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "btn-primary";
  btn.textContent = "Try again";
  btn.addEventListener("click", () => { clearPageLoadError(page); retry(); });
  box.append(h, detail, where, btn);
  page.prepend(box);
}
const LAZY_PROMOTE = {
  leads: { label: "Leads", page: () => leadsPage, reset: () => { leadsUiLoading = null; }, ensure: () => ensureLeadsUi() },
  prospects: { label: "Prospects (TAM)", page: () => prospectsPage, reset: () => { prospectsUiLoading = null; }, ensure: () => ensureProspectsUi() },
  "conversion-funnel": { label: "Conversion Funnel", page: () => funnelPage, reset: () => { funnelUiLoading = null; }, ensure: () => ensureFunnelUi() },
  "license-manager": { label: "License Manager", page: () => licencesPage, reset: () => { licencesUiLoading = null; }, ensure: () => ensureLicencesUi() },
};
function openLazyPromotePage(key) {
  const lp = LAZY_PROMOTE[key];
  const page = lp.page();
  page.hidden = false;
  clearPageLoadError(page);
  lp.ensure().then((ui) => { ui.start(); ui.render(); }).catch((err) => {
    lp.reset();
    pageRetries[key] = (pageRetries[key] || 0) + 1;
    showPageLoadError(page, lp.label, err, () => openPromotePage(key));
  });
}
// Errors after one of these pages has opened (its data arriving and drawing).
for (const type of ["error", "unhandledrejection"]) {
  window.addEventListener(type, (e) => {
    const err = type === "error" ? (e.error || new Error(e.message)) : e.reason;
    for (const [key, lp] of Object.entries(LAZY_PROMOTE)) {
      const page = lp.page();
      if (page && !page.hidden) { showPageLoadError(page, lp.label, err, () => openPromotePage(key)); break; }
    }
  });
}
// Promote › Prospects (TAM) (prospects-page.js): the AG Grid database, mounted on first open.
let prospectsUi = null;
let prospectsUiLoading = null;
function ensureProspectsUi() {
  if (prospectsUi) return Promise.resolve(prospectsUi);
  if (!prospectsUiLoading) {
    prospectsUiLoading = import(`./prospects-page.js${pageRetrySuffix("prospects")}`).then(({ mountProspectsPage }) => {
      prospectsUi = mountProspectsPage({ db, auth, canEdit: () => canEditSection("prospects"), askName: (m) => showPromptDialog(m, "", { title: "Save filter", okLabel: "Save" }), runDelete: (o) => deleteFlow.run(o) });
      return prospectsUi;
    });
  }
  return prospectsUiLoading;
}
// Promote › Conversion Funnel (funnel-page.js): mounted the first time the page opens.
let funnelUi = null;
let funnelUiLoading = null;
function ensureFunnelUi() {
  if (funnelUi) return Promise.resolve(funnelUi);
  if (!funnelUiLoading) {
    funnelUiLoading = import(`./funnel-page.js${pageRetrySuffix("conversion-funnel")}`).then(({ mountFunnelPage }) => {
      funnelUi = mountFunnelPage({ db, apiHeaders: consoleApiHeaders, canEdit: () => currentConsoleRole() !== "viewer" && canEditSection("conversion-funnel"), isOwner: signedInAsOwner });
      return funnelUi;
    });
  }
  return funnelUiLoading;
}
// Promote › License Manager (licences-page.js): mounted the first time the page opens.
let licencesUi = null;
let licencesUiLoading = null;
function ensureLicencesUi() {
  if (licencesUi) return Promise.resolve(licencesUi);
  if (!licencesUiLoading) {
    licencesUiLoading = import(`./licences-page.js${pageRetrySuffix("license-manager")}`).then(({ mountLicencesPage }) => {
      licencesUi = mountLicencesPage({ db, runDelete: (o) => deleteFlow.run(o), canEdit: () => canEditSection("license-manager"), apiHeaders: consoleApiHeaders, openLead: (id) => { openPromotePage("leads"); ensureLeadsUi().then((ui) => ui.open(id)).catch((err) => console.warn("backlog-tracker: open lead", err)); } });
      return licencesUi;
    });
  }
  return licencesUiLoading;
}
// Promote › Leads (leads-page.js): mounted the first time the page opens.
let leadsUi = null;
let leadsUiLoading = null;
function ensureLeadsUi() {
  if (leadsUi) return Promise.resolve(leadsUi);
  if (!leadsUiLoading) {
    leadsUiLoading = import(`./leads-page.js${pageRetrySuffix("leads")}`).then(({ mountLeadsPage }) => {
      leadsUi = mountLeadsPage({ db, auth, canEdit: () => canEditSection("promote"), apiHeaders: consoleApiHeaders, alert: (m, opts) => showAlert(m, opts), confirm: (m, opts) => showConfirmDialog(m, opts), runDelete: (o) => deleteFlow.run(o) });
      return leadsUi;
    });
  }
  return leadsUiLoading;
}
function renderPromotePage() {
  if (promotePage.hidden) return;
  const page = PROMOTE_PAGES.find((p) => p.key === promotePageKey);
  if (!page) return;
  const docs = promoteDocsFor(page.key, projectDocs);
  const g = document.getElementById("promote-guidelines");
  const r = document.getElementById("promote-requirements");
  const partners = partnersFrom(projectDocs);
  const markets = marketsFrom(projectDocs);
  const lockups = document.getElementById("promote-partner-lockups");
  const header = document.getElementById("promote-brand-header");
  document.getElementById("promote-back").hidden = !promotePartnerSlug && !promoteMarketSlug;
  renderBrandPickers(partners, markets);
  if (promoteMarketSlug) {
    // A market page: its team-facing text (agent-only detail stays for MCP).
    const market = markets.find((m) => m.slug === promoteMarketSlug);
    document.getElementById("promote-title").textContent = market ? market.name : "Market";
    header.hidden = true;
    lockups.hidden = true;
    g.innerHTML = market ? renderMarkdown(teamFacingMd(market.body)) : "";
    g.classList.remove("brand-kit");
    r.innerHTML = "";
    const empty = document.getElementById("promote-empty");
    empty.hidden = !!market;
    empty.textContent = "This market page is copied here from the repository after each merge to main, and hasn't arrived yet. Check back in a few minutes.";
    document.getElementById("promote-requirements-wrap").hidden = true;
    return;
  }
  if (promotePartnerSlug) {
    // A partner page: its lockups, then its team-facing text.
    const partner = partners.find((p) => p.slug === promotePartnerSlug);
    document.getElementById("promote-title").textContent = partner ? partner.name : "Partner";
    header.hidden = true;
    lockups.innerHTML = partner ? partnerLockupHtml(partner) : "";
    lockups.hidden = !partner;
    g.innerHTML = partner ? renderMarkdown(teamFacingMd(partner.body)) : "";
    g.classList.remove("brand-kit");
    r.innerHTML = "";
    const empty = document.getElementById("promote-empty");
    empty.hidden = !!partner;
    empty.textContent = "This partner page is copied here from the repository after each merge to main, and hasn't arrived yet. Check back in a few minutes.";
    document.getElementById("promote-requirements-wrap").hidden = true;
    return;
  }
  lockups.hidden = true;
  document.getElementById("promote-empty").textContent = "The brand guidelines are copied here from the repository after each merge to main, and haven't arrived yet. Check back in a few minutes.";
  document.getElementById("promote-title").textContent = page.label;
  // Team view: the promotion kit (brand-kit.js: quick start, touchpoint matrix,
  // copy-ready message blocks, do / don't, checklist, retail media templates,
  // reference assets, sticky section nav). Agent-only sections stay in the
  // document for MCP but are stripped here; the Requirements are not shown.
  g.innerHTML = docs.guidelines ? brandKitHtml(teamFacingMd(docs.guidelines.body)) : "";
  g.classList.add("brand-kit");
  r.innerHTML = "";
  header.innerHTML = brandHeaderHtml();
  header.hidden = false;
  document.getElementById("promote-empty").hidden = !!docs.guidelines;
  document.getElementById("promote-requirements-wrap").hidden = true;
}
// Brand Guidelines › the Partners and Markets pickers at the top of the page
// (ssPtNYI8TSv2vzVSAFPk). Each select shows the open partner or market, or
// "PH brand guidelines" (our own, the default); a select with nothing to list
// is hidden. Choosing an option opens that page; choosing "PH brand
// guidelines" returns to ours.
function renderBrandPickers(partners, markets) {
  const box = document.getElementById("promote-pickers");
  const ps = document.getElementById("promote-partner-select");
  const ms = document.getElementById("promote-market-select");
  if (document.activeElement !== ps) ps.innerHTML = brandPickerOptionsHtml(partners, promotePartnerSlug);
  if (document.activeElement !== ms) ms.innerHTML = brandPickerOptionsHtml(markets, promoteMarketSlug);
  ps.value = promotePartnerSlug && partners.some((p) => p.slug === promotePartnerSlug) ? promotePartnerSlug : "";
  ms.value = promoteMarketSlug && markets.some((m) => m.slug === promoteMarketSlug) ? promoteMarketSlug : "";
  document.getElementById("promote-partner-field").hidden = !partners.length;
  document.getElementById("promote-market-field").hidden = !markets.length;
  box.hidden = promotePageKey !== "brand-guidelines" || (!partners.length && !markets.length);
}
bindBrandKit(document.getElementById("promote-guidelines"));
document.getElementById("promote-partner-select").addEventListener("change", (e) => openPromotePage("brand-guidelines", e.target.value, ""));
document.getElementById("promote-market-select").addEventListener("change", (e) => openPromotePage("brand-guidelines", "", e.target.value));
function openPromotePage(key = PROMOTE_PAGES[0].key, partnerSlug = "", marketSlug = "") {
  if (!pageAllowed(key === "prospects" || key === "conversion-funnel" || key === "license-manager" ? key : "promote")) return;
  // Read before closeAllSubPages, which clears the hash: a Conversion Funnel sub-route (a Search & AI
  // visibility tab, CmyZ9LwO1iig8O16FmhS) is kept as it is.
  const funnelSubRoute = key === "conversion-funnel" && isFunnelSubRoute(window.location.hash) ? window.location.hash : "";
  closeAllSubPages();
  ensureLazy("projectDocs");
  document.getElementById("projects-root").hidden = true;
  document.getElementById("board-page-header").hidden = true;
  promotePageKey = key;
  promotePartnerSlug = key === "brand-guidelines" ? (partnerSlug || "") : "";
  promoteMarketSlug = key === "brand-guidelines" && !promotePartnerSlug ? (marketSlug || "") : "";
  if (LAZY_PROMOTE[key]) {
    openLazyPromotePage(key);
  } else {
    promotePage.hidden = false;
  }
  setRouteHash(promotePartnerSlug ? partnerHash(promotePartnerSlug) : promoteMarketSlug ? marketHash(promoteMarketSlug) : funnelSubRoute || promoteHash(key));
  if (promotePartnerSlug || promoteMarketSlug) window.scrollTo(0, 0);
  updateTopbarTitle();
  renderPromotePage();
}
function closePromotePage() {
  if (promotePage.hidden && leadsPage.hidden && prospectsPage.hidden && funnelPage.hidden && licencesPage.hidden) return;
  funnelPage.hidden = true;
  licencesPage.hidden = true;
  promotePage.hidden = true;
  leadsPage.hidden = true;
  prospectsPage.hidden = true;
  document.getElementById("projects-root").hidden = false;
  document.getElementById("board-page-header").hidden = false;
}
PROMOTE_PAGES.forEach((p) => {
  document.getElementById(p.navId).addEventListener("click", () => {
    closeNavDrawer();
    try { openPromotePage(p.key); }
    catch (err) { showPageLoadError(LAZY_PROMOTE[p.key] ? LAZY_PROMOTE[p.key].page() : null, p.label, err, () => openPromotePage(p.key)); }
  });
});

// ── Dashboard (#dashboard, dashboard-page.js) ─────────────────────────────
// The page the console opens on (a load with no hash goes here, see the end of
// this file): five KPI tiles for yesterday, each opening its section. Mounted
// the first time it opens. Its Agent board tile reads the tickets this file
// already holds, so it is redrawn with the board (renderNow) and when the
// viewer's permissions arrive (recomputeAccess); the other tiles read their
// collections once per open (dashboard-page.js).
function ensureDashboardUi() {
  if (dashboardUi) return Promise.resolve(dashboardUi);
  if (!dashboardUiLoading) {
    dashboardUiLoading = Promise.all([import(`./dashboard-page.js${pageRetrySuffix("dashboard")}`), import(`./kanban/kanban-dash-perf.js${pageRetrySuffix("dashboard")}`)]).then(([{ mountDashboard }, { createDashPerf }]) => {
      dashboardUi = mountDashboard({
        // This month's team performance, in the Staff Kanban tile's summary (KB-DASH-2).
        panelExtras: { kanban: createDashPerf({
          db, fs: { collection, doc, getDoc, getDocs, query, where }, projects: () => projects, avatar: avatarHTML,
          me: () => { const u = auth.currentUser, row = u && getAvatarMember(u.email); return u ? { email: u.email, name: (row && [row.firstName, row.lastName].filter(Boolean).join(" ")) || u.displayName || "" } : {}; },
          changed: () => renderDashboardIfOpen(),
        }) },
        root: document.getElementById("dashboard-page"), db,
        attention: document.getElementById("needs-attention"),
        items: () => items, projects: () => projects, releases: () => releases,
        canView: (key) => sectionAllowed(key),
        me: () => normEmail(auth.currentUser && auth.currentUser.email),
        apiHeaders: consoleApiHeaders, isAdmin: () => currentConsoleRole() === "admin",
        go: (hash) => { setRouteHash(hash); applyRouteFromHash(); },
        // A list row opens its Agent board ticket over the Dashboard.
        openItem: (id) => openEditItemModal(id),
      });
      return dashboardUi;
    }).catch((err) => { dashboardUiLoading = null; throw err; });
  }
  return dashboardUiLoading;
}
// Function declarations reach the page by id, not through a module const, so
// closeAllSubPages() can call this however early it runs.
function renderDashboardIfOpen() {
  const page = document.getElementById("dashboard-page");
  if (dashboardUi && page && !page.hidden) dashboardUi.render();
}
function openDashboardPage(hash) {
  const page = document.getElementById("dashboard-page");
  if (!page) return;
  if (page.hidden) closeAllSubPages();
  document.getElementById("projects-root").hidden = true;
  document.getElementById("board-page-header").hidden = true;
  page.hidden = false;
  setRouteHash(typeof hash === "string" && hash.startsWith("#dashboard") ? hash : "#dashboard");
  updateTopbarTitle();
  ensureDashboardUi().then((ui) => { if (!page.hidden) ui.refresh(); })
    .catch((err) => showPageLoadError(page, "Dashboard", err, () => { pageRetries.dashboard = (pageRetries.dashboard || 0) + 1; openDashboardPage(); }));
}
function closeDashboardPage() {
  const page = document.getElementById("dashboard-page");
  if (!page || page.hidden) return;
  page.hidden = true;
  document.getElementById("projects-root").hidden = false;
  document.getElementById("board-page-header").hidden = false;
}
{
  const btn = document.getElementById("dashboard-btn");
  if (btn) btn.addEventListener("click", () => { closeNavDrawer(); openDashboardPage(); });
}

// ── Support › Documentation (#documentation, documentation-page.js) ─────
// The internal documentation library (docCategories / docArticles). The page
// module draws the sections and lists; a document opens in the Help Centre's
// article editor in "docs" mode (openFaqArticleEditorPage with library "docs").
let docsUi = null;
let docsUiLoading = null;
function ensureDocsUi() {
  if (docsUi) return Promise.resolve(docsUi);
  if (!docsUiLoading) {
    docsUiLoading = import(`./documentation-page.js${pageRetrySuffix("documentation")}`).then(({ mountDocumentationPage }) => {
      docsUi = mountDocumentationPage({
        db,
        getCategories: () => docCategories,
        getArticles: () => docArticles,
        canEdit: () => currentConsoleRole() !== "viewer" && canEditSection("documentation"),
        // A title opens the read-only reader; the pencil opens the editor.
        openDoc: (id, { mode } = {}) => (mode === "edit" ? openFaqArticleEditorPage(id, { library: "docs", mode: "edit" }) : openDocReaderPage(id)),
        newDoc: (categoryId) => openFaqArticleEditorPage(null, { library: "docs", categoryId }),
        alert: (m) => showAlert(m),
        confirm: (m, opts) => showConfirmDialog(m, opts),
        deleteCategory: (c) => deleteDocument("docCategories", c.id, { ask: [`Delete "${c.name}"? This can't be undone.`, { title: "Delete section" }], what: "Section" }),
        prompt: (m, v, opts) => showPromptDialog(m, v, opts),
        fields: (opts) => showFieldDialog(opts),
        getProjects: () => projects,
      });
      return docsUi;
    });
  }
  return docsUiLoading;
}
function refreshDocumentationViews() {
  if (docsUi && documentationPage && !documentationPage.hidden) docsUi.render();
  if (docReaderPage && !docReaderPage.hidden && docReaderId) renderDocReader();
}
function openDocumentationPage({ categoryId = null } = {}) {
  if (!documentationPage) return;
  if (!pageAllowed("documentation")) return;
  closeAllSubPages();
  ensureLazy("docCategories", "docArticles");
  document.getElementById("projects-root").hidden = true;
  document.getElementById("board-page-header").hidden = true;
  documentationPage.hidden = false;
  clearPageLoadError(documentationPage);
  setRouteHash("#documentation");
  updateTopbarTitle();
  ensureDocsUi().then((ui) => { if (!documentationPage.hidden) ui.show({ categoryId }); }).catch((err) => {
    docsUiLoading = null;
    pageRetries.documentation = (pageRetries.documentation || 0) + 1;
    showPageLoadError(documentationPage, "Documentation", err, () => openDocumentationPage({ categoryId }));
  });
}
function closeDocumentationPage() {
  if (!documentationPage || documentationPage.hidden) return;
  documentationPage.hidden = true;
  document.getElementById("projects-root").hidden = false;
  document.getElementById("board-page-header").hidden = false;
}
document.getElementById("documentation-btn")?.addEventListener("click", () => { closeNavDrawer(); openDocumentationPage(); });
// ── The document reader (#doc/<id>) ─────────────────────────────────────
// A document opens read-only, on a page of its own: the whole content area,
// a centred reading column, no editor fields. The pencil (editors only) opens
// the article editor at "#doc/<id>/edit"; Back returns to its section.
const docReaderPage = document.getElementById("doc-reader-page");
let docReaderId = null;
let docReaderNew = false;
document.getElementById("doc-reader-meta")?.addEventListener("click", (e) => {
  if (!e.target.closest("[data-doc-new]")) return;
  docReaderNew = !docReaderNew;
  renderDocReader();
});
function renderDocReader() {
  const $ = (id) => document.getElementById(id);
  const a = docArticles.find((x) => x.id === docReaderId);
  $("doc-reader").hidden = !a;
  $("doc-reader-missing").hidden = !!a || !docArticles.length;
  // A document synced from GitHub is edited at its source, never here.
  $("doc-reader-edit").hidden = !a || isSyncedDoc(a);
  if (!a) { $("doc-reader-back-label").textContent = "Documentation"; return; }
  const info = docReaderInfo(a, docCategories);
  // New text of an approved page, waiting for its set's approval: read on request.
  const rev = a.pendingRevision && a.goLive ? a.pendingRevision : null, shown = rev && docReaderNew ? { ...a, ...rev } : a;
  $("doc-reader-back-label").textContent = info.path.length ? info.path[info.path.length - 1] : "Documentation";
  // The back button already names the section; the full path only adds
  // something once the document sits in a folder.
  $("doc-reader-path").hidden = info.path.length < 2;
  $("doc-reader-path").textContent = info.path.join(" › ");
  $("doc-reader-title").textContent = shown.title || "(untitled)";
  const meta = $("doc-reader-meta");
  meta.innerHTML = typeBadgeHTML({ type: areaOf(a, docCategories, projects) }, escapeHTML) + info.badges.map((b) => `<span class="badge ${b.cls}">${escapeHTML(b.label)}</span>`).join("") +
    [info.typeLabel, info.updated].filter(Boolean).map((t) => `<span class="doc-reader-meta-item">${escapeHTML(t)}</span>`).join("") +
    (rev ? `<button type="button" class="btn-ghost" data-doc-new aria-pressed="${docReaderNew}">${docReaderNew ? "Read the approved text" : "Read the new text, waiting for approval"}</button>` : "");
  meta.hidden = !meta.innerHTML;
  $("doc-reader-summary").hidden = !shown.summary;
  $("doc-reader-summary").textContent = shown.summary || "";
  const body = $("doc-reader-body");
  const html = renderFaqBodyMd(shown.bodyMd || "");
  if (body.dataset.src !== html) { body.innerHTML = html || '<p class="empty-hint">This document has no text yet.</p>'; body.dataset.src = html; }
  $("doc-reader-source").hidden = !info.source;
  $("doc-reader-source").textContent = info.source;
  const later = laterPagesOf(a);
  $("doc-reader-later").hidden = !later.length;
  $("doc-reader-later").innerHTML = later.length ? `Changed later: ${later.map((p) => `<a href="#doc/${encodeURIComponent(p.id)}">${escapeHTML(p.label ? `${p.title} (${p.label})` : p.title)}</a>`).join(", ")}` : "";
  document.title = `${a.title || "Document"} — PH Agent Console`;
}
function openDocReaderPage(id) {
  if (!docReaderPage || !pageAllowed("documentation")) return;
  closeAllSubPages();
  ensureLazy("docCategories", "docArticles");
  docReaderId = id;
  docReaderNew = false;
  document.getElementById("projects-root").hidden = true;
  document.getElementById("board-page-header").hidden = true;
  document.getElementById("doc-reader-body").dataset.src = "";
  docReaderPage.hidden = false;
  setRouteHash(`#doc/${encodeURIComponent(id)}`);
  updateTopbarTitle();
  renderDocReader();
  window.scrollTo(0, 0);
}
function closeDocReaderPage() {
  if (!docReaderPage || docReaderPage.hidden) return;
  docReaderPage.hidden = true;
  docReaderId = null;
  document.getElementById("projects-root").hidden = false;
  document.getElementById("board-page-header").hidden = false;
}
// ── The approval of a release's or project's documentation ───────────────
// "#doc-approval/<runId>", linked from its Staff Kanban ticket: every page of
// the set and one Approve (go-live-review.js; only the account owner has it).
const docApprovalPage = document.getElementById("doc-approval-page");
let docApprovalStop = null;
function openDocApprovalPage(runId) {
  if (!docApprovalPage || !pageAllowed("documentation")) return;
  closeAllSubPages();
  document.getElementById("projects-root").hidden = true;
  document.getElementById("board-page-header").hidden = true;
  docApprovalPage.hidden = false;
  setRouteHash(`#doc-approval/${encodeURIComponent(runId)}`);
  updateTopbarTitle();
  window.scrollTo(0, 0);
  const el = document.getElementById("doc-approval");
  let gone = false, stop = null;
  docApprovalStop = () => { gone = true; if (stop) stop(); };
  import("./go-live-review.js").then((m) => m.mountGoLiveReview(el, { db, runId, isOwner: signedInAsOwner, apiHeaders: consoleApiHeaders }))
    .then((s) => { stop = s; if (gone) s(); })
    .catch((err) => { console.warn("backlog-tracker: documentation approval", err); if (!gone) el.innerHTML = '<p class="empty-hint">The pages could not be loaded. Reload the page to try again.</p>'; });
}
function closeDocApprovalPage() {
  if (!docApprovalPage || docApprovalPage.hidden) return;
  if (docApprovalStop) docApprovalStop();
  docApprovalStop = null;
  docApprovalPage.hidden = true;
  document.getElementById("projects-root").hidden = false;
  document.getElementById("board-page-header").hidden = false;
}
document.getElementById("doc-approval-back")?.addEventListener("click", () => openDocumentationPage());
function docReaderBack() {
  const a = docArticles.find((x) => x.id === docReaderId);
  openDocumentationPage({ categoryId: a ? a.categoryId : null });
}
document.getElementById("doc-reader-back")?.addEventListener("click", docReaderBack);
document.getElementById("doc-reader-edit")?.addEventListener("click", () => {
  if (docReaderId) openFaqArticleEditorPage(docReaderId, { library: "docs", mode: "edit" });
});
document.addEventListener("keydown", (e) => {
  if (e.key !== "Escape" || e.defaultPrevented || !docReaderPage || docReaderPage.hidden) return;
  if (document.querySelector("dialog[open], .modal-backdrop:not([hidden])")) return;
  docReaderBack();
});
// "#doc/<id>" opens a document in the reader, "#doc/<id>/edit" in the editor;
// a cold load waits for docArticles to arrive.
let pendingDocRoute = null;
function openDocRoute({ id, edit }) {
  if (edit) openFaqArticleEditorPage(id, { library: "docs", mode: "edit" });
  else openDocReaderPage(id);
}
function resolvePendingDocRoute() {
  if (!pendingDocRoute || !docArticles.some((a) => a.id === pendingDocRoute.id)) return;
  const route = pendingDocRoute;
  pendingDocRoute = null;
  openDocRoute(route);
}
function openDocRouteFromHash(hash) {
  ensureLazy("docCategories", "docArticles");
  const rest = hash.slice("#doc/".length);
  const edit = rest.endsWith("/edit");
  const id = decodeURIComponent(edit ? rest.slice(0, -"/edit".length) : rest);
  if (!id) return;
  if (id === "new") { openFaqArticleEditorPage(null, { library: "docs" }); return; }
  if (edit && !faqArticleEditorPage.hidden && faLibrary === "docs" && editingFaqArticleId === id) return;
  if (!edit && docReaderPage && !docReaderPage.hidden && docReaderId === id) return;
  if (docArticles.some((a) => a.id === id)) openDocRoute({ id, edit });
  else pendingDocRoute = { id, edit };
}

// ── Support › Support Inbox (#support, support-page.js) ──────────────────
// The support mailbox as tickets: inbox queues, one ticket's conversation and
// reply box, and the Stats tab. Mounted the first time the page opens; a load
// failure says so on the page with Try again, like the Promote pages.
let supportUi = null;
let supportUiLoading = null;
function ensureSupportUi() {
  if (supportUi) return Promise.resolve(supportUi);
  if (!supportUiLoading) {
    supportUiLoading = import(`./support-page.js${pageRetrySuffix("support")}`).then(({ mountSupportPage }) => {
      supportUi = mountSupportPage({
        db, canEdit: () => canEditSection("support-inbox"), apiHeaders: consoleApiHeaders,
        go: (hash) => { setRouteHash(hash); applyRouteFromHash(); },
        alert: (m) => showAlert(m), confirm: (m, opts) => showConfirmDialog(m, opts), runDelete: (o) => deleteFlow.run(o),
        openSettings: () => { setRouteHash("#settings/support"); applyRouteFromHash(); },
        openKanbanTicket: (key) => {
          openStaffKanbanPage("", new URLSearchParams());
          loadStaffKanban().then((k) => k.openTask(key)).catch((err) => console.warn("backlog-tracker: couldn't open", key, err));
        },
      });
      return supportUi;
    });
  }
  return supportUiLoading;
}
// Every line here tolerates a page that has no Support Inbox yet: a page kept
// from before this release, running this script, must still start (the iPad's
// dead menu of 6 Nov 2026 was a script reaching for a button an old page lacked).
function openSupportPage(route) {
  if (!supportPage) return;
  if (!pageAllowed("support-inbox")) return;
  if (supportPage.hidden) closeAllSubPages();
  document.getElementById("projects-root").hidden = true;
  document.getElementById("board-page-header").hidden = true;
  supportPage.hidden = false;
  clearPageLoadError(supportPage);
  setRouteHash(supportHash(route));
  updateTopbarTitle();
  ensureSupportUi().then((ui) => { if (!supportPage.hidden) ui.show(route); }).catch((err) => {
    supportUiLoading = null;
    pageRetries.support = (pageRetries.support || 0) + 1;
    showPageLoadError(supportPage, "Support Inbox", err, () => openSupportPage(route));
  });
}
function closeSupportPage() {
  if (!supportPage || supportPage.hidden) return;
  supportPage.hidden = true;
  if (supportUi) supportUi.hide();
  document.getElementById("projects-root").hidden = false;
  document.getElementById("board-page-header").hidden = false;
}
document.getElementById("support-inbox-btn")?.addEventListener("click", () => { closeNavDrawer(); openSupportPage(supportRoute("#support")); });

// ── Support › Question bank (#question-bank, question-bank-section.js) ───
// Every question the website answers, in one grid. Mounted the first time it opens, like the
// Support Inbox. The Help Centre's articles are the console's own (faqArticles): the page
// shows which ones each answer links to and flags a missing or unpublished one.
let questionBankUi = null;
let questionBankUiLoading = null;
function ensureQuestionBankUi() {
  if (questionBankUi) return Promise.resolve(questionBankUi);
  if (!questionBankUiLoading) {
    questionBankUiLoading = import(`./question-bank-section.js${pageRetrySuffix("question-bank")}`).then(({ mountQuestionBankSection }) => {
      questionBankUi = mountQuestionBankSection({
        db, canEdit: () => currentConsoleRole() !== "viewer" && canEditSection("question-bank"), isOwner: signedInAsOwner, apiHeaders: consoleApiHeaders,
        articles: () => faqArticles, articleHidden: (a) => faqArticleHiddenFromWebsite(a),
        setHash: (hash, opts) => { setRouteHash(hash, opts); updateTopbarTitle(); },
        confirm: (m, opts) => showConfirmDialog(m, opts),
        promptReason: (question) => showFieldDialog({ title: "Retire this question?", message: question, okLabel: "Retire", fields: [{ id: "why", label: "Reason", multiline: true, rows: 3 }] }).then((v) => (v ? v.why : null)),
      });
      return questionBankUi;
    });
  }
  return questionBankUiLoading;
}
function refreshQuestionBank() { if (questionBankUi && questionBankPage && !questionBankPage.hidden) questionBankUi.refresh(); }
function openQuestionBankPage(route) {
  if (!questionBankPage) return;
  if (!pageAllowed("question-bank")) return;
  if (questionBankPage.hidden) closeAllSubPages();
  ensureLazy("faqCategories", "faqArticles");
  document.getElementById("projects-root").hidden = true;
  document.getElementById("board-page-header").hidden = true;
  questionBankPage.hidden = false;
  clearPageLoadError(questionBankPage);
  setRouteHash(questionBankHash(route));
  updateTopbarTitle();
  ensureQuestionBankUi().then((ui) => { if (!questionBankPage.hidden) ui.show(route); }).catch((err) => {
    questionBankUiLoading = null;
    pageRetries["question-bank"] = (pageRetries["question-bank"] || 0) + 1;
    showPageLoadError(questionBankPage, "Answer Engine", err, () => openQuestionBankPage(route));
  });
}
function closeQuestionBankPage() {
  if (!questionBankPage || questionBankPage.hidden) return;
  questionBankPage.hidden = true;
  if (questionBankUi) questionBankUi.stop();
  document.getElementById("projects-root").hidden = false;
  document.getElementById("board-page-header").hidden = false;
}
document.getElementById("question-bank-btn")?.addEventListener("click", () => { closeNavDrawer(); openQuestionBankPage(questionBankRoute("#question-bank")); });
// Settings › Support inbox: the mailbox connection and the answering rules.
let supportSettingsUi = null;
// Google's sign-in comes back as a fresh page load on "#settings/support?connected=1" (or ?error=…).
// Read it now: whichever route code runs first tidies the query off the address.
let supportSettingsReturn = /^#settings\/support\?/.test(window.location.hash) ? window.location.hash.split("?")[1] : "";
function loadSupportSettings() {
  const host = document.getElementById("support-settings");
  if (!host) return;
  const returned = supportSettingsReturn;
  supportSettingsReturn = "";
  // Mounted once: the pane can be asked to load again while the module is still arriving.
  if (!supportSettingsUi) {
    supportSettingsUi = import("./support-page.js").then(({ mountSupportSettings }) =>
      mountSupportSettings({ host, db, apiHeaders: consoleApiHeaders, isAdmin: isConsoleAdmin, alert: (m) => showAlert(m), confirm: (m, opts) => showConfirmDialog(m, opts), runDelete: (o) => deleteFlow.run(o) }));
    supportSettingsUi.catch(() => { supportSettingsUi = null; });
  }
  supportSettingsUi.then((ui) => ui.load(returned)).catch((err) => { host.innerHTML = `<p class="interface-row-empty">The support inbox settings couldn't open: ${escapeHTML((err && err.message) || String(err))}</p>`; });
}

// The notification bell (KB-NAV-2): in the topbar on every page. The module
// loads when someone signs in; a ticket opened from it goes to the Staff Kanban.
let notificationBell = null;
onAuthStateChanged(auth, (user) => {
  if (notificationBell) { notificationBell.destroy(); notificationBell = null; }
  if (!user || !user.email) return;
  import("./kanban/kanban-bell.js").then(({ mountNotificationBell }) => {
    if (!auth.currentUser || auth.currentUser.email !== user.email) return;
    notificationBell = mountNotificationBell({
      db, me: normEmail(user.email), host: document.getElementById("notification-bell"),
      openTicket: (key) => {
        openStaffKanbanPage("", new URLSearchParams());
        loadStaffKanban().then((k) => k.openTask(key)).catch((err) => console.warn("backlog-tracker: couldn't open", key, err));
      },
      onError: (err) => console.warn("backlog-tracker: notifications", err),
    });
  }).catch((err) => console.warn("backlog-tracker: notification bell didn't load", err));
});

// Stamp the signed-in member's own row once per browser session so Admin >
// Users can show their last console login. Failure (no row, offline) is fine.
onAuthStateChanged(auth, (user) => {
  if (!user || !user.email) return;
  const email = user.email.toLowerCase();
  const key = `bt-login-stamped:${email}`;
  try { if (sessionStorage.getItem(key)) return; } catch { /* storage blocked */ }
  updateDoc(doc(db, "consoleUsers", email), { lastLoginAt: serverTimestamp() })
    .then(() => { try { sessionStorage.setItem(key, "1"); } catch { /* ignore */ } })
    .catch(() => { /* not a listed member, or rules said no */ });
});

// firstName + lastName are the source; displayName stays the joined text every
// other place (tickets, MCP, the Team page) already reads.
function nameFields(first, last) {
  const firstName = String(first || "").trim().slice(0, 60);
  const lastName = String(last || "").trim().slice(0, 60);
  return { firstName, lastName, displayName: [firstName, lastName].filter(Boolean).join(" ") };
}

async function saveTeamMember(email, fields) {
  await setDoc(doc(db, "consoleUsers", email), Object.assign({ email }, fields, {
    updatedAt: serverTimestamp(),
    updatedBy: (auth.currentUser && auth.currentUser.email) || null,
  }), { merge: true });
}

const tmBackdrop = document.getElementById("tm-backdrop");
const tmError = document.getElementById("tm-error");
function showTeamAddError(msg) { tmError.textContent = msg; tmError.hidden = !msg; }
function setTeamPanelMode(mode) {
  document.getElementById("um-add-form").hidden = mode !== "add";
  document.getElementById("um-manage").hidden = mode !== "manage";
  document.getElementById("tm-title").textContent = mode === "add" ? "Add User" : "Manage user";
}
function openTeamManagePanel(email) {
  const row = teamRowsCache.find((m) => (m.email || m.id) === email);
  if (!row) return;
  const agentOn = row.mcpEnabled !== false && row.disabled !== true;
  const isSelf = email === (auth.currentUser && auth.currentUser.email || "").toLowerCase();
  const box = document.getElementById("um-manage");
  box.dataset.email = email;
  document.getElementById("um-manage-who").textContent = `${row.displayName ? row.displayName + " · " : ""}${email}`;
  const nm = (row.firstName || row.lastName) ? { firstName: row.firstName || "", lastName: row.lastName || "" } : splitName(row.displayName);
  document.getElementById("um-manage-first").value = nm.firstName;
  document.getElementById("um-manage-last").value = nm.lastName;
  const agentBtn = document.getElementById("um-manage-agent");
  agentBtn.dataset.teamToggleAgent = agentOn ? "off" : "on";
  agentBtn.textContent = agentOn ? "Turn agent off" : "Turn agent on";
  box.querySelector("[data-team-photo]").textContent = row.photoUrl ? "Change photo" : "Set photo";
  box.querySelector("[data-team-photo-clear]").hidden = !row.photoUrl;
  const activeBtn = document.getElementById("um-manage-active");
  activeBtn.textContent = row.disabled === true ? "Reactivate" : "Deactivate";
  activeBtn.hidden = isSelf;
  document.getElementById("um-manage-remove").hidden = isSelf;
  setTeamPanelMode("manage");
  showTeamAddError("");
  tmBackdrop.hidden = false;
}
function openTeamAddModal() {
  setTeamPanelMode("add");
  document.getElementById("team-add-email").value = "";
  document.getElementById("team-add-first").value = "";
  document.getElementById("team-add-last").value = "";
  document.getElementById("team-add-role").value = "editor";
  showTeamAddError("");
  tmBackdrop.hidden = false;
  document.getElementById("team-add-email").focus();
}
function closeTeamAddModal() { tmBackdrop.hidden = true; showTeamAddError(""); }
document.getElementById("team-add-open")?.addEventListener("click", openTeamAddModal);
document.getElementById("tm-cancel")?.addEventListener("click", closeTeamAddModal);
document.getElementById("tm-close")?.addEventListener("click", closeTeamAddModal);
tmBackdrop?.addEventListener("click", (e) => { if (e.target === tmBackdrop) closeTeamAddModal(); });
tmBackdrop?.addEventListener("keydown", (e) => { if (e.key === "Escape") closeTeamAddModal(); });

document.getElementById("team-add-btn")?.addEventListener("click", async () => {
  const emailEl = document.getElementById("team-add-email");
  const firstEl = document.getElementById("team-add-first");
  const lastEl = document.getElementById("team-add-last");
  const roleEl = document.getElementById("team-add-role");
  const addBtn = document.getElementById("team-add-btn");
  const email = (emailEl.value || "").trim().toLowerCase();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) { showTeamAddError("Enter a valid email address."); emailEl.focus(); return; }
  showTeamAddError("");
  addBtn.disabled = true;
  try {
    await saveTeamMember(email, {
      ...nameFields(firstEl.value, lastEl.value),
      role: roleEl.value,
      mcpEnabled: true,
      createdAt: serverTimestamp(),
      createdBy: (auth.currentUser && auth.currentUser.email) || null,
    });
    closeTeamAddModal();
    await loadTeamMembers();
    await showAlert(`${email} was added. They can now sign in with Google and connect their agent.`);
  } catch (err) {
    console.error("Failed to add console user:", err);
    showTeamAddError(`Couldn't add them: ${err && err.message ? err.message : err}`);
  } finally {
    addBtn.disabled = false;
  }
});

document.getElementById("um-manage")?.addEventListener("click", async (e) => {
  const email = document.getElementById("um-manage").dataset.email;
  if (!email || !e.target.closest("button")) return;

  if (e.target.closest("[data-team-toggle-active]")) {
    const row = teamRowsCache.find((m) => (m.email || m.id) === email);
    const deactivating = !(row && row.disabled === true);
    if (deactivating && !(await showConfirmDialog(`Deactivate ${email}? They lose access to the board and any connected agent immediately. You can reactivate them later.`))) return;
    closeTeamAddModal();
    await setUsersActive([email], !deactivating);
    return;
  }

  const toggle = e.target.closest("[data-team-toggle-agent]");
  if (toggle) {
    const turningOn = toggle.dataset.teamToggleAgent === "on";
    await saveTeamMember(email, { mcpEnabled: turningOn });
    // Turning it off only stops NEW calls being authorised at the next
    // check; existing tokens are also killed so nothing keeps working on a
    // cached credential.
    if (!turningOn) await revokeQuietly(email);
    await loadTeamMembers();
    openTeamManagePanel(email);
    return;
  }

  if (e.target.closest("[data-team-name-save]")) {
    const btn = e.target.closest("[data-team-name-save]");
    btn.disabled = true;
    try {
      await saveTeamMember(email, nameFields(document.getElementById("um-manage-first").value, document.getElementById("um-manage-last").value));
      await loadTeamMembers();
      openTeamManagePanel(email);
    } catch (err) { await showAlert(err && err.message ? err.message : String(err)); }
    finally { btn.disabled = false; }
    return;
  }

  if (e.target.closest("[data-team-photo]")) {
    pickAvatarFile(async (file) => {
      try { await setMemberPhoto(email, file); await loadTeamMembers(); }
      catch (err) { await showAlert(err && err.message ? err.message : String(err)); }
    });
    return;
  }
  if (e.target.closest("[data-team-photo-clear]")) {
    if (await removeMemberPhoto(email, e.target.closest("[data-team-photo-clear]"))) await loadTeamMembers();
    return;
  }

  if (e.target.closest("[data-team-provision]")) {
    const btn = e.target.closest("[data-team-provision]");
    btn.disabled = true;
    try {
      const resp = await fetch("/mcp/admin/provision", {
        method: "POST", headers: await consoleApiHeaders(), body: JSON.stringify({ email }),
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok) throw new Error(data.error || `HTTP ${resp.status}`);
      // Firebase's own reset email is the invite: we never set, see or send
      // a password — they choose one, and completing that flow is also what
      // verifies their address for firestore.rules.
      await sendPasswordResetEmail(auth, email);
      await showAlert(`${email} ${data.created ? "now has a login" : "already had a login"}. We've emailed them a link to set their password.`);
    } catch (err) {
      await showAlert(`Couldn't set that up: ${err && err.message ? err.message : err}`);
    } finally {
      btn.disabled = false;
    }
    return;
  }

  if (e.target.closest("[data-team-revoke]")) {
    await disconnectAgents(email, null, e.target.closest("[data-team-revoke]"));
    return;
  }

  if (e.target.closest("[data-team-remove]")) {
    const ok = await showConfirmDialog(`Remove ${email} from the PH Agent Console? They lose access to the board and any agent they've connected, immediately.`, { title: "Remove user", okLabel: "Remove", danger: true });
    if (!ok) return;
    const gone = await deleteFlow.run({
      key: `consoleUsers/${email}`, button: e.target.closest("[data-team-remove]"),
      // Straight through a transaction: the row may be added again later, so it leaves no "deleted" mark.
      remove: async () => {
        await revokeQuietly(email);
        await runTransaction(db, async (tx) => { tx.delete(doc(db, "consoleUsers", email)); });
      },
      after: () => closeTeamAddModal(),
      busyText: "Removing user…", doneText: "User removed", failTitle: "User not removed",
    });
    if (gone) await loadTeamMembers();
  }
});

async function revokeAgentConnections(email, clientId) {
  const resp = await fetch("/mcp/me/connections", {
    method: "POST", headers: await consoleApiHeaders(),
    body: JSON.stringify(Object.assign({}, email ? { email } : {}, clientId ? { clientId } : {})),
  });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) throw new Error(data.error || `HTTP ${resp.status}`);
  return data;
}
// Part of a bigger change (removed, deactivated, agent turned off), which refuses their tokens by itself.
const revokeQuietly = (email) => revokeAgentConnections(email, null).catch((err) => console.warn("backlog-tracker: couldn't disconnect their agents", err));
// Signing in again puts it back, so it doesn't ask first.
async function disconnectAgents(email, clientId, button) {
  let data = {};
  const done = await deleteFlow.run({
    key: `connections/${email || "me"}/${clientId || "all"}`, button, row: button && button.closest(".mcp-connection-row"),
    remove: async () => { data = await revokeAgentConnections(email, clientId); },
    busyText: "Disconnecting…", doneText: "Disconnected", failTitle: "Not disconnected", kept: "Nothing was disconnected",
  });
  if (!done) return;
  await loadMyAgentConnections();
  await showAlert(data.revoked ? `Disconnected ${data.revoked} agent token${data.revoked === 1 ? "" : "s"}. Reconnecting just means signing in again.` : "There were no active agent connections to disconnect.");
}

// Every member's own view: which agents they have connected, and a way to
// cut any of them off without involving an admin.
async function loadMyAgentConnections() {
  const box = document.getElementById("mcp-connections");
  if (!box) return;
  box.innerHTML = '<p class="interface-row-empty">Checking…</p>';
  try {
    const resp = await fetch("/mcp/me/connections", { method: "GET", headers: await consoleApiHeaders() });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok) throw new Error(data.error || `HTTP ${resp.status}`);
    box.innerHTML = (data.clients || []).length
      ? data.clients.map((c) => `<div class="mcp-connection-row">
          <span><strong>${escapeHTML(c.clientName || c.clientId)}</strong>${c.lastUsedAt ? ` · last used ${escapeHTML(new Date(c.lastUsedAt).toLocaleString())}` : " · not used yet"}</span>
          <button type="button" class="btn-ghost" data-mcp-disconnect="${escapeHTML(c.clientId)}">Disconnect</button>
        </div>`).join("")
      : '<p class="interface-row-empty">No agent connected yet.</p>';
  } catch (err) {
    box.innerHTML = '<p class="interface-row-empty">Couldn\'t check your agent connections.</p>';
  }
}

document.getElementById("mcp-connections")?.addEventListener("click", async (e) => {
  const btn = e.target.closest("[data-mcp-disconnect]");
  if (!btn) return;
  await disconnectAgents(null, btn.dataset.mcpDisconnect, btn);
});

document.getElementById("mcp-refresh-connections")?.addEventListener("click", loadMyAgentConnections);

// ── Settings → My Claude Routine (xFzQgynkoMdV33iWJFZq) ────────────────────
// Self-service setup of a member's personal Routine binding: the steps, the
// bootstrap prompt to paste (one-click copy), and the fire URL + token form.
// Saved through /mcp/me/routine-binding (functions/mcp-server.js), the same
// write as the set_my_routine_binding MCP tool. Write-only: the page learns
// only whether a binding exists, never the saved URL or token.
async function loadRoutineSetupPage() {
  const status = document.getElementById("routine-binding-status");
  const prompt = document.getElementById("routine-bootstrap-prompt");
  if (!status) return;
  status.textContent = "Checking…";
  try {
    const resp = await fetch("/mcp/me/routine-binding", { method: "GET", headers: await consoleApiHeaders() });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok) throw new Error(data.error || `HTTP ${resp.status}`);
    routineSetupInfo = data;
    myRoutineBinding = data.hasRoutineBinding === true;
    if (prompt && data.bootstrapPrompt) prompt.value = data.bootstrapPrompt;
    renderRoutineBindingStatus();
  } catch (err) {
    status.textContent = `Couldn't check your Claude Routine: ${err && err.message ? err.message : err}`;
    status.dataset.state = "error";
  }
}
function renderRoutineBindingStatus() {
  const status = document.getElementById("routine-binding-status");
  const clearBtn = document.getElementById("routine-binding-clear");
  if (!status) return;
  const on = myRoutineBinding === true;
  const when = routineSetupInfo && routineSetupInfo.boundAt ? new Date(routineSetupInfo.boundAt).toLocaleString() : "";
  status.dataset.state = on ? "on" : "off";
  status.innerHTML = on
    ? `<span class="material-symbols-outlined" aria-hidden="true">check_circle</span>Connected${when ? ` since ${escapeHTML(when)}` : ""}. Your clicks, and your agent tickets, run under your own Claude account.`
    : `<span class="material-symbols-outlined" aria-hidden="true">radio_button_unchecked</span>Not set up. Your clicks use the shared project Routine, and agent tickets you own can't be started.`;
  if (clearBtn) clearBtn.hidden = !on;
}
async function saveRoutineBinding(fireUrl, token) {
  const resp = await fetch("/mcp/me/routine-binding", {
    method: "POST", headers: await consoleApiHeaders(), body: JSON.stringify({ fireUrl, token }),
  });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) throw new Error(data.error || `HTTP ${resp.status}`);
  myRoutineBinding = data.hasRoutineBinding === true;
  routineSetupInfo = Object.assign({}, routineSetupInfo || {}, { hasRoutineBinding: myRoutineBinding, boundAt: myRoutineBinding ? new Date().toISOString() : null });
  renderRoutineBindingStatus();
  render();
  return data;
}
document.getElementById("routine-copy-prompt")?.addEventListener("click", async () => {
  const prompt = document.getElementById("routine-bootstrap-prompt");
  const btn = document.getElementById("routine-copy-prompt");
  if (!prompt || !prompt.value) return;
  try { await navigator.clipboard.writeText(prompt.value); }
  catch { prompt.select(); try { document.execCommand("copy"); } catch { /* the text stays selected */ } }
  if (btn) { btn.textContent = "Copied"; setTimeout(() => { btn.textContent = "Copy prompt"; }, 2000); }
});
// Save is enabled only once something has been typed: both boxes are
// write-only, so empty is the saved state.
function syncRoutineBindingSave() {
  const btn = document.getElementById("routine-binding-save");
  if (!btn) return;
  btn.disabled = !["routine-fire-url", "routine-fire-token"].some((id) => (document.getElementById(id)?.value || "").trim());
}
document.getElementById("routine-binding-form")?.addEventListener("input", syncRoutineBindingSave);
syncRoutineBindingSave();
document.getElementById("routine-binding-form")?.addEventListener("submit", async (e) => {
  e.preventDefault();
  const urlEl = document.getElementById("routine-fire-url");
  const tokenEl = document.getElementById("routine-fire-token");
  const errEl = document.getElementById("routine-binding-error");
  const fireUrl = ((urlEl && urlEl.value) || "").trim();
  const token = ((tokenEl && tokenEl.value) || "").trim();
  if (errEl) errEl.textContent = "";
  if (!fireUrl || !token) { if (errEl) errEl.textContent = "Enter both the fire URL and the token."; return; }
  try {
    await saveRoutineBinding(fireUrl, token);
    if (tokenEl) tokenEl.value = "";
    if (urlEl) urlEl.value = "";
    syncRoutineBindingSave();
  } catch (err) {
    if (errEl) errEl.textContent = err && err.message ? err.message : String(err);
  }
});
document.getElementById("routine-binding-clear")?.addEventListener("click", async () => {
  const ok = await showConfirmDialog("Disconnect your personal Claude Routine? Your clicks go back to the shared project Routine, and agent tickets you own can't be started until you connect one again.", { title: "Disconnect Routine", okLabel: "Disconnect", danger: true });
  if (!ok) return;
  const errEl = document.getElementById("routine-binding-error");
  if (errEl) errEl.textContent = "";
  await deleteFlow.run({
    key: "me/routine-binding", button: document.getElementById("routine-binding-clear"),
    remove: () => saveRoutineBinding("", ""),
    busyText: "Disconnecting Routine…", doneText: "Routine disconnected", failTitle: "Routine not disconnected", kept: "Your Routine is still connected",
  });
});

// ── Settings → API keys ──────────────────────────────────────────────────
// Write-only key management, in groups (functions/media-keys.js,
// served at /mediaKeys/**). The browser sends a key once, over HTTPS, to an
// admin-only endpoint that encrypts it before it is stored; nothing here can
// read a key back — status rows carry only "…last4", who and when.
async function mediaKeysCall(path, opts = {}) {
  const resp = await fetch(`/mediaKeys/v1/${path}`, { ...opts, headers: await consoleApiHeaders() });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) throw new Error(data.error || `HTTP ${resp.status}`);
  return data;
}
function mediaKeyDate(iso) {
  if (!iso) return "";
  const d = new Date(iso);
  return isNaN(d) ? "" : d.toLocaleString("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
}
// The groups of the list, in order; a key with none of these is under Media Studio.
const API_KEY_GROUPS = [["search", "Search & AI"], ["media", "Media Studio"], ["other", "Other integrations"]];
const apiKeyGroup = (p) => (API_KEY_GROUPS.some(([id]) => id === p.group) ? p.group : "media");
let mediaKeysEncryptionReady = false;
function renderMediaKeys(status) {
  const box = document.getElementById("media-keys-list");
  if (!box) return;
  mediaKeysEncryptionReady = !!status.encryptionReady;
  const warn = status.encryptionReady ? "" : '<p class="field-hint" style="color:#c62828;">Encryption isn\'t set up yet: the next console deploy creates its key. Until then keys can\'t be saved.</p>';
  const rowHTML = (p) => {
    const bits = [];
    if (p.set) {
      bits.push(`Saved, ends <code>${escapeHTML((p.hint || "").replace(/^…/, ""))}</code>`);
      if (p.updatedBy) bits.push(`by ${escapeHTML(p.updatedBy)}`);
      if (p.updatedAt) bits.push(escapeHTML(mediaKeyDate(p.updatedAt)));
      if (p.siteUrl) bits.push(`for ${escapeHTML(p.siteUrl)}`);
      if (p.lastUsedAt) bits.push(`last used ${escapeHTML(mediaKeyDate(p.lastUsedAt))}`);
    }
    const test = p.lastTest
      ? `<div class="media-key-state ${p.lastTest.ok ? "media-key-test-ok" : "media-key-test-bad"}"><span class="material-symbols-outlined" aria-hidden="true">${p.lastTest.ok ? "check_circle" : "error"}</span> ${escapeHTML(p.lastTest.message || "")}${p.lastTest.at ? ` · ${escapeHTML(mediaKeyDate(p.lastTest.at))}` : ""}</div>`
      : "";
    const unreadable = p.set && !p.readable && status.encryptionReady
      ? '<div class="media-key-state media-key-test-bad">Saved under a different encryption key, so it can\'t be used. Paste it again.</div>' : "";
    const placeholder = p.id === "wordpress" ? "username:application password" : (p.set ? "Paste a new key to replace it" : "Paste the API key");
    return `<div class="media-key-row" data-media-key="${escapeHTML(p.id)}">
      <div class="media-key-head">
        <div>
          <div class="media-key-title">${escapeHTML(p.label)}</div>
          <div class="media-key-state${p.set ? " is-set" : ""}"><span class="media-key-dot" aria-hidden="true"></span>${p.set ? bits.join(" · ") : "Not set"}</div>
          ${test}${unreadable}
        </div>
        <div class="form-row" style="gap:6px;margin:0;">
          ${p.set ? '<button type="button" class="btn-ghost" data-media-key-act="test-key">Test</button><button type="button" class="btn-ghost" data-media-key-act="remove-key">Remove</button>' : ""}
        </div>
      </div>
      <div class="media-key-form">
        ${p.id === "wordpress" ? `<input type="url" data-media-key-site placeholder="https://personalisationhub.com" value="${escapeHTML(p.siteUrl || "")}" aria-label="WordPress site URL" autocomplete="off" spellcheck="false">` : ""}
        <input type="password" data-media-key-value placeholder="${escapeHTML(placeholder)}" aria-label="${escapeHTML(p.label)} key" autocomplete="new-password" spellcheck="false">
        <button type="button" class="btn-primary" data-media-key-act="save-key" disabled>Save</button>
      </div>
    </div>`;
  };
  box.innerHTML = warn + API_KEY_GROUPS.map(([id, name]) => {
    const mine = status.providers.filter((p) => apiKeyGroup(p) === id);
    return mine.length ? `<h4 class="media-keys-group">${escapeHTML(name)}</h4>${mine.map(rowHTML).join("")}` : "";
  }).join("");
}
// ── Settings → AWS Partner Central (functions/partner-central.js) ────────
async function partnerCentralCall(path, opts = {}) {
  const resp = await fetch(`/partnerCentral/v1/${path}`, { ...opts, headers: await consoleApiHeaders() });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) throw new Error(data.error || `HTTP ${resp.status}`);
  return data;
}
async function loadPartnerCentral({ agent = true } = {}) {
  const box = document.getElementById("partner-central-status");
  const auditBox = document.getElementById("partner-central-audit");
  if (!box) return;
  if (agent) loadPartnerCentralAgent();
  try {
    const [s, a] = await Promise.all([partnerCentralCall("status", { method: "GET" }), partnerCentralCall("audit", { method: "GET" })]);
    const label = { connected: "Connected", "not-linked": "Not linked yet", error: "Error" }[s.state] || s.state;
    const icon = s.state === "connected" ? "check_circle" : "error";
    box.innerHTML = `<div class="media-key-state ${s.state === "connected" ? "media-key-test-ok" : "media-key-test-bad"}"><span class="material-symbols-outlined" aria-hidden="true">${icon}</span> ${escapeHTML(label)}</div>
      <p class="field-hint">Catalogue in use: <strong id="partner-central-catalog-name">${escapeHTML(s.catalog)}</strong>${s.catalog === "AWS" ? " (live)" : " (sandbox)"} · Role <code>${escapeHTML(s.roleArn)}</code><br>
      Last successful call: ${s.lastSuccessAt ? `${escapeHTML(s.lastSuccessOperation || "")} · ${escapeHTML(mediaKeyDate(s.lastSuccessAt))}` : "none yet"}${s.lastError ? `<br>Last error: ${escapeHTML(s.lastError)}` : ""}${s.note ? `<br>${escapeHTML(s.note)}` : ""}</p>
      <div class="partner-central-catalog-row" data-admin-only>${s.catalog === "AWS"
        ? '<button type="button" class="btn-ghost" id="partner-central-catalog" data-catalog-to="Sandbox">Switch back to Sandbox</button>'
        : '<button type="button" class="btn-ghost" id="partner-central-catalog" data-catalog-to="AWS">Switch to live (AWS)</button>'}</div>`;
    const rows = (a.entries || []).slice(0, 20).map((e) => `<tr><td>${escapeHTML(mediaKeyDate(e.at))}</td><td>${escapeHTML(e.operation || "")}</td><td>${escapeHTML(e.catalog || "")}</td><td>${escapeHTML(e.by || "")}</td><td>${e.ok ? "OK" : escapeHTML(e.error || "failed")}</td></tr>`).join("");
    if (auditBox) auditBox.innerHTML = rows ? `<table class="data-table"><thead><tr><th>When</th><th>Call</th><th>Catalogue</th><th>By</th><th>Result</th></tr></thead><tbody>${rows}</tbody></table>` : '<p class="field-hint">No calls yet.</p>';
  } catch (err) {
    box.innerHTML = `<p class="interface-row-empty">Couldn't load the Partner Central status: ${escapeHTML(err.message)}</p>`;
  }
}
// ── Settings → AWS Partner Central → Ask the Partner Central agent ───────
// The agent proposes writes; each one waits here as a pending approval until
// an admin approves or rejects it (the server only answers ones it recorded).
const pca = { sessions: [], current: null };
function pcaSetStatus(msg, bad) {
  const el = document.getElementById("pca-status");
  if (el) { el.textContent = msg || ""; el.classList.toggle("is-bad", !!bad); }
}
function pcaRenderSession(session) {
  pca.current = session || null;
  const reply = document.getElementById("pca-reply");
  const box = document.getElementById("pca-approvals");
  const refresh = document.getElementById("pca-refresh");
  if (refresh) refresh.hidden = !session;
  if (!reply || !box) return;
  if (!session) { reply.innerHTML = ""; box.innerHTML = ""; return; }
  const linked = [session.leadName ? `Lead: ${escapeHTML(session.leadName)}` : "", session.opportunityId ? `Opportunity: ${escapeHTML(session.opportunityId)}` : ""].filter(Boolean).join(" · ");
  reply.innerHTML = `<div class="pca-reply">
      <div class="pca-meta">AI session <code>${escapeHTML(session.sessionId)}</code> · ${escapeHTML(session.catalog || "")}${linked ? ` · ${linked}` : ""}</div>
      <div class="pca-text">${session.lastReply ? escapeHTML(session.lastReply) : '<span class="field-hint">No reply yet.</span>'}</div>
    </div>`;
  const approvals = Array.isArray(session.approvals) ? session.approvals : [];
  const pending = approvals.filter((a) => a.state === "pending");
  const decided = approvals.filter((a) => a.state !== "pending").slice(-5);
  box.innerHTML = (pending.length ? `<p class="pca-approvals-title"><span class="pca-dot is-amber" aria-hidden="true"></span><b>${pending.length}</b> ${pending.length === 1 ? "write waits" : "writes wait"} for your approval</p>` : "")
    + pending.map((a) => `<div class="pca-approval" data-tool-use-id="${escapeHTML(a.toolUseId)}">
        <div class="pca-approval-head"><span class="material-symbols-outlined" aria-hidden="true">pending_actions</span> ${escapeHTML(a.toolName || "Write to Partner Central")}</div>
        <pre class="pca-params">${escapeHTML(JSON.stringify(a.parameters || {}, null, 2))}</pre>
        <div class="pca-approval-actions">
          <button type="button" class="btn-primary" data-pca-decide="approve">Approve</button>
          <button type="button" class="btn-ghost" data-pca-decide="reject">Reject</button>
        </div>
      </div>`).join("")
    + decided.map((a) => `<p class="pca-decided"><span class="pca-dot ${a.state === "approved" ? "is-green" : "is-red"}" aria-hidden="true"></span>${escapeHTML(a.toolName || "Write")}: ${a.state === "approved" ? "approved" : "rejected"} by ${escapeHTML(a.decidedBy || "")}${a.decidedAt ? ` · ${escapeHTML(mediaKeyDate(a.decidedAt))}` : ""}</p>`).join("");
}
function pcaApply(out) {
  if (!out || !out.session) { pcaSetStatus("The agent answered without an AI session id.", true); return; }
  const s = out.session;
  pca.sessions = [s, ...pca.sessions.filter((x) => x.sessionId !== s.sessionId)];
  pcaFillSessions(s.sessionId);
  pcaRenderSession(s);
  const waiting = (s.approvals || []).filter((a) => a.state === "pending").length;
  pcaSetStatus(waiting ? "Waiting for your approval." : "Done.");
}
function pcaFillSessions(selected) {
  const sel = document.getElementById("pca-session");
  if (!sel) return;
  sel.innerHTML = '<option value="">New session</option>' + pca.sessions.map((x) => {
    const pending = (x.approvals || []).filter((a) => a.state === "pending").length;
    return `<option value="${escapeHTML(x.sessionId)}">${escapeHTML(mediaKeyDate(x.updatedAt || x.createdAt))}${x.leadName ? ` · ${escapeHTML(x.leadName)}` : ""}${pending ? ` · ${pending} to approve` : ""}</option>`;
  }).join("");
  sel.value = selected || "";
}
async function loadPartnerCentralAgent() {
  if (!document.getElementById("pca")) return;
  loadPcaSync();
  try {
    const out = await partnerCentralCall("agent", { method: "GET" });
    pca.sessions = out.sessions || [];
    const lead = document.getElementById("pca-lead");
    if (lead) lead.innerHTML = '<option value="">No lead</option>' + (out.leads || []).map((l) => `<option value="${escapeHTML(l.id)}">${escapeHTML(l.name)}</option>`).join("");
    const keep = pca.current && pca.sessions.find((x) => x.sessionId === pca.current.sessionId);
    pcaFillSessions(keep ? keep.sessionId : "");
    pcaRenderSession(keep || null);
  } catch (err) {
    pcaSetStatus(`Couldn't load the agent sessions: ${err.message}`, true);
  }
}
// Queued lead → ACE stage changes (functions/ace-draft.js), sent as one bulk agent message.
async function loadPcaSync() {
  const status = document.getElementById("pca-sync-status");
  const btn = document.getElementById("pca-sync-send");
  if (!status || !btn) return;
  try {
    const out = await partnerCentralCall("ace-sync", { method: "GET" });
    const pending = out.pending || [];
    const ready = pending.filter((x) => x.opportunityId).length;
    status.classList.remove("is-bad");
    status.textContent = !pending.length ? "No stage changes waiting." : `${pending.length} ${pending.length === 1 ? "stage change" : "stage changes"} queued${ready < pending.length ? `, ${pending.length - ready} waiting for the opportunity to be approved` : ""}.`;
    btn.hidden = !ready;
  } catch (err) {
    status.textContent = `Couldn't load the queued stage changes: ${err.message}`;
    status.classList.add("is-bad");
    btn.hidden = true;
  }
}
document.getElementById("pca-sync-send")?.addEventListener("click", async (e) => {
  const btn = e.currentTarget;
  btn.disabled = true;
  pcaSetStatus("Sending the ACE stage changes to the agent…");
  try {
    const out = await partnerCentralCall("ace-sync", { method: "POST", body: "{}" });
    if (out.session) pcaApply({ session: out.session });
    pcaSetStatus(out.message || "Done.");
  } catch (err) {
    pcaSetStatus(err.message, true);
  }
  btn.disabled = false;
  loadPcaSync();
});
document.getElementById("pca-session")?.addEventListener("change", (e) => {
  const s = pca.sessions.find((x) => x.sessionId === e.target.value) || null;
  pcaRenderSession(s);
  pcaSetStatus("");
});
document.getElementById("pca-send")?.addEventListener("click", async (e) => {
  const btn = e.currentTarget;
  const textEl = document.getElementById("pca-text");
  const text = (textEl?.value || "").trim();
  if (!text) { pcaSetStatus("Type a message for the agent.", true); return; }
  const body = { text, sessionId: document.getElementById("pca-session")?.value || undefined, leadId: document.getElementById("pca-lead")?.value || undefined, opportunityId: (document.getElementById("pca-opportunity")?.value || "").trim() || undefined };
  btn.disabled = true;
  pcaSetStatus("Asking the agent… this can take a minute.");
  try {
    pcaApply(await partnerCentralCall("agent/messages", { method: "POST", body: JSON.stringify(body) }));
    if (textEl) textEl.value = "";
  } catch (err) {
    pcaSetStatus(err.message, true);
  }
  btn.disabled = false;
  loadPartnerCentral({ agent: false });
});
document.getElementById("pca-refresh")?.addEventListener("click", async (e) => {
  if (!pca.current) return;
  const btn = e.currentTarget;
  btn.disabled = true;
  pcaSetStatus("Reading the session from Partner Central…");
  try { pcaApply(await partnerCentralCall(`agent/sessions/${encodeURIComponent(pca.current.sessionId)}`, { method: "POST", body: "{}" })); } catch (err) { pcaSetStatus(err.message, true); }
  btn.disabled = false;
});
document.getElementById("pca-approvals")?.addEventListener("click", async (e) => {
  const btn = e.target.closest("[data-pca-decide]");
  if (!btn || !pca.current) return;
  const card = btn.closest("[data-tool-use-id]");
  const decision = btn.getAttribute("data-pca-decide");
  card.querySelectorAll("button").forEach((b) => { b.disabled = true; });
  pcaSetStatus(decision === "approve" ? "Approving… the agent is writing to Partner Central." : "Rejecting…");
  try {
    pcaApply(await partnerCentralCall(`agent/sessions/${encodeURIComponent(pca.current.sessionId)}/approvals/${encodeURIComponent(card.getAttribute("data-tool-use-id"))}`, { method: "POST", body: JSON.stringify({ decision }) }));
  } catch (err) {
    card.querySelectorAll("button").forEach((b) => { b.disabled = false; });
    pcaSetStatus(err.message, true);
  }
  loadPartnerCentral({ agent: false });
});

// Sandbox ⇄ live catalogue (POST /partnerCentral/v1/config). Going live needs
// LIVE typed exactly; the server enforces the same check (confirm: "LIVE").
async function switchPartnerCentralCatalog(to) {
  let body;
  if (to === "AWS") {
    const typed = await openDialog({
      title: "Switch to the live AWS catalogue?",
      message: "ACE opportunities, funding drafts and agent writes will then go to the real AWS Partner Central, not the Sandbox. Type LIVE to confirm.",
      fields: [{ id: "confirm", label: "Type LIVE", placeholder: "LIVE" }],
      okLabel: "Switch to live", danger: true, showCancel: true, requireText: "LIVE",
    });
    if (!typed || typed.confirm !== "LIVE") return;
    body = { catalog: "AWS", confirm: "LIVE" };
  } else {
    const ok = await showConfirmDialog("ACE opportunities, funding drafts and agent writes will go to the Partner Central Sandbox again.", { title: "Switch back to Sandbox?", okLabel: "Switch to Sandbox" });
    if (!ok) return;
    body = { catalog: "Sandbox" };
  }
  try {
    await partnerCentralCall("config", { method: "POST", body: JSON.stringify(body) });
  } catch (err) {
    await showAlert(`Couldn't switch the catalogue: ${err.message}`, { title: "Catalogue not changed" });
  }
  loadPartnerCentral({ agent: false });
}
document.getElementById("partner-central-status")?.addEventListener("click", (e) => {
  const btn = e.target.closest("#partner-central-catalog");
  if (!btn || btn.disabled) return;
  btn.disabled = true;
  switchPartnerCentralCatalog(btn.getAttribute("data-catalog-to")).finally(() => { btn.disabled = false; });
});

document.getElementById("partner-central-test")?.addEventListener("click", async (e) => {
  const btn = e.currentTarget;
  btn.disabled = true;
  try { await partnerCentralCall("test", { method: "POST", body: "{}" }); } catch (err) { /* shown in status */ }
  btn.disabled = false;
  loadPartnerCentral();
});

async function loadMediaKeys() {
  const box = document.getElementById("media-keys-list");
  if (!box) return;
  try {
    renderMediaKeys(await mediaKeysCall("status", { method: "GET" }));
  } catch (err) {
    box.innerHTML = `<p class="interface-row-empty">Couldn't load the API keys: ${escapeHTML(err.message)}</p>`;
  }
}
// A key row's Save is enabled only while its row differs from what is saved:
// a key has been pasted (the box is write-only, so empty is the saved state)
// or the WordPress site address has been changed.
function syncMediaKeySave(row) {
  const btn = row && row.querySelector('[data-media-key-act="save-key"]');
  if (!btn) return;
  const site = row.querySelector("[data-media-key-site]");
  const changed = !!row.querySelector("[data-media-key-value]").value.trim() || (!!site && site.value.trim() !== site.defaultValue.trim());
  btn.disabled = !mediaKeysEncryptionReady || !changed;
}
document.getElementById("media-keys-list")?.addEventListener("input", (e) => syncMediaKeySave(e.target.closest("[data-media-key]")));
document.getElementById("media-keys-list")?.addEventListener("click", async (e) => {
  const btn = e.target.closest("[data-media-key-act]");
  if (!btn) return;
  const row = btn.closest("[data-media-key]");
  const provider = row.dataset.mediaKey;
  const label = row.querySelector(".media-key-title")?.textContent || provider;
  const act = btn.dataset.mediaKeyAct;
  btn.disabled = true;
  try {
    if (act === "save-key") {
      const input = row.querySelector("[data-media-key-value]");
      const value = input.value.trim();
      if (!value) { await showAlert("Paste the key first."); return; }
      const body = { value };
      const site = row.querySelector("[data-media-key-site]");
      if (site) body.siteUrl = site.value.trim();
      await mediaKeysCall(`keys/${provider}`, { method: "POST", body: JSON.stringify(body) });
      input.value = ""; // never leave a key sitting in the page
      await mediaKeysCall(`keys/${provider}/test`, { method: "POST", body: "{}" }).catch(() => {});
      await loadMediaKeys();
    } else if (act === "test-key") {
      const r = await mediaKeysCall(`keys/${provider}/test`, { method: "POST", body: "{}" });
      await loadMediaKeys();
      if (!r.ok) await showAlert(`${label}: ${r.message}`);
    } else if (act === "remove-key") {
      if (!(await showConfirmDialog(`Remove the ${label} key? What uses it stops working until someone saves a new one.`, { title: "Remove key", okLabel: "Remove", danger: true }))) return;
      await deleteFlow.run({ key: `mediaKeys/${provider}`, button: btn, remove: () => mediaKeysCall(`keys/${provider}`, { method: "DELETE" }), busyText: "Removing key…", doneText: `${label} key removed`, failTitle: "Key not removed" });
      await loadMediaKeys();
    }
  } catch (err) {
    await showAlert(`${label}: ${err.message}`);
  } finally {
    btn.disabled = false;
    if (act === "save-key" && row.isConnected) syncMediaKeySave(row);
  }
});
// The two commands that install the console as a Claude plugin
// (backlog-tracker/claude-plugin). Same text as #mcp-plugin-commands in
// index.html; test/claude-plugin.test.js checks both against the manifests.
const MCP_PLUGIN_COMMANDS = "/plugin marketplace add offline2online/rob_ph_demos\n/plugin install ph-agent-console@personalisation-hub";
document.getElementById("mcp-plugin-copy-btn")?.addEventListener("click", async () => {
  try {
    await navigator.clipboard.writeText(MCP_PLUGIN_COMMANDS);
    await showAlert("Copied. Run both in Claude Code, then /mcp to sign in.");
  } catch {
    await showAlert(`Copy didn't work in this browser — the commands are:\n${MCP_PLUGIN_COMMANDS}`);
  }
});
document.getElementById("mcp-copy-btn")?.addEventListener("click", async () => {
  try {
    await navigator.clipboard.writeText(MCP_SERVER_URL);
    await showAlert("Copied. Paste it into your agent as a remote MCP server — it'll ask you to sign in.");
  } catch {
    await showAlert(`Copy didn't work in this browser — the URL is ${MCP_SERVER_URL}`);
  }
});

// `filter` is one of FAQ_STATUS_FILTERS or "all" — passed explicitly by the
// nav button ("all", a fresh entry) and by route/hash handling and the
// clickable header counts; omitted (undefined) by callers that just want to
// reopen the page as it was, e.g. backToFaqArticleList(), which keeps
// whatever filter was already active rather than resetting it.
// The daily check that nothing internal is on the public Help Centre
// (functions/source-guard.js runScan): what it found, and Check now for an admin.
function renderInternalScan(scan) {
  const el = document.getElementById("faq-internal-scan"), list = document.getElementById("faq-internal-found");
  const found = (scan && scan.found) || [], at = scan && scan.at ? (scan.at.toDate ? scan.at.toDate() : new Date(scan.at)) : null;
  el.textContent = !scan ? "Internal content check: not run yet" : `Internal content check: ${found.length ? `${found.length} found` : "none found"}${at && !Number.isNaN(at.getTime()) ? ` · ${at.toLocaleDateString()}` : ""}`;
  list.hidden = !found.length;
  list.innerHTML = found.length ? `<h3>Internal content in published articles</h3><ul>${found.map((f) => `<li><a href="#faq-article/${encodeURIComponent(f.id)}">${escapeHTML(f.title || f.id)}</a>: ${escapeHTML(f.reason)}</li>`).join("")}</ul>` : "";
}
async function loadInternalScan() {
  try {
    const snap = await getDoc(doc(db, "systemStatus", "helpInternalScan"));
    renderInternalScan(snap.exists() ? snap.data() : null);
  } catch (err) { console.warn("backlog-tracker: internal content check not read", err); }
}
document.getElementById("faq-internal-check").addEventListener("click", async (e) => {
  const btn = e.currentTarget;
  btn.disabled = true;
  try { renderInternalScan(await goLiveApi("internal-check", {})); } catch (err) { await showAlert((err && err.message) || String(err), { title: "Internal content check" }); }
  btn.disabled = false;
});

function openFaqArticlesPage(filter) {
  if (!pageAllowed("faq")) return;
  closeAllSubPages();
  ensureLazy("faqCategories", "faqArticles");
  document.getElementById("projects-root").hidden = true;
  document.getElementById("board-page-header").hidden = true;
  faqArticlesPage.hidden = false;
  if (filter !== undefined) faqStatusFilter = FAQ_STATUS_FILTERS.includes(filter) ? filter : "all";
  const filterSelect = document.getElementById("fa-status-filter");
  if (filterSelect) filterSelect.value = faqStatusFilter;
  setRouteHash(faqStatusFilter === "all" ? "#faq-management" : `#faq-management?filter=${faqStatusFilter}`);
  updateTopbarTitle();
  renderFaqArticlesPage();
  startWpRefresh();
  loadInternalScan();
  maybeRestoreInitialScroll();
}
function closeFaqArticlesPage() {
  stopWpRefresh();
  faqArticlesPage.hidden = true;
  document.getElementById("projects-root").hidden = false;
  document.getElementById("board-page-header").hidden = false;
}

// ── Categories and folders: the tree, and what it means ──────────────────
// A faqCategories document with no parentId is a top-level category. One
// WITH a parentId is a sub-category — a "folder" in help-centre language —
// living inside that category. Articles carry categoryId pointing at
// either level, so a sub-category is optional: an article filed straight
// into a category still shows there, which is how all 110 existing
// articles keep working without a migration.
//
// The tree itself is Product/Program -> Category -> Sub-category. Programs
// come from the articles (faqArticles.programId), so a category appears
// under whichever programs its articles belong to.
function faqOrderOf(d) { return Number.isFinite(Number(d && d.order)) ? Number(d.order) : 0; }
function byFaqOrder(a, b) { return faqOrderOf(a) - faqOrderOf(b) || String(a.name || a.title || "").localeCompare(String(b.name || b.title || "")); }

function faqTopCategories() { return faqCategories.filter((c) => !c.parentId).slice().sort(byFaqOrder); }
function faqSubCategories(parentId) { return faqCategories.filter((c) => c.parentId === parentId).slice().sort(byFaqOrder); }
function faqArticlesIn(categoryId) { return faqArticles.filter((a) => a.categoryId === categoryId).slice().sort(byFaqOrder); }
// A category's own articles plus everything in its sub-categories — what
// the counts in the tree show, so a collapsed category still tells you how
// much is under it.
function faqArticlesUnder(categoryId) {
  const subIds = faqSubCategories(categoryId).map((c) => c.id);
  return faqArticles.filter((a) => a.categoryId === categoryId || subIds.includes(a.categoryId));
}

// Which program a set of articles belongs to; "" is the catch-all for
// articles with no product/program assigned yet.
function faqProgramKeys() {
  const keys = new Set(faqArticles.map((a) => a.programId || ""));
  if (keys.size === 0 || faqTopCategories().some(faqIsEmptyCategory)) keys.add("");
  return [...keys].sort((a, b) => {
    if (!a) return 1;           // unassigned always last — it is a gap, not a product
    if (!b) return -1;
    return String(programName(a) || "").localeCompare(String(programName(b) || ""));
  });
}
function faqProgramLabel(key) {
  return key ? (programName(key) || "Unknown product/program") : "No product/program assigned";
}

// Selection + which branches are open. Both are view state, never written to
// Firestore: two people looking at the same board should be able to be in
// different folders.
let faqTreeSelection = null;          // { programKey, categoryId }
const faqTreeOpen = new Set();        // "prog:<key>" / "cat:<id>"

// Status filter on the articles pane — same "cross-folder" shape as a
// search (see renderFaqArticleList below): a filter other than "all" shows
// matching articles from every category, not just the selected folder, and
// is reflected in the route hash so a filtered view can be linked to and
// survives a reload (applyRouteFromHash / openFaqArticlesPage further down).
const FAQ_STATUS_FILTERS = ["draft", "needs-review", "published"];
const FAQ_STATUS_FILTER_LABELS = { draft: "Draft", "needs-review": "Needs review", published: "Published" };
let faqStatusFilter = "all";
function faqMatchesStatusFilter(a, filter) {
  if (filter === "draft") return a.status === "draft";
  if (filter === "needs-review") return !!a.pendingRevision || !!a.needsReview;
  if (filter === "published") return a.status === "published";
  return true;
}

function faqTreeKeyOpen(key) { return faqTreeOpen.has(key); }
function toggleFaqTreeOpen(key) {
  if (faqTreeOpen.has(key)) faqTreeOpen.delete(key); else faqTreeOpen.add(key);
  renderFaqTree();
}

// A category with nothing in it belongs to no program, so it is listed under the
// unassigned one: hidden, it could not be opened, filled or deleted, and only an
// empty category can be deleted.
const faqIsEmptyCategory = (c) => faqArticlesUnder(c.id).length === 0;
function faqCategoriesForProgram(programKey) {
  return faqTopCategories().filter((c) => (faqIsEmptyCategory(c)
    ? programKey === ""
    : faqArticlesUnder(c.id).some((a) => (a.programId || "") === programKey)));
}

function faqTreeRowHTML({ depth, icon, name, count, selected, open, dragKind, dragId, nodeAttrs, addLabel, hidden }) {
  const caret = open === undefined ? ""
    : `<span class="material-symbols-outlined faq-tree-caret">${open ? "expand_less" : "expand_more"}</span>`;
  const add = addLabel
    ? `<button type="button" class="faq-tree-add" data-add-sub="${escapeHTML(dragId)}" title="${escapeHTML(addLabel)}">+</button>`
    : "";
  return `<button type="button" class="faq-tree-row${selected ? " selected" : ""}" data-depth="${depth}"` +
    (dragKind ? ` draggable="true" data-drag-kind="${dragKind}" data-drag-id="${escapeHTML(dragId)}"` : "") +
    ` ${nodeAttrs}>` +
    `<span class="material-symbols-outlined faq-tree-icon">${escapeHTML(icon)}</span>` +
    `<span class="faq-tree-name">${escapeHTML(name)}</span>${hidden ? FAQ_HIDDEN_ICON_HTML : ""}` +
    `<span class="faq-tree-count">${count}</span>${add}${caret}</button>`;
}

function renderFaqTree() {
  const root = document.getElementById("faq-tree");
  if (!root) return;
  const parts = [];
  for (const programKey of faqProgramKeys()) {
    const openKey = `prog:${programKey}`;
    const cats = faqCategoriesForProgram(programKey);
    const total = faqArticles.filter((a) => (a.programId || "") === programKey).length;
    const isOpen = faqTreeKeyOpen(openKey);
    parts.push('<div class="faq-tree-group">');
    parts.push(faqTreeRowHTML({
      depth: 0, icon: "inventory_2", name: faqProgramLabel(programKey),
      count: `${total} article${total === 1 ? "" : "s"}`, selected: false, open: isOpen,
      nodeAttrs: `data-node="program" data-program="${escapeHTML(programKey)}"`,
    }));
    if (isOpen) {
      for (const cat of cats) {
        const catOpenKey = `cat:${programKey}:${cat.id}`;
        const catOpen = faqTreeKeyOpen(catOpenKey);
        const subs = faqSubCategories(cat.id);
        const n = faqArticlesUnder(cat.id).filter((a) => (a.programId || "") === programKey).length;
        parts.push(faqTreeRowHTML({
          depth: 1, icon: "folder_copy", name: cat.name || "(untitled)",
          count: `${n}`, open: subs.length ? catOpen : undefined,
          selected: !!faqTreeSelection && faqTreeSelection.categoryId === cat.id && faqTreeSelection.programKey === programKey,
          dragKind: "category", dragId: cat.id,
          addLabel: "Add a sub-category here",
          hidden: faqCategoryHiddenFromWebsite(cat.id),
          nodeAttrs: `data-node="category" data-program="${escapeHTML(programKey)}" data-category="${escapeHTML(cat.id)}"`,
        }));
        if (catOpen) {
          for (const sub of subs) {
            const sn = faqArticlesIn(sub.id).filter((a) => (a.programId || "") === programKey).length;
            parts.push(faqTreeRowHTML({
              depth: 2, icon: "folder", name: sub.name || "(untitled)", count: `${sn}`,
              selected: !!faqTreeSelection && faqTreeSelection.categoryId === sub.id && faqTreeSelection.programKey === programKey,
              dragKind: "subcategory", dragId: sub.id,
              hidden: faqCategoryHiddenFromWebsite(sub.id),
              nodeAttrs: `data-node="category" data-program="${escapeHTML(programKey)}" data-category="${escapeHTML(sub.id)}"`,
            }));
          }
        }
      }
      if (cats.length === 0) {
        parts.push('<p class="empty-hint" style="margin:2px 0 6px 22px;">No articles in this product/program yet.</p>');
      }
    }
    parts.push("</div>");
  }
  root.innerHTML = parts.join("") || '<p class="empty-hint">No articles yet.</p>';
}

// ── The right-hand pane ──────────────────────────────────────────────────
function faqSelectedArticles() {
  if (!faqTreeSelection) return [];
  const { programKey, categoryId } = faqTreeSelection;
  return faqArticlesIn(categoryId).filter((a) => (a.programId || "") === programKey);
}

function renderFaqArticleList() {
  const listEl = document.getElementById("faq-article-list");
  const emptyEl = document.getElementById("faq-article-empty");
  const heading = document.getElementById("faq-articles-heading");
  if (!listEl) return;

  const searchEl = document.getElementById("fa-tree-search");
  const q = (searchEl ? searchEl.value : "").trim().toLowerCase();
  const filterActive = faqStatusFilter !== "all";
  // A search, a status filter, or both together all mean the same thing for
  // where results come from: everywhere, not just the open folder — when
  // you're hunting for a draft or a proposed update you generally don't
  // know (or care) which folder it's filed under.
  const crossFolder = !!q || filterActive;
  let list = crossFolder
    ? faqArticles.filter((a) =>
        (!q || (a.title || "").toLowerCase().includes(q) || (a.summary || "").toLowerCase().includes(q)) &&
        faqMatchesStatusFilter(a, faqStatusFilter)).sort(byFaqOrder)
    : faqSelectedArticles();

  const cat = !crossFolder && faqTreeSelection && faqCategories.find((c) => c.id === faqTreeSelection.categoryId);
  if (heading) {
    heading.textContent = q ? `Search results (${list.length})`
      : filterActive ? `${FAQ_STATUS_FILTER_LABELS[faqStatusFilter]} (${list.length})`
      : cat ? `${cat.name} (${list.length})` : "Articles";
  }
  // Hidden during search/filter too — neither is a single category, so
  // there's nothing here to show an icon/description/edit control for.
  renderFaqCategoryHeader(cat);
  if (list.length === 0) {
    listEl.innerHTML = "";
    emptyEl.hidden = false;
    emptyEl.textContent = q ? "No articles match that search."
      : filterActive ? "No articles match this filter."
      : faqTreeSelection ? "Nothing in this folder yet."
      : "Pick a category or folder on the left.";
    return;
  }
  emptyEl.hidden = true;
  // Only re-orderable when showing a real folder: dragging inside a
  // search/filter result would be re-ordering a list that isn't a real
  // sequence.
  listEl.innerHTML = list.map((a) => faqArticleRowHTML(a, !crossFolder)).join("");
}

// The selected category/sub-category's icon, an edit toggle, and its
// description — shown right above the article list for whichever folder is
// open, so you edit a category's name/icon/blurb (and delete it) while
// looking at its actual content instead of from a flat list of every
// category at once with no visible content. Settings no longer carries a
// separate categories block at all — this is the only place a category or
// sub-category's name, icon or description gets edited now. `cat` is null
// when nothing's selected or a search is showing, in which case everything
// here hides.
function renderFaqCategoryHeader(cat) {
  const iconEl = document.getElementById("faq-cat-heading-icon");
  const editBtn = document.getElementById("faq-cat-edit-toggle");
  const descEl = document.getElementById("faq-cat-heading-desc");
  const formEl = document.getElementById("faq-cat-edit-form");
  const hiddenEl = document.getElementById("faq-cat-heading-hidden");
  if (!iconEl || !editBtn || !descEl || !formEl) return;
  if (hiddenEl) {
    hiddenEl.hidden = !(cat && faqCategoryHiddenFromWebsite(cat.id));
    hiddenEl.textContent = cat && cat.hiddenFromWebsite !== true ? "Hidden from website (parent category)" : "Hidden from website";
  }

  if (!cat) {
    iconEl.hidden = true;
    editBtn.hidden = true;
    descEl.hidden = true;
    formEl.hidden = true;
    return;
  }

  iconEl.hidden = false;
  iconEl.textContent = cat.icon || "help";
  editBtn.hidden = false;
  editBtn.dataset.categoryId = cat.id;

  // Switching folders while the edit form was open for a *different*
  // category shouldn't leave it open silently editing the wrong one.
  if (formEl.dataset.categoryId !== cat.id) formEl.hidden = true;

  descEl.hidden = !formEl.hidden;
  if (formEl.hidden) descEl.textContent = cat.description || "No description yet.";
}

document.getElementById("faq-cat-edit-toggle").addEventListener("click", () => {
  const cat = faqTreeSelection && faqCategories.find((c) => c.id === faqTreeSelection.categoryId);
  if (!cat) return;
  const formEl = document.getElementById("faq-cat-edit-form");
  document.getElementById("faq-cat-edit-name-input").value = cat.name || "";
  document.getElementById("faq-cat-edit-icon-select").innerHTML = faqCategoryIconOptionsHTML(cat.icon || "help");
  document.getElementById("faq-cat-edit-icon-preview").textContent = cat.icon || "help";
  document.getElementById("faq-cat-edit-desc-input").value = cat.description || "";
  document.getElementById("faq-cat-edit-hidden-input").checked = cat.hiddenFromWebsite === true;
  formEl.dataset.categoryId = cat.id;
  formEl.hidden = false;
  document.getElementById("faq-cat-heading-desc").hidden = true;
});

document.getElementById("faq-cat-edit-icon-select").addEventListener("change", (e) => {
  document.getElementById("faq-cat-edit-icon-preview").textContent = e.target.value;
});

document.getElementById("faq-cat-edit-cancel-btn").addEventListener("click", () => {
  document.getElementById("faq-cat-edit-form").hidden = true;
  renderFaqArticleList();
});

document.getElementById("faq-cat-edit-save-btn").addEventListener("click", async () => {
  const formEl = document.getElementById("faq-cat-edit-form");
  const id = formEl.dataset.categoryId;
  const cat = faqCategories.find((c) => c.id === id);
  if (!cat) { formEl.hidden = true; return; }
  const name = document.getElementById("faq-cat-edit-name-input").value.trim();
  if (!name) { document.getElementById("faq-cat-edit-name-input").focus(); return; }
  await saveFaqCategory(
    id,
    name,
    document.getElementById("faq-cat-edit-icon-select").value,
    document.getElementById("faq-cat-edit-desc-input").value,
    document.getElementById("faq-cat-edit-hidden-input").checked,
  );
  if (!faqUser) return; // sign-in was declined — keep the form open so nothing typed is lost
  formEl.hidden = true;
  renderFaqArticleList();
});

document.getElementById("faq-cat-edit-delete-btn").addEventListener("click", async () => {
  const formEl = document.getElementById("faq-cat-edit-form");
  const id = formEl.dataset.categoryId;
  if (!id) return;
  const cat = faqCategories.find((c) => c.id === id);
  if (!cat) { formEl.hidden = true; return; }
  if (faqSubCategories(id).length) {
    await showAlert("This category still has sub-categories in it — move or delete those first.");
    return;
  }
  if (!(await deleteFaqCategoryIfEmpty(id, document.getElementById("faq-cat-edit-delete-btn")))) return; // nothing was deleted
  formEl.hidden = true;
  if (faqTreeSelection && faqTreeSelection.categoryId === id) faqTreeSelection = null;
  renderFaqTree();
  renderFaqArticleList();
});

document.getElementById("faq-new-category-btn").addEventListener("click", async () => {
  const name = ((await showPromptDialog("Name this category", "", {
    title: "New category", okLabel: "Create",
  })) || "").trim();
  if (!name) return;
  await addFaqCategory(name, "help");
});

// ── Re-ordering ──────────────────────────────────────────────────────────
// Always renumbers the FULL set of siblings 0..n-1, not just the rows on
// screen. The tree filters categories by program, so the visible rows can be
// a subset; renumbering only those would quietly reshuffle the ones hidden
// behind another program. Renumbering everything is both simpler and the
// only version that is actually correct.
async function applyFaqReorder(collectionName, siblings, draggedId, targetId, placeAfter) {
  const ids = siblings.map((d) => d.id);
  const from = ids.indexOf(draggedId);
  if (from < 0) return;
  ids.splice(from, 1);
  let to = ids.indexOf(targetId);
  if (to < 0) return;
  if (placeAfter) to += 1;
  ids.splice(to, 0, draggedId);

  const batch = writeBatch(db);
  ids.forEach((id, index) => {
    batch.update(doc(db, collectionName, id), { order: index, updatedAt: serverTimestamp() });
  });
  await batch.commit();
}

function faqSiblingsFor(kind, id) {
  if (kind === "category") return faqTopCategories();
  if (kind === "subcategory") {
    const sub = faqCategories.find((c) => c.id === id);
    return sub ? faqSubCategories(sub.parentId) : [];
  }
  const article = faqArticles.find((a) => a.id === id);
  return article ? faqArticlesIn(article.categoryId) : [];
}

// One delegated set of drag handlers for both panes — the rows are rebuilt
// on every render, so per-row listeners would have to be re-attached each
// time and would leak the ones belonging to rows that no longer exist.
let faqDrag = null;
function faqDraggableFrom(el) {
  const row = el && el.closest ? el.closest('[data-drag-kind], .faq-article-row[data-order-id]') : null;
  if (!row) return null;
  if (row.dataset.dragKind) return { kind: row.dataset.dragKind, id: row.dataset.dragId, row };
  return { kind: "article", id: row.dataset.orderId, row };
}
function clearFaqDropMarkers() {
  document.querySelectorAll(".faq-drop-before, .faq-drop-after")
    .forEach((el) => el.classList.remove("faq-drop-before", "faq-drop-after"));
}

document.addEventListener("dragstart", (e) => {
  const target = faqDraggableFrom(e.target);
  if (!target) return;
  faqDrag = target;
  target.row.classList.add("dragging");
  if (e.dataTransfer) { e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", target.id); }
});

document.addEventListener("dragover", (e) => {
  if (!faqDrag) return;
  const over = faqDraggableFrom(e.target);
  clearFaqDropMarkers();
  // Only ever drop onto a sibling of the same kind: this re-orders, it does
  // not re-file. Moving an article into a different folder is the editor's
  // Category field, which is explicit about what it changes.
  if (!over || over.kind !== faqDrag.kind || over.id === faqDrag.id) return;
  if (!faqSiblingsFor(faqDrag.kind, faqDrag.id).some((d) => d.id === over.id)) return;
  e.preventDefault();
  if (e.dataTransfer) e.dataTransfer.dropEffect = "move";
  const box = over.row.getBoundingClientRect();
  over.row.classList.add(e.clientY > box.top + box.height / 2 ? "faq-drop-after" : "faq-drop-before");
});

document.addEventListener("drop", async (e) => {
  if (!faqDrag) return;
  const over = faqDraggableFrom(e.target);
  const placeAfter = over && over.row.classList.contains("faq-drop-after");
  clearFaqDropMarkers();
  const dragged = faqDrag;
  faqDrag = null;
  dragged.row.classList.remove("dragging");
  if (!over || over.kind !== dragged.kind || over.id === dragged.id) return;
  const siblings = faqSiblingsFor(dragged.kind, dragged.id);
  if (!siblings.some((d) => d.id === over.id)) return;
  e.preventDefault();
  const collectionName = dragged.kind === "article" ? "faqArticles" : "faqCategories";
  if (!(await requireFaqEditor())) return;
  try {
    await applyFaqReorder(collectionName, siblings, dragged.id, over.id, placeAfter);
  } catch (err) {
    await showAlert("Couldn't save that new order: " + (err && err.message ? err.message : err),
      { title: "Re-order failed" });
  }
});

document.addEventListener("dragend", () => {
  if (faqDrag) faqDrag.row.classList.remove("dragging");
  faqDrag = null;
  clearFaqDropMarkers();
});

// ── Tree interactions ────────────────────────────────────────────────────
document.addEventListener("click", async (e) => {
  const addBtn = e.target.closest("[data-add-sub]");
  if (addBtn) {
    e.stopPropagation();
    const parentId = addBtn.dataset.addSub;
    const name = ((await showPromptDialog("Name this sub-category", "", {
      title: "New sub-category", okLabel: "Create",
    })) || "").trim();
    if (!name) return;
    if (!(await requireFaqEditor())) return;
    const siblings = faqSubCategories(parentId);
    await addDoc(faqCategoriesRef, {
      name, parentId, icon: "folder", description: "",
      order: siblings.length, createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
    });
    faqTreeOpen.add(`cat:${faqTreeSelection ? faqTreeSelection.programKey : ""}:${parentId}`);
    return;
  }
  const row = e.target.closest(".faq-tree-row");
  if (!row) return;
  if (row.dataset.node === "program") {
    toggleFaqTreeOpen(`prog:${row.dataset.program}`);
    return;
  }
  if (row.dataset.node === "category") {
    const programKey = row.dataset.program;
    const categoryId = row.dataset.category;
    const already = faqTreeSelection && faqTreeSelection.categoryId === categoryId
      && faqTreeSelection.programKey === programKey;
    faqTreeSelection = { programKey, categoryId };
    // Selecting a category also opens it, so its folders appear; clicking an
    // already-selected one toggles, which is how a tree is expected to work.
    if (faqSubCategories(categoryId).length) {
      const key = `cat:${programKey}:${categoryId}`;
      if (already) { if (faqTreeOpen.has(key)) faqTreeOpen.delete(key); else faqTreeOpen.add(key); }
      else faqTreeOpen.add(key);
    }
    renderFaqTree();
    renderFaqArticleList();
  }
});

// The editor's Category select for the open library: the Help Centre's two
// levels, or Documentation's sections at any depth, each indented under its
// parent, so filing an article is one choice rather than two.
function populateFaCategorySelect() {
  let catOptionsHTML;
  if (faLibrary === "docs") {
    const walk = (parentId, depth) => docCategories
      .filter((c) => (c.parentId || null) === parentId).sort(byFaqOrder)
      .map((c) => `<option value="${escapeHTML(c.id)}">${"\u00a0\u00a0\u00a0".repeat(depth)}${depth ? "\u2014 " : ""}${escapeHTML(c.name)}</option>` + walk(c.id, depth + 1)).join("");
    catOptionsHTML = walk(null, 0);
  } else {
    catOptionsHTML = faqTopCategories().map((c) => {
      const subs = faqSubCategories(c.id)
        .map((s) => `<option value="${escapeHTML(s.id)}">\u00a0\u00a0\u00a0\u2014 ${escapeHTML(s.name)}</option>`).join("");
      return `<option value="${escapeHTML(c.id)}">${escapeHTML(c.name)}</option>` + subs;
    }).join("");
  }
  faCategorySelect.innerHTML = catOptionsHTML || '<option value="">Add a category first</option>';
}

function renderFaqArticlesPage() {
  if (faLibrary === "faq") populateFaCategorySelect();

  const prevProjVal = faProjectSelect.value;
  faProjectSelect.innerHTML = '<option value="">None — general article</option>' +
    // A help article is never linked to an internal project (or one with no type).
    projects.filter((p) => faLibrary === "docs" || typeOf(p) === TYPE_PLATFORM || p.id === prevProjVal).map((p) => `<option value="${escapeHTML(p.id)}">${escapeHTML(p.name)}</option>`).join("");
  faProjectSelect.value = prevProjVal;

  // Land somewhere useful on first open rather than on an empty pane.
  if (!faqTreeSelection) {
    const firstProgram = faqProgramKeys()[0];
    const firstCat = firstProgram !== undefined ? faqCategoriesForProgram(firstProgram)[0] : null;
    if (firstProgram !== undefined) faqTreeOpen.add(`prog:${firstProgram}`);
    if (firstCat) faqTreeSelection = { programKey: firstProgram, categoryId: firstCat.id };
  }

  renderFaqTree();
  renderFaqArticleList();
  renderFaqAdminCount();
  renderWpSyncLine();
  if (wpPublishedState === "ok") refreshWpHashes().then((changed) => { if (changed) renderFaqArticleList(); });
}

// The header's "N published, N draft[, N awaiting review]" line — each part
// with a nonzero count is a clickable shortcut that applies the matching
// status filter (setFaqStatusFilter below); a zero count stays plain text,
// and "awaiting review" is omitted entirely rather than shown as "0 awaiting
// review". A real <button> gets keyboard focus and a button role for free.
function renderFaqAdminCount() {
  const countEl = document.getElementById("faq-admin-count");
  if (!countEl) return;
  const publishedCount = faqArticles.filter((a) => a.status === "published").length;
  const draftCount = faqArticles.filter((a) => a.status === "draft").length;
  const needsReviewCount = faqArticles.filter((a) => a.pendingRevision || a.needsReview).length;

  const countPartHTML = (n, label, filter) => n > 0
    ? `<button type="button" class="faq-admin-count-link" data-filter="${filter}">${n} ${label}</button>`
    : `<span>${n} ${label}</span>`;

  const parts = [countPartHTML(publishedCount, "published", "published"), countPartHTML(draftCount, "draft", "draft")];
  if (needsReviewCount > 0) parts.push(countPartHTML(needsReviewCount, "awaiting review", "needs-review"));
  countEl.innerHTML = parts.join(", ");
}

// Changes the active status filter while already on the FAQ Management
// page (the header count links, the filter <select>) — as opposed to
// openFaqArticlesPage, which also handles opening the page itself.
function setFaqStatusFilter(filter) {
  faqStatusFilter = FAQ_STATUS_FILTERS.includes(filter) ? filter : "all";
  const filterSelect = document.getElementById("fa-status-filter");
  if (filterSelect) filterSelect.value = faqStatusFilter;
  setRouteHash(faqStatusFilter === "all" ? "#faq-management" : `#faq-management?filter=${faqStatusFilter}`);
  renderFaqArticleList();
}

// One row shape for the articles pane. `orderable` is false while a
// search is showing results from across every folder — dragging there
// would be re-ordering something that isn't a real sequence.
// Clicking the title itself opens the editor page (see
// wireFaqArticleRowInteractions below) — there's no separate "Edit" button
// in the primary row. Everything else that used to sit as its own button in
// the row now lives in one "⋮" options menu, same show/hide-one-at-a-time
// pattern as the per-project options menu (toggleOptionMenu/
// closeAllOptionMenus, extended below to also close an open
// .faq-article-options-menu).
// ── WordPress publish status (read-only) ─────────────────────────────────
// The WordPress "PH Support Centre" snippet publishes the console's export on
// its own; this only reads its public status endpoint and shows, per article,
// Live / Waiting / Failed / Not published, plus the live page link. Content
// stays mastered here; nothing is written to WordPress. If the endpoint can't
// be reached, every badge says "Status unavailable" and the page still works.
let wpPublished = null;          // parsed endpoint, or null when unreachable / not loaded
let wpPublishedState = "idle";   // idle | loading | ok | error
const wpHashCache = new Map();   // article id -> { body, hash }
let wpRefreshTimer = null;

function wpTargetOrder() {
  const live = releases.filter((r) => r.status === "live").sort((a, b) => (Number(b.order) || 0) - (Number(a.order) || 0));
  return live.length ? Number(live[0].order) || 0 : null;
}
function wpArticleInRange(a) {
  const target = wpTargetOrder();
  return target === null ? true : articleAppliesToRelease(a, releasesByIdMap(), target);
}
function wpStatusOf(a) {
  if (wpPublishedState === "error" || (wpPublishedState !== "ok" && !wpPublished)) return wpPublishedState === "error" ? "unavailable" : null;
  const cached = wpHashCache.get(a.id);
  const body = a.bodyMd || "";
  return articleStatus({ article: a, inRange: wpArticleInRange(a), hash: cached && cached.body === body ? cached.hash : null, published: wpPublished });
}
function wpBadgeHTML(a) {
  // A hidden article is never on the website, so "Waiting for website" would never clear.
  if (faqArticleHiddenFromWebsite(a)) return "";
  const st = wpStatusOf(a);
  return st ? wpStatusBadgeHTML(st, escapeHTML) : "";
}
async function refreshWpHashes() {
  let changed = false;
  for (const a of faqArticles) {
    if (a.status !== "published") continue;
    const body = a.bodyMd || "";
    const c = wpHashCache.get(a.id);
    if (c && c.body === body) continue;
    try { wpHashCache.set(a.id, { body, hash: await contentHashOf(body) }); changed = true; } catch { /* no SubtleCrypto: badges stay Waiting */ }
  }
  return changed;
}
function renderWpSyncLine() {
  const el = document.getElementById("faq-wp-sync");
  if (!el) return;
  el.textContent = wpPublishedState === "loading" && !wpPublished ? "Last WordPress sync: checking…" : wpPublishedState === "error" ? "Last WordPress sync: status unavailable" : lastSyncLabel(wpPublished);
}
function rerenderWpStatus() {
  renderWpSyncLine();
  if (typeof faqArticlesPage !== "undefined" && faqArticlesPage && !faqArticlesPage.hidden) renderFaqArticleList();
  if (editingFaqArticleId) renderFaqLiveHint(faqArticles.find((x) => x.id === editingFaqArticleId));
}
async function loadWpPublished() {
  if (wpPublishedState === "loading") return;
  wpPublishedState = "loading";
  renderWpSyncLine();
  try {
    wpPublished = await fetchPublished();
    wpPublishedState = "ok";
  } catch {
    wpPublished = null;
    wpPublishedState = "error";
  }
  await refreshWpHashes();
  rerenderWpStatus();
}
function startWpRefresh() {
  loadWpPublished();
  clearInterval(wpRefreshTimer);
  wpRefreshTimer = setInterval(() => { if (faqArticlesPage && !faqArticlesPage.hidden) loadWpPublished(); else stopWpRefresh(); }, 5 * 60 * 1000);
}
function stopWpRefresh() { clearInterval(wpRefreshTimer); wpRefreshTimer = null; }

// The editor's "Live at" line, with the same status badge.
function renderFaqLiveHint(article) {
  const liveHint = document.getElementById("fa-live-link-hint");
  if (!liveHint) return;
  if (!article || article.status !== "published") { liveHint.hidden = true; return; }
  const url = liveUrlFor(article.id, wpPublished);
  liveHint.hidden = false;
  liveHint.innerHTML = `${wpBadgeHTML(article)} Live at <a href="${escapeHTML(url)}" target="_blank" rel="noopener">${escapeHTML(url)}</a>`;
}

function faqArticleRowHTML(a, orderable) {
  const liveUrl = escapeHTML(liveUrlFor(a.id, wpPublished));
  const drag = orderable ? ` draggable="true" data-order-id="${escapeHTML(a.id)}"` : "";
  return `
      <div class="faq-article-row" data-id="${escapeHTML(a.id)}"${drag}>
        <div class="faq-article-row-main">
          <span class="badge badge-status-${a.status}">${a.status === "published" ? "Published" : "Draft"}</span>
          ${wpBadgeHTML(a)}
          ${faqRevisionBadgeHTML(a)}
          ${faqArticleHiddenFromWebsite(a) ? '<span class="badge badge-faq-hidden" title="Not on the website. The Support Inbox still answers from it.">Hidden from website</span>' : ""}
          <h4 class="faq-article-title" role="button" tabindex="0" title="Edit article">${escapeHTML(a.title)}</h4>
          <p class="faq-article-row-meta">${escapeHTML(faqCategoryName(a.categoryId))}${a.programId && programName(a.programId) ? " &middot; " + escapeHTML(programName(a.programId)) : ""}${a.projectId ? " &middot; " + escapeHTML(projectName(a.projectId)) : ""}</p>
        </div>
        <div class="faq-article-row-actions">
          <div class="faq-article-options">
            <button type="button" class="icon-btn faq-article-options-btn" aria-haspopup="true" aria-label="More options for this article">&#8942;</button>
            <div class="faq-article-options-menu" hidden>
              <button type="button" class="options-menu-item faq-article-edit">Edit article</button>
              <button type="button" class="options-menu-item faq-article-toggle-status">${a.status === "published" ? "Unpublish article" : "Publish article"}</button>
              ${a.pendingRevision ? '<button type="button" class="options-menu-item faq-article-review-revision">Review proposed update</button>' : ""}
              ${a.previousRevision ? '<button type="button" class="options-menu-item faq-article-revert-revision">Revert last auto-update</button>' : ""}
              <button type="button" class="options-menu-item faq-article-toggle-review">${a.needsReview ? "Clear flag" : "Flag"}</button>
              ${a.status === "published" && !faqArticleHiddenFromWebsite(a) ? `<a class="options-menu-item" href="${liveUrl}" target="_blank" rel="noopener">View live &#8599;</a>` : ""}
            </div>
          </div>
          <button type="button" class="icon-btn faq-article-delete" title="Delete">&#128465;</button>
        </div>
      </div>`;
}

// ── FAQ Management "Folders" view ────────────────────────────────────────
// Drills down Product/Program -> Category -> Articles instead of showing
// one flat, filtered list — see the backlog item this implements ("click
// Personalisation Hub, see its categories, click a category, see its
// articles"). Expand/collapse state is plain in-memory (not persisted) —
// there's no expectation this survives a reload, same as the List view's
// own filters don't either.
// Row actions for the articles pane. The tree pane has its own delegated
// handler (see renderFaqTree above); this one only deals with articles.
function wireFaqArticleRowInteractions(containerId) {
  const container = document.getElementById(containerId);
  container.addEventListener("click", async (e) => {
    const row = e.target.closest(".faq-article-row");
    if (!row) return;
    const id = row.dataset.id;
    const optionsBtn = e.target.closest(".faq-article-options-btn");
    if (optionsBtn) { toggleOptionMenu(optionsBtn); return; }
    if (e.target.closest(".faq-revision-badge")) { closeAllOptionMenus(); openFaqRevisionReviewPage(id); return; }
    if (e.target.closest(".faq-article-title") || e.target.closest(".faq-article-edit")) {
      closeAllOptionMenus();
      openFaqArticleEditorPage(id);
      return;
    }
    if (e.target.closest(".faq-article-toggle-status")) { closeAllOptionMenus(); toggleFaqArticleStatus(id); return; }
    if (e.target.closest(".faq-article-toggle-review")) { closeAllOptionMenus(); toggleFaqArticleReview(id); return; }
    if (e.target.closest(".faq-article-review-revision")) { closeAllOptionMenus(); openFaqRevisionReviewPage(id); return; }
    if (e.target.closest(".faq-article-revert-revision")) { closeAllOptionMenus(); revertFaqArticleRevision(id); return; }
    if (e.target.closest(".faq-article-delete")) {
      deleteFaqArticle(id, { button: e.target.closest(".faq-article-delete") });
    }
  });
  container.addEventListener("keydown", (e) => {
    if (e.key !== "Enter" && e.key !== " ") return;
    const title = e.target.closest(".faq-article-title");
    if (!title) return;
    e.preventDefault();
    const row = title.closest(".faq-article-row");
    if (row) { closeAllOptionMenus(); openFaqArticleEditorPage(row.dataset.id); }
  });
}

document.getElementById("faq-settings-btn").addEventListener("click", () => { closeNavDrawer(); openFaqSettingsPage(); });
document.getElementById("faq-articles-btn").addEventListener("click", () => { closeNavDrawer(); openFaqArticlesPage("all"); });
document.getElementById("staff-kanban-btn").addEventListener("click", () => { closeNavDrawer(); openStaffKanbanPage(""); });

// Whiteboard: each click starts a new board with its own 20-character id and
// opens it full screen in a new tab with the share panel showing (public/whiteboard.html).
// The board page reads the board from the server, so this waits for the write
// to land, but not forever: a write still pending after WHITEBOARD_CREATE_MS
// says so instead of leaving the tap looking dead.
const WHITEBOARD_CREATE_MS = 15000;
document.getElementById("whiteboard-btn").addEventListener("click", async (e) => {
  const btn = e.currentTarget;
  if (btn.disabled) return;
  btn.disabled = true;
  // The board opens in a new tab. The tab has to be opened now, while the tap is still
  // a user gesture (popup blockers and iPad Safari refuse one opened after the write),
  // and pointed at the board once it exists. A blocked popup falls back to this tab.
  const tab = window.open("", "_blank");
  if (tab) { try { tab.opener = null; } catch {} }
  try {
    const id = newBoardId();
    let timer;
    const tooSlow = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error("whiteboard create timed out")), WHITEBOARD_CREATE_MS); });
    await Promise.race([setDoc(doc(db, "whiteboards", id), { shared: true, createdAt: serverTimestamp() }), tooSlow]).finally(() => clearTimeout(timer));
    closeNavDrawer();
    const url = boardUrl(id, location.href) + "&new=1";
    if (tab) tab.location.href = url; else location.href = url;
    btn.disabled = false;
  } catch (err) {
    console.warn("whiteboard create:", err);
    if (tab) tab.close();
    alert("Couldn't start a whiteboard. Check your connection and try again.");
    btn.disabled = false;
  }
});
// Back from a board: iPad browsers restore the console from the back-forward
// cache exactly as it was left, the button still disabled mid-tap.
window.addEventListener("pageshow", (e) => { if (e.persisted) document.getElementById("whiteboard-btn").disabled = false; });

// Command-K: one flat list of everything a person might want to jump to.
function navEntries() {
  ensureLazy("concepts");
  const out = [];
  const allow = (k) => sectionAllowed(k);
  const pname = (id) => (projects.find((p) => p.id === id) || {}).name || "";
  for (const i of (allow("agent-board") ? allItems : [])) {
    if (i.status === "archived" && !archivedLoaded) continue;
    out.push({ kind: "Ticket", label: i.title || "(untitled)", hint: pname(i.projectId), id: i.id });
  }
  for (const c of (allow("concepts") ? concepts : [])) out.push({ kind: "Concept", label: c.name || "(untitled)", hint: c.status || "", id: c.id });
  for (const p of (allow("agent-board") ? projects : [])) out.push({ kind: "Project", label: p.name || "(untitled)", hint: "", id: p.id });
  for (const r of (allow("releases") ? releases : [])) out.push({ kind: "Release", label: r.version ? `${r.name} (${r.version})` : (r.name || "(untitled)"), hint: "", id: r.id });
  return out;
}
function openNavEntry(e) {
  if (e.kind === "Concept") { openConceptDetailPage(e.id); return; }
  if (e.kind === "Release") { openReleasesPage(); return; }
  returnToBoard();
  if (e.kind === "Ticket") { openEditItemModal(e.id); return; }
  const sec = document.querySelector(`.project[data-project-id="${CSS.escape(e.id)}"]`);
  if (sec) { sec.classList.remove("collapsed"); sec.scrollIntoView({ block: "start" }); }
}
navShell = initNavShell({ getEntries: navEntries, openEntry: openNavEntry, goHome: returnToBoard });

// ── URL routing for FAQ Management / Settings ────────────────────────────
// These two are the only sub-pages given a real, persistent URL: reloading
// the browser while on either one reopens the same page instead of always
// landing back on the board. The topbar logo used to also grow a text label
// next to it naming whichever of the two was open (with a page-switcher nav
// in each page's own header to jump straight to the other) — both removed
// (hXR16fmKAq0f2pJAtwiq): the logo already identifies the app, so a text
// label beside it in the sticky topbar was redundant copy, and each page's
// header is now just its own plain <h2>. Only the browser tab title
// (document.title) still names the open page.
// The article editor (#faq-article/<id> or #faq-article/new, optionally
// .../revision — see openFaqArticleEditorPage) is routed the same way, for
// the same reason (wIk1aL99zS8Oy6jAHvGI). Every OTHER sub-page (Docs,
// Archive, revision review, …) is still out of scope here and keeps its
// existing behavior: closeAllSubPages() clears the hash back to "" whenever
// one of those opens, so a refresh from there still lands on the board,
// same as before this existed.
const ROUTE_TITLES = {
  "#dashboard": "Dashboard",
  "#faq-management": "FAQ Management",
  "#settings": "Settings",
  "#settings/user-management/users": "Settings: Users",
  "#settings/user-management/roles": "Settings: Roles",
  "#promote/brand-guidelines": "Promote: Brand Guidelines",
  "#support": "Support Inbox",
  "#documentation": "Documentation",
  "#question-bank": "Answer Engine",
  "#support/stats": "Support Inbox: Stats",
  "#support/try": "Support Inbox: Try an email",
  "#settings/support": "Settings: Support inbox",
  "#promote/leads": "Promote: Leads",
  "#promote/prospects": "Promote: Prospects (TAM)",
  "#promote/conversion-funnel": "Promote: Conversion Funnel",
  "#promote/license-manager": "Promote: License Manager",
  "#settings/projects": "Settings: Projects",
  "#settings/releases": "Settings: Releases",
  "#settings/skills": "Settings: Skills & phase bindings",
  "#settings/automations": "Settings: Automations",
  "#settings/integrations": "Settings: Integrations & MCP",
  "#settings/routine": "Settings: My Claude Routine",
  "#skills": "Skills",
  "#releases": "Releases",
  "#concept-incubator": "Concept Incubator",
  "#staff-kanban": "Staff Kanban",
  "#testing-loops": "Retested tickets",
  "#flow": "Flow",
  "#staff-kanban/report": "Release report",
  "#staff-kanban/performance": "Team performance",
  "#staff-kanban/settings": "Kanban settings",
};
// Set when a #faq-article/<id> route is applied before that article has
// actually arrived over the realtime channel yet (a cold reload straight
// into the editor — faqArticles starts empty). Resolved exactly once, the
// first time faqArticles actually contains that id (see primeFromRest and
// the onSnapshot listener below) — never re-checked after that, so it can't
// later clobber real in-progress edits sitting in an already-open editor.
let pendingFaqArticleRoute = null;
// "#faq-review/<articleId>": an article's proposed change, old and new side by
// side. Linked from a release's approval ticket; held on a cold load likewise.
let pendingFaqReviewRoute = null;
function openFaqReviewRouteFromHash(hash) {
  ensureLazy("faqCategories", "faqArticles");
  const id = decodeURIComponent(hash.slice("#faq-review/".length));
  if (faqArticles.some((a) => a.id === id)) openFaqRevisionReviewPage(id); else pendingFaqReviewRoute = id;
}
function resolvePendingFaqReviewRoute() {
  const id = pendingFaqReviewRoute;
  if (!id || !faqArticles.some((a) => a.id === id)) return;
  pendingFaqReviewRoute = null;
  openFaqRevisionReviewPage(id);
}
function resolvePendingFaqArticleRoute() {
  if (!pendingFaqArticleRoute) return;
  const { id, pendingRevision } = pendingFaqArticleRoute;
  if (!faqArticles.some((a) => a.id === id)) return;
  pendingFaqArticleRoute = null;
  openFaqArticleEditorPage(id, { pendingRevision });
}
function openFaqArticleRouteFromHash(hash) {
  ensureLazy("faqCategories", "faqArticles");
  const rest = hash.slice("#faq-article/".length);
  if (rest === "new") { openFaqArticleEditorPage(null); return; }
  const pendingRevision = rest.endsWith("/revision");
  const id = decodeURIComponent(pendingRevision ? rest.slice(0, -"/revision".length) : rest);
  if (!id) return;
  if (faqArticles.some((a) => a.id === id)) openFaqArticleEditorPage(id, { pendingRevision });
  else pendingFaqArticleRoute = { id, pendingRevision };
}
// "#concept-<conceptId>" is a concept's stable, shareable docs page. A cold
// load arrives before the concepts listener has delivered anything, so the
// id is held (like pendingFaqArticleRoute) and opened once it exists.
let pendingConceptRoute = null;
function resolvePendingConceptRoute() {
  if (!pendingConceptRoute) return;
  if (!concepts.some((c) => c.id === pendingConceptRoute)) return;
  const id = pendingConceptRoute;
  pendingConceptRoute = null;
  openConceptDetailPage(id);
}
function openConceptRouteFromHash(hash) {
  const id = decodeURIComponent(hash.slice("#concept-".length));
  if (!id) return;
  ensureLazy("concepts");
  if (conceptDetailId === id) return;
  if (concepts.some((c) => c.id === id)) openConceptDetailPage(id);
  else pendingConceptRoute = id;
}
function setRouteHash(hash, { replace } = {}) {
  const current = window.location.hash;
  if (current === hash) return;
  const url = hash || (window.location.pathname + window.location.search);
  if (replace) history.replaceState(null, "", url);
  else history.pushState(null, "", url);
}

// ── Scroll memory for the FAQ Management routes ─────────────────────────
// wIk1aL99zS8Oy6jAHvGI's other half ("also the correct position on the
// page"): a plain refresh used to always drop back to the top, on the
// article list AND the editor. Keyed by hash so the list and each article
// remember their own position independently.
//
// This is a single long-lived document (a real SPA, not one fresh page load
// per route like the consumer-facing faq/ site), so `performance
// .getEntriesByType("navigation")[0].type` is constant for the entire
// session — it can only ever tell us whether THIS PAGE LOAD was a reload,
// not whether any one later in-session click was. Reading it fresh on every
// open would restore a stale saved position onto a genuinely fresh click
// (e.g. re-opening an article visited earlier this session should start at
// the top, not jump back to where it was left last time). So the one-shot
// flag below is consumed at most once per page load — the very first
// #faq-management/#faq-article route this reload/back-forward resolves —
// and never fires again for anything opened afterward in the same session.
let pendingInitialScrollRestore = (() => {
  try {
    const [entry] = performance.getEntriesByType("navigation");
    const type = entry ? entry.type : "navigate";
    return type === "reload" || type === "back_forward";
  } catch { return false; }
})();
function scrollMemoryKey() { return `bt-scroll:${window.location.hash || "#board"}`; }
function saveScrollMemory() {
  try { sessionStorage.setItem(scrollMemoryKey(), String(window.scrollY)); } catch { /* ignore */ }
}
(() => {
  // Saved once the scroll settles (pagehide covers a reload before that): sessionStorage
  // is synchronous, so a write per frame is work in the middle of the scroll.
  let settle = 0;
  window.addEventListener("scroll", () => {
    clearTimeout(settle);
    settle = setTimeout(saveScrollMemory, 150);
  }, { passive: true });
  window.addEventListener("pagehide", saveScrollMemory);
})();
function maybeRestoreInitialScroll() {
  if (!pendingInitialScrollRestore) return;
  pendingInitialScrollRestore = false;
  let y;
  try { y = Number(sessionStorage.getItem(scrollMemoryKey())); } catch { return; }
  if (!Number.isFinite(y) || y <= 0) return;
  requestAnimationFrame(() => requestAnimationFrame(() => window.scrollTo(0, y)));
}
function updateTopbarTitle() {
  // "#faq-management?filter=needs-review" is still the FAQ Management
  // route — strip the query before the ROUTE_TITLES lookup.
  const route = window.location.hash.split("?")[0];
  const label = scheduledRoute(route) ? "Scheduled" : ROUTE_TITLES[route] || (promotePartnerFromHash(route) || promoteMarketFromHash(route) ? ROUTE_TITLES["#promote/brand-guidelines"] : isFunnelSubRoute(route) ? ROUTE_TITLES["#promote/conversion-funnel"] : questionBankRoute(route) ? ROUTE_TITLES["#question-bank"] : undefined);
  document.title = label ? `${label} — PH Agent Console` : "PH Agent Console";
  if (navShell) navShell.syncActive();
}
// "#faq-management?filter=<value>" is how the status filter survives a
// reload or a shared link (see setFaqStatusFilter/openFaqArticlesPage
// above) — anything other than a recognized FAQ_STATUS_FILTERS value
// (missing param, typo, stale link) falls back to "all".
function faqFilterFromHash(hash) {
  const qIndex = hash.indexOf("?");
  if (qIndex === -1) return "all";
  const value = new URLSearchParams(hash.slice(qIndex + 1)).get("filter");
  return FAQ_STATUS_FILTERS.includes(value) ? value : "all";
}
// "#docs/<projectId>?interface=<id>": a project's Docs page with that
// interface contract open (the link on a Staff Kanban contract ticket).
function openDocsRouteFromHash(hash) {
  const [path, query] = hash.slice("#docs/".length).split("?");
  const pid = decodeURIComponent(path || "");
  if (!pid) return;
  // openDocsPage closes every sub-page first, which resets the focus and
  // clears the hash; set both again once it has run.
  if (docsProjectId !== pid || docsPage.hidden) openDocsPage(pid);
  docsFocusInterface = (new URLSearchParams(query || "")).get("interface") || "";
  docsOpenedByRoute = true;
  setRouteHash(hash, { replace: true });
  renderDocsPage();
}
function applyRouteFromHash() {
  const hash = window.location.hash;
  const scheduled = scheduledRoute(hash);
  if (scheduled) { openScheduledPanel(scheduled.projectId, scheduled.ticketId); return; }
  if (schedulePanel) schedulePanel.close({ silent: true });
  // "#dashboard?list=…" is a count's list on the Dashboard (dashboard-page.js renderList).
  if (hash === "#dashboard" || hash.startsWith("#dashboard?")) { const d = document.getElementById("dashboard-page"); if (d && d.hidden) openDashboardPage(hash); else renderDashboardIfOpen(); }
  else if (hash === "#board") { if (anySubPageOpen()) returnToBoard(); }
  else if (hash === "#faq-management" || hash.startsWith("#faq-management?")) openFaqArticlesPage(faqFilterFromHash(hash));
  // Where the question bank was (Promote › Conversion Funnel) opens where it is.
  else if (movedQuestionBankHash(hash)) { setRouteHash(movedQuestionBankHash(hash), { replace: true }); applyRouteFromHash(); }
  else if (questionBankRoute(hash)) openQuestionBankPage(questionBankRoute(hash));
  else if (legacyUserManagementHash(hash)) { setRouteHash(legacyUserManagementHash(hash), { replace: true }); applyRouteFromHash(); }
  else if (userManagementRoute(hash) && userManagementRoute(hash).roleId) { const rid = userManagementRoute(hash).roleId; if (rolePage.hidden || rolePageId !== rid) openRolePage(rid); }
  else if (settingsPageFromHash(hash)) {
    const k = settingsPageFromHash(hash);
    const um = userManagementRoute(hash);
    if (um && !pageAllowed("user-management")) return;
    // Google's sign-in returns to "#settings/support?connected=1" (or ?error=…); keep the answer before the route is tidied.
    if (k === "support" && hash.includes("?")) supportSettingsReturn = hash.split("?")[1];
    if (faqSettingsPage.hidden) openFaqSettingsPage(k, um && um.tab);
    else if (k !== settingsPage || (um && um.tab !== umTab)) showSettingsPage(k, um && um.tab);
  }
  // One lead's address, "#promote/leads?lead=<id>": the Leads page with its summary open. The address
  // becomes the page's own, so Back never opens the lead again.
  else if (leadFromHash(hash)) {
    const id = leadFromHash(hash);
    setRouteHash("#promote/leads", { replace: true });
    if (leadsPage.hidden) openPromotePage("leads");
    if (!leadsPage.hidden) ensureLeadsUi().then((ui) => ui.showLead(id)).catch(() => { /* the page says it could not load */ });
  }
  else if (promotePageFromHash(hash)) { const k = promotePageFromHash(hash); const ps = promotePartnerFromHash(hash) || ""; const ms = promoteMarketFromHash(hash) || ""; if (promotePageKey !== k || promotePartnerSlug !== ps || promoteMarketSlug !== ms || (k === "leads" ? leadsPage.hidden : k === "prospects" ? prospectsPage.hidden : k === "conversion-funnel" ? funnelPage.hidden : k === "license-manager" ? licencesPage.hidden : promotePage.hidden)) openPromotePage(k, ps, ms); }
  else if (supportRoute(hash)) openSupportPage(supportRoute(hash));
  else if (hash.startsWith("#doc-approval/")) openDocApprovalPage(decodeURIComponent(hash.slice("#doc-approval/".length)));
  else if (hash === "#documentation" || hash.startsWith("#documentation?")) { if (!documentationPage || documentationPage.hidden) openDocumentationPage(); }
  else if (hash.startsWith("#doc/")) openDocRouteFromHash(hash);
  else if (hash === "#skills") openSkillsPage();
  else if (hash === "#releases") openReleasesPage();
  else if (/^#releases\/[^/]+\/audit$/.test(hash)) openReleaseAuditPage(decodeURIComponent(hash.split("/")[1]));
  else if (hash === "#concept-incubator") openConceptIncubatorPage();
  else if (hash.startsWith("#concept-")) openConceptRouteFromHash(hash);
  else if (hash.startsWith("#faq-article/")) openFaqArticleRouteFromHash(hash);
  else if (hash.startsWith("#faq-review/")) openFaqReviewRouteFromHash(hash);
  else if (hash.startsWith("#docs/")) openDocsRouteFromHash(hash);
  else if (testingLoopsRoute(hash)) openTestingLoopsRouteFromHash(hash);
  else if (FLOW_ROUTE.test(hash)) openFlowRouteFromHash(hash);
  else if (hash === "#staff-kanban" || hash.startsWith("#staff-kanban/") || hash.startsWith("#staff-kanban?")) openStaffKanbanRouteFromHash(hash);
  else if (conceptDetailId) closeConceptDetailPage();
  else if (docsOpenedByRoute && !docsPage.hidden) closeDocsPage();
  else if (anySubPageOpen()) closeAllSubPages();
}
function anySubPageOpen() {
  const dash = document.getElementById("dashboard-page");
  return !faqArticlesPage.hidden || !faqSettingsPage.hidden || !rolePage.hidden || !promotePage.hidden || !leadsPage.hidden || !prospectsPage.hidden || !funnelPage.hidden || !licencesPage.hidden || (supportPage && !supportPage.hidden) || (questionBankPage && !questionBankPage.hidden) || (documentationPage && !documentationPage.hidden) || (docReaderPage && !docReaderPage.hidden) || !faqArticleEditorPage.hidden || !skillsPage.hidden || !releasesPage.hidden || !conceptIncubatorPage.hidden || !staffKanbanPage.hidden || (dash && !dash.hidden) || !!flowProjectId;
}
// popstate (back/forward) and hashchange (a typed-in or pasted #hash) both
// need to re-sync the visible page — pushState/replaceState above never
// fire either on their own, so there's no risk of this looping back on the
// calls this same code makes when opening a page.
window.addEventListener("popstate", applyRouteFromHash);
window.addEventListener("hashchange", applyRouteFromHash);

document.getElementById("fa-tree-search").addEventListener("input", renderFaqArticleList);
document.getElementById("fa-status-filter").addEventListener("change", (e) => setFaqStatusFilter(e.target.value));
document.getElementById("faq-admin-count").addEventListener("click", (e) => {
  const btn = e.target.closest(".faq-admin-count-link");
  if (btn) setFaqStatusFilter(btn.dataset.filter);
});

// ── FAQ article editor page ──────────────────────────────────────────────
// A dedicated full-page editor, not a modal: the primary focus (title,
// summary, body) takes the full page, and everything else about an article
// (slug, category, doc type, linked project, keywords, status, needs
// review) lives in a sidebar of independently expand/collapsible named
// groups to the right (Article properties / Search & keywords / Status &
// publishing — see setFaGroupOpen/resetFaGroups below), replacing both the original
// #fa-backdrop modal (equal visual weight for a dozen fields most edits
// never touch) and the single flat "Advanced settings" slide-out panel that
// replaced it in turn.
const faqArticleEditorPage = document.getElementById("faq-article-editor-page");
const faDeleteBtn = document.getElementById("fa-delete");
const faTitleInput = document.getElementById("fa-title-input");
const faSlugInput = document.getElementById("fa-slug-input");
const faDocTypeSelect = document.getElementById("fa-doctype-select");
const faSummaryInput = document.getElementById("fa-summary-input");
const faKeywordsInput = document.getElementById("fa-keywords-input");
const faBodyViewer = document.getElementById("fa-body-viewer");
const faNeedsReview = document.getElementById("fa-needs-review");
const faSectionPickerToggle = document.getElementById("fa-section-picker-toggle");
const faHiddenFromWebsiteToggle = document.getElementById("fa-hidden-from-website-toggle");
const faSectionPickerLabelInput = document.getElementById("fa-section-picker-label-input");
// SEO & agent fields (rri7DngI2ccd7q4uYdk6): the single source for the
// WordPress Support Centre's SEO and agent output. Empty means "default to
// the title/summary", so empty values are never written.
const faSeoTitleInput = document.getElementById("fa-seo-title-input");
const faMetaDescriptionInput = document.getElementById("fa-meta-description-input");
const faDirectAnswerInput = document.getElementById("fa-direct-answer-input");
const faQuestionVariantsInput = document.getElementById("fa-question-variants-input");
const faArticleTypeSelect = document.getElementById("fa-article-type-select");
const FA_ARTICLE_TYPES = ["guide", "faq", "reference"];
const FA_QUESTION_VARIANTS_MAX = 20;
function faQuestionVariantsFromText(text) {
  return String(text || "").split(/\r?\n/).map((l) => l.trim()).filter(Boolean).slice(0, FA_QUESTION_VARIANTS_MAX);
}
// The five fields as they are saved: only the ones with a value.
function faSeoFieldsFromEditor() {
  const out = {};
  const t = faSeoTitleInput.value.trim().slice(0, 60); if (t) out.seoTitle = t;
  const m = faMetaDescriptionInput.value.trim().slice(0, 155); if (m) out.metaDescription = m;
  const d = faDirectAnswerInput.value.trim().slice(0, 300); if (d) out.directAnswer = d;
  const q = faQuestionVariantsFromText(faQuestionVariantsInput.value); if (q.length) out.questionVariants = q;
  if (FA_ARTICLE_TYPES.includes(faArticleTypeSelect.value)) out.articleType = faArticleTypeSelect.value;
  return out;
}
// Same five fields, but a field the editor emptied is written as null so a
// merge-save really clears it (an absent key would keep the old value).
function faSeoFieldsOrCleared() {
  const set = faSeoFieldsFromEditor();
  const out = {};
  ["seoTitle", "metaDescription", "directAnswer", "questionVariants", "articleType"].forEach((k) => { out[k] = set[k] === undefined ? null : set[k]; });
  return out;
}
function updateFaSeoIndicators() {
  const over = (el, id, n, max) => {
    const c = document.getElementById(id);
    c.textContent = `${n} / ${max}`;
    c.classList.toggle("fa-count-limit", n >= max);
    c.style.color = n >= max ? "#b3261e" : "";
  };
  over(faSeoTitleInput, "fa-seo-title-count", faSeoTitleInput.value.length, 60);
  over(faMetaDescriptionInput, "fa-meta-description-count", faMetaDescriptionInput.value.length, 155);
  over(faDirectAnswerInput, "fa-direct-answer-count", faDirectAnswerInput.value.length, 300);
  const lines = faQuestionVariantsInput.value.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).length;
  over(faQuestionVariantsInput, "fa-question-variants-count", lines, FA_QUESTION_VARIANTS_MAX);
  const done = Object.keys(faSeoFieldsFromEditor()).length;
  document.getElementById("fa-seo-completeness").textContent = `SEO fields: ${done} of 5 complete`;
}
function loadFaSeoFields(src) {
  faSeoTitleInput.value = (src && src.seoTitle) || "";
  faMetaDescriptionInput.value = (src && src.metaDescription) || "";
  faDirectAnswerInput.value = (src && src.directAnswer) || "";
  faQuestionVariantsInput.value = ((src && src.questionVariants) || []).join("\n");
  faArticleTypeSelect.value = src && FA_ARTICLE_TYPES.includes(src.articleType) ? src.articleType : "";
  updateFaSeoIndicators();
}
// Status of the article as last loaded/saved. Save draft (below) never
// promotes this to "published" on its own — only Publish does; saving an
// already-published article keeps it published rather than silently
// unpublishing it. faLoadedHasPublishedAt tracks whether publishedAt is
// already set, so Publish only stamps it the first time an article goes live.
let faLoadedStatus = "draft";
let faLoadedHasPublishedAt = false;

// ── Rich formatting the docs standard requires ───────────────────────
// docs/CONTRIBUTING-docs.md §5.4 mandates three things Quill 1.3.7's stock
// toolbar has no answer for: tables ("for comparing three or more things
// across two or more attributes"), code font for literal input/filenames/
// values, and the three callout levels (Note / Important / Warning). Until
// these existed, an article needing any of them either lost the formatting
// on save or was written as flat prose, which is exactly what the standard
// exists to prevent. Registered as real Quill blots (not raw HTML pasted
// into the body) so the content survives a later edit: an unregistered
// <table> or <div class="callout"> in the body is silently normalised away
// the first time Quill re-parses the DOM.
const FAQ_CALLOUT_LEVELS = ["note", "important", "warning"];

// A table's stored value is a plain array of rows (first row = header) so
// it round-trips through a Delta as JSON; the DOM shape it renders to is
// the same <div class="faq-table"><table>…</table></div> the public site's
// CSS styles, and the same shape DOMPurify passes through untouched.
//
// Each cell is an HTML fragment, not plain text. Cells routinely carry a
// link, <strong> or <code> (the Troubleshooting index is a table whose
// whole point is the link in every row), and FaqTableBlot.value() below is
// what a saved table goes through on every editor load now that loading
// goes via clipboard.convert() + setContents() (faqSetEditorHtml) — a
// textContent-only value() silently stripped all of that on open, which
// then saved back stripped. Fragments come from either the sanitised
// article body (DOMPurify, renderFaqBodyMd) or the cell's own
// contenteditable DOM; the one plain-text entry point, the Insert table
// dialog, escapes in faqTableRowsFromText.
function faqTableRowsToHtml(rows) {
  const cell = (s) => String(s == null ? "" : s);
  const [head, ...body] = rows.length ? rows : [[""]];
  const headHtml = "<thead><tr>" + head.map((c) => "<th>" + cell(c) + "</th>").join("") + "</tr></thead>";
  const bodyHtml = body.length
    ? "<tbody>" + body.map((r) => "<tr>" + r.map((c) => "<td>" + cell(c) + "</td>").join("") + "</tr>").join("") + "</tbody>"
    : "";
  return "<table>" + headHtml + bodyHtml + "</table>";
}

function faqTableRowsFromNode(node) {
  return [...node.querySelectorAll("tr")].map((tr) =>
    [...tr.children].map((cell) => cell.innerHTML.trim())
  );
}

// Authoring format for the table dialog: one row per line, cells separated
// by "|", first line the header row. Chosen over an inline grid editor
// because it is editable, pasteable and diff-able as plain text, and it is
// the same shape a writer already uses in the markdown tables of
// docs/CONTRIBUTING-docs.md itself. Cells are escaped here — this is the
// only place plain text enters the (HTML-fragment) row model.
function faqTableRowsFromText(text) {
  return String(text || "")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !/^\|?\s*:?-{2,}/.test(line.replace(/\|/g, "")))
    .map((line) => line.replace(/^\||\|$/g, "").split("|").map((cell) => escapeHTML(cell.trim())));
}

function faqTableRowsToText(rows) {
  return rows.map((r) => r.join(" | ")).join("\n");
}

// A small toolbar baked into every table's own markup (g2Xjt3XHXy27Psbd0dF0)
// replaces the old "click the table, retype every row in a dialog" edit
// path — see faqTableAddRow/faqTableRemoveRow/faqTableAddColumn/
// faqTableRemoveColumn and their delegated click handler below FaqTableBlot.
// It's marked contenteditable="false" (and stripped, along with every
// cell's contenteditable, before anything is saved — see
// faqBodySourceForSave) so it's editing-only chrome, never something a
// visitor sees. Module-level (not nested in registerFaqEditorFormats) so
// faqUpgradeTableEmbeds below can reuse it for tables that reach the editor
// without ever going through FaqTableBlot.create — content saved before
// this toolbar existed, or reloaded from the legacy-markdown upgrade path.
function faqTableToolbarHtml() {
  const b = (action, label, extra) => '<button type="button" class="faq-table-btn' + (extra || "") + '" data-action="' + action + '">' + label + '</button>';
  return '<div class="faq-table-toolbar" contenteditable="false">'
    + '<span class="faq-table-group">' + b("row-above", "+ Row above") + b("row-below", "+ Row below") + b("remove-row", "&minus; Delete row") + '</span>'
    + '<span class="faq-table-group">' + b("col-left", "+ Column left") + b("col-right", "+ Column right") + b("remove-col", "&minus; Delete column") + '</span>'
    + b("delete-table", "Delete table", " faq-table-btn-danger")
    + '</div>';
}
// Adds that toolbar and contenteditable cells to any table already present
// in a freshly-loaded editor body (openFaqArticleEditorPage below) that
// doesn't already have them — a table blot only gets both from
// FaqTableBlot.create() when it's inserted fresh in THIS session; Quill
// adopts pre-existing DOM (including whatever was saved before this
// feature existed) without ever calling create() on it.
function faqUpgradeTableEmbeds(root) {
  root.querySelectorAll(".faq-table").forEach((wrap) => {
    wrap.setAttribute("contenteditable", "false");
    if (!wrap.querySelector(":scope > .faq-table-toolbar")) wrap.insertAdjacentHTML("afterbegin", faqTableToolbarHtml());
    wrap.querySelectorAll("th, td").forEach((cell) => cell.setAttribute("contenteditable", "true"));
  });
}

// ── Loading a saved article into the editor ──────────────────────────
// Quill 1.3.7 only ever edits DOM it built itself. Two ways of handing it
// somebody else's HTML have now each lost content in production:
//
//  1. `faQuill.root.innerHTML = html` (until wD9a8rN54MAFdVT5FEra). Quill
//     adopts the DOM through its mutation observer, and anything it can't
//     model it drops from the model while leaving it on screen — an
//     <ol> holding whitespace text nodes between its <li>s, or an <li>
//     holding a <p>. The article LOOKS intact right up to the first
//     keystroke, when Quill rebuilds the DOM from the model and the whole
//     list vanishes; Save then writes the collapsed version back. That is
//     exactly how "Step 3 — Set up DNS after installation" and six other
//     articles lost their Steps lists on 2026-09-17.
//  2. `clipboard.convert(html)` + `setContents()` (1.5.53's fix). The
//     model is right from the start, but convert() is a PASTE parser: its
//     matchSpacing heuristic inserts a blank line wherever the hidden
//     clipboard container's layout shows a gap (so after most <p>s before
//     an <h2>, and after every callout), <li><p>…</p></li> splits into
//     extra list items, and the table blot's value() round-trip reduced
//     every cell to plain text — links and bold gone from every table.
//
// So the editor now (a) rewrites the HTML into the shape Quill can
// represent BEFORE Quill sees it (faqHtmlForQuill), (b) loads it through
// convert()/setContents() so model and DOM agree from the first moment,
// with the layout-dependent spacing matcher removed (see the
// faQuill.clipboard.matchers line after the Quill constructor), and (c)
// checks that the words that came out are the words that went in, and
// says so in the editor if not, instead of trusting either path silently.
// Verified against every live article and the committed faq/data snapshot
// with a real quill@1.3.7 in Playwright: text identical, block structure
// preserved (lists, tables, callouts, code, headings), stable across
// further typing.

const FAQ_BLOCK_TAGS = new Set(["P", "H1", "H2", "H3", "H4", "H5", "H6", "UL", "OL", "LI", "DIV", "TABLE", "THEAD", "TBODY", "TFOOT", "TR", "TH", "TD", "BLOCKQUOTE", "PRE", "HR", "IFRAME", "FIGURE"]);
// Elements whose children are all blocks/rows — a stray text node here is
// never content, only the newline bodyMd is saved with for readability.
const FAQ_CONTAINER_TAGS = new Set(["UL", "OL", "TABLE", "THEAD", "TBODY", "TFOOT", "TR"]);

function faqHtmlForQuill(html) {
  const tpl = document.createElement("template");
  tpl.innerHTML = String(html || "");
  const root = tpl.content;
  const isBlock = (n) => !!n && n.nodeType === 1 && FAQ_BLOCK_TAGS.has(n.tagName);

  // Whitespace-only text between blocks (and anywhere inside a list/table
  // container) is layout noise from the saved HTML — Quill reads it as a
  // real line, or (innerHTML path) as a child a list can't hold.
  const stripWhitespace = (parent) => {
    [...parent.childNodes].forEach((node) => {
      if (node.nodeType === 3) {
        if (node.nodeValue.trim()) return;
        const inContainer = parent === root || FAQ_CONTAINER_TAGS.has(parent.tagName) || (parent.classList && parent.classList.contains("faq-table"));
        const prev = node.previousSibling, next = node.nextSibling;
        if (inContainer || ((!prev || isBlock(prev)) && (!next || isBlock(next)))) node.remove();
        return;
      }
      if (node.nodeType !== 1) { node.remove(); return; }
      stripWhitespace(node);
    });
  };
  stripWhitespace(root);

  // Quill 1.x has no block-inside-list-item: a list item is exactly one
  // line. <li><p>a</p><p>b</p></li> becomes one item "a b" (the text
  // survives, the paragraph break inside the step doesn't), and a nested
  // <ul>/<ol> is lifted out to sit AFTER its item as the outer list's own
  // type, which clipboard.convert() reads as indented items of the same
  // list (ql-indent-1) — the one nested form Quill can represent and
  // number correctly. Doing this before Quill sees the HTML is what keeps
  // it deterministic; left to the paste parser, the item's own text
  // merged into the first nested item.
  root.querySelectorAll("li").forEach((li) => {
    const list = li.parentNode;
    const outerTag = list && list.nodeType === 1 && (list.tagName === "OL" || list.tagName === "UL") ? list.tagName : "UL";
    let after = li;
    [...li.childNodes].forEach((child) => {
      if (child.nodeType !== 1) return;
      if (child.tagName === "UL" || child.tagName === "OL") {
        const lifted = document.createElement(outerTag.toLowerCase());
        while (child.firstChild) lifted.appendChild(child.firstChild);
        child.remove();
        li.parentNode.insertBefore(lifted, after.nextSibling);
        after = lifted;
      } else if (FAQ_BLOCK_TAGS.has(child.tagName) && child.tagName !== "IFRAME") {
        if (child.previousSibling && !/\s$/.test(child.previousSibling.textContent || "")) li.insertBefore(document.createTextNode(" "), child);
        while (child.firstChild) li.insertBefore(child.firstChild, child);
        child.remove();
      }
    });
  });

  const div = document.createElement("div");
  div.appendChild(root);
  return div.innerHTML;
}

// The article's characters with all whitespace removed — what
// faqSetEditorHtml compares before and after handing content to Quill.
// Whitespace is deliberately ignored: convert() trims the ends of text
// nodes and collapses runs, which is never a loss worth warning about;
// a missing word or list is.
function faqPlainText(html) {
  const tpl = document.createElement("template");
  tpl.innerHTML = String(html || "");
  return (tpl.content.textContent || "").replace(/\s+/g, "");
}

function faqSetEditorHtml(html) {
  const prepared = faqHtmlForQuill(html);
  faQuill.setContents(faQuill.clipboard.convert(prepared), "silent");
  faqUpgradeTableEmbeds(faQuill.root);

  const expected = faqPlainText(prepared);
  const actual = faqPlainText(faqBodySourceForSave());
  const notice = document.getElementById("fa-load-notice");
  notice.hidden = expected === actual;
  if (!notice.hidden) {
    console.warn("backlog-tracker: FAQ editor could not load this article's body faithfully", { expected, actual });
  }
}

function registerFaqEditorFormats() {
  const Block = Quill.import("blots/block");
  const BlockEmbed = Quill.import("blots/block/embed");

  class FaqCalloutBlot extends Block {
    static create(value) {
      const level = FAQ_CALLOUT_LEVELS.includes(value) ? value : "note";
      const node = super.create();
      node.setAttribute("class", "callout callout-" + level);
      return node;
    }
    // Read back off the class rather than a data-* attribute: DOMPurify
    // keeps class by default but strips unknown data attributes, so an
    // article that has been through the sanitiser on its way to the
    // public site and back into this editor still knows its own level.
    static formats(node) {
      const match = /callout-(note|important|warning)/.exec(node.getAttribute("class") || "");
      return match ? match[1] : "note";
    }
  }
  FaqCalloutBlot.blotName = "callout";
  FaqCalloutBlot.tagName = "DIV";
  FaqCalloutBlot.className = "callout";

  class FaqTableBlot extends BlockEmbed {
    static create(value) {
      const node = super.create();
      node.setAttribute("class", "faq-table");
      // The wrapper stays atomic to Quill (contenteditable="false" — Quill
      // has no table model of its own in 1.x, so letting Quill's own text
      // ops run loose inside it would corrupt the structure), but every
      // cell overrides that back to true: a click drops a real caret
      // straight into the cell and types normally, live on the page,
      // instead of opening a separate dialog to retype the whole table.
      node.setAttribute("contenteditable", "false");
      node.innerHTML = faqTableToolbarHtml() + faqTableRowsToHtml(Array.isArray(value) ? value : faqTableRowsFromText(value));
      node.querySelectorAll("th, td").forEach((cell) => cell.setAttribute("contenteditable", "true"));
      return node;
    }
    static value(node) {
      return faqTableRowsFromNode(node);
    }
  }
  FaqTableBlot.blotName = "faqtable";
  FaqTableBlot.tagName = "DIV";
  FaqTableBlot.className = "faq-table";

  Quill.register(FaqCalloutBlot, true);
  Quill.register(FaqTableBlot, true);

  const icons = Quill.import("ui/icons");
  icons.faqtable = '<svg viewBox="0 0 18 18"><rect class="ql-stroke" height="12" width="14" x="2" y="3"></rect><line class="ql-stroke" x1="2" x2="16" y1="7" y2="7"></line><line class="ql-stroke" x1="7" x2="7" y1="7" y2="15"></line></svg>';
}

// Insert a brand-new table at the cursor — seeded via one short dialog
// (still the quickest way to give a table its first few rows/columns at
// once), after which every edit happens live in the table itself via its
// own toolbar and directly-editable cells (see registerFaqEditorFormats'
// FaqTableBlot above). There is no "edit an existing table" branch here any
// more — g2Xjt3XHXy27Psbd0dF0 was specifically that a pop-up was the ONLY
// way to change a table already on the page.
async function openFaqTableDialog() {
  const range = faQuill.getSelection(true);
  if (!range) return;
  const text = await showPromptDialog(
    "Table rows — one row per line, cells separated by \"|\". The first line is the header row.",
    "Parameter | Value | Notes\nExample | value | what it does",
    { title: "Insert table", multiline: true, rows: 8 }
  );
  if (text === null) return;
  const rows = faqTableRowsFromText(text);
  if (!rows.length) return;
  faQuill.insertEmbed(range.index, "faqtable", rows, "user");
  faQuill.setSelection(range.index + 1, 0);
  updateFaDirtyState();
}

// Row/column structure edits mutate the live DOM directly rather than going
// through Quill's Delta APIs — safe here because FaqTableBlot.value() (and
// faqBodySourceForSave, and the plain bodyMd save) all read a table's
// current state straight off its DOM, not off anything Quill is tracking
// internally for this atomic embed.
// The "selected" row/column is the one holding the cell last clicked or typed
// in (faqTableActiveCell, kept by the editor's focusin listener). With none
// selected yet, insert falls back to the end of the table and delete to the
// last row/column, as the buttons always did.
let faqTableActiveCell = null;
function faqTableCellOf(table) {
  return faqTableActiveCell && table.contains(faqTableActiveCell) ? faqTableActiveCell : null;
}
function faqTableNewCell(tag) {
  const cell = document.createElement(tag);
  cell.setAttribute("contenteditable", "true");
  return cell;
}
// where: "above" | "below"
function faqTableAddRow(table, where) {
  const cell = faqTableCellOf(table);
  const cols = table.rows[0] ? table.rows[0].cells.length : 1;
  const tr = document.createElement("tr");
  for (let i = 0; i < cols; i++) tr.appendChild(faqTableNewCell("td"));
  const ref = cell ? cell.parentNode : null;
  if (ref && ref.parentNode.tagName === "THEAD") {
    // The header row stays the header: a new row next to it joins the body's top.
    let tbody = table.tBodies[0];
    if (!tbody) { tbody = document.createElement("tbody"); table.appendChild(tbody); }
    tbody.insertBefore(tr, tbody.firstChild);
  } else if (ref) {
    ref.parentNode.insertBefore(tr, where === "above" ? ref : ref.nextSibling);
  } else {
    let tbody = table.tBodies[0];
    if (!tbody) { tbody = document.createElement("tbody"); table.appendChild(tbody); }
    tbody.appendChild(tr);
  }
  tr.cells[cell ? Math.min(cell.cellIndex, cols - 1) : 0].focus();
}
function faqTableRemoveRow(table) {
  const cell = faqTableCellOf(table);
  const row = cell ? cell.parentNode : (table.tBodies[0] && table.tBodies[0].rows[table.tBodies[0].rows.length - 1]);
  if (!row || row.parentNode.tagName === "THEAD") return; // the header row is kept
  const next = row.nextElementSibling || row.previousElementSibling;
  const idx = cell ? cell.cellIndex : 0;
  row.parentNode.removeChild(row);
  faqTableActiveCell = null;
  if (next && next.cells[idx]) next.cells[idx].focus();
}
// where: "left" | "right"
function faqTableAddColumn(table, where) {
  const cell = faqTableCellOf(table);
  const at = cell ? cell.cellIndex + (where === "left" ? 0 : 1) : (table.rows[0] ? table.rows[0].cells.length : 0);
  [...table.rows].forEach((row) => {
    const c = faqTableNewCell(row.parentNode.tagName === "THEAD" ? "th" : "td");
    row.insertBefore(c, row.cells[at] || null);
  });
  const row = cell ? cell.parentNode : table.rows[0];
  if (row && row.cells[at]) row.cells[at].focus();
}
function faqTableRemoveColumn(table) {
  const cols = table.rows[0] ? table.rows[0].cells.length : 0;
  if (cols <= 1) return;
  const cell = faqTableCellOf(table);
  const at = cell ? cell.cellIndex : cols - 1;
  const row = cell ? cell.parentNode : table.rows[0];
  [...table.rows].forEach((r) => { if (r.cells[at]) r.deleteCell(at); });
  faqTableActiveCell = null;
  const target = row.cells[Math.min(at, row.cells.length - 1)];
  if (target) target.focus();
}
function faqTableMarkActive(table) {
  table.querySelectorAll(".faq-cell-active, .faq-row-active").forEach((el) => el.classList.remove("faq-cell-active", "faq-row-active"));
  const cell = faqTableCellOf(table);
  if (!cell) return;
  cell.classList.add("faq-cell-active");
  cell.parentNode.classList.add("faq-row-active");
}

// Rich-text body editor (Quill, loaded from the CDN the first time the editor opens
// — js/quill-loader.js, ensureFaQuill() below).
// One instance bound to #fa-body-editor for the life of the page, same as
// every other modal's inputs; openFaqArticleEditorPage() below resets its
// content on each open rather than recreating it. Toolbar covers headings
// (H1-H4 — docs/CONTRIBUTING-docs.md §3 stops at H4), bold/italic/
// underline/strike, alignment, ordered/bullet lists, blockquote, inline
// code and code blocks, the three callout levels, link, image (a URL
// prompt rather than letting Quill embed a base64 data URI, to stay well
// under Firestore's 1MiB document limit), video, tables, and a "clear
// formatting" button.
let faQuill = null;
function createFaQuill() {
registerFaqEditorFormats();
faQuill = new Quill("#fa-body-editor", {
  theme: "snow",
  modules: {
    toolbar: {
      container: [
        [{ header: [1, 2, 3, 4, false] }],
        ["bold", "italic", "underline", "strike"],
        [{ align: [] }],
        [{ list: "ordered" }, { list: "bullet" }],
        ["blockquote", "code", "code-block"],
        [{ callout: FAQ_CALLOUT_LEVELS }],
        ["link", "image", "video", "faqtable"],
        ["clean"],
      ],
      handlers: {
        faqtable() {
          openFaqTableDialog();
        },
        // Quill's default image button embeds the file as a base64 data
        // URI — fine for a couple of small images, but a real photo or
        // two pushes an article well past Firestore's 1MiB document
        // limit. A plain URL prompt keeps images external (e.g. hosted
        // wherever this repo's other assets already live) at zero storage
        // cost here.
        //
        // Also prompts for alt text — docs/CONTRIBUTING-docs.md §6/§5.6
        // makes alt text mandatory on every informative image ("describes
        // the information, not the picture"), so this is captured at the
        // point of authoring rather than left to a later audit that would
        // likely never happen. An empty answer is stored as alt="" (a
        // deliberate "decorative image" per the same rule), not skipped.
        async image() {
          const result = await showFieldDialog({
            title: "Insert image",
            fields: [
              { id: "url", label: "Image URL", type: "url" },
              { id: "alt", label: "Alt text (describes the image's content for screen readers — leave blank only if it's purely decorative)" },
            ],
            okLabel: "Insert",
          });
          if (!result || !result.url) return;
          const { url, alt } = result;
          const range = faQuill.getSelection(true);
          faQuill.insertEmbed(range.index, "image", url, "user");
          faQuill.setSelection(range.index + 1);
          const img = faQuill.root.querySelector(`img[src="${CSS.escape(url)}"]:not([alt])`);
          if (img) img.setAttribute("alt", alt || "");
        },
      },
    },
  },
});

// clipboard.convert() is also how a saved article is loaded now (see
// faqSetEditorHtml), so Quill 1.3.7's matchSpacing paste heuristic — which
// inserts a blank line wherever two blocks sit further apart in the hidden
// clipboard container's LAYOUT than 1.5× the first block's height — would
// put a blank paragraph after most paragraphs that precede a heading, and
// after every callout, on every open. It is the one matcher that reads
// offsetTop, which is how it's picked out of the minified build here; Quill
// 2 dropped it altogether. Pasting simply keeps the blank lines the pasted
// HTML actually contains.
faQuill.clipboard.matchers = faQuill.clipboard.matchers.filter(([, fn]) => !/offsetTop/.test(String(fn)));

// Table cell TEXT needs no handler at all — contenteditable on each
// <td>/<th> (set in FaqTableBlot.create above) already lets the browser
// edit it directly, and the shared faQuill.root "input" listener further
// below (see faSnapshotState/updateFaDirtyState) picks up the change. Only
// the toolbar's structural buttons (add/remove row/column, delete the
// whole table) need a click handler.
faQuill.root.addEventListener("click", (event) => {
  const btn = event.target.closest(".faq-table-btn");
  if (!btn) return;
  event.preventDefault();
  const wrap = btn.closest(".faq-table");
  const action = btn.dataset.action;
  if (action === "delete-table") {
    const blot = Quill.find(wrap);
    if (blot) faQuill.deleteText(faQuill.getIndex(blot), 1, "user");
    updateFaDirtyState();
    return;
  }
  const table = wrap.querySelector("table");
  if (!table) return;
  if (action === "row-above") faqTableAddRow(table, "above");
  else if (action === "row-below") faqTableAddRow(table, "below");
  else if (action === "remove-row") faqTableRemoveRow(table);
  else if (action === "col-left") faqTableAddColumn(table, "left");
  else if (action === "col-right") faqTableAddColumn(table, "right");
  else if (action === "remove-col") faqTableRemoveColumn(table);
  faqTableMarkActive(table);
  updateFaDirtyState();
});
// Toolbar buttons must not steal focus from the cell they act on.
faQuill.root.addEventListener("mousedown", (event) => {
  if (event.target.closest(".faq-table-btn")) event.preventDefault();
});
faQuill.root.addEventListener("focusin", (event) => {
  const cell = event.target.closest && event.target.closest(".faq-table td, .faq-table th");
  if (!cell) return;
  faqTableActiveCell = cell;
  const table = cell.closest("table");
  if (table) faqTableMarkActive(table);
});
}

// The editor is created the first time an article opens, after Quill has loaded.
let faQuillReady = null;
function ensureFaQuill() {
  if (faQuill) return Promise.resolve(faQuill);
  if (!faQuillReady) {
    faQuillReady = loadQuill().then(() => {
      createFaQuill();
      faQuill.on("text-change", updateFaDirtyState);
      faQuill.root.addEventListener("input", updateFaDirtyState);
      return faQuill;
    }).catch((err) => { faQuillReady = null; throw err; });
  }
  return faQuillReady;
}

// Strips the two purely-editing affordances a table blot's DOM carries —
// its add/remove row/column toolbar, and contenteditable="true" on every
// cell (see FaqTableBlot.create above) — before any HTML is treated as
// content to save or preview. Without this, a visitor's browser would
// render actual buttons and an editable table on the live public site.
// Reads off a clone so the live editor's own DOM (and whatever's selected
// inside it) is never touched.
function faqBodySourceForSave() {
  if (!faQuill) return "";
  const clone = faQuill.root.cloneNode(true);
  clone.querySelectorAll(".faq-table-toolbar").forEach((el) => el.remove());
  clone.querySelectorAll("[contenteditable]").forEach((el) => el.removeAttribute("contenteditable"));
  clone.querySelectorAll(".faq-cell-active, .faq-row-active").forEach((el) => {
    el.classList.remove("faq-cell-active", "faq-row-active");
    if (!el.getAttribute("class")) el.removeAttribute("class");
  });
  return clone.innerHTML;
}

// "Edit" shows the live Quill toolbar/editor; "View live" renders exactly
// what the public FAQ site would (same renderFaqBodyMd()/CSS classes),
// since Quill's own editing chrome doesn't look like the real article
// page. Replaces the old always-visible side-by-side textarea + preview.
function setFaBodyMode(mode) {
  const isView = mode === "view";
  document.getElementById("fa-body-mode-edit").classList.toggle("active", !isView);
  document.getElementById("fa-body-mode-view").classList.toggle("active", isView);
  document.getElementById("fa-body-editor-wrap").hidden = isView;
  faBodyViewer.hidden = !isView;
  if (isView) faBodyViewer.innerHTML = renderFaqBodyMd(faqBodySourceForSave());
}
document.getElementById("fa-body-mode-edit").addEventListener("click", () => setFaBodyMode("edit"));
document.getElementById("fa-body-mode-view").addEventListener("click", () => setFaBodyMode("view"));

function renderFaStatusBadge() {
  const badge = document.getElementById("fa-status-badge");
  const isPublished = faLoadedStatus === "published";
  badge.textContent = isPublished ? "Published" : "Draft";
  badge.classList.toggle("fa-status-badge-published", isPublished);
}

// Brief "Saved as draft."/"Published." confirmation next to the title, now
// that Save draft/Publish keep you in the editor instead of navigating back
// to the article list (see submitFaqArticleFromEditor) — without it, a
// click on either button gave no feedback at all that anything happened.
let faSaveStatusTimer = null;
function showFaSaveConfirmation(text) {
  const el = document.getElementById("fa-save-status");
  el.textContent = text;
  el.classList.add("visible");
  clearTimeout(faSaveStatusTimer);
  faSaveStatusTimer = setTimeout(() => el.classList.remove("visible"), 4000);
}

// Each sidebar group (Article properties / Search & keywords / Status &
// publishing) expands and collapses independently of the others — replaces
// the old single slide-out "Advanced settings" panel, which put every
// secondary field behind one all-or-nothing open/closed toggle. Group state
// resets to sensible defaults every time the editor opens (see
// resetFaGroups, called from openFaqArticleEditorPage below), regardless of
// what was left open/closed on a previous article.
const FA_GROUP_TOGGLE_IDS = ["fa-group-properties-toggle", "fa-group-discovery-toggle", "fa-group-seo-toggle", "fa-group-reader-toggle", "fa-group-status-toggle"];
function setFaGroupOpen(headerId, open) {
  const header = document.getElementById(headerId);
  const body = document.getElementById(header.getAttribute("aria-controls"));
  header.setAttribute("aria-expanded", open ? "true" : "false");
  body.hidden = !open;
}
function resetFaGroups() {
  // Article properties starts open (category is required for a new
  // article); the rest start collapsed.
  setFaGroupOpen("fa-group-properties-toggle", true);
  setFaGroupOpen("fa-group-discovery-toggle", false);
  setFaGroupOpen("fa-group-seo-toggle", false);
  setFaGroupOpen("fa-group-reader-toggle", false);
  setFaGroupOpen("fa-group-status-toggle", false);
}
FA_GROUP_TOGGLE_IDS.forEach((id) => {
  document.getElementById(id).addEventListener("click", () => {
    setFaGroupOpen(id, document.getElementById(id).getAttribute("aria-expanded") !== "true");
  });
});

// Save draft / Publish only make sense once something has actually changed
// from what was loaded (e6vsSRDsjEdug0oRsCTK) — leaving them clickable from
// the moment the page opens made a "look at an article, click Save" habit
// silently re-save byte-identical content, with nothing on the page telling
// you which of the three buttons was actually safe to click. Cancel is
// deliberately NOT part of this: it must always stay active, so it moved
// off .btn-ghost onto its own .btn-outline style (see styles.css) rather
// than share a look that sometimes means "disabled" with buttons that
// sometimes are (the exact confusion .btn-ghost's own comment above already
// documents for a different pair of buttons).
function faSnapshotState() {
  return JSON.stringify({
    title: faTitleInput.value,
    slug: faSlugInput.value,
    summary: faSummaryInput.value,
    keywords: faKeywordsInput.value,
    docType: faDocTypeSelect.value,
    needsReview: faNeedsReview.checked,
    sectionPicker: faSectionPickerToggle.checked,
    sectionPickerLabel: faSectionPickerLabelInput.value,
    hiddenFromWebsite: faHiddenFromWebsiteToggle.checked,
    seo: [faSeoTitleInput.value, faMetaDescriptionInput.value, faDirectAnswerInput.value, faQuestionVariantsInput.value, faArticleTypeSelect.value],
    categoryId: faCategorySelect.value,
    projectId: faProjectSelect.value,
    programId: faProgramSelect.value,
    introducedInReleaseId: faIntroducedReleaseSelect.value,
    removedInReleaseId: faRemovedReleaseSelect.value,
    body: faqBodySourceForSave(),
  });
}
let faLoadedSnapshot = "";
function updateFaDirtyState() {
  const dirty = faSnapshotState() !== faLoadedSnapshot;
  document.getElementById("fa-save-draft").disabled = !dirty;
  document.getElementById("fa-publish").disabled = !dirty;
}

// With { pendingRevision: true } the editor loads the article's PROPOSED
// text (faqArticles.pendingRevision — see "Proposed article revisions"
// above) instead of the live text, and saving writes back to the proposal,
// never to the live fields; the live article is untouched until the
// proposal is approved and its tickets merge. faEditingPendingRevision is
// the flag submitFaqArticleFromEditor keys off.
let faEditingPendingRevision = false;
function openFaqArticleEditorPage(articleId, opts = {}) {
  if (faQuill) { openFaqArticleEditorPageNow(articleId, opts); return; }
  // First open: the page shows at once, the editor follows when Quill has loaded.
  ensureFaQuill().then(() => openFaqArticleEditorPageNow(articleId, opts)).catch((err) => {
    console.error("backlog-tracker: the FAQ editor didn't load", err);
    showNiToast("The article editor couldn't load. Check your connection and try again.");
  });
}
function openFaqArticleEditorPageNow(articleId, { pendingRevision = false, library = "faq", mode = "edit", categoryId = null } = {}) {
  if (!pageAllowed(library === "docs" ? "documentation" : "faq")) return;
  closeAllSubPages();
  faLibrary = library === "docs" ? "docs" : "faq";
  if (faLibrary === "docs") ensureLazy("docCategories", "docArticles");
  else ensureLazy("faqCategories", "faqArticles");
  // Website-only fields (SEO, Hide from website, the live link) belong to the
  // Help Centre; Documentation is internal, so they are hidden for a document.
  faqArticleEditorPage.querySelectorAll("[data-faq-only]").forEach((el) => { el.hidden = faLibrary === "docs"; });
  faqArticleEditorPage.querySelectorAll("[data-docs-only]").forEach((el) => { el.hidden = faLibrary !== "docs"; });
  faqArticleEditorPage.classList.toggle("fa-library-docs", faLibrary === "docs");
  editingFaqArticleId = articleId || null;
  faqSlugManuallyEdited = !!articleId;
  const article = articleId ? libArticles().find((a) => a.id === articleId) : null;
  faEditingPendingRevision = faLibrary === "faq" && !!(pendingRevision && article && article.pendingRevision);
  const source = faEditingPendingRevision ? { ...article, ...article.pendingRevision, slug: article.slug } : article;

  const noun = faLibrary === "docs" ? "document" : "article";
  document.getElementById("fa-title").textContent = faEditingPendingRevision ? "Edit proposed update" : (article ? `Edit ${noun}` : `New ${noun}`);
  const sourceEl = document.getElementById("fa-doc-source");
  if (sourceEl) {
    const src = faLibrary === "docs" && article && article.source;
    sourceEl.hidden = !src;
    sourceEl.textContent = src && isSyncedDoc(article) ? syncedSourceLine(src) : src ? `Carried over from Confluence${src.path ? ` (${src.path})` : ""}${src.lastUpdated ? `, last updated there ${src.lastUpdated}` : ""}${src.archived ? ". Archived: kept for the record" : ""}.` : "";
  }
  clearTimeout(faSaveStatusTimer);
  document.getElementById("fa-save-status").classList.remove("visible");
  document.getElementById("fa-save-draft").textContent = faEditingPendingRevision ? "Save proposal" : "Save draft";
  document.getElementById("fa-publish").hidden = faEditingPendingRevision;
  // Nothing to delete yet on a brand-new article, and while editing a
  // proposed revision the article being deleted here would be the LIVE
  // article, not the proposal — that flow's own Reject action is what
  // removes a draft proposal instead (see openFaqRevisionReviewPage).
  faDeleteBtn.hidden = !articleId || faEditingPendingRevision;
  faTitleInput.value = source ? source.title : "";
  faSlugInput.value = article ? article.slug || "" : "";
  faSummaryInput.value = source ? source.summary || "" : "";
  faKeywordsInput.value = source ? (source.keywords || []).join(", ") : "";
  // Legacy (pre-editor) articles hold markdown-ish plain text, not HTML —
  // run those through the existing renderer once on load so they open
  // as properly formatted rich text; saving then upgrades that article to
  // real HTML in place. A brand-new article, or one already saved from
  // this editor, loads as-is (sanitized either way — see renderFaqBodyMd).
  faqSetEditorHtml(source ? renderFaqBodyMd(source.bodyMd || "") : "");
  faDocTypeSelect.value = source && source.docType ? source.docType : "faq";
  faNeedsReview.checked = article ? !!article.needsReview : false;
  faSectionPickerToggle.checked = source ? !!source.sectionPicker : false;
  faSectionPickerLabelInput.value = source && source.sectionPickerLabel ? source.sectionPickerLabel : "";
  // A live-only field (not part of a proposed revision): the article's own flag.
  faHiddenFromWebsiteToggle.checked = !!(article && article.hiddenFromWebsite === true);
  faHiddenFromWebsiteToggle.disabled = faEditingPendingRevision;
  loadFaSeoFields(source);
  faLoadedStatus = article && article.status ? article.status : "draft";
  faLoadedHasPublishedAt = !!(article && article.publishedAt);
  renderFaStatusBadge();
  setFaBodyMode(mode === "view" && article ? "view" : "edit");
  resetFaGroups();

  populateFaCategorySelect();
  if (faCategorySelect.options.length && faCategorySelect.options[0].value !== "") {
    faCategorySelect.value = article ? article.categoryId : (categoryId || faCategorySelect.options[0].value);
  }
  faProjectSelect.value = article && article.projectId ? article.projectId : "";
  populateProgramSelect(faProgramSelect, article && article.programId ? article.programId : "");
  populateReleaseSelect(faIntroducedReleaseSelect, article && article.introducedInReleaseId ? article.introducedInReleaseId : "", { emptyLabel: "Not set" });
  populateReleaseSelect(faRemovedReleaseSelect, article && article.removedInReleaseId ? article.removedInReleaseId : "", { emptyLabel: "Not set" });

  if (faLibrary === "docs") document.getElementById("fa-live-link-hint").hidden = true;
  else renderFaqLiveHint(article);

  document.getElementById("projects-root").hidden = true;
  document.getElementById("board-page-header").hidden = true;
  faqArticleEditorPage.hidden = false;
  faTitleInput.focus();

  // wIk1aL99zS8Oy6jAHvGI: give the editor its own URL, same as FAQ
  // Management/Settings already have (see "URL routing" above), so a
  // refresh reopens the exact article being edited instead of always
  // falling back to the board. A no-op when this call is itself the result
  // of applying that same hash on load/hashchange (setRouteHash already
  // skips re-pushing an unchanged hash).
  if (faLibrary === "docs") setRouteHash(articleId ? `#doc/${encodeURIComponent(articleId)}/edit` : "#doc/new");
  else setRouteHash(articleId ? `#faq-article/${encodeURIComponent(articleId)}${faEditingPendingRevision ? "/revision" : ""}` : "#faq-article/new");
  document.title = `${document.getElementById("fa-title").textContent} — PH Agent Console`;
  maybeRestoreInitialScroll();

  faLoadedSnapshot = faSnapshotState();
  updateFaDirtyState();
}
// Just hides the page — used by closeAllSubPages() (e.g. navigating away
// via the hamburger menu while mid-edit). Cancelling or saving instead call
// backToFaqArticleList() below, which actually returns to the list.
function closeFaqArticleEditorPage() {
  faqArticleEditorPage.hidden = true;
  document.getElementById("projects-root").hidden = false;
  document.getElementById("board-page-header").hidden = false;
}
// A saved document goes back to its reader (where Edit was clicked); a new
// one never saved, or a deleted one ({ toList: true }), to its section.
function backToFaqArticleList({ toList = false } = {}) {
  if (faLibrary === "docs") {
    if (!toList && editingFaqArticleId && docArticles.some((a) => a.id === editingFaqArticleId)) { openDocReaderPage(editingFaqArticleId); return; }
    const cat = faCategorySelect.value; openDocumentationPage({ categoryId: cat || null }); return;
  }
  openFaqArticlesPage();
}

document.getElementById("fa-new-article-btn").addEventListener("click", async () => {
  if (faqCategories.length === 0) { await showAlert("Add a category first."); return; }
  openFaqArticleEditorPage(null);
});
document.getElementById("fa-cancel").addEventListener("click", () => backToFaqArticleList());
faDeleteBtn.addEventListener("click", async () => {
  if (!editingFaqArticleId) return;
  const id = editingFaqArticleId;
  await deleteFaqArticle(id, { button: faDeleteBtn, after: () => { if (editingFaqArticleId === id && !faqArticleEditorPage.hidden) backToFaqArticleList({ toList: true }); } });
});
document.addEventListener("keydown", (e) => {
  if (e.key !== "Escape" || faqArticleEditorPage.hidden) return;
  // Claimed, so the reader it may return to doesn't take the same key too.
  e.preventDefault();
  backToFaqArticleList();
});

faTitleInput.addEventListener("input", () => {
  if (!faqSlugManuallyEdited) faSlugInput.value = slugify(faTitleInput.value);
});
faSlugInput.addEventListener("input", () => { faqSlugManuallyEdited = true; });

// Anything that changes what would actually be saved re-checks Save
// draft/Publish's disabled state — see faSnapshotState/updateFaDirtyState
// above. faQuill's own "text-change" plus a plain DOM "input" listener
// together cover both Quill-driven edits and the table cells' direct
// contenteditable typing (registerFaqEditorFormats below), which never
// goes through Quill's text APIs at all.
[faTitleInput, faSlugInput, faSummaryInput, faKeywordsInput, faSectionPickerLabelInput].forEach((el) => el.addEventListener("input", updateFaDirtyState));
[faSeoTitleInput, faMetaDescriptionInput, faDirectAnswerInput, faQuestionVariantsInput].forEach((el) => el.addEventListener("input", () => { updateFaSeoIndicators(); updateFaDirtyState(); }));
faArticleTypeSelect.addEventListener("change", () => { updateFaSeoIndicators(); updateFaDirtyState(); });
[faDocTypeSelect, faNeedsReview, faSectionPickerToggle, faHiddenFromWebsiteToggle, faCategorySelect, faProjectSelect, faProgramSelect, faIntroducedReleaseSelect, faRemovedReleaseSelect].forEach((el) => el.addEventListener("change", updateFaDirtyState));
// (faQuill's own listeners are attached in ensureFaQuill.)

// Save draft and Publish share the same field-gathering logic, differing
// only in what status (and whether publishedAt) gets written — see the
// faLoadedStatus/faLoadedHasPublishedAt comment above. This replaces the
// old single "Save article" button + separate Draft/Published toggle with
// the two explicit actions from the redesign mockup's toolbar.
async function submitFaqArticleFromEditor(publish) {
  const title = faTitleInput.value.trim();
  const categoryId = faCategorySelect.value;
  if (!title) { faTitleInput.focus(); return; }
  if (!categoryId) { await showAlert("Add a category first."); return; }
  // A program is required on every LIVE article (not the pendingRevision
  // path below, which never carries programId/projectId at all) so it's
  // always in scope for the right project's FAQ impact review — see
  // faq/README.md "Article scoping" and backlog item
  // GiceSVMWdEiETinAVLVM, where every console-related article having no
  // programId is exactly what made that review silently review nothing.
  // The Help Centre is for the platform only: firestore.rules and the server
  // refuse an article whose source is internal, so say why here.
  if (faLibrary === "faq" && !faEditingPendingRevision && faProjectSelect.value) {
    const src = projects.find((p) => p.id === faProjectSelect.value);
    if (typeOf(src) !== TYPE_PLATFORM) {
      await showAlert(`This article can't be saved: its linked project is ${src && typeOf(src) ? "an Internal operations project" : "a project with no type"}. Internal operations content never goes to the Help Centre.`, { title: "Internal content" });
      return;
    }
  }
  if (faLibrary === "docs" && publish && faLoadedStatus !== "published" && /^golive-/.test(editingFaqArticleId || "")) {
    await showAlert("This page is published with the rest of its set, by one approval, linked from its Staff Kanban ticket. Save it as a draft instead.", { title: "Waiting for approval" });
    return;
  }
  if (faLibrary === "faq" && publish && faLoadedStatus !== "published" && !faEditingPendingRevision) {
    const waiting = (faqArticles.find((x) => x.id === editingFaqArticleId) || {}).pendingRevision;
    if (waiting && waiting.sourceReleaseId) {
      await showAlert("This article is published with the rest of its release, by one approval, linked from its Staff Kanban ticket. Save it as a draft instead.", { title: "Waiting for approval" });
      return;
    }
  }
  if (faLibrary === "faq" && !faEditingPendingRevision && !(faProgramSelect.value && faProgramSelect.value !== "__new__")) {
    await showAlert("Add a program/product first — every article needs one so deploy's FAQ impact review and the help centre's product grouping can find it.");
    return;
  }
  // A removal release has to come after the introduction release, or the
  // article would apply to no release at all and silently vanish from the
  // help centre. Same order comparison articleAppliesToRelease makes.
  if (!faEditingPendingRevision && faIntroducedReleaseSelect.value && faRemovedReleaseSelect.value) {
    const byId = releasesByIdMap();
    const introduced = byId[faIntroducedReleaseSelect.value];
    const removed = byId[faRemovedReleaseSelect.value];
    if (introduced && removed && !(Number(introduced.order) < Number(removed.order))) {
      await showAlert("\"Removed in release\" has to be a later release than \"Introduced in release\" — otherwise the article applies to no release at all.");
      return;
    }
  }

  if (faEditingPendingRevision) {
    const a = faqArticles.find((x) => x.id === editingFaqArticleId);
    if (!a || !a.pendingRevision) { await showAlert("This proposal no longer exists — it was approved, rejected, or promoted while you were editing."); backToFaqArticleList(); return; }
    if (!(await requireFaqEditor())) return;
    await setDoc(doc(db, "faqArticles", editingFaqArticleId), {
      pendingRevision: {
        ...a.pendingRevision,
        title,
        summary: faSummaryInput.value.trim(),
        docType: faDocTypeSelect.value || "faq",
        bodyMd: faqBodySourceForSave(),
        keywords: faKeywordsInput.value.split(",").map((k) => k.trim()).filter(Boolean),
        ...faSeoFieldsOrCleared(),
        // Any human edit resets an approval — what was approved is no longer what would go live.
        reviewStatus: "awaiting-review",
        editedBy: (auth.currentUser && auth.currentUser.email) || "editor",
        editedAt: new Date().toISOString(),
      },
      updatedAt: serverTimestamp(),
    }, { merge: true });
    openFaqRevisionReviewPage(editingFaqArticleId);
    return;
  }

  const status = publish ? "published" : (faLoadedStatus === "published" ? "published" : "draft");
  const data = {
    categoryId,
    projectId: faProjectSelect.value || null,
    programId: (faProgramSelect.value && faProgramSelect.value !== "__new__") ? faProgramSelect.value : null,
    introducedInReleaseId: faIntroducedReleaseSelect.value || null,
    removedInReleaseId: faRemovedReleaseSelect.value || null,
    title,
    slug: faSlugInput.value.trim() || slugify(title),
    summary: faSummaryInput.value.trim(),
    docType: faDocTypeSelect.value || "faq",
    bodyMd: faqBodySourceForSave(),
    keywords: faKeywordsInput.value.split(",").map((k) => k.trim()).filter(Boolean),
    ...faSeoFieldsOrCleared(),
    status,
    needsReview: faNeedsReview.checked,
    sectionPicker: faSectionPickerToggle.checked,
    sectionPickerLabel: faSectionPickerLabelInput.value.trim() || null,
    hiddenFromWebsite: faHiddenFromWebsiteToggle.checked,
    ...(publish && !faLoadedHasPublishedAt ? { publishedAt: serverTimestamp() } : {}),
  };
  if (faLibrary === "docs") {
    // Internal only: no website visibility or SEO fields on a document.
    delete data.hiddenFromWebsite;
    ["seoTitle", "metaDescription", "directAnswer", "questionVariants", "articleType"].forEach((k) => { delete data[k]; });
  }
  const savedId = await saveFaqArticle(editingFaqArticleId, data);
  if (!savedId) return; // requireFaqEditor() declined the sign-in prompt

  // Save draft / Publish used to always call backToFaqArticleList() here,
  // which closed the article and dropped the editor back on the primary
  // list the instant either button was clicked — reported as losing your
  // place mid-review (5wN2bXqLd6ZoQxRnJcH4). Only Cancel/Escape/the list
  // itself should navigate away now; saving just re-syncs the editor's
  // "loaded" state to what was actually written, the same way opening the
  // article fresh would, and reports back that Firestore now agrees so the
  // Save draft/Publish buttons correctly go back to disabled (faSnapshotState/
  // updateFaDirtyState) until the next real change.
  editingFaqArticleId = savedId;
  faqSlugManuallyEdited = true;
  faDeleteBtn.hidden = false;
  faSlugInput.value = data.slug;
  faLoadedStatus = status;
  faLoadedHasPublishedAt = faLoadedHasPublishedAt || !!publish;
  renderFaStatusBadge();
  if (faLibrary === "docs") {
    document.getElementById("fa-title").textContent = "Edit document";
    document.title = "Edit document — PH Agent Console";
    setRouteHash(`#doc/${encodeURIComponent(savedId)}/edit`);
  } else {
    renderFaqLiveHint({ ...(faqArticles.find((x) => x.id === savedId) || {}), id: savedId, status, bodyMd: (faqArticles.find((x) => x.id === savedId) || {}).bodyMd });
    document.getElementById("fa-title").textContent = "Edit article";
    document.title = "Edit article — PH Agent Console";
    setRouteHash(`#faq-article/${encodeURIComponent(savedId)}`);
  }
  faLoadedSnapshot = faSnapshotState();
  updateFaDirtyState();
  showFaSaveConfirmation(publish ? "Published." : "Saved as draft.");
}
document.getElementById("fa-save-draft").addEventListener("click", () => submitFaqArticleFromEditor(false));
document.getElementById("fa-publish").addEventListener("click", () => submitFaqArticleFromEditor(true));

// ── Proposed article revisions (faqArticles.pendingRevision) ─────────────
// The Deploy-flow Routine (ROUTINE_INSTRUCTIONS.md → "FAQ impact review")
// reads each merging PR's diff, and for every help-centre article the
// change makes wrong — scoped to the project's product/program — parks the
// corrected text as `pendingRevision` and flags the article. Nothing goes
// live from that alone: a person reviews the old-vs-new comparison here and
// approves (or rejects, or edits the proposal first), and the Cloud
// Function promoteFaqRevisionIfReady (functions/index.js) swaps the text in
// once BOTH the approval exists AND every source ticket is Merged to Main —
// whichever happens last. previousRevision holds what a promotion replaced,
// for the "Revert last auto-update" row action.
const faqRevisionReviewPage = document.getElementById("faq-revision-review-page");
let reviewingFaqArticleId = null;
let reviewingReleaseId = null; // the release its proposal came from
let frMode = "changes";

// A pending/approved revision's badge is itself the fast path into the
// review page — select it to jump straight to the old-vs-new comparison,
// no need to find "Review proposed update" buried in the ⋮ menu first
// (pKP5LYgwf3e7aIbwj3ch). The menu item stays too, as a second route to the
// same place for anyone tabbing through the options menu instead.
function faqRevisionBadgeHTML(a) {
  const rev = a.pendingRevision;
  if (rev && rev.reviewStatus === "approved") return '<button type="button" class="badge badge-approved-update faq-revision-badge" title="Approved — goes live when its ticket(s) reach Merged to Main. Select to view.">Approved &middot; awaiting merge<span class="faq-revision-badge-arrow" aria-hidden="true">&rarr;</span></button>';
  if (rev) return '<button type="button" class="badge badge-proposed-update faq-revision-badge" title="A proposed update is waiting for your review — select to see the changes and accept or reject it">Proposed update<span class="faq-revision-badge-arrow" aria-hidden="true">&rarr;</span></button>';
  if (a.needsReview) return '<span class="badge badge-needs-review">Needs review</span>';
  return "";
}

const ITEM_STATUS_LABELS = {
  "backlog": "Backlog", "ready-for-testing": "Ready for Testing", "ready-to-publish": "Approved for Deployment",
  "published-live": "Merged to Main (Live)", "archived": "Archived (was live)",
};
function isItemLiveOrLater(status) { return status === "published-live" || status === "archived"; }

// Plain-text blocks of an article body, one per block element, so the diff
// compares paragraphs rather than raw HTML (a reviewer cares about the
// words; markup churn from the editor round-trip is noise here).
function faqBodyTextBlocks(html) {
  const tpl = document.createElement("template");
  tpl.innerHTML = renderFaqBodyMd(html || "");
  const blocks = [];
  const walk = (node) => {
    for (const child of node.children) {
      const tag = child.tagName;
      if (/^(P|H[1-6]|LI|PRE|BLOCKQUOTE|TR|DIV)$/.test(tag) && !child.querySelector("p, li, h1, h2, h3, h4, tr")) {
        const text = child.textContent.replace(/\s+/g, " ").trim();
        if (text) blocks.push(text);
      } else {
        walk(child);
      }
    }
  };
  walk(tpl.content);
  if (!blocks.length) {
    const text = tpl.content.textContent.replace(/\s+/g, " ").trim();
    if (text) blocks.push(text);
  }
  return blocks;
}

// Longest-common-subsequence diff over arrays of tokens (paragraphs first,
// then words within a changed paragraph pair). Sizes here are small — a
// few hundred paragraphs, a few hundred words each — so the O(n·m) table is
// fine; anything bigger falls back to "all removed / all added".
function lcsDiff(a, b) {
  const n = a.length, m = b.length;
  if (n * m > 4_000_000) return [...a.map((t) => ["del", t]), ...b.map((t) => ["ins", t])];
  const dp = new Array((n + 1) * (m + 1)).fill(0);
  const at = (i, j) => dp[i * (m + 1) + j];
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      dp[i * (m + 1) + j] = a[i] === b[j] ? at(i + 1, j + 1) + 1 : Math.max(at(i + 1, j), at(i, j + 1));
    }
  }
  const out = [];
  let i = 0, j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) { out.push(["eq", a[i]]); i++; j++; }
    else if (at(i + 1, j) >= at(i, j + 1)) { out.push(["del", a[i]]); i++; }
    else { out.push(["ins", b[j]]); j++; }
  }
  while (i < n) out.push(["del", a[i++]]);
  while (j < m) out.push(["ins", b[j++]]);
  return out;
}

// Tokens are words; whitespace is re-inserted between them on output so a
// changed word never drags a highlighted space along with it.
function wordDiffHTML(oldText, newText) {
  const tok = (s) => s.split(/\s+/).filter(Boolean);
  const out = [];
  let run = null;
  const flush = () => { if (run) { out.push(run.op === "eq" ? run.words.join(" ") : `<${run.op}>${run.words.join(" ")}</${run.op}>`); run = null; } };
  for (const [op, t] of lcsDiff(tok(oldText), tok(newText))) {
    if (!run || run.op !== op) { flush(); run = { op, words: [] }; }
    run.words.push(escapeHTML(t));
  }
  flush();
  return out.join(" ");
}

// How alike two paragraphs are (Jaccard over their word sets) — used to
// decide which removed paragraph a given added paragraph is a rewording of.
function paragraphSimilarity(a, b) {
  const wa = new Set(a.toLowerCase().split(/\W+/).filter(Boolean));
  const wb = new Set(b.toLowerCase().split(/\W+/).filter(Boolean));
  if (!wa.size || !wb.size) return 0;
  let inter = 0;
  wa.forEach((w) => { if (wb.has(w)) inter++; });
  return inter / (wa.size + wb.size - inter);
}

// Paragraph-level diff, with a word-level diff inside each run of
// "removed paragraph(s) immediately followed by added paragraph(s)" so a
// reworded sentence shows as a few highlighted words rather than a whole
// red block over a whole green block. Unchanged paragraphs collapse to a
// "… n unchanged …" line unless adjacent to a change.
function renderFaqRevisionChanges(oldBlocks, newBlocks) {
  const ops = lcsDiff(oldBlocks, newBlocks);
  const rows = [];
  for (let k = 0; k < ops.length;) {
    if (ops[k][0] === "eq") { rows.push({ kind: "eq", html: escapeHTML(ops[k][1]) }); k++; continue; }
    const dels = [], inss = [];
    while (k < ops.length && ops[k][0] === "del") dels.push(ops[k++][1]);
    while (k < ops.length && ops[k][0] === "ins") inss.push(ops[k++][1]);
    // Pair each added paragraph with the removed one it most resembles
    // (greedy, best similarity first, one-to-one, above a floor) rather
    // than by position — a new step inserted mid-list would otherwise be
    // "diffed" against whichever old paragraph happened to sit at its index.
    const cands = [];
    dels.forEach((d, i) => inss.forEach((n, j) => { const sim = paragraphSimilarity(d, n); if (sim >= 0.3) cands.push([sim, i, j]); }));
    cands.sort((x, y) => y[0] - x[0]);
    const pairOfIns = new Map(), usedDel = new Set();
    for (const [, i, j] of cands) { if (usedDel.has(i) || pairOfIns.has(j)) continue; usedDel.add(i); pairOfIns.set(j, i); }
    dels.forEach((d, i) => { if (!usedDel.has(i)) rows.push({ kind: "del", html: `<del>${escapeHTML(d)}</del>` }); });
    inss.forEach((n, j) => {
      if (pairOfIns.has(j)) rows.push({ kind: "chg", html: wordDiffHTML(dels[pairOfIns.get(j)], n) });
      else rows.push({ kind: "ins", html: `<ins>${escapeHTML(n)}</ins>` });
    });
  }
  const changed = rows.filter((r) => r.kind !== "eq").length;
  if (!changed) return { html: '<p class="fr-skip">The body text is identical — only the title, summary, keywords or formatting differ.</p>', changed };
  const labels = { chg: "Changed", del: "Removed", ins: "Added" };
  const html = [];
  let hidden = 0;
  const flush = () => { if (hidden > 0) { html.push(`<p class="fr-skip">… ${hidden} unchanged paragraph${hidden === 1 ? "" : "s"} …</p>`); hidden = 0; } };
  rows.forEach((r, idx) => {
    if (r.kind === "eq") {
      const near = (rows[idx - 1] && rows[idx - 1].kind !== "eq") || (rows[idx + 1] && rows[idx + 1].kind !== "eq");
      if (near) { flush(); html.push(`<div class="fr-change-block fr-unchanged">${r.html}</div>`); }
      else hidden++;
      return;
    }
    flush();
    html.push(`<div class="fr-change-block"><span class="fr-change-label">${labels[r.kind]}</span>${r.html}</div>`);
  });
  flush();
  return { html: html.join(""), changed };
}

function faqRevisionSourceItems(rev) {
  return (Array.isArray(rev.sourceItemIds) ? rev.sourceItemIds : []).map((id) => {
    const item = allItems.find((i) => i.id === id);
    return { id, item, status: item ? item.status : "missing" };
  });
}

function faqRevisionGoLiveHint(rev) {
  return rev.reviewStatus === "approved"
    ? "Approved — going live now (the page updates when it has)."
    : rev.sourceReleaseId ? "It goes on the website with the rest of its release, by one approval on the release's page."
    : "Approving publishes this to the Help Centre straight away.";
}

function setFrMode(mode) {
  frMode = mode;
  document.querySelectorAll("[data-fr-mode]").forEach((b) => b.classList.toggle("active", b.dataset.frMode === mode));
  document.getElementById("fr-changes").hidden = mode !== "changes";
  document.getElementById("fr-side").hidden = mode !== "side";
}
document.querySelectorAll("[data-fr-mode]").forEach((b) => b.addEventListener("click", () => setFrMode(b.dataset.frMode)));

function renderFaqRevisionReviewPage() {
  const a = faqArticles.find((x) => x.id === reviewingFaqArticleId);
  const rev = a && a.pendingRevision;
  if (!a || !rev) {
    // Promoted, rejected, or deleted from another tab while open — nothing
    // left to review, so drop back to the list rather than showing stale text.
    if (!faqRevisionReviewPage.hidden) backFromFaqReview();
    return;
  }
  const approved = rev.reviewStatus === "approved";
  document.getElementById("fr-title").textContent = approved ? "Approved update — going live" : "Review proposed update";
  // One of a release's articles goes live with the rest, by one approval on the release's page.
  document.getElementById("fr-approve").hidden = approved || !!rev.sourceReleaseId;
  document.getElementById("fr-edit").hidden = approved;
  document.getElementById("fr-reject").textContent = approved ? "Withdraw approval" : "Reject";

  const sources = faqRevisionSourceItems(rev);
  const ticketsHtml = sources.length ? sources.map((s) => {
    const label = s.item ? escapeHTML(s.item.title || s.id) : `${escapeHTML(s.id)} (ticket no longer exists)`;
    const st = ITEM_STATUS_LABELS[s.status] || "Unknown";
    return `<span class="fr-ticket">${label} <span class="badge badge-item-status-${escapeHTML(s.status)}">${escapeHTML(st)}</span></span>`;
  }).join("") : (rev.sourceReleaseId ? `<span class="fr-ticket">Release audit: ${escapeHTML(releaseLabel(releases.find((r) => r.id === rev.sourceReleaseId)) || rev.sourceReleaseId)}</span>` : "<em>none recorded</em>");
  const prs = Array.isArray(rev.sourcePrNumbers) && rev.sourcePrNumbers.length
    ? rev.sourcePrNumbers.map((n) => `<a href="https://github.com/offline2online/rob_ph_demos/pull/${encodeURIComponent(n)}" target="_blank" rel="noopener">#${escapeHTML(String(n))}</a>`).join(", ")
    : "";
  const when = rev.proposedAt ? new Date(rev.proposedAt) : null;
  document.getElementById("fr-meta").innerHTML = `
    <p><strong>${escapeHTML(a.title)}</strong> &middot; ${escapeHTML(faqCategoryName(a.categoryId))}${a.programId && programName(a.programId) ? " &middot; " + escapeHTML(programName(a.programId)) : ""}${rev.isNew ? ' &middot; <span class="badge badge-status-draft">New article</span>' : ""}</p>
    <p><span class="fr-change-label">Why</span><span class="fr-reason">${escapeHTML(rev.reason || "(no reason given)")}</span></p>
    <p><span class="fr-change-label">Tickets</span>${ticketsHtml}${prs ? ` <span class="fr-change-label" style="margin-left:6px">PR</span>${prs}` : ""}</p>
    <p class="field-hint" style="margin:0">Proposed by ${escapeHTML(rev.proposedBy || "claude")}${when && !isNaN(when) ? " on " + escapeHTML(when.toLocaleString()) : ""}${rev.editedBy ? `, edited by ${escapeHTML(rev.editedBy)}` : ""}${approved && rev.approvedBy ? `, approved by ${escapeHTML(rev.approvedBy)}` : ""}</p>
    <p class="fr-golive">${escapeHTML(faqRevisionGoLiveHint(rev))}</p>`;

  const oldTitle = rev.isNew ? "" : (a.title || "");
  const oldSummary = rev.isNew ? "" : (a.summary || "");
  const oldBody = rev.isNew ? "" : (a.bodyMd || "");
  const parts = [];
  if (oldTitle !== (rev.title || "")) parts.push(`<div class="fr-change-block"><span class="fr-change-label">Title</span>${wordDiffHTML(oldTitle, rev.title || "")}</div>`);
  if (oldSummary !== (rev.summary || "")) parts.push(`<div class="fr-change-block"><span class="fr-change-label">Summary</span>${wordDiffHTML(oldSummary, rev.summary || "")}</div>`);
  if (Array.isArray(rev.keywords) && rev.keywords.join(",") !== (a.keywords || []).join(",")) {
    parts.push(`<div class="fr-change-block"><span class="fr-change-label">Keywords</span>${wordDiffHTML((a.keywords || []).join(", "), rev.keywords.join(", "))}</div>`);
  }
  // SEO & agent fields: only a key the proposal carries is a change (an
  // absent key leaves the live value alone; null/empty clears it).
  const seoRows = [["seoTitle", "SEO title"], ["metaDescription", "Meta description"], ["directAnswer", "Direct answer"], ["questionVariants", "Question variants"], ["articleType", "Article type"]];
  seoRows.forEach(([key, label]) => {
    if (!(key in rev)) return;
    const asText = (v) => Array.isArray(v) ? v.join("\n") : (v == null ? "" : String(v));
    const before = rev.isNew ? "" : asText(a[key]);
    const after = asText(rev[key]);
    if (before !== after) parts.push(`<div class="fr-change-block"><span class="fr-change-label">${label}</span>${wordDiffHTML(before, after)}</div>`);
  });
  const body = renderFaqRevisionChanges(faqBodyTextBlocks(oldBody), faqBodyTextBlocks(rev.bodyMd || ""));
  document.getElementById("fr-changes").innerHTML = parts.join("") + body.html;
  document.getElementById("fr-diff-summary").textContent =
    `${body.changed} body paragraph${body.changed === 1 ? "" : "s"} changed${parts.length ? ` · ${parts.length} metadata field${parts.length === 1 ? "" : "s"} changed` : ""}`;

  document.getElementById("fr-old-title").textContent = oldTitle;
  document.getElementById("fr-old-summary").textContent = oldSummary;
  document.getElementById("fr-old-body").innerHTML = renderFaqBodyMd(oldBody);
  document.getElementById("fr-new-title").textContent = rev.title || "";
  document.getElementById("fr-new-summary").textContent = rev.summary || "";
  document.getElementById("fr-new-body").innerHTML = renderFaqBodyMd(rev.bodyMd || "");
}

function openFaqRevisionReviewPage(articleId) {
  closeAllSubPages();
  ensureLazy("faqCategories", "faqArticles");
  ensureArchivedItems();
  reviewingFaqArticleId = articleId;
  setRouteHash(`#faq-review/${encodeURIComponent(articleId)}`);
  const rev = (faqArticles.find((x) => x.id === articleId) || {}).pendingRevision;
  reviewingReleaseId = (rev && rev.sourceReleaseId) || null;
  setFrMode(reviewingReleaseId ? "side" : "changes");
  renderFaqRevisionReviewPage();
  document.getElementById("projects-root").hidden = true;
  document.getElementById("board-page-header").hidden = true;
  faqRevisionReviewPage.hidden = false;
}
// Back to where it was opened from: the release's page, or the article list.
function backFromFaqReview() {
  if (reviewingReleaseId) openReleaseAuditPage(reviewingReleaseId); else backToFaqArticleList();
}
function closeFaqRevisionReviewPage() {
  faqRevisionReviewPage.hidden = true;
  reviewingFaqArticleId = null;
  document.getElementById("projects-root").hidden = false;
  document.getElementById("board-page-header").hidden = false;
}

async function approveFaqRevision(id) {
  if (!(await requireFaqEditor())) return;
  const a = faqArticles.find((x) => x.id === id);
  if (!a || !a.pendingRevision) return;
  const rev = a.pendingRevision;
  if (!(await showConfirmDialog("Approve this update? It is published to the Help Centre straight away.", { title: "Approve proposed update", okLabel: "Approve" }))) return;
  await approveFaqRevisionNow(id, a);
}

// The write behind Approve, shared with the release audit's batch approve
// (which asks once for the whole batch). Approval alone publishes: the audit
// only proposes after the release is live (functions/index.js
// promoteFaqRevisionIfReady).
async function approveFaqRevisionNow(id, a) {
  const rev = a.pendingRevision;
  await setDoc(doc(db, "faqArticles", id), {
    pendingRevision: { ...rev, reviewStatus: "approved", approvedAt: new Date().toISOString(), approvedBy: (auth.currentUser && auth.currentUser.email) || "editor" },
    updatedAt: serverTimestamp(),
  }, { merge: true });
  await logReleaseAudit(rev.sourceReleaseId, { type: "approved", articleId: id, title: rev.title || a.title, note: rev.isNew ? "New article" : null });
}

// Append one line to a release audit's log (no-op for a proposal that did
// not come from a release audit). Best effort: a failed log write must not
// undo the approval it describes.
async function logReleaseAudit(releaseId, entry) {
  if (!releaseId) return;
  try {
    await setDoc(doc(db, "releaseAudits", releaseId), {
      log: arrayUnion(reviewLogEntry({ ...entry, by: (auth.currentUser && auth.currentUser.email) || "editor" })),
      updatedAt: serverTimestamp(),
    }, { merge: true });
  } catch (err) {
    console.error("backlog-tracker: couldn't write the release audit log", err);
  }
}

async function rejectFaqRevision(id) {
  if (!(await requireFaqEditor())) return;
  const a = faqArticles.find((x) => x.id === id);
  if (!a || !a.pendingRevision) return;
  const rev = a.pendingRevision;
  if (rev.isNew && !rev.reused) {
    if (!(await deleteDocument("faqArticles", id, { ask: ["This proposal created a brand-new draft article. Rejecting deletes the draft entirely. Continue?", { title: "Reject new article", okLabel: "Delete draft" }], what: "Draft" }))) return;
    await logReleaseAudit(rev.sourceReleaseId, { type: "rejected", articleId: id, title: rev.title || a.title, note: "New article draft deleted" });
    return;
  }
  const approved = rev.reviewStatus === "approved";
  if (!(await showConfirmDialog(approved ? "Withdraw approval and discard this proposed update? The live article stays as it is." : "Reject this proposed update? The live article stays as it is.", { title: approved ? "Withdraw approval" : "Reject proposed update", okLabel: approved ? "Withdraw" : "Reject", danger: true }))) return;
  await setDoc(doc(db, "faqArticles", id), { pendingRevision: deleteField(), needsReview: false, updatedAt: serverTimestamp() }, { merge: true });
  await logReleaseAudit(rev.sourceReleaseId, { type: "rejected", articleId: id, title: rev.title || a.title });
}

// Swap a promoted revision back out: the live fields take previousRevision's
// text, and previousRevision takes what was live, so a second revert re-applies.
async function revertFaqArticleRevision(id) {
  if (!(await requireFaqEditor())) return;
  const a = faqArticles.find((x) => x.id === id);
  if (!a || !a.previousRevision) return;
  const prev = a.previousRevision;
  if (!(await showConfirmDialog("Revert this article to the text it had before the last automatic update? You can revert back again afterwards.", { title: "Revert last auto-update", okLabel: "Revert" }))) return;
  await setDoc(doc(db, "faqArticles", id), {
    title: prev.title || a.title,
    summary: prev.summary || "",
    bodyMd: prev.bodyMd || "",
    previousRevision: { title: a.title || "", summary: a.summary || "", bodyMd: a.bodyMd || "", replacedAt: new Date().toISOString(), revertOf: true },
    ...(prev.wasNew ? { status: "draft" } : {}),
    updatedAt: serverTimestamp(),
  }, { merge: true });
}

document.getElementById("fr-back").addEventListener("click", backFromFaqReview);
document.getElementById("fr-approve").addEventListener("click", () => approveFaqRevision(reviewingFaqArticleId));
document.getElementById("fr-reject").addEventListener("click", () => rejectFaqRevision(reviewingFaqArticleId));
document.getElementById("fr-edit").addEventListener("click", () => openFaqArticleEditorPage(reviewingFaqArticleId, { pendingRevision: true }));

wireFaqArticleRowInteractions("faq-article-list");

// Apply whatever route the URL loaded with (including a refresh landing
// directly on #faq-management or #settings) — deliberately the very last
// thing this module does: closeAllSubPages(), which a matching route calls
// into immediately, reaches every close*Page() function in the file
// (closeFaqArticleEditorPage() among them), and those reference `const`s
// declared throughout the file (e.g. faqArticleEditorPage). Running this
// any earlier risks a "Cannot access before initialization" TDZ error the
// moment a page is loaded straight into one of these two routes.
// A load with no hash is someone opening the console: it lands on the
// Dashboard. The Agent Board keeps its own address, #board.
if (!window.location.hash || window.location.hash === "#") setRouteHash("#dashboard", { replace: true });
applyRouteFromHash();
// pendingInitialScrollRestore is consumed by openFaqArticlesPage/
// openFaqArticleEditorPage themselves (including on the deferred path —
// see resolvePendingFaqArticleRoute — for a #faq-article/<id> route whose
// article hasn't arrived over the realtime channel yet). Any other initial
// hash (the plain board, #settings, nothing recognized) never reaches
// either of those, so nothing would ever consume the flag — left set, it
// would wrongly fire on the next unrelated FAQ Management/editor click
// later in this same session. Invalidate it immediately in that case.
if (window.location.hash !== "#faq-management" && !window.location.hash.startsWith("#faq-article/")) {
  pendingInitialScrollRestore = false;
}

