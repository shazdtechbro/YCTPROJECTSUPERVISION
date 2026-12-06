import { NextResponse, type NextRequest } from "next/server";
import { getSessionUser } from "@/lib/auth/session";
import { getAdminDb } from "@/lib/firebase-admin";
import { canManageDepartmentRoster } from "@/lib/roster-access";
import { removeProject } from "@/lib/server/remove-project";

export const runtime = "nodejs";

export async function GET(_req: NextRequest, { params }: { params: { projectId: string } }) {
  const actor = await getSessionUser();
  if (!actor || !canManageDepartmentRoster(actor, process.env.YCT_ROSTER_MANAGER_UIDS)) {
    return NextResponse.json({ allowed: false }, { status: 403 });
  }
  if (!/^[\w-]{1,128}$/.test(params.projectId)) return NextResponse.json({ allowed: false }, { status: 404 });
  const project = await getAdminDb().doc(`projects/${params.projectId}`).get();
  return project.get("department") === actor.department
    ? NextResponse.json({ allowed: true }, { headers: { "Cache-Control": "no-store" } })
    : NextResponse.json({ allowed: false }, { status: 404 });
}

export async function DELETE(_req: NextRequest, { params }: { params: { projectId: string } }) {
  const actor = await getSessionUser();
  if (!actor || !canManageDepartmentRoster(actor, process.env.YCT_ROSTER_MANAGER_UIDS)) {
    return NextResponse.json({ error: "Only a designated department HOD can remove projects." }, { status: 403 });
  }
  if (!/^[\w-]{1,128}$/.test(params.projectId)) return NextResponse.json({ error: "Project not found." }, { status: 404 });

  const db = getAdminDb();
  const outcome = await db.runTransaction(async tx => {
    const project = await tx.get(db.doc(`projects/${params.projectId}`));
    if (!project.exists) {
      const previous = await tx.get(db.doc(`removed_projects/${params.projectId}`));
      return previous.get("department") === actor.department;
    }
    if (project.get("department") !== actor.department) return false;
    await removeProject(tx, db, project, actor.uid, actor.department, "hod_project_removal");
    return true;
  });
  return outcome ? NextResponse.json({ status: "removed" })
    : NextResponse.json({ error: "Project not found." }, { status: 404 });
}
