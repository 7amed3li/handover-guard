# Handover Guard

An OpenClaw plugin and skill plus a zero-dependency Node.js CLI that audits a client
website before handover, and diffs every run against the previous run for
the same URL so regressions cannot hide.

## The problem

I build multilingual websites for small businesses: restaurants, tour
guides, clinics. The sites ship in several languages, and the defects
that hurt are boring ones. The English homepage looks perfect while the
Arabic version returns 404. The analytics tag never made it into the
production build, so the owner has no visitor numbers and nobody notices
for a month. The menu link still points at last season's page. The
footer says 2024 on a site handed over in 2026, so it looks abandoned on
day one. There is no tap-to-call or WhatsApp button, so a visitor who
wants to book has to copy a number by hand.

None of these need a human eye. They need a checklist that actually runs,
and a memory of what passed last time. That second part is the point of
Handover Guard: a single audit tells you what is broken, the diff tells
you what your last change broke.

## What it checks

Twelve checks, each reported as pass, warn, or fail, with evidence:

1. Homepage reachable, with its HTTP status.
2. Page title present (warns over 60 characters).
3. Meta description present.
4. Hreflang alternates: every declared language URL is fetched, and any
   non-200 response fails the check.
5. Internal links: a same-origin crawl capped at 60 URLs, listing every
   broken one.
6. Contact call to action: a `tel:`, `wa.me`, or `mailto:` link.
7. Analytics tag: Google Analytics, Plausible, Vercel Web Analytics, or
   Umami (warns when missing).
8. `sitemap.xml` reachable (warns when missing).
9. `robots.txt` reachable (warns when missing).
10. Homepage images missing alt text, counted.
11. Footer present, with a copyright year equal to the current year.
12. `lang` attribute on the html element.

The score runs 0 to 100. Each check has a weight (internal links and
homepage reachability weigh most), a fail loses the full weight, a warn
loses half.

## How the diff works

Every run appends to a state file (`handover-state.json` by default),
keyed by base URL. The next run for the same URL compares check by check:

- Regressions: a check that moved from pass to warn or fail, or from
  warn to fail. These print first, because "your fix broke something
  that worked" is the most urgent sentence in any report.
- Resolved: the reverse movement, so fixed defects get credit.
- Score delta against the previous run.

Each run also writes `report.json` and `report.md` into
`reports/<label>-<timestamp>/`, so there is a readable record to send a
client and a machine-readable one for the agent.

## The OpenClaw plugin and skill

The plugin registers a native `handover_guard` tool with OpenClaw. The skill at `skills/handover-guard/SKILL.md` tells the agent when to reach for it and how to present the result. The skill also declares direct tool dispatch, so on channel messages `/handover-guard <url> --label <name>` routes straight to the tool. It covers when to audit (before
handover, after shipping fixes, when a client asks whether anything
broke), the exact CLI command as a fallback, how to read the JSON
report, and how to present it: score first, regressions before
everything else, then resolved checks, then the top fixes with evidence
quoted from the report.

Two boundaries are written into the skill on purpose. The agent never
edits the client site to fix findings without the user's explicit
approval for that specific fix, and it asks before re-running after
fixes, because every run becomes the new baseline for the next diff.
It also only audits URLs the user owns or has permission to check, and
demos use fictional businesses with fake phone numbers and placeholder
analytics IDs.

## Quick start

Install the plugin and skill into OpenClaw 2026.12.14 or newer:

```bash
openclaw plugins install ./handover-guard --accept-capabilities
openclaw skills install ./handover-guard/skills/handover-guard --as handover-guard
openclaw plugins inspect handover-guard --runtime
openclaw skills info handover-guard
```

Then ask your agent to audit a site you own, or send
`/handover-guard https://your-site.example/ --label my-client` on a
channel message.

The standalone CLI requires Node.js 20 or newer and uses only the
standard library and global `fetch`.

Audit any site you own:

```bash
node scripts/audit.mjs https://your-site.example/ --label my-client
```

Options: `--state <path>` for the run-history file, `--out <dir>` for
the report folder, `--label <name>` for a stable client name. Exit code
is 0 when no check fails, 1 when at least one fails, and 2 on a usage
error or an unreachable homepage. The last line of stdout is
machine-readable:

```text
SCORE=44 REGRESSIONS=0 RESOLVED=0 REPORT=/path/to/report.md
```

## Demo

The demo uses a fictional restaurant, Saray Table, in two versions.
Version 1 has planted defects: the Arabic page declared in hreflang does
not exist, the menu link is dead, there is no analytics tag, no contact
button, no sitemap, no meta description, two images without alt text,
and a 2024 footer. Version 2 fixes all of it.

```bash
npm run demo
```

The script serves version 1 on port 4173, audits it, swaps in version 2
on the same port (so the base URL is identical and the diff applies),
and audits again. From an actual run of that script:

- Version 1 scored 44/100: 4 pass, 4 warn, 4 fail. The fails were
  meta-description, hreflang (the Arabic alternate returned 404),
  internal-links (1 broken URL out of 3 crawled), and contact-cta.
- Version 2 scored 100/100: 12 pass, 0 warn, 0 fail, with 4 same-origin
  URLs crawled and none broken.
- The diff reported a score delta of +56, 8 resolved checks, and 0
  regressions.

Sample output from that same run is committed under `examples/`
(`report-v1.md`, `report-v2.md`, `state.json`), so you can read the
report format without running anything.

## Tests

```bash
npm test
```

Four tests, using `node --test` and temporary directories. The main one
serves both fixture versions on the same port, audits each against the
same state file, and asserts that version 1 fails the hreflang, broken
link, and contact checks, that version 2 has zero fails, that the fixed
checks show up as resolved with no regressions, and that the state file
holds both runs. The others cover score weighting, regression detection,
and the static server's 404 and path traversal handling. All 4 pass.

## Project layout

```text
index.js                         OpenClaw plugin entry, registers handover_guard
openclaw.plugin.json             plugin manifest
skills/handover-guard/SKILL.md   the OpenClaw skill
skills/handover-guard/scripts/   the self-contained audit CLI
scripts/audit.mjs                repo-level wrapper for tests and demo
scripts/serve.mjs                tiny static server for the fixtures
fixtures/site-v1/                Saray Table with planted defects
fixtures/site-v2/                Saray Table with every defect fixed
tests/audit.test.mjs             node --test suite
demo/run-demo.sh                 the two-run demo described above
examples/                        real sample reports and state file
```

## Limits, stated plainly

- The crawl and most checks start from the homepage. A defect that only
  exists on a deep page (a missing alt text on page 40, a stale footer
  in one language template) can slip past. The hreflang check does
  fetch every declared language version, which covers the failure mode
  that matters most for multilingual handovers.
- Checks read server-rendered HTML. A site that injects its analytics
  tag or contact button with client-side JavaScript after load may warn
  or fail here even though a browser would show it.
- Analytics detection is pattern matching on known tag shapes. An
  unusual setup can be missed, which is why a missing tag warns instead
  of failing.
- The score weights are my judgement from client work, not a standard.
  They live in one table at the top of `skills/handover-guard/scripts/audit.mjs` if you want
  different ones.

## License

MIT. Copyright (c) 2026 Hamed Mohamed Abdelalim Kamel.
