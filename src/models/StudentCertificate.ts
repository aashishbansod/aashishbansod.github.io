import "server-only";

export * from "@/models/Certificate";

export {
  default,
  getCertificateModel as getStudentCertificateModel,
} from "@/models/Certificate";

export type {
  CertificateDocument as StudentCertificateDocument,
} from "@/models/Certificate";