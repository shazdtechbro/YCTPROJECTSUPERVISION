import "server-only";
import { FieldValue, type DocumentSnapshot, type Firestore, type Transaction } from "firebase-admin/firestore";

export function projectMemberIds(project: DocumentSnapshot): string[] {
  const lead = project.get("studentId");
  const partners = project.get("memberIds");
  return [...new Set([lead, ...(Array.isArray(partners) ? partners : [])])]
    .filter((id): id is string => typeof id === "string" && /^[\w-]{1,128}$/.test(id));
}

export const sharedProjectRemovalError = "This account belongs to a shared project. Contact your HOD to review the shared project before closing this account. Your colleagues’ access has not changed.";

/** Move the parent document out of every active query. The denial-by-default rules
 * protect the copy; the old path's child records and storage objects are retained. */
export async function removeProject(
  tx: Transaction,
  db: Firestore,
  project: DocumentSnapshot,
  actorId: string,
  department: string,
  reason: "hod_project_removal" | "student_account_closed",
) {
  const data = project.data();
  if (!data || data.department !== department) throw new Error("Project removal scope mismatch.");
  const memberIds = projectMemberIds(project);
  const snapshot = await Promise.all(memberIds.map(uid => tx.get(db.doc(`users/${uid}`))));
  const statsRef = data.supervisorId ? db.doc(`dashboard_stats/${data.supervisorId}`) : null;
  const stats = statsRef ? await tx.get(statsRef) : null;
  const pending = stats?.exists
    ? await tx.get(project.ref.collection("submissions").where("status", "==", "pending_review"))
    : null;
  const now = FieldValue.serverTimestamp();
  tx.create(db.doc(`removed_projects/${project.id}`), { project: data, department, reason, removedBy: actorId, removedAt: now });
  tx.create(db.collection("department_roster_audit").doc(), { actorId, projectId: project.id, department, action: "project_removed", reason, createdAt: now });
  snapshot.forEach(member => {
    if (member.get("projectId") === project.id && member.get("department") === department) {
      tx.update(db.doc(`users/${member.id}`), { projectId: null, supervisorId: null, updatedAt: now });
    }
  });
  if (statsRef && stats?.exists) {
    const health = String(data.milestoneStatus ?? "not_started");
    const count = (key: string) => Number(stats.get(key)) || 0;
    tx.update(statsRef, {
      activeProjects: Math.max(0, count("activeProjects") - Number(data.status === "active")),
      overdueCount: Math.max(0, count("overdueCount") - Number(health === "stalled")),
      pendingSubmissions: Math.max(0, count("pendingSubmissions") - (pending?.size ?? 0)),
      openTickets: Math.max(0, count("openTickets") - (Number(data.openTicketCount) || 0)),
      [`byMilestoneStatus.${health}`]: Math.max(0, (Number(stats.get(`byMilestoneStatus.${health}`)) || 0) - 1),
      updatedAt: now,
    });
  }
  tx.delete(project.ref);
}

/** Account closure must preserve all other group members and their project. */
export async function closeStudentProject(
  tx: Transaction,
  db: Firestore,
  profile: DocumentSnapshot,
  actorId: string,
  department: string,
): Promise<"shared" | "closed"> {
  const projectId = profile.get("projectId");
  const direct = typeof projectId === "string" && /^[\w-]{1,128}$/.test(projectId)
    ? await tx.get(db.doc(`projects/${projectId}`)) : null;
  // Some older profiles have no backlink. Resolve their project records too.
  const [owned, grouped] = await Promise.all([
    tx.get(db.collection("projects").where("studentId", "==", profile.id)),
    tx.get(db.collection("projects").where("memberIds", "array-contains", profile.id)),
  ]);
  const projects = Array.from(new Map([...owned.docs, ...grouped.docs, ...(direct?.exists ? [direct] : [])]
    .map(project => [project.id, project])).values());
  if (projects.some(p => p.get("department") !== department || p.get("studentId") !== profile.id
    || projectMemberIds(p).some(id => id !== profile.id))) return "shared";
  // Multiple active links are not safe to clean up implicitly.
  if (projects.length > 1) return "shared";
  if (projects[0]) await removeProject(tx, db, projects[0], actorId, department, "student_account_closed");
  return "closed";
}
