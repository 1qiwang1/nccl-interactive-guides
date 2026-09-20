import assert from "node:assert/strict";
import { access, readFile } from "node:fs/promises";
import test from "node:test";

async function render() {
  const workerUrl = new URL("../dist/server/index.js", import.meta.url);
  workerUrl.searchParams.set("test", `${process.pid}-${Date.now()}`);
  const { default: worker } = await import(workerUrl.href);

  return worker.fetch(
    new Request("http://localhost/", {
      headers: { accept: "text/html" },
    }),
    {
      ASSETS: {
        fetch: async () => new Response("Not found", { status: 404 }),
      },
    },
    {
      waitUntil() {},
      passThroughOnException() {},
    },
  );
}

test("server-renders the NCCL Device API guide", async () => {
  const response = await render();
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type") ?? "", /^text\/html\b/i);

  const html = await response.text();
  assert.match(html, /<title>NCCL Device API 全景指南<\/title>/);
  assert.match(html, /把通信/);
  assert.match(html, /框架地图/);
  assert.match(html, /资源实验台/);
  assert.match(html, /LSA/);
  assert.match(html, /Multimem/);
  assert.match(html, /GIN/);
  assert.doesNotMatch(html, /Your site is taking shape/);
});

test("guide keeps the architecture, transport and source map together", async () => {
  const page = await readFile(new URL("../app/page.tsx", import.meta.url), "utf8");
  assert.match(page, /const architectureLayers/);
  assert.match(page, /const transportDetails/);
  assert.match(page, /const lifecycle/);
  assert.match(page, /const sourceMap/);
  assert.match(page, /const scenarioData/);

  for (const relativePath of [
    "../../src/include/nccl_device.h",
    "../../src/dev_runtime.cc",
    "../../docs/userguide/source/usage/deviceapi.rst",
  ]) {
    await access(new URL(relativePath, import.meta.url));
  }
});
