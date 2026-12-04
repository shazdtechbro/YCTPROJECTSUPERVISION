import { CHAPTER_STAGES, type ProjectDoc } from "./types";

export const PROJECT_STAGES = ["proposal", "chapter1", "chapter2", "chapter3", "chapter4", "chapter5"] as const;
export type ProjectStage = (typeof PROJECT_STAGES)[number];

export function isProjectStage(value: unknown): value is ProjectStage {
  return PROJECT_STAGES.some((stage) => stage === value);
}

export function stageLabel(stage: ProjectStage) {
  return stage === "proposal" ? "Proposal" : CHAPTER_STAGES[PROJECT_STAGES.indexOf(stage) - 1];
}

export function stageDeadline(project: ProjectDoc, stage: ProjectStage) {
  return project.stageDeadlines?.[stage] ?? null;
}

export function stageStatus(project: ProjectDoc, stage: ProjectStage) {
  return (stage === "proposal" ? project.proposalStatus : project.chapterStatuses?.[PROJECT_STAGES.indexOf(stage) - 1]) ?? "not_started";
}

export function stageNeedsSubmission(project: ProjectDoc, stage: ProjectStage) {
  if (project.finalApproved) return false;
  if (stage === "proposal" && !project.proposalStatus && project.chapterStatuses?.length === 5 &&
      project.chapterStatuses.every((status) => status === "approved")) return false;
  const status = stageStatus(project, stage);
  return status === "not_started" || status === "changes_requested";
}

export function activeStageDeadline(project: ProjectDoc, stage: ProjectStage) {
  return stageNeedsSubmission(project, stage) ? stageDeadline(project, stage) : null;
}

export function isDefenceEligible(project: Pick<ProjectDoc, "status" | "finalApproved" | "chapterStatuses" | "milestoneStatus">) {
  return project.status === "approved" && project.finalApproved === true &&
    project.milestoneStatus === "on_track" && project.chapterStatuses?.length === 5 &&
    project.chapterStatuses.every((status) => status === "approved");
}

export function currentStage(project: ProjectDoc): { label: string; deadline: string | null } {
  if (project.finalApproved) return { label: "Completed", deadline: null };
  if (project.topicStatus && project.topicStatus !== "approved") {
    return { label: "Topic review", deadline: null };
  }
  const hasChapterWork = project.chapterStatuses?.some((status) => status !== "not_started");
  if (project.proposalStatus !== "approved" && (!hasChapterWork || project.proposalStatus)) {
    return { label: "Proposal", deadline: activeStageDeadline(project, "proposal") };
  }
  const stage = PROJECT_STAGES.slice(1).find((_, index) => project.chapterStatuses?.[index] !== "approved");
  return stage ? { label: stageLabel(stage), deadline: activeStageDeadline(project, stage) } : { label: "Final review", deadline: null };
}
