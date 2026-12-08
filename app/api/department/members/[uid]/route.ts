import { NextResponse, type NextRequest } from "next/server";
import { FieldValue } from "firebase-admin/firestore";
import { getSessionUser } from "@/lib/auth/session";
import { getAdminAuth, getAdminDb } from "@/lib/firebase-admin";
import { closeStudentProject, sharedProjectRemovalError } from "@/lib/server/remove-project";
import { canManageDepartmentRoster, isRemovableProfile, mustReassignBeforeRemoval } from "@/lib/roster-access";

export const runtime = "nodejs";

export async function DELETE(_req: NextRequest, { params }: { params: { uid: string } }) {
  const user = await getSessionUser();
  if (!user || !canManageDepartmentRoster(user, process.env.YCT_ROSTER_MANAGER_UIDS)) {
    return NextResponse.json({ error: "Profile removal is available only to a designated department HOD." }, { status: 403 });
  }
  if (!/^[\w-]{1,128}$/.test(params.uid)) return NextResponse.json({ error: "Profile not found." }, { status: 404 });
  const db = getAdminDb();
  const target = db.doc(`users/${params.uid}`);
  const outcome = await db.runTransaction(async tx => {
    const snapshot = await tx.get(target);
    const profile = { uid: target.id, role: snapshot.get("role"), department: snapshot.get("department") };
    if (!isRemovableProfile(user, profile)) return "not_found";
    if (snapshot.get("deactivated") === true) return "removed";
    if (profile.role === "supervisor") {
      const projects = await tx.get(db.collection("projects").where("supervisorId", "==", target.id));
      if (mustReassignBeforeRemoval(profile.role, projects.docs.map(project => project.get("status")))) return "assigned";
      tx.set(db.doc(`dashboard_stats/${target.id}`), { deactivated: true }, { merge: true });
    }
    if (profile.role === "student") {
      const deletionRequest = await tx.get(db.doc(`account_deletion_requests/${target.id}`));
      if (await closeStudentProject(tx, db, snapshot, user.uid, user.department) === "shared") return "shared";
      if (deletionRequest.exists) tx.update(deletionRequest.ref, { status: "resolved", resolvedAt: FieldValue.serverTimestamp() });
    }
    tx.update(target, { deactivated: true, updatedAt: FieldValue.serverTimestamp() });
    tx.create(db.collection("department_roster_audit").doc(), {
      actorId: user.uid, targetId: target.id, targetRole: profile.role, department: user.department,
      action: "profile_removed", createdAt: FieldValue.serverTimestamp(),
    });
    return "removed";
  });
  if (outcome === "not_found") return NextResponse.json({ error: "Profile not found." }, { status: 404 });
  if (outcome === "shared") return NextResponse.json({ error: sharedProjectRemovalError }, { status: 409 });
  if (outcome === "assigned") {
    return NextResponse.json({ error: "Reassign this supervisor’s current projects before removing their profile." }, { status: 409 });
  }

  // The profile flag is the immediate access boundary for all app reads/writes.
  // Disable the sign-in too; some imported/test profiles have no Auth account.
  try {
    const auth = getAdminAuth();
    await auth.updateUser(target.id, { disabled: true });
    await auth.revokeRefreshTokens(target.id);
  } catch (error) {
    if ((error as { code?: string })?.code !== "auth/user-not-found") {
      return NextResponse.json({ status: "removed", signInDisabled: false });
    }
  }
  return NextResponse.json({ status: "removed", signInDisabled: true });
}
