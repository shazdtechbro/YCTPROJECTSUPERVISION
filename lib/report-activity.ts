export const REPORT_WINDOW_DAYS = 60;

export const REPORT_ACTIVITY_KINDS = ["submissions", "comments", "tasks"] as const;
export type ReportActivityKind = (typeof REPORT_ACTIVITY_KINDS)[number];

export interface ReportActivityItem {
  id: string;
  title: string;
  projectId: string;
  projectTitle: string;
  createdAt: number;
  actorName: string;
  detail: string;
  href: string;
}

export type ReportActivity = Record<ReportActivityKind, ReportActivityItem[]>;
