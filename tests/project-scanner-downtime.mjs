import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";

const env = await readFile(new URL("../.env.local", import.meta.url), "utf8");
const value = name => {
  const raw = env.split(/\r?\n/).find(line => line.startsWith(name + "="))?.slice(name.length + 1).trim() || "";
  return raw.length >= 2 && ((raw.startsWith('"') && raw.endsWith('"')) || (raw.startsWith("'") && raw.endsWith("'"))) ? raw.slice(1, -1) : raw;
};
const endpoint = value("PROJECT_MALWARE_SCANNER_URL"), key = value("PROJECT_MALWARE_SCANNER_API_KEY");
assert.match(endpoint, /^http:\/\/127\.0\.0\.1:4319\/scan$/);
const health = await fetch(new URL("/healthz", endpoint));
assert.equal(health.status, 503, "scanner health must fail while clamd is stopped");
const body = Buffer.from("offline scanner fixture");
const response = await fetch(endpoint, { method: "POST", headers: { authorization: `Bearer ${key}`, "content-type": "application/pdf", "x-content-sha256": createHash("sha256").update(body).digest("hex") }, body });
assert.equal(response.status, 503);
assert.deepEqual(await response.json(), { error: "scanner_unavailable" });
console.log("Scanner downtime verified: readiness and scan requests fail closed with HTTP 503.");
