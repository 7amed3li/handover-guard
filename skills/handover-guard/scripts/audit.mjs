#!/usr/bin/env node
// Handover Guard: audit a client website before handover and diff against
// the previous run for the same base URL. Zero dependencies, Node >= 20.

import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";

const FETCH_TIMEOUT_MS = 8000;
const CRAWL_CAP = 60;

// Weights add up to 100. A fail loses the full weight, a warn loses half.
const WEIGHTS = {
  homepage: 15,
  title: 8,
  "meta-description": 8,
  hreflang: 12,
  "internal-links": 15,
  "contact-cta": 10,
  analytics: 7,
  sitemap: 5,
  robots: 5,
  "image-alt": 5,
  footer: 5,
  "html-lang": 5,
};

const ANALYTICS_PATTERNS = [
  { name: "Google Analytics (gtag)", re: /googletagmanager\.com\/gtag\/js|gtag\s*\(/i },
  { name: "Plausible", re: /plausible\.io\/js/i },
  { name: "Vercel Web Analytics", re: /\/_vercel\/insights/i },
  { name: "Umami", re: /umami/i },
];

async function fetchPage(url) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      redirect: "follow",
      // connection: close keeps a re-run against a restarted server (the
      // demo swaps fixture versions on one port) from reusing a dead
      // pooled socket.
      headers: { "user-agent": "handover-guard/1.0", connection: "close" },
    });
    const body = await res.text();
    return { url, status: res.status, ok: res.ok, body, error: null };
  } catch (err) {
    return { url, status: 0, ok: false, body: "", error: String(err?.cause?.message || err?.message || err) };
  } finally {
    clearTimeout(timer);
  }
}

function check(id, title, status, detail, evidence = "") {
  return { id, title, status, detail, evidence, weight: WEIGHTS[id] ?? 0 };
}

function attr(tag, name) {
  const m = tag.match(new RegExp(`${name}\\s*=\\s*("([^"]*)"|'([^']*)'|([^\\s>]+))`, "i"));
  return m ? (m[2] ?? m[3] ?? m[4] ?? "") : null;
}

function extractHreflangs(html, baseUrl) {
  const out = [];
  for (const tag of html.match(/<link\b[^>]*>/gi) || []) {
    if (!/rel\s*=\s*["']?alternate/i.test(tag)) continue;
    const lang = attr(tag, "hreflang");
    const href = attr(tag, "href");
    if (!lang || !href) continue;
    try {
      out.push({ lang, url: new URL(href, baseUrl).href });
    } catch {
      // Ignore malformed hrefs; the crawl check will surface broken anchors.
    }
  }
  return out;
}

function extractAnchors(html, baseUrl) {
  const urls = [];
  for (const tag of html.match(/<a\b[^>]*>/gi) || []) {
    const href = attr(tag, "href");
    if (!href) continue;
    if (/^(mailto:|tel:|javascript:|#)/i.test(href)) continue;
    try {
      const u = new URL(href, baseUrl);
      u.hash = "";
      urls.push(u.href);
    } catch {
      // Ignore malformed hrefs.
    }
  }
  return urls;
}

async function crawlInternalLinks(baseUrl, homepageHtml) {
  const origin = new URL(baseUrl).origin;
  const seen = new Map(); // url -> status
  const queue = [];
  const queued = new Set();

  const enqueue = (url) => {
    if (new URL(url).origin !== origin) return;
    if (seen.has(url) || queued.has(url)) return;
    if (seen.size + queue.length >= CRAWL_CAP) return;
    queued.add(url);
    queue.push(url);
  };

  seen.set(baseUrl, 200);
  for (const url of extractAnchors(homepageHtml, baseUrl)) enqueue(url);

  while (queue.length > 0) {
    const url = queue.shift();
    queued.delete(url);
    if (seen.has(url)) continue;
    const page = await fetchPage(url);
    seen.set(url, page.status);
    const looksHtml = /<html[\s>]/i.test(page.body) || page.body.includes("<a ");
    if (page.ok && looksHtml) {
      for (const next of extractAnchors(page.body, url)) enqueue(next);
    }
  }

  const broken = [...seen.entries()]
    .filter(([url, status]) => url !== baseUrl && (status >= 400 || status === 0))
    .map(([url, status]) => ({ url, status }));
  return { checked: seen.size, broken };
}

export function computeScore(checks) {
  let score = 100;
  for (const c of checks) {
    if (c.status === "fail") score -= c.weight;
    else if (c.status === "warn") score -= c.weight / 2;
  }
  return Math.max(0, Math.round(score));
}

export function diffRuns(previous, current) {
  if (!previous) {
    return { regressions: [], resolved: [], scoreDelta: null, previousScore: null };
  }
  const prevById = new Map(previous.checks.map((c) => [c.id, c.status]));
  const regressions = [];
  const resolved = [];
  for (const c of current.checks) {
    const before = prevById.get(c.id);
    if (!before || before === c.status) continue;
    if (before === "pass" && (c.status === "warn" || c.status === "fail")) {
      regressions.push({ id: c.id, from: before, to: c.status });
    } else if ((before === "warn" || before === "fail") && c.status === "pass") {
      resolved.push({ id: c.id, from: before, to: c.status });
    } else if (before === "warn" && c.status === "fail") {
      regressions.push({ id: c.id, from: before, to: c.status });
    } else if (before === "fail" && c.status === "warn") {
      resolved.push({ id: c.id, from: before, to: c.status });
    }
  }
  return {
    regressions,
    resolved,
    scoreDelta: current.score - previous.score,
    previousScore: previous.score,
  };
}

async function readState(statePath) {
  try {
    const raw = await readFile(statePath, "utf8");
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === "object" && parsed.sites) return parsed;
    return { version: 1, sites: {} };
  } catch {
    return { version: 1, sites: {} };
  }
}

function renderMarkdown(report) {
  const icon = { pass: "PASS", warn: "WARN", fail: "FAIL" };
  const lines = [];
  lines.push(`# Handover Guard report: ${report.label}`);
  lines.push("");
  lines.push(`- Base URL: ${report.baseUrl}`);
  lines.push(`- Run at: ${report.timestamp}`);
  lines.push(`- Score: ${report.score}/100`);
  lines.push(
    `- Checks: ${report.counts.pass} pass, ${report.counts.warn} warn, ${report.counts.fail} fail (of ${report.checks.length})`
  );
  if (report.diff.previousScore !== null) {
    const sign = report.diff.scoreDelta > 0 ? "+" : "";
    lines.push(`- Previous score: ${report.diff.previousScore}/100 (${sign}${report.diff.scoreDelta})`);
  } else {
    lines.push("- Previous score: none, this is the first recorded run for this URL");
  }
  lines.push("");
  lines.push("## Regressions since the previous run");
  lines.push("");
  if (report.diff.regressions.length === 0) {
    lines.push("None.");
  } else {
    for (const r of report.diff.regressions) lines.push(`- ${r.id}: ${r.from} to ${r.to}`);
  }
  lines.push("");
  lines.push("## Resolved since the previous run");
  lines.push("");
  if (report.diff.resolved.length === 0) {
    lines.push("None.");
  } else {
    for (const r of report.diff.resolved) lines.push(`- ${r.id}: ${r.from} to ${r.to}`);
  }
  lines.push("");
  lines.push("## Checks");
  lines.push("");
  lines.push("| Status | Check | Detail |");
  lines.push("| --- | --- | --- |");
  for (const c of report.checks) {
    const detail = c.evidence ? `${c.detail} Evidence: ${c.evidence}` : c.detail;
    lines.push(`| ${icon[c.status]} | ${c.title} | ${detail.replace(/\|/g, "\\|")} |`);
  }
  lines.push("");
  return lines.join("\n");
}

/**
 * Run one audit.
 * options: { baseUrl, statePath, outDir, label }
 * Returns { report, reportDir, reportJsonPath, reportMdPath }.
 * Throws on a fatal network error (homepage unreachable).
 */
export async function runAudit(options) {
  const baseUrl = new URL(options.baseUrl).href;
  const label = options.label || new URL(baseUrl).hostname;
  const statePath = options.statePath || path.resolve("handover-state.json");
  const timestamp = new Date().toISOString();
  const stamp = timestamp.replace(/[:.]/g, "-");
  const outDir = options.outDir || path.resolve("reports", `${label}-${stamp}`);

  const home = await fetchPage(baseUrl);
  if (home.status === 0) {
    const err = new Error(`Homepage unreachable: ${baseUrl} (${home.error})`);
    err.code = "NETWORK_FATAL";
    throw err;
  }
  const html = home.body;
  const checks = [];

  // 1. Homepage reachable
  checks.push(
    home.status >= 200 && home.status < 400
      ? check("homepage", "Homepage reachable", "pass", `Homepage returned HTTP ${home.status}.`, baseUrl)
      : check("homepage", "Homepage reachable", "fail", `Homepage returned HTTP ${home.status}.`, baseUrl)
  );

  // 2. Title
  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const title = titleMatch ? titleMatch[1].trim().replace(/\s+/g, " ") : "";
  if (!title) {
    checks.push(check("title", "Page title", "fail", "No title element found on the homepage."));
  } else if (title.length > 60) {
    checks.push(
      check("title", "Page title", "warn", `Title is ${title.length} characters, over the 60 character guideline.`, title)
    );
  } else {
    checks.push(check("title", "Page title", "pass", `Title present (${title.length} characters).`, title));
  }

  // 3. Meta description
  let metaDescription = "";
  for (const tag of html.match(/<meta\b[^>]*>/gi) || []) {
    if (/name\s*=\s*["']description["']/i.test(tag)) metaDescription = attr(tag, "content") || "";
  }
  checks.push(
    metaDescription.trim()
      ? check("meta-description", "Meta description", "pass", "Meta description present.", metaDescription.trim())
      : check("meta-description", "Meta description", "fail", "No meta description on the homepage.")
  );

  // 4. Hreflang alternates
  const alternates = extractHreflangs(html, baseUrl);
  if (alternates.length === 0) {
    checks.push(
      check("hreflang", "Hreflang alternates", "warn", "No hreflang alternates found. Fine for a single-language site, a problem for a multilingual one.")
    );
  } else {
    const results = [];
    for (const alt of alternates) {
      const page = alt.url === baseUrl ? home : await fetchPage(alt.url);
      results.push({ ...alt, status: page.status });
    }
    const dead = results.filter((r) => r.status !== 200);
    const evidence = results.map((r) => `${r.lang} ${r.url} -> ${r.status}`).join("; ");
    checks.push(
      dead.length === 0
        ? check("hreflang", "Hreflang alternates", "pass", `${alternates.length} hreflang alternates found, all returned HTTP 200.`, evidence)
        : check(
            "hreflang",
            "Hreflang alternates",
            "fail",
            `${alternates.length} hreflang alternates found, ${dead.length} did not return HTTP 200: ${dead.map((d) => `${d.lang} (${d.status})`).join(", ")}.`,
            evidence
          )
    );
  }

  // 5. Internal links
  const crawl = await crawlInternalLinks(baseUrl, html);
  checks.push(
    crawl.broken.length === 0
      ? check("internal-links", "Internal links", "pass", `Crawled ${crawl.checked} same-origin URLs (cap ${CRAWL_CAP}), none broken.`)
      : check(
          "internal-links",
          "Internal links",
          "fail",
          `Crawled ${crawl.checked} same-origin URLs (cap ${CRAWL_CAP}), ${crawl.broken.length} broken.`,
          crawl.broken.map((b) => `${b.url} -> ${b.status}`).join("; ")
        )
  );

  // 6. Contact CTA
  const ctaKinds = [];
  if (/href\s*=\s*["']tel:/i.test(html)) ctaKinds.push("tel:");
  if (/wa\.me\//i.test(html)) ctaKinds.push("wa.me");
  if (/href\s*=\s*["']mailto:/i.test(html)) ctaKinds.push("mailto:");
  checks.push(
    ctaKinds.length > 0
      ? check("contact-cta", "Contact call to action", "pass", `Contact link found (${ctaKinds.join(", ")}).`)
      : check("contact-cta", "Contact call to action", "fail", "No tel:, wa.me, or mailto: link on the homepage. Visitors have no one-tap way to reach the business.")
  );

  // 7. Analytics
  const analytics = ANALYTICS_PATTERNS.filter((p) => p.re.test(html)).map((p) => p.name);
  checks.push(
    analytics.length > 0
      ? check("analytics", "Analytics tag", "pass", `Analytics found: ${analytics.join(", ")}.`)
      : check("analytics", "Analytics tag", "warn", "No analytics tag found (checked Google Analytics, Plausible, Vercel Web Analytics, Umami). The owner will have no visitor numbers after handover.")
  );

  // 8. Sitemap
  const sitemap = await fetchPage(new URL("/sitemap.xml", baseUrl).href);
  checks.push(
    sitemap.status === 200
      ? check("sitemap", "Sitemap", "pass", "sitemap.xml returned HTTP 200.")
      : check("sitemap", "Sitemap", "warn", `sitemap.xml returned HTTP ${sitemap.status}. Search engines will have to discover pages on their own.`)
  );

  // 9. Robots
  const robots = await fetchPage(new URL("/robots.txt", baseUrl).href);
  checks.push(
    robots.status === 200
      ? check("robots", "Robots file", "pass", "robots.txt returned HTTP 200.")
      : check("robots", "Robots file", "warn", `robots.txt returned HTTP ${robots.status}.`)
  );

  // 10. Image alt text
  const imgs = html.match(/<img\b[^>]*>/gi) || [];
  const missingAlt = imgs.filter((tag) => {
    const alt = attr(tag, "alt");
    return alt === null || alt.trim() === "";
  });
  checks.push(
    missingAlt.length === 0
      ? check("image-alt", "Image alt text", "pass", `${imgs.length} images on the homepage, all have alt text.`)
      : check(
          "image-alt",
          "Image alt text",
          "warn",
          `${missingAlt.length} of ${imgs.length} homepage images have no alt text.`,
          missingAlt.map((tag) => attr(tag, "src") || "(no src)").join("; ")
        )
  );

  // 11. Footer and copyright year
  const footerMatch = html.match(/<footer\b[^>]*>([\s\S]*?)<\/footer>/i);
  const currentYear = new Date().getFullYear();
  if (!footerMatch) {
    checks.push(check("footer", "Footer and copyright year", "warn", "No footer element found on the homepage."));
  } else {
    const years = [...footerMatch[1].matchAll(/\b(20\d{2})\b/g)].map((m) => Number(m[1]));
    const year = years.length ? Math.max(...years) : null;
    if (year === null) {
      checks.push(check("footer", "Footer and copyright year", "warn", "Footer present, but no copyright year found in it."));
    } else if (year === currentYear) {
      checks.push(check("footer", "Footer and copyright year", "pass", `Footer present, copyright year is ${year}.`));
    } else {
      checks.push(
        check("footer", "Footer and copyright year", "warn", `Footer present, but the copyright year is ${year}, not ${currentYear}. A stale year makes a freshly handed-over site look abandoned.`)
      );
    }
  }

  // 12. Html lang
  const htmlTag = (html.match(/<html\b[^>]*>/i) || [""])[0];
  const lang = attr(htmlTag, "lang");
  checks.push(
    lang
      ? check("html-lang", "Html lang attribute", "pass", `Html lang attribute is "${lang}".`)
      : check("html-lang", "Html lang attribute", "fail", "No lang attribute on the html element. Screen readers and search engines have to guess the language.")
  );

  const score = computeScore(checks);
  const counts = {
    pass: checks.filter((c) => c.status === "pass").length,
    warn: checks.filter((c) => c.status === "warn").length,
    fail: checks.filter((c) => c.status === "fail").length,
  };

  const state = await readState(statePath);
  const site = state.sites[baseUrl] || { runs: [] };
  const previous = site.runs.length ? site.runs[site.runs.length - 1] : null;
  const currentRun = {
    timestamp,
    label,
    score,
    checks: checks.map((c) => ({ id: c.id, status: c.status })),
  };
  const diff = diffRuns(previous, currentRun);

  const report = { label, baseUrl, timestamp, score, counts, checks, diff };

  await mkdir(outDir, { recursive: true });
  const reportJsonPath = path.join(outDir, "report.json");
  const reportMdPath = path.join(outDir, "report.md");
  await writeFile(reportJsonPath, JSON.stringify(report, null, 2) + "\n", "utf8");
  await writeFile(reportMdPath, renderMarkdown(report), "utf8");

  site.runs.push(currentRun);
  state.sites[baseUrl] = site;
  await mkdir(path.dirname(path.resolve(statePath)), { recursive: true });
  await writeFile(statePath, JSON.stringify(state, null, 2) + "\n", "utf8");

  return { report, reportDir: outDir, reportJsonPath, reportMdPath, statePath };
}

function printSummary({ report, reportMdPath }) {
  const lines = [];
  lines.push(`Handover Guard: ${report.label} (${report.baseUrl})`);
  lines.push(
    `Score ${report.score}/100: ${report.counts.pass} pass, ${report.counts.warn} warn, ${report.counts.fail} fail`
  );
  for (const c of report.checks) {
    if (c.status !== "pass") lines.push(`  ${c.status.toUpperCase()} ${c.id}: ${c.detail}`);
  }
  if (report.diff.previousScore !== null) {
    const sign = report.diff.scoreDelta > 0 ? "+" : "";
    lines.push(`Previous score ${report.diff.previousScore}/100 (${sign}${report.diff.scoreDelta})`);
    for (const r of report.diff.regressions) lines.push(`  REGRESSION ${r.id}: ${r.from} to ${r.to}`);
    for (const r of report.diff.resolved) lines.push(`  RESOLVED ${r.id}: ${r.from} to ${r.to}`);
  } else {
    lines.push("First recorded run for this URL, no diff yet.");
  }
  lines.push(`Report: ${reportMdPath}`);
  lines.push(
    `SCORE=${report.score} REGRESSIONS=${report.diff.regressions.length} RESOLVED=${report.diff.resolved.length} REPORT=${reportMdPath}`
  );
  console.log(lines.join("\n"));
}

function parseArgs(argv) {
  const args = { baseUrl: null, statePath: null, outDir: null, label: null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--state") args.statePath = argv[++i];
    else if (a === "--out") args.outDir = argv[++i];
    else if (a === "--label") args.label = argv[++i];
    else if (a.startsWith("--")) throw new Error(`Unknown flag: ${a}`);
    else if (!args.baseUrl) args.baseUrl = a;
    else throw new Error(`Unexpected argument: ${a}`);
  }
  return args;
}

export async function main() {
  let args;
  try {
    args = parseArgs(process.argv.slice(2));
    if (!args.baseUrl) throw new Error("missing base URL");
    new URL(args.baseUrl);
  } catch (err) {
    console.error(`Usage: node scripts/audit.mjs <baseUrl> [--state <path>] [--out <dir>] [--label <name>]`);
    console.error(String(err.message || err));
    process.exit(2);
  }
  try {
    const result = await runAudit({
      baseUrl: args.baseUrl,
      statePath: args.statePath ? path.resolve(args.statePath) : undefined,
      outDir: args.outDir ? path.resolve(args.outDir) : undefined,
      label: args.label || undefined,
    });
    printSummary(result);
    process.exit(result.report.counts.fail > 0 ? 1 : 0);
  } catch (err) {
    console.error(`Audit failed: ${err.message || err}`);
    process.exit(2);
  }
}

const invokedDirectly =
  process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (invokedDirectly) {
  main().catch((err) => { console.error(err); process.exit(2); });
}
