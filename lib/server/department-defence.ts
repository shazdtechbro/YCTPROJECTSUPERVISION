import "server-only";

import { getAdminDb } from "@/lib/firebase-admin";
import { isDefenceSchedule, type DefenceSchedule } from "@/lib/defence-schedule";
import type { DocumentSnapshot } from "firebase-admin/firestore";

export function departmentDefenceRef(department: string) {
  return getAdminDb().doc(`department_defence/${encodeURIComponent(department)}`);
}

export function firstDefencePublication(snapshot: DocumentSnapshot) {
  if (!hasPublishedDefence(snapshot)) return null;
  const stored = snapshot.get("firstPublishedAt");
  return stored?.toMillis?.() ?? null;
}

export function hasPublishedDefence(snapshot: DocumentSnapshot) {
  return isDefenceSchedule(snapshot.data());
}

export function isLateStudent(snapshot: DocumentSnapshot, publication: number | null) {
  const registeredAt = snapshot.get("createdAt")?.toMillis?.();
  return snapshot.get("lateRegistration") === true ||
    (publication !== null && typeof registeredAt === "number" && registeredAt > publication);
}

export function departmentDefencePublication(snapshot: DocumentSnapshot) {
  const saved = snapshot.data();
  return {
    schedule: isDefenceSchedule(saved) ? { date: saved.date, time: saved.time } : null,
    firstPublishedAt: firstDefencePublication(snapshot),
  };
}

export async function loadDepartmentDefencePublication(department: string) {
  return department
    ? departmentDefencePublication(await departmentDefenceRef(department).get())
    : { schedule: null, firstPublishedAt: null };
}

export async function loadDepartmentDefence(department: string): Promise<DefenceSchedule | null> {
  return (await loadDepartmentDefencePublication(department)).schedule;
}
