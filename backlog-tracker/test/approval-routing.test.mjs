// Approval routing (5IrenAlxufZqgRYWz2Dn): public/js/approval-routing.js and
// its generated CommonJS copy functions/approval-routing.js.
import assert from "node:assert";
import fs from "node:fs";
import { createRequire } from "node:module";
import * as esm from "../public/js/approval-routing.js";

const require = createRequire(import.meta.url);
const cjs = require("../functions/approval-routing.js");
let failed = 0;
function test(name, fn) {
  try { fn(); console.log(`  ok  ${name}`); } catch (err) { failed++; console.log(`FAIL  ${name}`); console.log(err); }
}

const roles = { deploymentOwnerEmail: "Dana@ph.example", technicalApproverEmail: "tom@ph.example", productOwnerEmail: "pat@ph.example" };

test("the CommonJS copy is generated from the module (scripts/gen-approval-routing-cjs.sh)", () => {
  const a = fs.readFileSync(new URL("../public/js/approval-routing.js", import.meta.url), "utf8").replace(/^export /gm, "").trimEnd();
  const b = fs.readFileSync(new URL("../functions/approval-routing.js", import.meta.url), "utf8");
  assert.ok(b.includes(a), "functions/approval-routing.js is stale: run scripts/gen-approval-routing-cjs.sh");
  for (const k of Object.keys(esm)) assert.ok(k in cjs, `${k} missing from the CommonJS exports`);
});

test("a flagged ticket routes to the product owner, an unflagged one to the technical approver", () => {
  assert.deepStrictEqual(esm.routedApprover({ needsProductOwnerTest: true }, roles), { role: "productOwner", label: "Product owner", email: "pat@ph.example" });
  assert.deepStrictEqual(esm.routedApprover({}, roles), { role: "technicalApprover", label: "Technical approver", email: "tom@ph.example" });
  // An unset role is nobody's: the admins approve, never the other role.
  assert.strictEqual(esm.routedApprover({ needsProductOwnerTest: true }, { technicalApproverEmail: "tom@ph.example" }).email, null);
});

test("Approve for Deployment: the routed approver and admins only", () => {
  const flagged = { needsProductOwnerTest: true };
  assert.strictEqual(esm.canApproveItem({ email: "PAT@ph.example" }, flagged, roles), true);
  assert.strictEqual(esm.canApproveItem({ email: "tom@ph.example" }, flagged, roles), false);
  assert.strictEqual(esm.canApproveItem({ email: "tom@ph.example" }, {}, roles), true);
  assert.strictEqual(esm.canApproveItem({ email: "pat@ph.example" }, {}, roles), false);
  assert.strictEqual(esm.canApproveItem({ email: "admin@ph.example", isAdmin: true }, {}, {}), true);
  assert.strictEqual(esm.canApproveItem({ email: "tom@ph.example" }, {}, {}), false, "no role set: admins only");
  assert.strictEqual(esm.canApproveItem({ email: "" }, {}, { technicalApproverEmail: "" }), false);
});

test("Deploy to Main: the deployment owner (any in a release group) and admins only", () => {
  assert.strictEqual(esm.canDeployProject({ email: "dana@ph.example" }, roles), true);
  assert.strictEqual(esm.canDeployProject({ email: "tom@ph.example" }, roles), false);
  assert.strictEqual(esm.canDeployProject({ email: "x@ph.example", isAdmin: true }, {}), true);
  assert.strictEqual(esm.canDeployProject({ email: "dana@ph.example" }, {}), false);
  // A release group's other member owner deploys from their own project, not this one (firestore.rules agrees).
  assert.strictEqual(esm.canDeployProject({ email: "kim@ph.example" }, roles, [roles, { deploymentOwnerEmail: "kim@ph.example" }]), false);
  assert.strictEqual(esm.canDeployProject({ email: "kim@ph.example" }, { deploymentOwnerEmail: "kim@ph.example" }), true);
  assert.deepStrictEqual(esm.ownDeployProjectsInGroup({ email: "Kim@ph.example" }, [roles, { id: "p2", deploymentOwnerEmail: "kim@ph.example" }]).map((p) => p.id), ["p2"]);
  assert.deepStrictEqual(esm.ownDeployProjectsInGroup({}, [{ deploymentOwnerEmail: "kim@ph.example" }]), []);
});

test("routing fields follow the status, and the patch is empty once they are right", () => {
  assert.deepStrictEqual(esm.routingFields({ status: "backlog" }, roles), { routedApproverEmail: null, routedDeployOwnerEmail: null });
  assert.deepStrictEqual(esm.routingFields({ status: "ready-for-testing" }, roles), { routedApproverEmail: "tom@ph.example", routedDeployOwnerEmail: "dana@ph.example" });
  assert.deepStrictEqual(esm.routingFields({ status: "ready-to-publish", needsProductOwnerTest: true }, roles), { routedApproverEmail: null, routedDeployOwnerEmail: "dana@ph.example" });
  assert.strictEqual(esm.routingPatch({ status: "backlog" }, roles), null, "nothing to write for a Backlog card");
  const item = { status: "ready-for-testing", needsProductOwnerTest: true };
  const patch = esm.routingPatch(item, roles);
  assert.deepStrictEqual(patch, { routedApproverEmail: "pat@ph.example", routedDeployOwnerEmail: "dana@ph.example" });
  assert.strictEqual(esm.routingPatch({ ...item, ...patch }, roles), null, "idempotent: the trigger never loops");
  assert.deepStrictEqual(esm.routingPatch({ status: "published-live", routedApproverEmail: "x@ph.example", routedDeployOwnerEmail: "d@ph.example" }, roles), { routedApproverEmail: null, routedDeployOwnerEmail: null });
});

test("role changes are detected, and role holders join the member list", () => {
  assert.strictEqual(esm.rolesChanged(roles, { ...roles, deploymentOwnerEmail: "dana@ph.example" }), false, "case only");
  assert.strictEqual(esm.rolesChanged(roles, { ...roles, productOwnerEmail: null }), true);
  assert.deepStrictEqual(esm.membersWithRoles(["owner@ph.example", "tom@ph.example"], { deploymentOwner: "Dana@ph.example", technicalApprover: "tom@ph.example", productOwner: "" }),
    ["owner@ph.example", "tom@ph.example", "dana@ph.example"]);
});

test("the sign-off line names the person and role, or says an admin signs off", () => {
  assert.strictEqual(esm.routedLine({ needsProductOwnerTest: true }, roles), "Sign-off: pat@ph.example (product owner)");
  assert.strictEqual(esm.routedLine({}, {}), "Sign-off: an admin (no technical approver set)");
});

if (failed) { console.log(`${failed} failed`); process.exit(1); }
console.log("approval-routing tests passed");
