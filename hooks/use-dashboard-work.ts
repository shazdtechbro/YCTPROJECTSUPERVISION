"use client";

import { useEffect } from "react";
import { useAsyncData } from "./use-async-data";
import type { LateRegistrationStatus } from "@/lib/late-registration";

export interface WorkProject {
  id: string;
  title: string;
  student: string;
  supervisor: string;
  stage: string;
  deadline: string | null;
  lateRegistrationStatus?: LateRegistrationStatus;
}
interface DashboardWork {
  active: WorkProject[];
  overdue: WorkProject[];
  registrations: WorkProject[];
  reassignments: WorkProject[];
  accountDeletions: { id: string; requestedAt: number | null }[];
  pending: (WorkProject & { submissionId: string; fileName: string })[];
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
