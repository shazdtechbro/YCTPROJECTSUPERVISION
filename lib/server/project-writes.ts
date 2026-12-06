import "server-only";

import {
  FieldValue,
  type DocumentReference,
  type WriteBatch,
} from "firebase-admin/firestore";

import { getAdminDb } from "@/lib/firebase-admin";
import type { DefenceSchedule } from "@/lib/defence-schedule";
import { loadDepartmentDefence } from "@/lib/server/department-defence";
import { projectMilestoneVerdict } from "@/lib/milestone";
import type { ProjectDoc } from "@/lib/types";

export interface AdminProject extends Omit<ProjectDoc, "id"> {
  id: string;
}

export async function loadProjectAdmin(
  projectId: string
): Promise<AdminProject | null> {
  const snap = await getAdminDb().doc(`projects/${projectId}`).get();
  if (!snap.exists) return null;
  return { id: snap.id, ...(snap.data() as Omit<ProjectDoc, "id">) };
}

/** Writes the same project-health verdict that the detail view and cron use. */
export async function applyMilestone(
  batch: WriteBatch,
  ref: DocumentReference,
  project: Parameters<typeof projectMilestoneVerdict>[0],
  options?: { schedule: DefenceSchedule | null; now?: Date },
) {
  const schedule = options ? options.schedule : await loadDepartmentDefence(project.department);
  const verdict = projectMilestoneVerdict(project, schedule, options?.now);
  batch.set(
    ref,
    {
      milestoneStatus: verdict.status,
      milestoneReason: verdict.reason,
      updatedAt: FieldValue.serverTimestamp(),
    },
    { merge: true }
  );
  return verdict;
}
