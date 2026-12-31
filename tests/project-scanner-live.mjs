import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";

const env = await readFile(new URL("../.env.local", import.meta.url), "utf8").catch(() => "");
function value(name) {
  const raw = process.env[name] || env.match(new RegExp(`^${name}=(.*)$`, "m"))?.[1] || "";
  const trimmed = raw.trim();
  return trimmed.length >= 2 && ((trimmed.startsWith('"') && trimmed.endsWith('"')) || (trimmed.startsWith("'") && trimmed.endsWith("'"))) ? trimmed.slice(1, -1) : trimmed;
}
const endpoint = value("PROJECT_MALWARE_SCANNER_URL");
const key = value("PROJECT_MALWARE_SCANNER_API_KEY");
assert.ok(/^https:\/\//.test(endpoint) || /^http:\/\/(127\.0\.0\.1|localhost|\[::1\]):4319\/scan$/.test(endpoint));
assert.ok(key.length >= 32);

async function scan(bytes, type, bearer = key, digest = createHash("sha256").update(bytes).digest("hex")) {
  return fetch(endpoint, { method: "POST", redirect: "error", headers: { authorization: `Bearer ${bearer}`, "content-type": type, "x-content-sha256": digest }, body: bytes, signal: AbortSignal.timeout(60_000) });
}

const { PDFDocument } = createRequire(import.meta.url)("pdf-lib");
const pdfDocument = await PDFDocument.create();
pdfDocument.addPage();
const pdf = Buffer.from(await pdfDocument.save());
const emptyZip = Buffer.from("504b0506000000000000000000000000000000000000", "hex");
const eicar = Buffer.from(String.raw`X5O!P%@AP[4\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*`);

for (const [bytes, type] of [[pdf, "application/pdf"], [emptyZip, "application/zip"]]) {
  const response = await scan(bytes, type);
  assert.equal(response.status, 200, `clean ${type} should scan successfully`);
  const result = await response.json();
  assert.equal(result.verdict, "clean");
  assert.equal(result.sha256, createHash("sha256").update(bytes).digest("hex"));
}
for (const type of ["application/pdf", "application/zip"]) {
  const response = await scan(eicar, type);
  assert.equal(response.status, 200, `EICAR ${type} should produce a scanner verdict`);
  const result = await response.json();
  assert.equal(result.verdict, "infected");
}
assert.equal((await scan(pdf, "application/pdf", randomBytes(48).toString("base64url"))).status, 401);
const original = Buffer.from("integrity source fixture");
const altered = Buffer.from("integrity changed fixture");
const originalDigest = createHash("sha256").update(original).digest("hex");
assert.equal((await scan(altered, "application/zip", key, originalDigest)).status, 400, "changed upload bytes must fail digest verification");
assert.equal((await scan(original, "application/zip", key, "not-a-sha256-digest")).status, 400, "malformed digest must be rejected");
const health = await fetch(new URL("/healthz", endpoint));
assert.equal(health.status, 200);
console.log("Live ClamAV checks passed: clean PDF/ZIP, EICAR PDF/ZIP, invalid key, digest mismatch, malformed digest, and health.");
