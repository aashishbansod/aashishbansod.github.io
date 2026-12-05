export {
  default,
  getCertificateModel,
  getCertificateModel as getStudentCertificateModel,
  CERTIFICATE_STATUSES,
  CERTIFICATE_AUDIT_ACTIONS,
  CERTIFICATE_PLAN_CODES,
  CERTIFICATE_PLAN_CONFIG,
  normalizeCertificatePlanCode,
  getCertificatePlan,
  getCertificatePlans,
  evaluateCertificateEligibility,
  getEffectiveCertificateStatus,
  isCertificateValid,
  serializePublicCertificate,
} from "@/models/Certificate";

export type {
  CertificateStatus,
  CertificateAuditAction,
  CertificatePlanCode,
  CertificatePlan,
  CertificateDocument,
  CertificateDocument as StudentCertificateDocument,
  CertificateEligibilityEvidence,
  CertificateEligibilityResult,
  CertificateVerificationRecord,
} from "@/models/Certificate";