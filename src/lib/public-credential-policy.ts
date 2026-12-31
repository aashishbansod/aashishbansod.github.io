export type PublicInternshipStatus = "active" | "completed" | "expired" | "suspended" | "pending";

export function normalizePermanentInternId(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const id = value.trim().toUpperCase();
  return /^CNT-(?!APP(?:LICANT)?-)[A-Z0-9]{2,16}-[0-9]{4}-[0-9]{4,12}$/.test(id) ? id : null;
}

export function getPublicInternshipStatus(input: {
  now: Date;
  start: Date;
  end: Date;
  suspended: boolean;
  completed: boolean;
  completionApproved: boolean;
  activeStatusesMatch: boolean;
}): PublicInternshipStatus {
  if (![input.now, input.start, input.end].every(value => value instanceof Date && Number.isFinite(value.getTime())) || input.end <= input.start) return "pending";
  if (input.suspended) return "suspended";
  if (input.completed && input.completionApproved && input.end <= input.now) return "completed";
  if (input.end <= input.now) return "expired";
  if (input.start <= input.now && input.activeStatusesMatch) return "active";
  return "pending";
}
