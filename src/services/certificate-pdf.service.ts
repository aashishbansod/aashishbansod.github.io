import "server-only";
import { createHash } from "node:crypto";
import { open } from "node:fs/promises";
import { join } from "node:path";
import { PDFDocument, rgb, type PDFFont, type PDFImage } from "pdf-lib";
import fontkit from "@pdf-lib/fontkit";
import QRCode from "qrcode";
import { CERTIFICATE_LIMITS, getCertificatePlan, evaluateCertificateEligibility, type CertificateDocument, type CertificateEligibilityEvidence } from "@/models/Certificate";
export const CERTIFICATE_TEMPLATE_VERSION = 4;
const DAY = 86400000;
const ROOT = join(process.cwd(), "assets", "certificates");
const BLUE = rgb(0.08, 0.31, 0.72);
const NAVY = rgb(0.04, 0.12, 0.26);
const BLACK = rgb(0.12, 0.15, 0.20);
const MUTED = rgb(0.32, 0.38, 0.46);
export class CertificatePdfError extends Error {
  constructor(public readonly code: string, message: string) {
    super(message);
    this.name = "CertificatePdfError";
  }
}
function fail(code: string, message: string): never {
  throw new CertificatePdfError(code, message);
}
function text(value: unknown, max: number): string {
  if (typeof value !== "string") fail("INVALID_TEXT", "Certificate text is missing.");
  const result = value.normalize("NFC").trim().replace(/ +/g, " ");
  if (!result || result.length > max || /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(result)) fail("INVALID_TEXT", "Certificate text is invalid.");
  return result;
}
function date(value: unknown): Date {
  if (!(value instanceof Date) || !Number.isFinite(value.getTime())) fail("INVALID_DATE", "Certificate date is invalid.");
  return new Date(value.getTime());
}
function digest(value: Uint8Array | string): string {
  return createHash("sha256").update(value).digest("hex");
}
function verificationUrl(id: string): string {
  const configured = process.env.APP_URL || process.env.NEXT_PUBLIC_APP_URL;
  if (!configured) fail("CONFIGURATION_REQUIRED", "Official certificate URL is not configured.");
  let url: URL;
  try { url = new URL(configured); } catch { return fail("INVALID_ORIGIN", "Official certificate URL is invalid."); }
  if (url.origin !== "https://cncareers.me" || url.username || url.password) fail("INVALID_ORIGIN", "Certificate verification must use the official website.");
  const target = new URL("/certificate", url.origin);
  target.searchParams.set("certificateId", id);
  return target.toString();
}
async function asset(relative: string, max: number): Promise<Buffer> {
  const path = join(ROOT, relative);
  try {
    const handle = await open(path, "r");
    try {
    const info = await handle.stat();
    if (!info.isFile() || info.size < 1 || info.size > max) fail("INVALID_ASSET", "Certificate asset size is invalid.");
    const bytes = Buffer.alloc(info.size);
    let offset = 0;
    while (offset < bytes.length) {
      const { bytesRead } = await handle.read(bytes, offset, bytes.length - offset, offset);
      if (!bytesRead) fail("INVALID_ASSET", "Certificate asset changed during reading.");
      offset += bytesRead;
    }
    const after = await handle.stat();
    if (after.size !== info.size || after.mtimeMs !== info.mtimeMs) fail("INVALID_ASSET", "Certificate asset changed during reading.");
    if (!bytes.length || bytes.length > max) fail("INVALID_ASSET", "Certificate asset size is invalid.");
    return bytes;
    } finally { await handle.close(); }
  } catch (error) {
    if (error instanceof CertificatePdfError) throw error;
    return fail("ASSET_UNAVAILABLE", `Required certificate asset unavailable: ${relative}`);
  }
}
function formatDate(value: Date): string {
  return new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Kolkata", day: "2-digit", month: "short", year: "numeric" }).format(value);
}
export type CertificatePdfMode = "preview" | "final";
export interface CertificatePdfResult {
  bytes: Buffer;
  sha256: string;
  fileName: string;
  contentType: "application/pdf";
  fileSize: number;
  verificationUrl: string;
  pdfTemplateVersion: number;
  pdfFormRevision: number;
  pdfGenerationKey: string;
  pdfGeneratedAt: Date;
  issueDate: Date;
  mode: CertificatePdfMode;
}
export async function generateCertificatePdf(certificate: CertificateDocument, options: { mode: CertificatePdfMode; issueDate: Date }): Promise<CertificatePdfResult> {
  const now = new Date();
  if (!certificate || !options) fail("INVALID_INPUT", "Certificate and generation options are required.");
  if (options.mode !== "preview" && options.mode !== "final") fail("INVALID_MODE", "Invalid PDF generation mode.");
  if (certificate.eligibilityPolicyVersion !== 3 || !certificate.eligibilityEvidence || typeof certificate.eligibilityEvidence !== "object" || !("evidenceVersion" in certificate.eligibilityEvidence) || certificate.eligibilityEvidence.evidenceVersion !== 4 || certificate.revokedAt) fail("INVALID_POLICY", "Current non-revoked certificate evidence is required.");
  const form = certificate.studentForm;
  const verifiedFormState = form as { declarationAccepted?: unknown; revision?: unknown } | null;
  if (certificate.status !== "pending" || certificate.eligibilityApprovalStatus !== "approved" || certificate.overallProgressPercentage !== 100 || certificate.formStatus !== "verified" || !verifiedFormState || verifiedFormState.declarationAccepted !== true || typeof certificate.formRevision !== "number" || !Number.isSafeInteger(certificate.formRevision) || certificate.formRevision < 1 || certificate.formRevision > CERTIFICATE_LIMITS.MAX_FORM_REVISIONS || verifiedFormState.revision !== certificate.formRevision || !certificate.formVerifiedBy || !certificate.formReviewedBy || !["Main Admin", "Super Admin", "Student Operations Admin"].includes(String(certificate.formReviewedByRole))) fail("FORM_NOT_VERIFIED", "Approved eligibility and a verified current form are required.");
  if (typeof certificate.workflowStatus !== "string" || !["form-verified", "awaiting-pdf", "pdf-verified"].includes(certificate.workflowStatus)) fail("INVALID_WORKFLOW", "Certificate is not ready for rendering.");
  if (certificate.dashboardCertificateUnlocked !== true || !certificate.eligibilityApprovedBy || !["Main Admin", "Super Admin"].includes(String(certificate.eligibilityApprovedByRole)) || !certificate.eligibilityEvidence || !evaluateCertificateEligibility(certificate.eligibilityEvidence as Parameters<typeof evaluateCertificateEligibility>[0], now).eligible) fail("ELIGIBILITY_NOT_VERIFIED", "Main Admin approved completion evidence is required.");
  const approved = date(certificate.eligibilityApprovedAt);
  const evidence = certificate.eligibilityEvidence as CertificateEligibilityEvidence;
  if (evidence.eligibilityVerifiedBy !== certificate.eligibilityApprovedBy || date(evidence.eligibilityVerifiedAt).getTime() !== approved.getTime()) fail("APPROVAL_MISMATCH", "Certificate approval evidence does not match the recorded approval.");
  if (certificate.formVerifiedBy !== certificate.formReviewedBy) fail("REVIEW_MISMATCH", "Certificate form reviewer evidence is inconsistent.");
  if (approved > now) fail("INVALID_APPROVAL_DATE", "Approval date is invalid.");
  const id = text(certificate.certificateId, 100);
  if (!/^CN-CERT-[A-F0-9]{8}-[A-F0-9]{4}-[A-F0-9]{4}-[A-F0-9]{4}-[A-F0-9]{12}$/.test(id)) fail("INVALID_ID", "Certificate identifier is invalid.");
  const internId = text(certificate.dashboardStudentId, 80);
  const verifiedForm = form as { certificateName: unknown; internId: unknown; internshipDomain: unknown; planCode: unknown; durationDays: unknown };
  const name = text(verifiedForm.certificateName, 150);
  const domain = text(certificate.internship, 500);
  if (!/\p{L}/u.test(name) || verifiedForm.internId !== internId || verifiedForm.internshipDomain !== domain || verifiedForm.planCode !== certificate.internshipPlanCode || verifiedForm.durationDays !== certificate.internshipDurationDays) fail("FORM_MISMATCH", "Verified form does not match enrollment.");
  const plan = certificate.internshipPlanCode;
  const configuredPlan = getCertificatePlan(plan);
  if (!configuredPlan || configuredPlan.code !== plan) fail("INVALID_PLAN", "Unsupported internship plan.");
  const duration = configuredPlan.durationDays;
  const expectedWeeks = duration === 30 ? 4 : duration === 90 ? 12 : duration === 180 ? 25 : 0;
  if (!expectedWeeks || evidence.totalRequiredWeeklyAssessments !== expectedWeeks || evidence.totalCompletedWeeklyAssessments !== expectedWeeks) fail("WEEKLY_EVIDENCE_MISMATCH", "Weekly assessment evidence must match the selected plan.");
  if (certificate.studentId !== internId) fail("IDENTITY_MISMATCH", "Intern identity is inconsistent.");
  if (certificate.internshipDurationMonths !== configuredPlan.durationMonths || certificate.paymentAmount !== configuredPlan.amount || certificate.paymentAmountInPaise !== configuredPlan.amountInPaise || certificate.paymentCurrency !== configuredPlan.currency || !certificate.paymentRecordId || !/^order_[A-Za-z0-9]+$/.test(String(certificate.paymentOrderId)) || !/^pay_[A-Za-z0-9]+$/.test(String(certificate.paymentTransactionId))) fail("PAYMENT_MISMATCH", "Verified payment must match the selected plan.");
  const identity = form as { fullName?: unknown; email?: unknown; submittedByStudentId?: unknown; submittedAt?: unknown };
  if (identity.fullName !== certificate.studentName || identity.email !== certificate.email || identity.submittedByStudentId !== certificate.mainStudentId) fail("FORM_MISMATCH", "Verified form identity does not match enrollment.");
  const start = date(certificate.internshipStartedAt);
  const end = date(certificate.internshipEndsAt);
  const completed = date(certificate.internshipCompletedAt);
  const verified = date(certificate.formVerifiedAt);
  const issue = date(options.issueDate);
  const submitted = date(certificate.formSubmittedAt);
  const reviewed = date(certificate.formReviewedAt);
  if (date(identity.submittedAt).getTime() !== submitted.getTime() || submitted < approved || reviewed < submitted || verified < reviewed || approved < completed) fail("INVALID_REVIEW_DATES", "Certificate review dates are inconsistent.");
  if (!duration || duration !== certificate.internshipDurationDays || end.getTime() - start.getTime() !== duration * DAY || completed < end || verified < completed || verified < approved || issue < verified || issue > now) fail("INVALID_ENROLLMENT", "Certificate enrollment or issue dates are inconsistent.");
  const url = verificationUrl(id);
  const [logoBytes, signatureBytes, regularBytes, boldBytes, nameBytes] = await Promise.all([
    asset("company-logo.png", 2 * 1024 * 1024),
    options.mode === "final" ? asset("authorized-signature.png", 2 * 1024 * 1024) : Promise.resolve(null),
    asset("fonts/regular.ttf", 8 * 1024 * 1024),
    asset("fonts/bold.ttf", 8 * 1024 * 1024),
    asset("fonts/certificate-name.ttf", 8 * 1024 * 1024),
  ]);
  for (const bytes of [logoBytes, signatureBytes]) {
    if (!bytes) continue;
    if (bytes.length < 33 || bytes.subarray(0, 8).toString("hex") !== "89504e470d0a1a0a" || bytes.readUInt32BE(8) !== 13 || bytes.toString("ascii", 12, 16) !== "IHDR") fail("INVALID_ASSET", "Certificate image must be a valid PNG.");
    const width = bytes.readUInt32BE(16), height = bytes.readUInt32BE(20);
    if (!width || !height || width > 8192 || height > 8192 || width * height > 16000000) fail("INVALID_ASSET", "Certificate image dimensions are invalid.");
  }
  const generationKey = digest(JSON.stringify([CERTIFICATE_TEMPLATE_VERSION, id, internId, name, domain, plan, duration, start.toISOString(), end.toISOString(), completed.toISOString(), issue.toISOString(), certificate.formRevision, approved.toISOString(), verified.toISOString(), certificate.eligibilityApprovedBy, certificate.formVerifiedBy, options.mode, url, ...[logoBytes, signatureBytes, regularBytes, boldBytes, nameBytes].map(value => value ? digest(value) : null)]));
  const pdf = await PDFDocument.create();
  pdf.registerFontkit(fontkit);
  const [regular, bold, nameFont, logo, signature] = await Promise.all([
    pdf.embedFont(regularBytes, { subset: true }), pdf.embedFont(boldBytes, { subset: true }), pdf.embedFont(nameBytes, { subset: true }), pdf.embedPng(logoBytes), signatureBytes ? pdf.embedPng(signatureBytes) : Promise.resolve(null),
  ]);
  const page = pdf.addPage([841.89, 595.28]);
  const { width: w, height: h } = page.getSize();
  const glyphSets = new Map<PDFFont, Set<number>>();
  const draw = (value: string, font: PDFFont, size: number, x: number, y: number, color = BLACK) => {
    let supported = glyphSets.get(font);
    if (!supported) { supported = new Set(font.getCharacterSet()); glyphSets.set(font, supported); }
    if ([...value].some(c => !supported.has(c.codePointAt(0)!))) fail("FONT_GLYPH_MISSING", "Certificate font does not support all required characters.");
    page.drawText(value, { font, size, x, y, color });
  };
  const center = (value: string, font: PDFFont, preferred: number, min: number, y: number, maxWidth: number, color = BLACK) => {
    const size = Math.min(preferred, preferred * maxWidth / Math.max(1, font.widthOfTextAtSize(value, preferred)));
    if (size < min) fail("TEXT_OVERFLOW", "Certificate text cannot fit the approved template.");
    draw(value, font, size, (w - font.widthOfTextAtSize(value, size)) / 2, y, color);
  };
  const image = (img: PDFImage, x: number, y: number, maxW: number, maxH: number) => {
    if (!Number.isFinite(img.width) || !Number.isFinite(img.height) || img.width < 1 || img.height < 1 || img.width * img.height > 16000000) fail("INVALID_ASSET", "Certificate image dimensions are invalid.");
    const scale = Math.min(maxW / img.width, maxH / img.height);
    page.drawImage(img, { x: x + (maxW - img.width * scale) / 2, y: y + (maxH - img.height * scale) / 2, width: img.width * scale, height: img.height * scale });
  };
  page.drawRectangle({ x: 0, y: 0, width: w, height: h, color: rgb(1, 1, 1) });
  page.drawRectangle({ x: 16, y: 16, width: w - 32, height: h - 32, borderColor: BLUE, borderWidth: 2 });
  page.drawRectangle({ x: 23, y: 23, width: w - 46, height: h - 46, borderColor: BLUE, borderWidth: 0.6 });
  page.drawRectangle({ x: 16, y: h - 26, width: 120, height: 10, color: BLUE });
  page.drawRectangle({ x: w - 136, y: 16, width: 120, height: 10, color: BLUE });
  image(logo, 43, 478, 190, 77);
  const right = (value: string, preferred: number, y: number) => {
    const size = Math.min(preferred, preferred * 500 / Math.max(1, regular.widthOfTextAtSize(value, preferred)));
    if (size < 7) fail("TEXT_OVERFLOW", "Certificate identifier cannot fit the template.");
    draw(value, regular, size, w - 42 - regular.widthOfTextAtSize(value, size), y, MUTED);
  };
  right(`Certificate ID: ${id}`, 9, 538);
  right(`Intern ID: ${internId}`, 10, 521);
  right(`Issue date: ${formatDate(issue)}`, 10, 504);
  center("CYBERNET TECHNOLOGY", bold, 12, 10, 465, 700, BLUE);
  center("CERTIFICATE OF COMPLETION", bold, 34, 25, 428, 740, NAVY);
  page.drawRectangle({ x: (w - 260) / 2, y: 388, width: 260, height: 26, color: BLUE });
  center("INTERNSHIP PROGRAM", bold, 13, 11, 396, 240, rgb(1, 1, 1));
  center("This is to certify that", regular, 15, 13, 350, 700);
  center(name, nameFont, 42, 14, 290, 735, BLUE);
  page.drawLine({ start: { x: 160, y: 277 }, end: { x: w - 160, y: 277 }, thickness: 0.7, color: BLUE });
  center("has successfully completed the internship program in", regular, 15, 12, 247, 730);
  center(domain, bold, 23, 12, 214, 740, NAVY);
  center(`Duration: ${duration} days`, regular, 14, 12, 185, 700);
  center(`${formatDate(start)}  -  ${formatDate(end)}`, regular, 13, 11, 161, 700);
  if (options.mode === "final") {
    const qr = await QRCode.toBuffer(url, { type: "png", errorCorrectionLevel: "M", margin: 4, width: 512 });
    image(await pdf.embedPng(qr), 42, 44, 91, 91);
    if (!signature) fail("ASSET_UNAVAILABLE", "Authorized signature unavailable.");
    image(signature, w - 245, 78, 190, 60);
  } else {
    draw("PREVIEW - NOT VALID", bold, 14, 45, 100, BLUE);
    draw("Signature withheld in preview", regular, 10, w - 245, 100, MUTED);
  }
  draw("cncareers.me/certificate", regular, 9, 43, 35, MUTED);
  center("Validity subject to official online verification", regular, 9, 8, 37, 390, MUTED);
  page.drawLine({ start: { x: w - 245, y: 74 }, end: { x: w - 55, y: 74 }, thickness: 0.8, color: NAVY });
  draw("Authorized Signatory", bold, 12, w - 245, 56, NAVY);
  draw("CyberNet Technology", regular, 10, w - 245, 40, MUTED);
  if (options.mode === "preview") center("DRAFT - NOT AN ISSUED CERTIFICATE", bold, 11, 10, 116, 480, BLUE);
  pdf.setTitle(`CyberNet Technology - ${options.mode === "preview" ? "Certificate Preview" : "Certificate of Completion"}`);
  pdf.setAuthor("CyberNet Technology");
  pdf.setSubject(options.mode === "preview" ? "Unissued preview" : "Validity subject to official online verification");
  pdf.setCreator("CyberNet Technology Certificate Service");
  pdf.setCreationDate(issue);
  pdf.setModificationDate(issue);
  const bytes = Buffer.from(await pdf.save({ useObjectStreams: true }));
  if (bytes.length < 100 || bytes.subarray(0, 5).toString("ascii") !== "%PDF-" || bytes.length > Math.min(CERTIFICATE_LIMITS.MAX_PDF_BYTES, 8 * 1024 * 1024)) fail("PDF_SIZE_INVALID", "Generated PDF exceeds the permitted size.");
  return { bytes, sha256: digest(bytes), fileName: `${id}${options.mode === "preview" ? "-PREVIEW" : ""}.pdf`, contentType: "application/pdf", fileSize: bytes.length, verificationUrl: url, pdfTemplateVersion: CERTIFICATE_TEMPLATE_VERSION, pdfFormRevision: certificate.formRevision, pdfGenerationKey: generationKey, pdfGeneratedAt: new Date(), issueDate: issue, mode: options.mode };
}
