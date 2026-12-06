import { NextResponse, type NextRequest } from "next/server";
import { FieldValue, Timestamp } from "firebase-admin/firestore";

import { getAdminDb } from "@/lib/firebase-admin";
import { loadDepartmentDefence } from "@/lib/server/department-defence";
import { projectMilestoneVerdict } from "@/lib/milestone";
import { recomputeSupervisorStats } from "@/lib/server/stats";
import type { ProjectDoc } from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * Daily (Vercel Cron, see vercel.json). Recomputes milestone status for every
 * active project from its denormalised fields, refreshes `ticketsLast30Days`,
 * writes changes, then heals each supervisor's `dashboard_stats`.
 *
 * Auth: Vercel Cron sends `Authorization: Bearer $CRON_SECRET`.
 */
export async function GET(req: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (secret && req.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const db = getAdminDb();
  const now = new Date();
  const cutoff = Timestamp.fromMillis(now.getTime() - 30 * 86_400_000);

  const projects = await db
    .collection("projects")
    .where("status", "in", ["active", "submitted"])
    .get();

  let changed = 0;
  const supervisors = new Set<string>();
  const schedules = new Map<string, Awaited<ReturnType<typeof loadDepartmentDefence>>>();

  for (const doc of projects.docs) {
    const p = doc.data() as ProjectDoc;
    if (p.supervisorId) supervisors.add(p.supervisorId);

    const ticketsLast30Days = (
      await doc.ref.collection("tickets").where("createdAt", ">=", cutoff).count().get()
    ).data().count;

    if (!schedules.has(p.department)) schedules.set(p.department, await loadDepartmentDefence(p.department));
    const schedule = schedules.get(p.department) ?? null;
    const updated = await db.runTransaction(async (tx) => {
      const snapshot = await tx.get(doc.ref);
      if (!snapshot.exists) return false;
      const current = snapshot.data() as ProjectDoc;
      if ((current.status !== "active" && current.status !== "submitted") || current.department !== p.department) return false;
      const verdict = projectMilestoneVerdict(current, schedule, now);
      const patch: Record<string, unknown> = { updatedAt: FieldValue.serverTimestamp() };
      if (ticketsLast30Days !== current.ticketsLast30Days) patch.ticketsLast30Days = ticketsLast30Days;
      if (verdict.status !== current.milestoneStatus || verdict.reason !== current.milestoneReason) {
        patch.milestoneStatus = verdict.status;
        patch.milestoneReason = verdict.reason;
      }
      if (Object.keys(patch).length === 1) return false;
      tx.set(doc.ref, patch, { merge: true });
      return "milestoneStatus" in patch;
    });
    if (updated) changed += 1;

  }

  await Promise.all(
    Array.from(supervisors).map((s) => recomputeSupervisorStats(s))
  );

  return NextResponse.json({
    status: "ok",
    scanned: projects.size,
    changed,
    supervisors: supervisors.size,
    ranAt: now.toISOString(),
  });
}
