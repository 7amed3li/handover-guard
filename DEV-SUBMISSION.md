---
title: "Handover Guard: an OpenClaw plugin that audits client sites before handover and diffs every run"
published: true
description: "An OpenClaw plugin and skill that checks multilingual client websites before handover, then diffs each run against the previous one so regressions cannot hide."
tags: openclawchallenge, opensource, webdev, automation
cover_image: https://raw.githubusercontent.com/7amed3li/handover-guard/main/assets/cover.png
---

*This is a submission for the [OpenClaw Challenge: Round 2](https://dev.to/challenges/openclaw-2026-12-16).*

## What it does

I build multilingual websites for small businesses: restaurants, tour guides, clinics. The defects that hurt after handover are boring ones. The English homepage looks perfect while the Arabic version returns 404. The analytics tag never made it into production, so the owner has no visitor numbers and nobody notices for a month. The menu link still points at last season's page. The footer says 2024 on a site handed over in 2026. There is no tap-to-call or WhatsApp button, so a visitor who wants to book has to copy a number by hand.

Handover Guard is an OpenClaw plugin plus skill that audits a client website before handover, then diffs every run against the previous run for the same URL. A single audit tells you what is broken. The diff tells you what your last change broke.

It runs twelve checks, each reported as pass, warn, or fail with evidence:

1. Homepage reachable, with HTTP status
2. Page title present
3. Meta description present
4. Hreflang alternates, every declared language URL fetched
5. Internal links, same-origin crawl capped at 60 URLs
6. Contact call to action: `tel:`, `wa.me`, or `mailto:`
7. Analytics tag: Google Analytics, Plausible, Vercel Web Analytics, or Umami
8. `sitemap.xml` reachable
9. `robots.txt` reachable
10. Homepage images missing alt text, counted
11. Footer present, copyright year current
12. `lang` attribute on the html element

The score runs 0 to 100 with weighted checks. Every run appends to a state file keyed by base URL and writes `report.json` plus `report.md`, so there is a readable record for the client and a machine-readable one for the agent.

## How it works

OpenClaw does the meaningful work in three places:

- The plugin registers a native `handover_guard` tool with OpenClaw, with a typed input and output schema. The agent calls it with a URL and label, and gets back score, pass/warn/fail counts, regressions, resolved checks, and the report path as structured details.
- The skill tells the agent when to reach for the audit, how to read the JSON report, and how to present it: score first, regressions before everything else, then resolved checks, then the top fixes with evidence quoted from the report.
- The skill declares direct tool dispatch, so on channel messages `/handover-guard <url> --label <name>` routes straight to the tool.

Two boundaries are written into the skill on purpose. The agent never edits the client site to fix findings without explicit approval for that specific fix, and it asks before re-running after fixes, because every run becomes the new baseline for the next diff. It also only audits URLs the user owns or has permission to check. The audit is read-only: it fetches pages, never submits forms, logs in, or changes anything on the target site.

I verified it against OpenClaw 2026.12.14 in an isolated home: the plugin installs and loads with the `handover_guard` tool registered, and `openclaw skills info handover-guard` reports the skill Ready, visible to the model, and available as a command.

## Demo

49-second demo video: https://github.com/7amed3li/handover-guard/releases/download/v1.0.0/handover-guard-demo.mp4

The demo uses a fictional restaurant, Saray Table, in two versions on the same URL. Version 1 has planted defects: the Arabic hreflang alternate does not exist, the menu link is dead, no analytics, no contact button, no sitemap, no meta description, two images without alt text, and a 2024 footer.

- Version 1 scored 44/100: 4 pass, 4 warn, 4 fail.
- Version 2 fixed all of it and scored 100/100: 12 pass, 0 warn, 0 fail.
- The diff reported +56, 8 resolved checks, 0 regressions.

Sample reports from a real run are committed under `examples/` in the repo.

## Track

Workshop Wonders. This is a work automation: a skill and plugin that turn a manual, easy-to-skip handover checklist into a repeatable agent workflow with memory of what passed last time. The productivity gain is not the audit itself, it is that regressions surface immediately instead of a month later when the client notices.

## Setup

Repo: https://github.com/7amed3li/handover-guard

```bash
git clone https://github.com/7amed3li/handover-guard.git
openclaw plugins install ./handover-guard --accept-capabilities
openclaw skills install ./handover-guard/skills/handover-guard --as handover-guard
openclaw plugins inspect handover-guard --runtime
openclaw skills info handover-guard
```

Then ask your agent to audit a site you own, or send `/handover-guard https://your-site.example/ --label my-client` on a channel message.

No login or credentials are needed to test it. The standalone CLI and demo need only Node.js 20 or newer:

```bash
cd handover-guard
npm test
npm run demo
```

Tests: 4/4 pass, covering the v1 defects being caught, v2 being clean, the diff resolving them, score weighting, regression detection, and the static server's 404 and path traversal handling.

Limits, stated plainly: checks start from the homepage, so a defect that only exists on a deep page can slip past, although the hreflang check fetches every declared language version. Checks read server-rendered HTML, so a site that injects analytics or its contact button with client-side JavaScript may warn or fail here even though a browser would show it. The score weights are my judgement from client work, not a standard.

Disclosure: I used AI assistance while building this entry. The demo uses a fictional business with fake data. No paid service is required; OpenClaw runs locally and the audit CLI has zero dependencies.
