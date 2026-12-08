import { normalizePersonName } from "@/lib/display-case";
import { NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth/session";
import { getAdminDb } from "@/lib/firebase-admin";
import { projectWithCurrentHealth } from "@/lib/milestone";
import { loadDepartmentDefence } from "@/lib/server/department-defence";
import { currentStage } from "@/lib/project-stages";
import { supervisorQueueSection } from "@/lib/supervisor-queue";
import { formatProjectTitle } from "@/lib/project-title";
import type { MilestoneStatus, ProjectDoc, SubmissionDoc } from "@/lib/types";

export async function GET() {
  const user = await getSessionUser();
  if (!user || user.role === "student") return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  const db = getAdminDb();
  const scope = user.role === "hod" ? ["department", user.department] : ["supervisorId", user.uid];
  const snapshots = await db.collection("projects").where(scope[0], "==", scope[1]).get();
  const schedule = await loadDepartmentDefence(user.department);
  const now = new Date();
  const projects = snapshots.docs.map(snap => projectWithCurrentHealth({ ...snap.data(), id: snap.id } as ProjectDoc, schedule, now))
    .filter(project => project.status !== "archived" && project.department === user.department);
  const row = (project: ProjectDoc) => ({
    id: project.id, title: formatProjectTitle(project.title ?? ""), student: normalizePersonName(project.studentName),
    supervisorId: project.supervisorId, milestoneStatus: project.milestoneStatus, milestoneReason: project.milestoneReason,
    supervisor: normalizePersonName(project.supervisorName), stage: currentStage(project).label,
    deadline: currentStage(project).deadline, lateRegistrationStatus: project.lateRegistrationStatus,
  });
  const pending = (await Promise.all(
    projects.filter(p => p.supervisorId && !p.finalApproved && p.status !== "approved").map(async (project) => {
      const snapshots = await db.collection(`projects/${project.id}/submissions`).get();
      const submissions = snapshots.docs.map(snap => ({ ...snap.data(), id: snap.id } as SubmissionDoc))
        .sort((a, b) => b.version - a.version);
      const stages = new Set<string>();
      const projectRow = row(project);
      const files = submissions.flatMap(submission => {
        const key = (submission.kind === "chapter" || submission.kind === "revision") && submission.chapterNumber
          ? `chapter${submission.chapterNumber}` : submission.kind;
        if (stages.has(key)) return [];
        stages.add(key);
        return submission.status === "pending_review" ? [{
          ...projectRow, reviewKind: "submission" as const, submissionId: submission.id, fileName: submission.fileName,
        }] : [];
      });
      return project.topicStatus === "pending"
        ? [{ ...projectRow, reviewKind: "topic" as const }, ...files]
        : files;
    }),
  )).flat();
  const pendingProjectIds = new Set(pending.map(item => item.id));
  const unassigned = user.role === "hod" ? (await db.collection("users").where("department", "==", user.department).get()).docs
    .filter(student => student.get("role") === "student" && student.get("lateRegistration") === true && !student.get("projectId"))
    .map(student => ({ id: student.id, name: normalizePersonName(student.get("displayName") as string), matricNumber: student.get("matricNumber") as string })) : [];
  const accountDeletions = user.role === "hod" ? (await db.collection("account_deletion_requests").where("department", "==", user.department).get()).docs
    .filter(request => request.get("status") === "pending")
    .map(request => ({ id: request.id, requestedAt: request.get("requestedAt")?.toMillis?.() ?? null })) : [];
  const byMilestoneStatus: Record<MilestoneStatus, number> = { on_track: 0, behind: 0, stalled: 0, not_started: 0 };
  for (const project of projects) byMilestoneStatus[project.milestoneStatus] += 1;
  return NextResponse.json({
    byMilestoneStatus,
    onTrack: projects.filter(project => project.milestoneStatus === "on_track").map(row),
    behind: projects.filter(project => project.milestoneStatus === "behind").map(row),
    active: projects.filter(project => project.status === "active").map(row),
    overdue: projects.filter(project => project.milestoneStatus === "stalled").map(row),
    attention: projects.filter(project => project.milestoneStatus === "behind" || project.milestoneStatus === "stalled" || project.lateRegistrationStatus === "pending").map(row),
    registrations: projects.filter(project => project.lateRegistrationStatus === "pending" && !project.finalApproved).map(row),
    reassignments: user.role === "hod" ? projects.filter(project => project.reassignmentRequestedBy).map(row) : [],
    queueProjects: user.role === "supervisor" ? projects.flatMap(project => {
      const section = supervisorQueueSection(project, pendingProjectIds.has(project.id));
      return section ? [{
        ...row(project), section, progressPct: project.progressPct, openTicketCount: project.openTicketCount,
        activityAt: project.lastActivityAt?.toMillis?.() ?? null,
      }] : [];
    }) : [],
    pending, unassigned, accountDeletions,
    unassignedProjects: user.role === "hod" ? projects.filter(project => project.supervisorId === "").map(row) : [],
  }, { headers: { "Cache-Control": "no-store" } });
}
