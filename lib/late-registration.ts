export const LATE_REGISTRATION_MESSAGES = {
  approved: "Your late registration has been approved by your supervisor. Please begin submitting your chapters immediately to meet the upcoming departmental defence deadline.",
  declined: "Your late project registration was declined by your supervisor because registration occurred after the departmental defence date was set. Please contact your supervisor or the HOD’s office for guidance on the next defence session.",
} as const;

export type LateRegistrationStatus = "pending" | keyof typeof LATE_REGISTRATION_MESSAGES;

export function lateRegistrationBlocksChapters(status?: LateRegistrationStatus) {
  return status === "pending" || status === "declined";
}
