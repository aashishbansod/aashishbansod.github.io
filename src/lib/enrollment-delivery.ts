// Recovery only applies to an issued, undelivered identity with access still locked.
// Callers must separately verify approval, ledger, term, permissions and mirror.
export function awaitingCredentialDelivery(record: {
  studentOpsApprovalStatus?: unknown; studentOpsStatus?: unknown; internshipStatus?: unknown;
  dashboardCredentialsGenerated?: unknown; dashboardCredentialsEmailSent?: unknown;
  dashboardCredentialsEmailSentAt?: unknown; dashboardLoginEnabled?: unknown;
  dashboardStatus?: unknown; dashboardDeactivatedAt?: unknown; dashboardAccountLocked?: unknown;
}) {
  return record.studentOpsApprovalStatus === "approved" && record.studentOpsStatus === "active" &&
    ["approved", "active"].includes(String(record.internshipStatus)) &&
    record.dashboardCredentialsGenerated === true && record.dashboardCredentialsEmailSent === false &&
    record.dashboardCredentialsEmailSentAt == null && record.dashboardLoginEnabled === false &&
    record.dashboardStatus === "locked" && !record.dashboardDeactivatedAt && !record.dashboardAccountLocked;
}
