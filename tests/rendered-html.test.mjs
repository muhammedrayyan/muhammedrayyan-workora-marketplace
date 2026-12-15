import assert from "node:assert/strict";
import { register } from "node:module";
import test from "node:test";
import { readShellSource } from "./shell-source.mjs";

// The vinext worker bundle imports `cloudflare:workers` (only to look for an
// optional tracing API), which exists in workerd but not in Node. Stand in an
// empty module so the worker can be exercised here.
const workerdStub = "data:text/javascript,export const env = {};";
register(
  `data:text/javascript,${encodeURIComponent(`
    export async function resolve(specifier, context, nextResolve) {
      if (specifier === "cloudflare:workers") {
        return { url: ${JSON.stringify(workerdStub)}, shortCircuit: true };
      }
      return nextResolve(specifier, context);
    }
  `)}`,
);

async function render(path = "/", accept = "text/html") {
  const workerUrl = new URL("../dist/server/index.js", import.meta.url);
  workerUrl.searchParams.set("test", `${process.pid}-${Date.now()}`);
  const { default: worker } = await import(workerUrl.href);

  return worker.fetch(
    new Request(`http://localhost${path}`, { headers: { accept } }),
    { ASSETS: { fetch: async () => new Response("Not found", { status: 404 }) } },
    { waitUntil() {}, passThroughOnException() {} },
  );
}

test("server routes the root URL into the GoWorkora application", async () => {
  const response = await render();
  assert.equal(response.status, 307);
  const location = new URL(response.headers.get("location"), "http://localhost");
  assert.equal(location.pathname, "/goworkora/index.html");
  assert.equal(location.searchParams.get("__goworkora_route"), "/");
});

test("server sends wrapper boot-script requests to the static files", async () => {
  const response = await render("/boot/frame-guard.js?v=build-1", "*/*");
  assert.equal(response.status, 307);
  const location = new URL(response.headers.get("location"), "http://localhost");
  assert.equal(location.pathname, "/goworkora/boot/frame-guard.js");
});

test("the hosted application shell is the branded GoWorkora experience", async () => {
  const html = await readShellSource();

  assert.match(
    html,
    /<title>GoWorkora — Hire freelancers with a plan\. Pay only for work you approve\.<\/title>/i,
  );
  assert.match(html, /Hire freelancers with a plan\./);
  assert.match(html, /name="application-name" content="GoWorkora"/);
  assert.match(html, /property="og:image" content="https:\/\/www\.goworkora\.com\/og\.png"/);
  assert.match(html, /href="\.\/icon\.svg"/);
  assert.match(html, /Find Talent/);
  assert.match(html, /Find Work/);
  assert.match(html, /__goworkora_route/);
  assert.doesNotMatch(html, /codex-preview|react-loading-skeleton/i);
});
