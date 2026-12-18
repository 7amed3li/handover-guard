#!/usr/bin/env node
export * from "../skills/handover-guard/scripts/audit.mjs";
import { main } from "../skills/handover-guard/scripts/audit.mjs";
import path from "node:path";
import { pathToFileURL } from "node:url";

const invokedDirectly =
  process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (invokedDirectly) {
  main().catch((err) => { console.error(err); process.exit(2); });
}
