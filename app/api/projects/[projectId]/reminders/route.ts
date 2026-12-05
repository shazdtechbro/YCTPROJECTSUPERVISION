import { NextResponse, type NextRequest } from "next/server";
import { Timestamp, type WriteBatch } from "firebase-admin/firestore";
import { getSessionUser } from "@/lib/auth/session";
import { getAdminDb } from "@/lib/firebase-admin";
import { queueNotification } from "@/lib/server/notify";

type Context = { params: { projectId: string } };

export async function GET(_: NextRequest, { params }: Context) {
  const user = await getSessionUser();
  if (user?.role !== "hod") return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  const ref = getAdminDb().doc(`projects/${params.projectId}`);
  const project = await ref.get();
  if (project.get("department") !== user.department) return NextResponse.json({ error: "Project unavailable." }, { status: 404 });
  const saved = await ref.collection("reminders").doc("latest").get();
  return NextResponse.json({ sentAt: saved.get("sentAt")?.toMillis?.() ?? null });
}

export async function POST(req: NextRequest, { params }: Context) {
  const user = await getSessionUser();
  if (user?.role !== "hod") return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  const input = await req.json().catch(() => null);
  if (!input || typeof input.note !== "string" || input.note.length > 300 ||
      typeof input.requestId !== "string" || !/^[\w-]{1,80}$/.test(input.requestId) || typeof input.supervisorId !== "string") {
    return NextResponse.json({ error: "Enter a valid reminder." }, { status: 400 });
  }
  const db = getAdminDb();
  const ref = db.doc(`projects/${params.projectId}`);
  const reminder = ref.collection("reminders").doc("latest");
  return db.runTransaction(async tx => {
    const project = await tx.get(ref);
    if (project.get("department") !== user.department) return NextResponse.json({ error: "Project unavailable." }, { status: 404 });
    const supervisorId = project.get("supervisorId");
    if (!supervisorId || supervisorId !== input.supervisorId) return NextResponse.json({ error: "The assignment changed. Refresh the project before sending a reminder." }, { status: 409 });
    const supervisor = await tx.get(db.doc(`users/${supervisorId}`));
    if (supervisor.get("role") !== "supervisor" || supervisor.get("department") !== user.department) return NextResponse.json({ error: "No assigned supervisor is available." }, { status: 409 });
    const previous = await tx.get(reminder);
    const sentAt = previous.get("sentAt")?.toMillis?.() ?? 0;
    if (previous.get("supervisorId") === supervisorId &&
        (previous.get("requestId") === input.requestId || Date.now() - sentAt < 60000)) return NextResponse.json({ sentAt });
    const now = Timestamp.now();
    const note = input.note.trim();
    tx.set(reminder, { requestId: input.requestId, supervisorId, sentAt: now, sentBy: user.uid });
    queueNotification(tx as unknown as WriteBatch, db, supervisorId, {
      kind: "review", title: `Please review “${project.get("title")}”.${note ? ` ${note}` : ""}`,
      href: `/supervisor/projects/${params.projectId}?tab=submissions`, actorName: user.name ?? "Head of Department",
    });
    return NextResponse.json({ sentAt: now.toMillis() });
  });
}
