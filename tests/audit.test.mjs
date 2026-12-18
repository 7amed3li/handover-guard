import assert from "node:assert/strict";
import { mkdtemp, readFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

import { runAudit, computeScore, diffRuns } from "../scripts/audit.mjs";
import { createStaticServer } from "../scripts/serve.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const siteV1 = path.join(root, "fixtures", "site-v1");
const siteV2 = path.join(root, "fixtures", "site-v2");

function listen(server, port = 0) {
  return new Promise((resolve) => {
    server.listen(port, "127.0.0.1", () => resolve(server.address().port));
  });
}

function close(server) {
  return new Promise((resolve) => {
    server.closeAllConnections?.();
    server.close(() => resolve());
  });
}

function byId(report) {
  return new Map(report.checks.map((c) => [c.id, c]));
}

test("v1 defects are caught, v2 is clean, and the diff resolves them", async () => {
  const tmp = await mkdtemp(path.join(os.tmpdir(), "handover-guard-"));
  const statePath = path.join(tmp, "state.json");

  // Serve the broken v1 site on an ephemeral port.
  const serverV1 = createStaticServer(siteV1);
  const port = await listen(serverV1);
  const baseUrl = `http://127.0.0.1:${port}/`;

  const first = await runAudit({
    baseUrl,
    label: "saray-table",
    statePath,
    outDir: path.join(tmp, "report-v1"),
  });
  await close(serverV1);

  // Serve the fixed v2 site on the SAME port, so the base URL is identical
  // and the second run diffs against the first.
  const serverV2 = createStaticServer(siteV2);
  await listen(serverV2, port);
  let second;
  try {
    second = await runAudit({
      baseUrl,
      label: "saray-table",
      statePath,
      outDir: path.join(tmp, "report-v2"),
    });
  } finally {
    await close(serverV2);
  }

  const v1 = byId(first.report);
  const v2 = byId(second.report);

  assert.equal(first.report.checks.length, 12);
  assert.equal(second.report.checks.length, 12);

  // Planted defects in v1.
  assert.equal(v1.get("hreflang").status, "fail", "missing Arabic page must fail hreflang");
  assert.match(v1.get("hreflang").evidence, /ar .* -> 404/);
  assert.equal(v1.get("internal-links").status, "fail", "broken menu link must fail");
  assert.match(v1.get("internal-links").evidence, /menu-old\.html -> 404/);
  assert.equal(v1.get("contact-cta").status, "fail");
  assert.equal(v1.get("meta-description").status, "fail");
  assert.equal(v1.get("analytics").status, "warn");
  assert.equal(v1.get("sitemap").status, "warn");
  assert.equal(v1.get("image-alt").status, "warn");
  assert.match(v1.get("image-alt").detail, /^2 of 2/);
  assert.equal(v1.get("footer").status, "warn");
  assert.equal(v1.get("robots").status, "pass");
  assert.equal(v1.get("homepage").status, "pass");
  assert.equal(first.report.diff.previousScore, null, "first run has no previous run");

  // v2 fixes everything.
  assert.equal(second.report.counts.fail, 0, "v2 must have zero fails");
  for (const c of second.report.checks) {
    assert.equal(c.status, "pass", `v2 check ${c.id} should pass, got ${c.status}: ${c.detail}`);
  }

  assert.ok(
    first.report.score < second.report.score,
    `v1 score ${first.report.score} must be below v2 score ${second.report.score}`
  );

  // Diff: the fixed checks resolve, nothing regresses.
  const resolvedIds = second.report.diff.resolved.map((r) => r.id);
  for (const id of ["hreflang", "internal-links", "contact-cta", "meta-description", "analytics", "sitemap", "image-alt", "footer"]) {
    assert.ok(resolvedIds.includes(id), `diff should list ${id} as resolved`);
  }
  assert.deepEqual(second.report.diff.regressions, []);
  assert.equal(second.report.diff.previousScore, first.report.score);
  assert.equal(second.report.diff.scoreDelta, second.report.score - first.report.score);

  // Report files and state were written.
  const reportMd = await readFile(path.join(tmp, "report-v2", "report.md"), "utf8");
  assert.match(reportMd, /Score: \d+\/100/);
  const reportJson = JSON.parse(await readFile(path.join(tmp, "report-v1", "report.json"), "utf8"));
  assert.equal(reportJson.baseUrl, baseUrl);
  const state = JSON.parse(await readFile(statePath, "utf8"));
  assert.equal(state.sites[baseUrl].runs.length, 2);
});

test("score weights fails heavier than warns", () => {
  const base = [
    { id: "a", status: "pass", weight: 10 },
    { id: "b", status: "pass", weight: 10 },
  ];
  assert.equal(computeScore(base), 100);
  assert.equal(computeScore([{ ...base[0], status: "warn" }, base[1]]), 95);
  assert.equal(computeScore([{ ...base[0], status: "fail" }, base[1]]), 90);
});

test("diff flags a regression when a passing check starts failing", () => {
  const previous = { score: 100, checks: [{ id: "hreflang", status: "pass" }] };
  const current = { score: 88, checks: [{ id: "hreflang", status: "fail" }] };
  const diff = diffRuns(previous, current);
  assert.deepEqual(diff.regressions, [{ id: "hreflang", from: "pass", to: "fail" }]);
  assert.deepEqual(diff.resolved, []);
  assert.equal(diff.scoreDelta, -12);
});

test("static server returns 404 and blocks path traversal", async () => {
  const server = createStaticServer(siteV1);
  const port = await listen(server);
  try {
    const missing = await fetch(`http://127.0.0.1:${port}/nope.html`);
    assert.equal(missing.status, 404);
    await missing.text();

    const traversal = await fetch(`http://127.0.0.1:${port}/..%2f..%2fpackage.json`);
    assert.ok([403, 404].includes(traversal.status));
    await traversal.text();

    const home = await fetch(`http://127.0.0.1:${port}/`);
    assert.equal(home.status, 200);
    assert.match(home.headers.get("content-type"), /text\/html/);
    await home.text();
  } finally {
    await close(server);
  }
});
