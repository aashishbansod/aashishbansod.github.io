import { createServer } from "node:http";
import { timingSafeEqual, createHash } from "node:crypto";
import net from "node:net";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";

const LIMITS = new Map([
  ["application/pdf", 10 * 1024 * 1024],
  ["application/zip", 50 * 1024 * 1024],
]);

function digestEqual(a, b) {
  if (!/^[a-f0-9]{64}$/.test(a) || !/^[a-f0-9]{64}$/.test(b)) return false;
  return timingSafeEqual(Buffer.from(a, "hex"), Buffer.from(b, "hex"));
}

function authorized(header, expected) {
  if (!expected || expected.length < 32 || expected.length > 512 || typeof header !== "string" || !header.startsWith("Bearer ")) return false;
  const actual = Buffer.from(header.slice(7));
  const secret = Buffer.from(expected);
  return actual.length === secret.length && timingSafeEqual(actual, secret);
}

export function scanWithClamd(bytes, { host = process.env.CLAMD_HOST || "clamav", port = Number(process.env.CLAMD_PORT || 3310), timeoutMs = 40_000 } = {}) {
  return new Promise((resolve, reject) => {
    const socket = net.createConnection({ host, port });
    const chunks = [];
    let length = 0;
    let finished = false;
    const finish = (err, result) => {
      if (finished) return;
      finished = true;
      socket.destroy();
      if (err) reject(err); else resolve(result);
    };
    socket.setTimeout(timeoutMs, () => finish(new Error("ClamAV scan timed out")));
    socket.once("error", error => finish(error));
    socket.once("connect", () => {
      socket.write(Buffer.from("zINSTREAM\0", "ascii"));
      for (let offset = 0; offset < bytes.length; offset += 1024 * 1024) {
        const data = bytes.subarray(offset, Math.min(bytes.length, offset + 1024 * 1024));
        const size = Buffer.allocUnsafe(4);
        size.writeUInt32BE(data.length);
        socket.write(size);
        socket.write(data);
      }
      const end = Buffer.alloc(4);
      socket.write(end);
    });
    socket.on("data", part => {
      chunks.push(part);
      length += part.length;
      if (length > 4096) return finish(new Error("Invalid ClamAV response"));
      const response = Buffer.concat(chunks, length).toString("utf8");
      if (!response.includes("\0")) return;
      const first = response.split("\0", 1)[0].trim();
      if (/^stream: OK$/.test(first)) finish(null, "clean");
      else if (/^stream: .+ FOUND$/.test(first)) finish(null, "infected");
      else finish(new Error("ClamAV returned an invalid scan result"));
    });
  });
}

export function pingClamd({ host = process.env.CLAMD_HOST || "clamav", port = Number(process.env.CLAMD_PORT || 3310), timeoutMs = 3000 } = {}) {
  return new Promise((resolvePing, reject) => {
    const socket = net.createConnection({ host, port });
    let response = "";
    const finish = (err) => { socket.destroy(); if (err) reject(err); else resolvePing(); };
    socket.setTimeout(timeoutMs, () => finish(new Error("ClamAV health check timed out")));
    socket.once("error", finish);
    socket.once("connect", () => socket.write(Buffer.from("zPING\0", "ascii")));
    socket.on("data", part => {
      response += part.toString("ascii");
      if (response.includes("\0")) {
        if (response.split("\0", 1)[0] === "PONG") finish();
        else finish(new Error("Invalid ClamAV health response"));
      }
    });
  });
}

function json(res, status, body) {
  const bytes = Buffer.from(JSON.stringify(body));
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", "content-length": String(bytes.length), "cache-control": "no-store", "x-content-type-options": "nosniff" });
  res.end(bytes);
}

export function createScannerServer({ apiKey = process.env.SCANNER_API_KEY, scan = scanWithClamd } = {}) {
  return createServer(async (req, res) => {
    if (req.method === "GET" && req.url === "/healthz") {
      try { await pingClamd(); return json(res, 200, { ok: true }); }
      catch { return json(res, 503, { ok: false }); }
    }
    if (req.method !== "POST" || req.url !== "/scan") return json(res, 404, { error: "not_found" });
    if (!authorized(req.headers.authorization, apiKey)) return json(res, 401, { error: "unauthorized" });
    const contentType = req.headers["content-type"];
    const maxBytes = LIMITS.get(contentType);
    if (!maxBytes) return json(res, 415, { error: "unsupported_media_type" });
    const expectedDigest = req.headers["x-content-sha256"];
    if (typeof expectedDigest !== "string" || !/^[a-f0-9]{64}$/.test(expectedDigest)) return json(res, 400, { error: "invalid_digest" });
    const declared = Number(req.headers["content-length"]);
    if (!Number.isSafeInteger(declared) || declared < 1 || declared > maxBytes) return json(res, 413, { error: "file_too_large" });

    const parts = [];
    let size = 0;
    try {
      for await (const part of req) {
        size += part.length;
        if (size > maxBytes || size > declared) return json(res, 413, { error: "file_too_large" });
        parts.push(part);
      }
      if (size !== declared) return json(res, 400, { error: "incomplete_body" });
      const bytes = Buffer.concat(parts, size);
      const actualDigest = createHash("sha256").update(bytes).digest("hex");
      if (!digestEqual(expectedDigest, actualDigest)) return json(res, 400, { error: "digest_mismatch" });
      let verdict;
      try { verdict = await scan(bytes); }
      catch { return json(res, 503, { error: "scanner_unavailable" }); }
      if (verdict !== "clean" && verdict !== "infected") return json(res, 503, { error: "scanner_unavailable" });
      return json(res, 200, { sha256: actualDigest, verdict });
    } catch {
      if (!res.headersSent) return json(res, 400, { error: "invalid_request" });
    }
  });
}

if (process.argv[1] && fileURLToPath(import.meta.url).toLowerCase() === resolve(process.argv[1]).toLowerCase()) {
  if (!process.env.SCANNER_API_KEY || process.env.SCANNER_API_KEY.length < 32) throw new Error("SCANNER_API_KEY must be at least 32 characters.");
  const port = Number(process.env.PORT || 4319);
  const server = createScannerServer();
  server.requestTimeout = 60_000;
  server.headersTimeout = 15_000;
  server.listen(port, "0.0.0.0", () => process.stdout.write(`Project scanner API listening on ${port}\n`));
}
