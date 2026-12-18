import { definePluginEntry } from "openclaw/plugin-sdk/plugin-entry";
import { Type } from "typebox";
import { runAudit } from "./skills/handover-guard/scripts/audit.mjs";

function parseCommand(command) {
  const tokens = String(command || "").trim().split(/\s+/).filter(Boolean);
  const params = {};
  for (let i = 0; i < tokens.length; i += 1) {
    if (tokens[i] === "--label" && tokens[i + 1]) {
      params.label = tokens[i + 1];
      i += 1;
    } else if (!params.url) {
      params.url = tokens[i];
    }
  }
  return params;
}

export default definePluginEntry({
  id: "handover-guard",
  name: "Handover Guard",
  description: "Audit a client website before handover and diff each run against the previous one.",
  register(api) {
    api.registerTool({
      name: "handover_guard",
      description:
        "Audit a website the user owns before handover. Checks reachability, title, meta description, hreflang alternates, internal links, contact CTA, analytics, sitemap, robots, image alt text, footer year, and html lang. Diffs against the previous run for the same URL and reports regressions first.",
      parameters: Type.Object({
        url: Type.Optional(Type.String({ description: "Base URL to audit, for example https://client-site.example/" })),
        label: Type.Optional(Type.String({ description: "Short stable client label for report folders" })),
        command: Type.Optional(Type.String({ description: "Raw slash-command arguments" })),
      }),
      outputSchema: Type.Object(
        {
          score: Type.Number(),
          pass: Type.Number(),
          warn: Type.Number(),
          fail: Type.Number(),
          regressions: Type.Array(Type.String()),
          resolved: Type.Array(Type.String()),
          reportPath: Type.String(),
        },
        { additionalProperties: false },
      ),
      async execute(_id, params) {
        const parsed = params.url ? params : parseCommand(params.command);
        if (!parsed.url) throw new Error("handover_guard needs a URL, for example /handover-guard https://client-site.example/");
        const { report, reportMdPath } = await runAudit({
          baseUrl: parsed.url,
          label: parsed.label || undefined,
        });
        const regressions = report.diff.regressions.map((r) => `${r.id}: ${r.from} to ${r.to}`);
        const resolved = report.diff.resolved.map((r) => `${r.id}: ${r.from} to ${r.to}`);
        const details = {
          score: report.score,
          pass: report.counts.pass,
          warn: report.counts.warn,
          fail: report.counts.fail,
          regressions,
          resolved,
          reportPath: reportMdPath,
        };
        const lines = [
          `Handover Guard: ${report.label}, score ${report.score}/100 (${report.counts.pass} pass, ${report.counts.warn} warn, ${report.counts.fail} fail)`,
          regressions.length ? `Regressions: ${regressions.join("; ")}` : "Regressions: none",
          resolved.length ? `Resolved: ${resolved.join("; ")}` : "Resolved: none",
          ...report.checks.filter((c) => c.status !== "pass").map((c) => `${c.status.toUpperCase()} ${c.id}: ${c.detail}`),
          `Full report: ${reportMdPath}`,
        ];
        return { content: [{ type: "text", text: lines.join("\n") }], details };
      },
    });
  },
});
