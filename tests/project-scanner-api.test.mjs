import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { request as httpRequest } from "node:http";
import { test } from "node:test";
import { createScannerServer } from "../scanner/server.mjs";

const apiKey = randomBytes(48).toString("base64url");

async function withServer(scan, run) {
  const server = createScannerServer({ apiKey, scan });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  try { await run(`http://127.0.0.1:${address.port}`); }
  finally { await new Promise(resolve => server.close(resolve)); }
}

function requestBody(base, bytes, key = apiKey, digest = createHash("sha256").update(bytes).digest("hex"), type = "application/zip") {
  return fetch(`${base}/scan`, { method: "POST", headers: { authorization: `Bearer ${key}`, "content-type": type, "x-content-sha256": digest }, body: bytes });
}

function declaredOversizeRequest(base, size, type) {
  return new Promise((resolve, reject) => {
    const req = httpRequest(base + "/scan", { method: "POST", headers: { authorization: `Bearer ${apiKey}`, "content-type": type, "content-length": String(size), "x-content-sha256": "0".repeat(64) } }, response => {
      response.once("end", () => {
        req.destroy();
        resolve(response.statusCode);
      });
      response.resume();
    });
    req.setTimeout(2_000, () => req.destroy(new Error("scanner limit response timed out")));
    req.once("error", reject);
    req.flushHeaders();
  });
}

test("scanner API returns a digest-bound clean verdict and rejects invalid bearer keys", async () => {
  const bytes = Buffer.from("safe test archive bytes");
  let calls = 0;
  await withServer(async () => { calls++; return "clean"; }, async base => {
    const clean = await requestBody(base, bytes).then(async response => ({ status: response.status, body: await response.json() }));
    assert.equal(clean.status, 200);
    assert.deepEqual(clean.body, { sha256: createHash("sha256").update(bytes).digest("hex"), verdict: "clean" });
    const denied = await requestBody(base, bytes, randomBytes(48).toString("base64url"));
    assert.equal(denied.status, 401);
    assert.equal(calls, 1);
    const invalidType = await requestBody(base, bytes, apiKey, undefined, "application/octet-stream");
    assert.equal(invalidType.status, 415);
  });
});

test("scanner API reports malicious detection and keeps ClamAV downtime fail-closed", async () => {
  const bytes = Buffer.from("EICAR fixture marker");
  await withServer(async () => "infected", async base => {
    const infected = await fetch(`${base}/scan`, { method: "POST", headers: { authorization: `Bearer ${apiKey}`, "content-type": "application/pdf", "x-content-sha256": createHash("sha256").update(bytes).digest("hex") }, body: bytes });
    assert.equal(infected.status, 200);
    assert.deepEqual(await infected.json(), { sha256: createHash("sha256").update(bytes).digest("hex"), verdict: "infected" });
  });
  await withServer(async () => { throw new Error("clamd offline"); }, async base => {
    const unavailable = await fetch(`${base}/scan`, { method: "POST", headers: { authorization: `Bearer ${apiKey}`, "content-type": "application/zip", "x-content-sha256": createHash("sha256").update(bytes).digest("hex") }, body: bytes });
    assert.equal(unavailable.status, 503);
    assert.deepEqual(await unavailable.json(), { error: "scanner_unavailable" });
    assert.equal((await fetch(`${base}/healthz`)).status, 503);
  });
});

test("scanner API rejects altered bytes and malformed digest before scanning", async () => {
  const bytes = Buffer.from("submitted bytes");
  let calls = 0;
  await withServer(async () => { calls++; return "clean"; }, async base => {
    const altered = await fetch(`${base}/scan`, { method: "POST", headers: { authorization: `Bearer ${apiKey}`, "content-type": "application/zip", "x-content-sha256": "0".repeat(64) }, body: bytes });
    assert.equal(altered.status, 400);
    const malformed = await fetch(`${base}/scan`, { method: "POST", headers: { authorization: `Bearer ${apiKey}`, "content-type": "application/zip", "x-content-sha256": "not-a-digest" }, body: bytes });
    assert.equal(malformed.status, 400);
    assert.equal(calls, 0);
  });
});

test("scanner API applies separate PDF and ZIP size ceilings before ClamAV", async () => {
  let calls = 0;
  await withServer(async () => { calls++; return "clean"; }, async base => {
    assert.equal(await declaredOversizeRequest(base, 10 * 1024 * 1024 + 1, "application/pdf"), 413);
    assert.equal(await declaredOversizeRequest(base, 50 * 1024 * 1024 + 1, "application/zip"), 413);
    assert.equal(calls, 0);
  });
});
