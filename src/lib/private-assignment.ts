import "server-only";
import { createHash, randomUUID } from "node:crypto";
import type { Connection } from "mongoose";
import { NextResponse } from "next/server";
import { assignmentTitle } from "./assignment-pdf";

export async function validAssignment(bytes: Buffer) {
  if (bytes.length > 3 * 1024 * 1024 || !bytes.subarray(0,8).toString("latin1").match(/^%PDF-\d\.\d/) ||
    !/%%EOF\s*$/.test(bytes.subarray(-2048).toString("latin1"))) return false;
  try {
    const { PDFDocument } = await import("pdf-lib");
    const doc = await PDFDocument.load(bytes, { throwOnInvalidObject: true, updateMetadata: false });
    return !doc.isEncrypted && doc.getPageCount() > 0 && doc.getPageCount() <= 200;
  } catch { return false; }
}

type Stored = { _id: string; contentBase64: string; sha256: string; sizeBytes: number };
type Attachment = {storageKey:string;sha256:string;sizeBytes:number};
const files = (connection: Connection) => connection.db!.collection<Stored>("coding_instruction_pdfs");
const hash = (bytes:Buffer) => createHash("sha256").update(bytes).digest("hex");

export async function prepareCodingPdf(value: unknown) {
  if (!value || typeof value !== "object") return null;
  const { fileName, contentBase64 } = value as Record<string,unknown>;
  if (typeof fileName !== "string" || !/^[^/\\\x00-\x1f\x7f]{1,176}\.pdf$/i.test(fileName) ||
      typeof contentBase64 !== "string" || contentBase64.length > 4194304) return null;
  const bytes = Buffer.from(contentBase64,"base64");
  if (bytes.toString("base64") !== contentBase64 || !await validAssignment(bytes)) return null;
  const title = assignmentTitle(fileName,"Coding problem");
  const storageKey = "coding/problems/"+randomUUID()+".pdf";
  const metadata = {storageKey, fileName:title+".pdf", mimeType:"application/pdf" as const, sha256:hash(bytes), sizeBytes:bytes.length};
  return {title,metadata,store:(connection:Connection)=>files(connection).insertOne({
    _id:storageKey,contentBase64,sha256:metadata.sha256,sizeBytes:metadata.sizeBytes
  })};
}

export async function codingPdf(connection:Connection, doc?:Attachment|null) {
  if (!doc || doc.sizeBytes > 3145728) return null;
  const row = await files(connection).findOne({_id:doc.storageKey,sha256:doc.sha256,sizeBytes:doc.sizeBytes},{maxTimeMS:8000});
  if (!row || row.contentBase64.length > 4194304) return null;
  const bytes = Buffer.from(row.contentBase64,"base64");
  return bytes.length === doc.sizeBytes && hash(bytes) === doc.sha256 ? bytes : null;
}

export function privatePdf(bytes:Buffer) {
  return new NextResponse(new Uint8Array(bytes), {headers:{
    "Content-Type":"application/pdf","Content-Disposition":'inline; filename="problem.pdf"',
    "Cache-Control":"private, no-store","X-Content-Type-Options":"nosniff",
    "Content-Security-Policy":"sandbox; default-src 'none'","Cross-Origin-Resource-Policy":"same-origin"
  }});
}
