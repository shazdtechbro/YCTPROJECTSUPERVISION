/**
 * Typed READ queries for `projects/{projectId}`. All writes go through
 * `/api/*` route handlers (server, admin) so `dashboard_stats` can be updated in
 * the same batch — see `lib/api/projects.ts`.
 */
import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  startAfter,
  type QueryDocumentSnapshot,
  orderBy,
  query,
  where,
} from "firebase/firestore";

import { getUser } from "./users";
import { getDb } from "@/lib/firebase";
import type { MilestoneStatus, ProjectDoc, ProjectStatus } from "@/lib/types";
import { projectConverter } from "./converters";
import { DEFAULT_PAGE_SIZE, fetchPage, type Page, type PageParams } from "./pagination";
import { paths } from "./paths";
import { isDefenceSchedule, type DefenceSchedule } from "@/lib/defence-schedule";
import { projectWithCurrentHealth } from "@/lib/milestone";

const projectsCol = () =>
  collection(getDb(), paths.projects).withConverter(projectConverter);

async function currentDefenceSchedule(): Promise<DefenceSchedule | null> {
  const response = await fetch("/api/department/defence", { cache: "no-store" });
  if (!response.ok) throw new Error("Could not load the current defence schedule.");
  const { schedule } = await response.json();
  return isDefenceSchedule(schedule) ? schedule : null;
}

async function withCurrentHealth(page: Page<ProjectDoc> | Promise<Page<ProjectDoc>>): Promise<Page<ProjectDoc>> {
  const resolved = await page;
  if (!resolved.items.length) return resolved;
  const schedule = await currentDefenceSchedule();
  const now = new Date();
  return { ...resolved, items: resolved.items.map((item) => projectWithCurrentHealth(item, schedule, now)) };
}

export async function getProject(
  projectId: string,
): Promise<ProjectDoc | null> {
  const snap = await getDoc(
    doc(getDb(), paths.project(projectId)).withConverter(projectConverter),
  );
  return snap.exists() ? projectWithCurrentHealth(snap.data(), await currentDefenceSchedule()) : null;
}

/**
 * Supervisor project list, filtered by status.
 * Composite index: (supervisorId ==, status ==, lastActivityAt desc).
 */
export function getSupervisorProjectsPage(
  supervisorId: string,
  status: ProjectStatus,
  params?: PageParams,
): Promise<Page<ProjectDoc>> {
  const q = query(
    projectsCol(),
    where("supervisorId", "==", supervisorId),
    where("status", "==", status),
    orderBy("lastActivityAt", "desc"),
  );
  return withCurrentHealth(fetchPage(q, params));
}

/** Roster retains completed assignments while keeping archived projects out. */
export function getSupervisorRosterPage(supervisorId: string, params?: PageParams): Promise<Page<ProjectDoc>> {
  if (!supervisorId) return Promise.resolve({ items: [], hasMore: false, cursor: null });
  return withCurrentHealth(fetchPage(query(
    projectsCol(),
    where("supervisorId", "==", supervisorId),
    where("status", "in", ["active", "submitted", "approved"] satisfies ProjectStatus[]),
    orderBy("lastActivityAt", "desc"),
  ), params));
}

export function getAssignedProjectsPage(supervisorId: string, params: PageParams): Promise<Page<ProjectDoc>> {
  return withCurrentHealth(fetchPage(query(projectsCol(), where("supervisorId", "==", supervisorId)), params));
}

/**
 * HOD department-wide project list. Filter the live verdict, not the stored
 * rollup, so setting the defence date immediately affects filtered results
 * without requiring a backfill or waiting for the nightly cron.
 */
export async function getDepartmentProjectsPage(
  department: string,
  milestoneStatus: MilestoneStatus | "all",
  params?: PageParams,
): Promise<Page<ProjectDoc>> {
  if (!department) return { items: [], hasMore: false, cursor: null };
  const base = query(projectsCol(), where("department", "==", department), orderBy("lastActivityAt", "desc"));
  if (milestoneStatus === "all") return withCurrentHealth(fetchPage(base, params));

  const schedule = await currentDefenceSchedule();
  const now = new Date();
  const pageSize = params?.pageSize ?? DEFAULT_PAGE_SIZE;
  const chunkSize = Math.max(25, pageSize + 1);
  const matched: { project: ProjectDoc; snapshot: QueryDocumentSnapshot<ProjectDoc> }[] = [];
  let cursor = params?.cursor;
  while (matched.length <= pageSize) {
    const snapshots = await getDocs(query(base, ...(cursor ? [startAfter(cursor)] : []), limit(chunkSize)));
    for (const snapshot of snapshots.docs) {
      const project = projectWithCurrentHealth(snapshot.data(), schedule, now);
      if (project.status !== "archived" && project.milestoneStatus === milestoneStatus) matched.push({ project, snapshot });
      if (matched.length > pageSize) break;
    }
    if (snapshots.size < chunkSize) break;
    cursor = snapshots.docs[snapshots.docs.length - 1];
  }
  const visible = matched.slice(0, pageSize);
  return { items: visible.map(({ project }) => project), cursor: visible.at(-1)?.snapshot ?? null, hasMore: matched.length > pageSize };
}

/** The project(s) owned by a student (normally exactly one). */
export async function getStudentProjectsPage(
  studentId: string,
  params?: PageParams,
): Promise<Page<ProjectDoc>> {
  if (!studentId) return { items: [], hasMore: false, cursor: null };
  const profile = await getUser(studentId);
  if (profile?.projectId) {
    const project = await getProject(profile.projectId);
    return { items: project ? [project] : [], hasMore: false, cursor: null };
  }
  const q = query(
    projectsCol(),
    where("studentId", "==", studentId),
    orderBy("lastActivityAt", "desc"),
  );
  return withCurrentHealth(fetchPage(q, params));
}

/** All projects for one supervisor within an HOD's own department. */
export function getDepartmentSupervisorProjectsPage(department: string, supervisorId: string, params?: PageParams) {
  return withCurrentHealth(fetchPage(query(
    projectsCol(),
    where("department", "==", department),
    where("supervisorId", "==", supervisorId),
  ), params));
}
