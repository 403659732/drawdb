// Local drawDB backend — the subset of the drawDB API that drawdb-mcp talks to.
//
//   GET  /api/v1/diagrams            -> { diagrams: [{ id, name, database, updatedAt }] }
//   GET  /api/v1/diagrams/:id/schema -> DiagramSchema (404 when unknown)
//   PUT  /api/v1/diagrams/:id/schema -> DiagramSchema (whole-document write)
//   DELETE /api/v1/diagrams/:id
//
// Auth mirrors the hosted API: an `X-API-Key` (or `Authorization: Bearer`)
// header is required when DRAWDB_API_KEY is set. That is off by default so the
// browser editor can talk to it as well; the listener is bound to loopback.
//
// Storage is one JSON file per diagram under ./data/diagrams.

import { createServer } from "node:http";
import {
  mkdir,
  readFile,
  readdir,
  writeFile,
  unlink,
  stat,
} from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const dataDir = process.env.DRAWDB_DATA_DIR || join(here, "data", "diagrams");
const port = Number(process.env.PORT) || 5000;
const host = process.env.HOST || "127.0.0.1";
const requiredApiKey = process.env.DRAWDB_API_KEY || "";
const bodyLimit = 32 * 1024 * 1024;

const json = (res, status, payload) => {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(body),
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Headers": "Authorization, Content-Type, X-API-Key",
    "Access-Control-Allow-Methods": "GET, PUT, DELETE, OPTIONS",
  });
  res.end(body);
};

const noContent = (res, status = 204) => {
  res.writeHead(status, {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Headers": "Authorization, Content-Type, X-API-Key",
    "Access-Control-Allow-Methods": "GET, PUT, DELETE, OPTIONS",
  });
  res.end();
};

const keyFrom = (req) =>
  (req.headers.authorization || "").match(/^Bearer\s+(.+)$/i)?.[1]?.trim() ||
  (req.headers["x-api-key"] || "").trim();

const authorized = (req) => !requiredApiKey || keyFrom(req) === requiredApiKey;

const fileFor = (id) => join(dataDir, `${id}.json`);

const readJson = async (path) => {
  try {
    return JSON.parse(await readFile(path, "utf8"));
  } catch (err) {
    if (err.code === "ENOENT") return null;
    throw err;
  }
};

const writeJson = async (path, value) => {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, `${JSON.stringify(value, null, 2)}\n`, "utf8");
};

const readBody = (req) =>
  new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > bodyLimit) {
        reject(new Error("request body too large"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      try {
        resolve(
          chunks.length
            ? JSON.parse(Buffer.concat(chunks).toString("utf8"))
            : null,
        );
      } catch (err) {
        reject(err);
      }
    });
    req.on("error", reject);
  });

const summarise = (id, schema) => ({
  id,
  name: schema.name || schema.title || "Untitled diagram",
  database: schema.database || "generic",
  updatedAt:
    schema.lastModified || schema.updatedAt || new Date(0).toISOString(),
});

async function listDiagrams() {
  let entries;
  try {
    entries = await readdir(dataDir);
  } catch (err) {
    if (err.code === "ENOENT") return [];
    throw err;
  }

  const diagrams = [];
  for (const entry of entries) {
    if (!entry.endsWith(".json")) continue;
    const id = entry.slice(0, -".json".length);
    const schema = await readJson(join(dataDir, entry));
    if (schema) diagrams.push(summarise(id, schema));
  }
  return diagrams.sort((a, b) =>
    String(b.updatedAt).localeCompare(String(a.updatedAt)),
  );
}

const server = createServer(async (req, res) => {
  const url = new URL(
    req.url || "/",
    `http://${req.headers.host || "localhost"}`,
  );
  const { pathname } = url;

  if (req.method === "OPTIONS") return noContent(res);

  if (pathname === "/health") return json(res, 200, { status: "ok" });

  if (!pathname.startsWith("/api/v1/")) {
    return json(res, 404, { error: "not found" });
  }

  if (!authorized(req)) {
    return json(res, 401, { error: "invalid or missing API key" });
  }

  try {
    if (pathname === "/api/v1/diagrams" && req.method === "GET") {
      return json(res, 200, { diagrams: await listDiagrams() });
    }

    const match = pathname.match(/^\/api\/v1\/diagrams\/([^/]+)(\/schema)?$/);
    if (!match) return json(res, 404, { error: "not found" });

    const id = decodeURIComponent(match[1]);
    if (!/^[A-Za-z0-9_-]+$/.test(id)) {
      return json(res, 400, { error: "invalid diagram id" });
    }
    const path = fileFor(id);

    if (req.method === "GET" && match[2]) {
      const schema = await readJson(path);
      if (!schema) return json(res, 404, { error: "diagram not found" });
      return json(res, 200, schema);
    }

    if (req.method === "PUT" && match[2]) {
      const body = await readBody(req);
      if (!body || typeof body !== "object") {
        return json(res, 400, { error: "schema must be a JSON object" });
      }
      const schema = { ...body, id: body.id ?? id };
      if (!schema.lastModified) schema.lastModified = new Date().toISOString();
      await writeJson(path, schema);
      return json(res, 200, schema);
    }

    if (req.method === "DELETE" && !match[2]) {
      try {
        await stat(path);
      } catch {
        return json(res, 404, { error: "diagram not found" });
      }
      await unlink(path);
      return noContent(res);
    }

    return json(res, 405, { error: "method not allowed" });
  } catch (err) {
    console.error("local-api error:", err);
    return json(res, 500, { error: err?.message || "internal error" });
  }
});

await mkdir(dataDir, { recursive: true });

server.listen(port, host, () => {
  console.log(`drawDB local API on http://${host}:${port} (data: ${dataDir})`);
  if (!requiredApiKey)
    console.log("DRAWDB_API_KEY unset — requests are not authenticated");
});
