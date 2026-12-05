import { NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth/session";
import { getAdminDb } from "@/lib/firebase-admin";

export async function GET(_: Request, { params }: { params: { projectId: string } }) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "Sign in to continue." }, { status: 401 });
  const project = getAdminDb().doc(`projects/${params.projectId}`);
  const record = await project.get();
  const allowed = (user.role === "hod" && record.get("department") === user.department) ||
    (user.role === "supervisor" && record.get("supervisorId") === user.uid) ||
    (user.role === "student" && (record.get("lateRegistrationStudentIds") ?? [record.get("studentId")]).includes(user.uid));
  if (!allowed) return NextResponse.json({ error: "Registration unavailable." }, { status: 404 });
  const decision = await project.collection("registration_decisions").doc("latest").get();
  return NextResponse.json({ reason: decision.get("reason") ?? "" }, { headers: { "Cache-Control": "no-store" } });
}
