import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const read = (path) => readFile(new URL(`../${path}`, import.meta.url), "utf8");

test("a job publish blocked by profile approval is kept as a private draft", async () => {
  const source = await read("public/goworkora/features/jobs/experience.js");
  assert.match(source, /profileApprovalErrorMessage\(result\.error\)/);
  assert.match(source, /payload:\{\.\.\.payload,visibility:values\.visibility\},skillIds,publish:false/);
  assert.match(source, /Saved as a draft, not published\. \$\{approvalMessage\}/);
  // A held job must not navigate away as if it had been published.
  assert.match(source, /if\(publish&&!heldForApproval&&!failedUploads\.length\)\{/);
});

test("the sign-up account-type hint is a two-line card that does not wrap", async () => {
  const css = await read("public/goworkora/styles/site-chrome.css");
  const rule = css.slice(css.indexOf("#modal .modal .role-summary {"));
  assert.match(rule, /flex-direction: column/);
  assert.match(css, /#modal \.modal \.role-summary > span \{[^}]*white-space: nowrap/);
});

test("the job editor keeps typed input across overlapping redraws and confirms publishing", async () => {
  const source = await read("public/goworkora/features/jobs/experience.js");
  assert.match(source, /const renderSeq=\+\+editorRenderSeq;/);
  assert.doesNotMatch(source, /captureEditorInput/, "typed input is kept by shared/form-memory.js, not a 30-second carry-over");
  assert.match(source, /if\(renderSeq!==editorRenderSeq\)return;shell\(role,user,body,onHome,onSignOut\);/);
  assert.match(source, /const memory=rememberForm\(editorForm,\(\)=>editorMemoryKey\(getSlug\(\)\),\{extra:questions\}\);/);
  assert.match(source, /pendingManageFlash=form\.visibility==='public'\?'Task published\. It now appears in Find Work\.'/);
});
