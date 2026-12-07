import { NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth/session";
import { getAdminDb } from "@/lib/firebase-admin";
import { canManageDepartmentRoster, isRemovableProfile } from "@/lib/roster-access";

export const runtime = "nodejs";

export async function GET() {
  const user = await getSessionUser();
  if (!user || !canManageDepartmentRoster(user, process.env.YCT_ROSTER_MANAGER_UIDS)) {
    return NextResponse.json({ error: "Profile removal is available only to a designated department HOD." }, { status: 403 });
  }

  const db = getAdminDb();
  const [profiles, projects] = await Promise.all([
    db.collection("users").where("department", "==", user.department).get(),
    db.collection("projects").where("department", "==", user.department).get(),
  ]);
  const requestedStudents = new Set(projects.docs.flatMap(project => {
    const request = project.get("rosterRemovalRequest");
    const studentId = project.get("studentId");
    return project.get("status") !== "archived" && studentId && request?.studentId === studentId &&
      request?.supervisorId === project.get("supervisorId") ? [studentId as string] : [];
  }));
  const members = profiles.docs.flatMap(doc => {
    const member = { uid: doc.id, role: doc.get("role"), department: doc.get("department") };
    if (!isRemovableProfile(user, member) || doc.get("deactivated") === true) return [];
    return [{
      id: doc.id,
      role: member.role,
      name: String(doc.get("displayName") || (member.role === "student" ? "Student" : "Supervisor")),
      removalRequested: member.role === "student" && requestedStudents.has(doc.id),
      matricNumber: member.role === "student" ? String(doc.get("matricNumber") ?? "") : "",
    }];
  }).sort((a, b) => a.name.localeCompare(b.name));
  return NextResponse.json({ members }, { headers: { "Cache-Control": "no-store" } });
}
