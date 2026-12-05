import { NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth/session";
import { getAdminDb } from "@/lib/firebase-admin";
import { currentStage } from "@/lib/project-stages";
import { formatProjectTitle } from "@/lib/project-title";
import type { ProjectDoc, SubmissionDoc } from "@/lib/types";

export async function GET() {
  const user = await getSessionUser();
  if (!user || user.role === "student") return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  const db = getAdminDb();
  const scope = user.role === "hod" ? ["department", user.department] : ["supervisorId", user.uid];
  const snapshots = await db.collection("projects").where(scope[0], "==", scope[1]).get();
  const projects = snapshots.docs.map(snap => ({ ...snap.data(), id: snap.id } as ProjectDoc))
    .filter(project => project.status !== "archived");
  const row = (project: ProjectDoc) => ({
    id: project.id, title: formatProjectTitle(project.title ?? ""), student: project.studentName,
    supervisor: project.supervisorName, stage: currentStage(project).label,
    deadline: currentStage(project).deadline, lateRegistrationStatus: project.lateRegistrationStatus,
  });
  const pending = user.role === "supervisor" ? (await Promise.all(
    projects.filter(p => !p.finalApproved).map(async (project) => {
      const snapshots = await db.collection(`projects/${project.id}/submissions`).get();
      const submissions = snapshots.docs.map(snap => ({ ...snap.data(), id: snap.id } as SubmissionDoc))
        .sort((a, b) => b.version - a.version);
      const stages = new Set<string>();
      return submissions.flatMap(submission => {
        const key = (submission.kind === "chapter" || submission.kind === "revision") && submission.chapterNumber
          ? `chapter${submission.chapterNumber}` : submission.kind;
        if (stages.has(key)) return [];
        stages.add(key);
        return submission.status === "pending_review" ? [{
          ...row(project), submissionId: submission.id, fileName: submission.fileName,
        }] : [];
      });
    }),
  )).flat() : [];
  const unassigned = user.role === "hod" ? (await db.collection("users").where("department", "==", user.department).get()).docs
    .filter(student => student.get("role") === "student" && student.get("lateRegistration") === true && !student.get("projectId"))
    .map(student => ({ id: student.id, name: student.get("displayName") as string, matricNumber: student.get("matricNumber") as string })) : [];
  const accountDeletions = user.role === "hod" ? (await db.collection("account_deletion_requests").where("department", "==", user.department).get()).docs
    .filter(request => request.get("status") === "pending")
    .map(request => ({ id: request.id, requestedAt: request.get("requestedAt")?.toMillis?.() ?? null })) : [];
  return NextResponse.json({
    active: projects.filter(project => project.status === "active").map(row),
    overdue: projects.filter(project => project.milestoneStatus === "stalled" && !project.finalApproved).map(row),
    registrations: projects.filter(project => project.lateRegistrationStatus === "pending" && !project.finalApproved).map(row),
    reassignments: user.role === "hod" ? projects.filter(project => project.reassignmentRequestedBy).map(row) : [],
    pending, unassigned, accountDeletions,
  }, { headers: { "Cache-Control": "no-store" } });
}
