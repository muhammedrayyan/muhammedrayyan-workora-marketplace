import assert from "node:assert/strict";
import test from "node:test";

import * as routes from "../public/goworkora/routing/site-routes.js";

test("a client's task list keeps its status filter through the legacy hash routes", () => {
  const toPath = Object.values(routes).find((fn) => typeof fn === "function" && /hashPath === "jobs\/manage"/.test(String(fn)));
  assert.equal(routes.legacyHashFromPath("/app/jobs?status=open", "client"), "#jobs/manage?status=open");
  assert.equal(toPath("#jobs/manage?status=open", "client"), "/app/jobs?status=open");
  assert.equal(routes.legacyHashFromPath("/app/jobs", "client"), "#jobs/manage");
  assert.equal(toPath("#jobs/manage", "client"), "/app/jobs");
});
