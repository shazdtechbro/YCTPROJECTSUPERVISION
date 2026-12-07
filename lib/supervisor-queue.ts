import type { ProjectDoc } from "@/lib/types";

export function supervisorQueueSection(
  project: Pick<ProjectDoc, "status" | "milestoneStatus" | "topicStatus" | "lateRegistrationStatus" | "openTicketCount">,
  hasPendingReview: boolean,
): "attention" | "tickets" | null {
  if (project.status === "archived") return null;
  if (project.milestoneStatus === "behind" || project.milestoneStatus === "stalled" ||
      project.lateRegistrationStatus === "pending") return "attention";
  if (hasPendingReview || project.topicStatus === "pending" || project.openTicketCount > 0) return "tickets";
  return null;
}
