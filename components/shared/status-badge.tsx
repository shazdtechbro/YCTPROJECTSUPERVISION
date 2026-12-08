import { cn } from "@/lib/utils";
import type { MilestoneStatus, ProjectStatus, SubmissionStatus, TicketStatus, TopicStatus } from "@/lib/types";

type AnyStatus = MilestoneStatus | ProjectStatus | SubmissionStatus | TicketStatus | "complete";

const LABEL: Record<AnyStatus, string> = {
  on_track: "On track",
  not_started: "Schedule not set",
  behind: "Behind",
  stalled: "Overdue",
  active: "Active",
  submitted: "Submitted",
  approved: "Approved",
  archived: "Archived",
  complete: "Complete",
  pending_review: "Pending review",
  changes_requested: "Changes requested",
  open: "Open",
  in_progress: "In progress",
  blocked: "Blocked",
  done: "Done",
};

type Tone = "green" | "amber" | "red" | "ink" | "gray";
const TONE_OF: Record<AnyStatus, Tone> = {
  not_started: "gray", on_track: "green", behind: "amber", stalled: "red",
  active: "ink", submitted: "amber", approved: "green", archived: "gray", complete: "green",
  pending_review: "amber", changes_requested: "red",
  open: "ink", in_progress: "amber", blocked: "red", done: "gray",
};
const TONE_CLASS: Record<Tone, string> = {
  green: "bg-brand-50 text-brand-700",
  amber: "bg-sun-100 text-behind",
  red: "bg-[#A62020] text-white",
  ink: "bg-ink/[0.06] text-ink",
  gray: "bg-cream-2 text-ink-2",
};

/** Health / status chip. Always a dot plus a label, never colour alone. */
export function StatusBadge({ status, className }: { status: AnyStatus; dot?: boolean; className?: string }) {
  return (
    <span className={cn("chip", TONE_CLASS[TONE_OF[status]], className)}>
      <span aria-hidden className="h-1.5 w-1.5 shrink-0 rounded-full bg-current" />
      <span className="whitespace-nowrap">{LABEL[status]}</span>
    </span>
  );
}
export const HealthBadge = StatusBadge;
export const STATUS_LABEL = LABEL;

export function TopicStatusBadge({ status }: { status?: TopicStatus }) {
  if (!status) return null;
  const tone = status === "approved" ? "green" : status === "declined" ? "red" : "amber";
  return <span className={cn("chip whitespace-normal", TONE_CLASS[tone])}>
    {status === "approved" ? "Topic approved" : status === "declined" ? "Needs a revised topic" : "Topic pending"}
  </span>;
}
