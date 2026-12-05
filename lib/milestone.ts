/**
 * Pure milestone-status logic. No Firebase, no I/O — just data in, verdict out.
 *
 * Called two ways:
 *  - batch, from `GET/POST /api/cron/update-status` (Vercel Cron, daily)
 *  - on the fly, from a dashboard for a single project (`computeMilestoneStatus`)
 */
import { expectedChapterProgress } from "@/lib/defence-schedule";
import { MILESTONE_THRESHOLDS as T } from "@/lib/constants";
import { activeStageDeadline, PROJECT_STAGES, stageStatus } from "@/lib/project-stages";
import type { MilestoneStatus, ProjectDoc } from "@/lib/types";

export interface MilestoneInputs {
  /** yyyy-mm-dd, or null if no defense scheduled yet. */
  defenseDate: string | null;
  officialDefenceAt?: Date;
  projectStartedAt?: Date | null;
  chapterProgress?: number;
  /** Most recent submission upload. */
  lastSubmissionDate: Date | null;
  /** Most recent activity of any kind (submission, ticket, comment). */
  lastActivityDate: Date | null;
  /** Ticket count in the trailing 30 days. */
  ticketsLast30Days: number;
  /** Whether a `final` submission has been approved. */
  finalApproved: boolean;
  now?: Date;
  actionableDeadline?: string | null;
  waitingForReview?: boolean;
  lateRegistration?: boolean;
}

export interface MilestoneVerdict {
  status: MilestoneStatus;
  reason: string;
}

const DAY = 86_400_000;

export function projectMilestoneInputs(project: Pick<ProjectDoc, "chapterStatuses" | "proposalStatus" | "stageDeadlines" | "lateRegistrationStatus" | "finalApproved" | "topicStatus" | "finalSubmissionStatus"> & { status?: ProjectDoc["status"] }) {
  const actionableDeadline = PROJECT_STAGES.flatMap(stage => {
    const date = activeStageDeadline(project, stage);
    return date ? [date] : [];
  }).sort()[0];
  return {
    actionableDeadline,
    waitingForReview: project.status === "submitted" || project.finalSubmissionStatus === "pending_review" || project.topicStatus === "pending" ||
      PROJECT_STAGES.some(stage => stageStatus(project, stage) === "in_review"),
    lateRegistration: Boolean(project.lateRegistrationStatus),
  };
}

export function computeMilestoneStatus(input: MilestoneInputs): MilestoneVerdict {
  const now = input.now ?? new Date();
  if (input.finalApproved) return { status: "on_track", reason: "Final project approved" };
  if (input.actionableDeadline && now >= new Date(`${input.actionableDeadline}T23:59:59.999+01:00`)) {
    return { status: "stalled", reason: "A submission deadline has passed." };
  }
  const defence = input.defenseDate ? new Date(`${input.defenseDate}T23:59:59+01:00`) : input.officialDefenceAt ?? null;
  if (input.lateRegistration && (input.chapterProgress ?? 0) === 0) {
    return { status: "behind", reason: "Late registration. Chapter work is still outstanding." };
  }
  if (input.waitingForReview) {
    return defence || input.actionableDeadline
      ? { status: "on_track", reason: "Waiting for supervisor review." }
      : { status: "not_started", reason: "Waiting for supervisor review." };
  }
  if (defence) {
    const days = (defence.getTime() - now.getTime()) / DAY;
    if (days <= T.finalDueWindowDays) return { status: "behind", reason: "Final approval is still outstanding near defence." };
    if (input.projectStartedAt && input.chapterProgress !== undefined &&
        input.chapterProgress < expectedChapterProgress(input.projectStartedAt, defence, now)) {
      return { status: "behind", reason: "Chapter progress is behind the defence schedule." };
    }
  }
  return defence || input.actionableDeadline
    ? { status: "on_track", reason: "On schedule" }
    : { status: "not_started", reason: "Schedule not set" };
}
