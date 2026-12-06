import { NextResponse, type NextRequest } from "next/server";
import { FieldValue } from "firebase-admin/firestore";
import { SESSION_COOKIE } from "@/lib/auth/session";
import { closeStudentProject, sharedProjectRemovalError } from "@/lib/server/remove-project";
import { getAdminAuth, getAdminDb } from "@/lib/firebase-admin";

export async function POST(req: NextRequest) {
  const cookie = req.cookies.get(SESSION_COOKIE)?.value;
  const input = await req.json().catch(() => null);
  if (!cookie || typeof input?.idToken !== "string") return NextResponse.json({ error: "Confirm your password to continue." }, { status: 401 });
  const auth = getAdminAuth();
  const session = await auth.verifySessionCookie(cookie, true).catch(() => null);
  const recent = await auth.verifyIdToken(input.idToken, true).catch(() => null);
  if (!session || !recent || session.role !== "student" || recent.uid !== session.uid ||
      Date.now() / 1000 - recent.auth_time > 300) {
    return NextResponse.json({ error: "Sign in again and confirm your password." }, { status: 403 });
  }

  const db = getAdminDb();
  const ref = db.doc(`users/${session.uid}`);
  const request = db.doc(`account_deletion_requests/${session.uid}`);
  const accepted = await db.runTransaction(async (tx) => {
    const [profile, prior] = await Promise.all([tx.get(ref), tx.get(request)]);
    if (profile.get("role") !== "student" || profile.get("department") !== session.department) return "forbidden";
    if (prior.exists && profile.get("deactivated") === true) return "accepted";
    if (await closeStudentProject(tx, db, profile, session.uid, String(session.department)) === "shared") return "shared";
    if (!prior.exists) tx.create(request, { studentId: session.uid, department: session.department, status: "pending", requestedAt: FieldValue.serverTimestamp() });
    tx.set(ref, { deactivated: true, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
    return "accepted";
  });
  if (accepted === "shared") return NextResponse.json({ error: sharedProjectRemovalError }, { status: 409 });
  if (accepted !== "accepted") return NextResponse.json({ error: "Only students can request deletion of their own account." }, { status: 403 });
  // A failed Auth-provider update does not undo the committed app access block.
  let signInDisabled = true;
  try {
    await auth.updateUser(session.uid, { disabled: true });
    await auth.revokeRefreshTokens(session.uid);
  } catch { signInDisabled = false; }
  const response = NextResponse.json({ status: "pending", signInDisabled });
  response.cookies.delete(SESSION_COOKIE);
  return response;
}
