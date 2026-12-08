import { NextResponse, type NextRequest } from "next/server";
import { FieldValue, type WriteBatch, type Firestore } from "firebase-admin/firestore";
import { getSessionUser } from "@/lib/auth/session";
import { getAdminDb } from "@/lib/firebase-admin";
import { queueNotification } from "@/lib/server/notify";
import { canManageDepartmentRoster } from "@/lib/roster-access";
import type { ProjectDoc } from "@/lib/types";

type Context = { params: { projectId: string } };

export async function GET(_: NextRequest, { params }: Context) {
  const user = await getSessionUser();
  if (user?.role !== "hod") return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  const db = getAdminDb();
  const project = await db.doc(`projects/${params.projectId}`).get();
  const canInitiate = canManageDepartmentRoster(user, process.env.YCT_ROSTER_MANAGER_UIDS);
  if (project.get("department") !== user.department || project.get("status") === "archived" ||
      (!project.get("reassignmentRequestedBy") && !canInitiate)) {
    return NextResponse.json({ error: "No reassignment request is available." }, { status: 404 });
  }
  const staff = await db.collection("users").where("department", "==", user.department).get();
  return NextResponse.json({ supervisors: staff.docs.filter(s => s.get("role") === "supervisor" && s.get("deactivated") !== true && s.id !== project.get("supervisorId"))
    .map(s => ({ id: s.id, name: s.get("displayName") as string })), canInitiate });
}

export async function POST(req: NextRequest, { params }: Context) {
  const user = await getSessionUser();
  if (!user || (user.role !== "hod" && user.role !== "supervisor")) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  const input = await req.json().catch(() => null);
  const incoming = input?.supervisorId;
  const removal = input?.intent === "unassign";
  if (!input || (input.intent !== undefined && !removal)) return NextResponse.json({ error: "Invalid roster action." }, { status: 400 });
  if (removal && user.role !== "supervisor") return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  if (user.role === "hod" && (typeof incoming !== "string" || !/^[\w-]{1,128}$/.test(incoming))) {
    return NextResponse.json({ error: "Choose a receiving supervisor." }, { status: 400 });
  }
  const db = getAdminDb();
  const ref = db.doc(`projects/${params.projectId}`);
  return db.runTransaction(async tx => {
    const record = await tx.get(ref);
    const project = record.data() as ProjectDoc | undefined;
    if (!project || project.department !== user.department) return NextResponse.json({ error: "Project unavailable." }, { status: 404 });
    if (project.status === "archived") return NextResponse.json({ error: "This project is archived." }, { status: 409 });
    if (user.role === "supervisor") {
      if (project.supervisorId !== user.uid) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
      if (removal) {
        if (!project.studentId || input?.expectedStudentId !== project.studentId) {
          return NextResponse.json({ error: "The student changed. Refresh the roster and try again." }, { status: 409 });
        }
        if (project.memberIds?.some(id => id !== project.studentId)) {
          return NextResponse.json({ error: "This project is shared. Use Request reassignment so the HOD can transfer the whole team without separating its records." }, { status: 409 });
        }
        const target = await tx.get(db.doc(`users/${project.studentId}`));
        if (target.get("role") !== "student" || target.get("department") !== user.department || target.get("deactivated") === true || (target.get("projectId") && target.get("projectId") !== params.projectId)) {
          return NextResponse.json({ error: "Student profile unavailable or assigned to a different project." }, { status: 409 });
        }
        const now = FieldValue.serverTimestamp();
        tx.set(ref, { supervisorId: "", supervisorName: "", reassignmentRequestedBy: null, rosterRemovalRequest: null, updatedAt: now }, { merge: true });
        tx.set(target.ref, { supervisorId: "" }, { merge: true });
        shiftWorkload(tx as unknown as WriteBatch, db, user.uid, project, -1);
        tx.create(ref.collection("activity").doc(), { kind: "membership", title: "Project unassigned from supervisor", actorId: user.uid, createdAt: now });
        tx.create(db.collection("department_roster_audit").doc(), {
          actorId: user.uid, targetId: project.studentId, targetRole: "student", department: user.department,
          projectId: params.projectId, action: "supervisor_unassigned", createdAt: now,
        });
        return NextResponse.json({ status: "unassigned" });
      }
      if (!project.reassignmentRequestedBy) {
        tx.set(ref, { reassignmentRequestedBy: user.uid, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
        tx.create(ref.collection("activity").doc(), { kind: "membership", title: "Supervisor reassignment requested", actorId: user.uid, createdAt: FieldValue.serverTimestamp() });
      }
      return NextResponse.json({ status: "pending" });
    }
    if (!project.reassignmentRequestedBy && project.supervisorId === incoming) return NextResponse.json({ status: "reassigned" });
    const canInitiate = canManageDepartmentRoster(user, process.env.YCT_ROSTER_MANAGER_UIDS);
    const hasRequest = Boolean(project.reassignmentRequestedBy) && project.reassignmentRequestedBy === project.supervisorId;
    if ((!hasRequest && !canInitiate) || project.supervisorId === incoming ||
        input.expectedSupervisorId !== project.supervisorId) {
      return NextResponse.json({ error: "The assignment changed. Refresh the project and try again." }, { status: 409 });
    }
    const recipient = await tx.get(db.doc(`users/${incoming}`));
    if (recipient.get("department") !== user.department || recipient.get("role") !== "supervisor" || recipient.get("deactivated") === true) {
      return NextResponse.json({ error: "Choose a supervisor in your department." }, { status: 400 });
    }
    const memberIds = project.memberIds?.length ? project.memberIds : [project.studentId];
    const members = await Promise.all(memberIds.map(id => tx.get(db.doc(`users/${id}`))));
    const supervisorName = recipient.get("displayName") as string;
    tx.set(ref, { supervisorId: incoming, supervisorName, reassignmentRequestedBy: null, rosterRemovalRequest: null, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
    members.forEach((member, index) => {
      if (member.get("role") === "student" && member.get("department") === user.department &&
          (member.get("projectId") === params.projectId ||
           (project.supervisorId === "" && !member.get("projectId") && member.get("supervisorId") === ""))) {
        tx.set(db.doc(`users/${memberIds[index]}`), { supervisorId: incoming }, { merge: true });
      }
    });
    shiftWorkload(tx as unknown as WriteBatch, db, project.supervisorId, project, -1);
    shiftWorkload(tx as unknown as WriteBatch, db, incoming, project, 1);
    tx.create(ref.collection("activity").doc(), { kind: "membership", title: `Project reassigned to ${supervisorName}`, actorId: user.uid, createdAt: FieldValue.serverTimestamp() });
    queueNotification(tx as unknown as WriteBatch, db, incoming, {
      kind: "project", title: project.lateRegistrationStatus === "pending" ? "Assigned project has a late registration to review" : "A project has been assigned to you",
      href: `/supervisor/projects/${params.projectId}${project.lateRegistrationStatus === "pending" ? "#late-registration" : ""}`,
      actorName: user.name ?? "Head of Department",
    });
    return NextResponse.json({ status: "reassigned" });
  });
}

function shiftWorkload(batch: WriteBatch, db: Firestore, staffId: string, project: ProjectDoc, sign: number) {
  if (!staffId) return;
  batch.set(db.doc(`dashboard_stats/${staffId}`), {
    activeProjects: FieldValue.increment(project.status === "active" ? sign : 0),
    overdueCount: FieldValue.increment(project.milestoneStatus === "stalled" ? sign : 0),
    byMilestoneStatus: { [project.milestoneStatus]: FieldValue.increment(sign) },
    updatedAt: FieldValue.serverTimestamp(),
  }, { merge: true });
}
