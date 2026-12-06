/**
 * Pure milestone-status logic. No Firebase, no I/O — just data in, verdict out.
 *
 * Called two ways:
 *  - batch, from `GET/POST /api/cron/update-status` (Vercel Cron, daily)
 *  - on the fly, from a dashboard for a single project (`computeMilestoneStatus`)
 */
import { defenceInstant, expectedChapterProgress, type DefenceSchedule } from "@/lib/defence-schedule";
import { MILESTONE_THRESHOLDS as T } from "@/lib/constants";
import { activeStageDeadline, PROJECT_STAGES, stageStatus } from "@/lib/project-stages";
import { isCalendarDate } from "@/lib/dates";
import type { MilestoneStatus, ProjectDoc } from "@/lib/types";

export interface MilestoneInputs {
  /** yyyy-mm-dd, or null if no defense scheduled yet. */
  defenseDate: string | null;
  officialDefenceAt?: Date;
  projectStartedAt?: Date | null;
  chapterProgress?: number;
  /** Most recent submission upload. */
  lastSubmissionDate: Date | null;
  allChaptersApproved?: boolean;
  submittedAfterStageDeadline?: boolean;
  topicDeclined?: boolean;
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

export const LATE_STAGE_SUBMISSION_REASON = "Submitted after the stage deadline.";

export function isPastStageDeadline(date: string | null | undefined, now: Date) {
  return isCalendarDate(date) && now > new Date(`${date}T23:59:59.999+01:00`);
}

export function projectMilestoneInputs(project: Pick<ProjectDoc, "chapterStatuses" | "proposalStatus" | "stageDeadlines" | "lateRegistrationStatus" | "finalApproved" | "topicStatus" | "finalSubmissionStatus"> & { status?: ProjectDoc["status"] }) {
  const actionableDeadline = PROJECT_STAGES.flatMap(stage => {
    const date = activeStageDeadline(project, stage);
    return date ? [date] : [];
  }).sort()[0];
  return {
    actionableDeadline,
    allChaptersApproved: project.chapterStatuses?.length === 5 && project.chapterStatuses.every((status) => status === "approved"),
    topicDeclined: project.topicStatus === "declined",
    waitingForReview: project.status === "submitted" || project.finalSubmissionStatus === "pending_review" || project.topicStatus === "pending" ||
      PROJECT_STAGES.some(stage => stageStatus(project, stage) === "in_review"),
    lateRegistration: Boolean(project.lateRegistrationStatus),
  };
}

export function computeMilestoneStatus(input: MilestoneInputs): MilestoneVerdict {
  const now = input.now ?? new Date();
  const official = input.officialDefenceAt;
  if (input.submittedAfterStageDeadline) return { status: "stalled", reason: LATE_STAGE_SUBMISSION_REASON };
  if (official && input.allChaptersApproved !== true) {
    return { status: "stalled", reason: "The departmental defence date is set and not all five chapters are approved." };
  }
  if (input.finalApproved) return { status: "on_track", reason: "Final project approved" };
  if (isPastStageDeadline(input.actionableDeadline, now)) {
    return { status: "behind", reason: "A submission deadline has passed." };
  }
  const defence = input.defenseDate ? new Date(`${input.defenseDate}T23:59:59+01:00`) : official ?? null;
  if (input.lateRegistration && (input.chapterProgress ?? 0) === 0) {
    return { status: "behind", reason: "Late registration. Chapter work is still outstanding." };
  }
  if (defence) {
    const days = (defence.getTime() - now.getTime()) / DAY;
    if (days <= T.finalDueWindowDays) return { status: "behind", reason: "Final approval is still outstanding near defence." };
    if (input.projectStartedAt && input.chapterProgress !== undefined &&
        input.chapterProgress < expectedChapterProgress(input.projectStartedAt, defence, now)) {
      return { status: "behind", reason: "Chapter progress is behind the defence schedule." };
    }
  }
  if (input.topicDeclined) return { status: "behind", reason: "A revised topic is needed." };
  if (input.waitingForReview) return { status: "on_track", reason: "Waiting for supervisor review." };
  return defence || input.actionableDeadline || (input.chapterProgress ?? 0) > 0 || input.lastSubmissionDate
    ? { status: "on_track", reason: "On schedule" }
    : { status: "not_started", reason: "Schedule not set" };
}


type MilestoneProject = Pick<ProjectDoc,
  "defenseDate" | "department" | "createdAt" | "progressPct" |
  "lastSubmissionAt" | "submittedAfterStageDeadline" | "lastActivityAt" |
  "ticketsLast30Days" | "finalApproved" | "proposalStatus" | "chapterStatuses" |
  "stageDeadlines" | "lateRegistrationStatus" | "topicStatus" | "finalSubmissionStatus" | "status"
>;

export function projectMilestoneVerdict(project: MilestoneProject, schedule: DefenceSchedule | null, now = new Date()) {
  return computeMilestoneStatus({
    ...projectMilestoneInputs(project),
    defenseDate: project.defenseDate ?? null,
    officialDefenceAt: schedule ? defenceInstant(schedule) : undefined,
    submittedAfterStageDeadline: project.submittedAfterStageDeadline === true,
    projectStartedAt: project.createdAt?.toDate?.() ?? null,
    chapterProgress: project.progressPct,
    lastSubmissionDate: project.lastSubmissionAt?.toDate?.() ?? null,
    lastActivityDate: project.lastActivityAt?.toDate?.() ?? null,
    ticketsLast30Days: project.ticketsLast30Days ?? 0,
    finalApproved: Boolean(project.finalApproved),
    now,
  });
}

export function projectWithCurrentHealth(project: ProjectDoc, schedule: DefenceSchedule | null, now = new Date()): ProjectDoc {
  const verdict = projectMilestoneVerdict(project, schedule, now);
  return { ...project, milestoneStatus: verdict.status, milestoneReason: verdict.reason };
}
