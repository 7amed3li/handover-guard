---
name: handover-guard
description: Audit a client website before handover, catch broken language pages and dead links, and diff each run against the last to flag regressions.
user-invocable: true
command-dispatch: tool
command-tool: handover_guard
command-arg-mode: raw
metadata:
  openclaw:
    requires:
      bins: ["node"]
---

# Handover Guard

Audit a client website before handover, then diff the result against the
previous run for the same URL so regressions are impossible to miss. The
audit itself is a zero-dependency Node.js script; this skill tells the
agent how to run it and how to report what it finds.

## When to use

- The user is about to hand a finished website over to a client and wants
  a final check.
- The user just shipped fixes or a redesign and wants to know whether
  anything that used to work broke.
- The user asks "is the site ready", "did anything break", or "check the
  language pages" about a site they own or maintain.
- A multilingual site is involved. Broken hreflang alternates are the
  defect this skill exists to catch: the English page looks fine while a
  language version quietly returns 404.

Do not use it for performance tuning, SEO strategy, or content review.
It checks handover basics only: reachability, language alternates,
internal links, contact call to action, analytics, sitemap, robots,
image alt text, footer year, title, meta description, and the html lang
attribute.

## Workflow

1. Confirm the base URL with the user if it is not already clear, for
   example `https://client-site.example/`. Only audit a URL the user owns
   or has explicit permission to check (see Boundaries).
2. Run the audit script from this skill's folder:

   ```bash
   node {baseDir}/scripts/audit.mjs <baseUrl> --label <short-name>
   ```

   Use a short, stable label per client, for example `--label saray-table`.
   The script writes `report.json` and `report.md` under
   `./reports/<label>-<timestamp>/` in the current working directory and
   appends the run to `./handover-state.json`, keyed by base URL. Pass
   `--state <path>` or `--out <dir>` only when the user asks for a
   specific location. Keep the same state file across runs for a client,
   or the diff against the previous run is lost.
3. Read the JSON report named on the final `REPORT=` line of stdout.
   The machine-readable summary line looks like
   `SCORE=<n> REGRESSIONS=<n> RESOLVED=<n> REPORT=<path>`. Exit code 0
   means no failed checks, 1 means at least one check failed, 2 means a
   usage error or the homepage could not be reached at all. On exit
   code 2, tell the user the site could not be reached and stop; do not
   guess at results.
4. Compare with the previous run using the `diff` object in the report.
   It already lists regressions (a check that moved from pass to warn or
   fail, or warn to fail), resolved checks (the reverse), and the score
   delta. On the first run for a URL there is no previous run; say so
   plainly instead of implying a comparison happened.
5. Present the result in this order:
   - The score out of 100 and the pass, warn, fail counts.
   - Regressions first, before anything else. A regression means the
     latest change broke something that worked, and that is the most
     urgent fact in the report.
   - Resolved checks, so the user sees their fixes landed.
   - The top fixes: every fail, then the warns that matter for this
     client, each with the evidence from the report (the dead URL, the
     stale year, the missing tag). Quote evidence, do not paraphrase it
     into something vaguer.
   - The path to `report.md` for the full table.
6. Never edit the client site, its repository, or its deployment to fix
   findings unless the user explicitly approves that specific fix.
   Reporting defects is this skill's job; changing a client's live site
   is a separate decision the user makes.
7. After the user says fixes are deployed, ask before re-running the
   audit. A re-run appends a new entry to the state file and becomes
   the baseline for the next diff, so the user should decide when a run
   counts.

## Output format

Keep the report short enough to read in a chat message. Example shape
(numbers here are illustrative, always use the real report values):

```text
Handover Guard: saray-table, score 44/100 (4 pass, 4 warn, 4 fail)

Regressions: none. This is the first recorded run for this URL.

Fails:
- hreflang: the Arabic alternate returns 404.
- internal-links: /menu-old.html returns 404.
- contact-cta: no tel:, wa.me, or mailto: link on the homepage.
- meta-description: missing on the homepage.

Warns worth fixing before handover:
- analytics: no tag found, the owner gets no visitor numbers.
- footer: copyright year is stale.

Full report: reports/saray-table-<timestamp>/report.md
```

After a fix round, lead with the delta instead:

```text
Handover Guard: saray-table, score 100/100 (12 pass, 0 warn, 0 fail), up 56 from the previous run.
Regressions: none. Resolved: hreflang, internal-links, contact-cta, meta-description, analytics, sitemap, image-alt, footer.
```

## Boundaries

- Only audit URLs the user owns or has given permission to check. The
  crawl stays on the same origin and stops at 60 URLs, but it is still
  traffic against someone's server; do not point it at third-party
  sites for curiosity or comparison.
- Demos and examples must use mock data: fictional businesses, fake
  phone numbers, and placeholder analytics IDs. Never paste a real
  client's URL, phone number, or analytics ID into a demo, a report
  shared outside the project, or a public post.
- The audit is read-only. It fetches pages; it never submits forms,
  logs in, or changes anything on the target site.
- Do not invent numbers. Every figure in your summary (score, counts,
  dead URLs, years) comes from the JSON report of the run you just did.
- If a check warns about something that is intentional for this client
  (for example, no analytics because the owner declined it), note that
  and move on. Do not nag about the same accepted warn on every run;
  mention it once per report, in the warns list, without drama.
