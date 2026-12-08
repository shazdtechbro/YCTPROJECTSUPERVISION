"use client";

import { useEffect } from "react";
import { useAsyncData } from "./use-async-data";
import type { MilestoneStatus } from "@/lib/types";
import type { LateRegistrationStatus } from "@/lib/late-registration";

export interface WorkProject {
  id: string;
  title: string;
  student: string;
  supervisor: string;
  supervisorId: string;
  milestoneStatus: MilestoneStatus;
  milestoneReason: string;
  stage: string;
  deadline: string | null;
  lateRegistrationStatus?: LateRegistrationStatus;
}
export type PendingReview = WorkProject & (
  | { reviewKind: "topic"; submissionId?: never; fileName?: never }
  | { reviewKind: "submission"; submissionId: string; fileName: string }
);

interface DashboardWork {
  byMilestoneStatus: Record<MilestoneStatus, number>;
  onTrack: WorkProject[];
  behind: WorkProject[];
  active: WorkProject[];
  overdue: WorkProject[];
  attention: WorkProject[];
  registrations: WorkProject[];
  reassignments: WorkProject[];
  unassignedProjects: WorkProject[];
  accountDeletions: { id: string; requestedAt: number | null }[];
  pending: PendingReview[];
  queueProjects: (WorkProject & {
    section: "attention" | "tickets";
    progressPct: number;
    openTicketCount: number;
    activityAt: number | null;
  })[];
  unassigned: { id: string; name: string; matricNumber: string }[];
}

export function useDashboardWork(uid: string) {
  const result = useAsyncData<DashboardWork>(async () => {
    if (!uid) return null;
    const response = await fetch("/api/work-queue", { cache: "no-store" });
    if (!response.ok) throw new Error("Could not load project work.");
    return response.json();
  }, [uid]);
  const refresh = result.retry;
  useEffect(() => {
    if (!uid) return;
    const update = () => { if (!document.hidden) refresh(); };
    const interval = window.setInterval(update, 30000);
    window.addEventListener("focus", update);
    return () => { window.clearInterval(interval); window.removeEventListener("focus", update); };
  }, [uid, refresh]);
  return result;
}

export function countSupervisorWork(data: DashboardWork | null | undefined) {
  const counts = new Map<string, { active: number; overdue: number; pending: number }>();
  if (!data) return counts;
  for (const status of ["active", "overdue", "pending"] as const) {
    for (const row of data[status]) {
      if (!row.supervisorId) continue;
      const bucket = counts.get(row.supervisorId) ?? { active: 0, overdue: 0, pending: 0 };
      bucket[status]++;
      counts.set(row.supervisorId, bucket);
    }
  }
  return counts;
}
