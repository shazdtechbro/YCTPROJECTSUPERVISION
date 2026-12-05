import { CHAPTER_STAGES, type ProjectDoc } from "./types";
import { isCalendarDate } from "./dates";
import { lateRegistrationBlocksChapters } from "./late-registration";

type StageProject = Pick<ProjectDoc, "chapterStatuses" | "proposalStatus" | "stageDeadlines" | "finalApproved">;

export const PROJECT_STAGES = ["proposal", "chapter1", "chapter2", "chapter3", "chapter4", "chapter5"] as const;
export type ProjectStage = (typeof PROJECT_STAGES)[number];

export function isProjectStage(value: unknown): value is ProjectStage {
  return PROJECT_STAGES.some((stage) => stage === value);
}

export function stageLabel(stage: ProjectStage) {
  return stage === "proposal" ? "Proposal" : CHAPTER_STAGES[PROJECT_STAGES.indexOf(stage) - 1];
}

export function stageDeadline(project: StageProject, stage: ProjectStage) {
  return project.stageDeadlines?.[stage] ?? null;
}

export function stageStatus(project: StageProject, stage: ProjectStage) {
  return (stage === "proposal" ? project.proposalStatus : project.chapterStatuses?.[PROJECT_STAGES.indexOf(stage) - 1]) ?? "not_started";
}

export function stageNeedsSubmission(project: StageProject, stage: ProjectStage) {
  if (project.finalApproved) return false;
  if (stage === "proposal" && !project.proposalStatus && project.chapterStatuses?.length === 5 &&
      project.chapterStatuses.every((status) => status === "approved")) return false;
  const status = stageStatus(project, stage);
  return status === "not_started" || status === "changes_requested";
}

export function stageDeadlineIsUnlocked(project: StageProject, stage: ProjectStage) {
  return PROJECT_STAGES.slice(0, PROJECT_STAGES.indexOf(stage))
    .every((previous) => stageStatus(project, previous) === "approved");
}

export function stageDeadlineBounds(project: StageProject, stage: ProjectStage) {
  const index = PROJECT_STAGES.indexOf(stage);
  const dates = (stages: readonly ProjectStage[]) => stages.map((key) => stageDeadline(project, key)).filter(isCalendarDate).sort();
  const min = dates(PROJECT_STAGES.slice(0, index)).at(-1);
  const max = dates(PROJECT_STAGES.slice(index + 1).filter((key) => stageStatus(project, key) === "approved"))[0];
  return { min, max };
}

export function isStageDeadlineInOrder(project: StageProject, stage: ProjectStage, date: string) {
  const { min, max } = stageDeadlineBounds(project, stage);
  return (!min || date >= min) && (!max || date <= max);
}

export function activeStageDeadline(project: StageProject, stage: ProjectStage) {
  if (!stageNeedsSubmission(project, stage) || !stageDeadlineIsUnlocked(project, stage)) return null;
  const date = stageDeadline(project, stage);
  return isCalendarDate(date) && isStageDeadlineInOrder(project, stage, date) ? date : null;
}

export function stageExtensionStatus(project: ProjectDoc, stage = project.extensionStage) {
  return stage && stage === project.extensionStage && activeStageDeadline(project, stage)
    ? project.extensionStatus ?? null
    : null;
}

export function isDefenceEligible(project: Pick<ProjectDoc, "status" | "finalApproved" | "chapterStatuses" | "milestoneStatus" | "lateRegistrationStatus">) {
  return project.status === "approved" && project.finalApproved === true &&
    !lateRegistrationBlocksChapters(project.lateRegistrationStatus) && project.milestoneStatus === "on_track" && project.chapterStatuses?.length === 5 &&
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
