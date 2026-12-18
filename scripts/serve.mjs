#!/usr/bin/env node
// Tiny static file server for the demo fixtures. Zero dependencies.

import { createServer } from "node:http";
import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";

const CONTENT_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".xml": "application/xml; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
};

export function createStaticServer(rootDir) {
  const root = path.resolve(rootDir);
  return createServer(async (req, res) => {
    try {
      const url = new URL(req.url || "/", "http://localhost");
      let pathname = decodeURIComponent(url.pathname);
      if (pathname.endsWith("/")) pathname += "index.html";

      const filePath = path.resolve(root, "." + pathname);
      // Path traversal guard: the resolved path must stay inside root.
      if (filePath !== root && !filePath.startsWith(root + path.sep)) {
        res.writeHead(403, { "content-type": "text/plain; charset=utf-8" });
        res.end("Forbidden");
        return;
      }

      let target = filePath;
      const info = await stat(target).catch(() => null);
      if (info && info.isDirectory()) {
        target = path.join(target, "index.html");
      }
      const body = await readFile(target).catch(() => null);
      if (body === null) {
        res.writeHead(404, { "content-type": "text/html; charset=utf-8" });
        res.end("<!doctype html><html lang=\"en\"><head><title>404 Not Found</title></head><body><h1>404 Not Found</h1></body></html>");
        return;
      }
      const type = CONTENT_TYPES[path.extname(target).toLowerCase()] || "application/octet-stream";
      res.writeHead(200, { "content-type": type });
      res.end(req.method === "HEAD" ? undefined : body);
    } catch {
      res.writeHead(500, { "content-type": "text/plain; charset=utf-8" });
      res.end("Internal Server Error");
    }
  });
}

const invokedDirectly =
  process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (invokedDirectly) {
  const dir = process.argv[2];
  const port = Number(process.argv[3]);
  if (!dir || !Number.isInteger(port) || port < 0 || port > 65535) {
    console.error("Usage: node scripts/serve.mjs <dir> <port>");
    process.exit(2);
  }
  const server = createStaticServer(dir);
  server.listen(port, () => {
    console.log(`Serving ${path.resolve(dir)} at http://127.0.0.1:${server.address().port}/`);
  });
}
