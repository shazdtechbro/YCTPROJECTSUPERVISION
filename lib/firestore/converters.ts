/**
 * Typed Firestore data converters. Every query in `lib/firestore/*` attaches one
 * of these so components never touch raw, untyped `DocumentData`.
 */
import {
  type DocumentData,
  type FirestoreDataConverter,
  type PartialWithFieldValue,
  type QueryDocumentSnapshot,
  type SnapshotOptions,
  serverTimestamp,
} from "firebase/firestore";

import type {
  CommentDoc,
  DashboardStatsDoc,
  DocBase,
  ProjectDoc,
  SubmissionDoc,
  TicketDoc,
  UserDoc,
} from "@/lib/types";
import { normalizePersonName } from "@/lib/display-case";
import { formatProjectTitle } from "@/lib/project-title";

/**
 * Builds a converter for a `DocBase`-shaped document: reads stamp `id` from the
 * snapshot; writes drop `id` (timestamps are set explicitly by the mutation
 * helpers, never round-tripped through here).
 */
function makeConverter<T extends DocBase>(): FirestoreDataConverter<T> {
  return {
    toFirestore(model: PartialWithFieldValue<T>): DocumentData {
      const copy: Record<string, unknown> = {
        ...(model as Record<string, unknown>),
      };
      delete copy.id;
      return copy;
    },
    fromFirestore(
      snapshot: QueryDocumentSnapshot,
      options: SnapshotOptions
    ): T {
      const data = snapshot.data(options) as Omit<T, "id">;
      return { ...(data as T), id: snapshot.id };
    },
  };
}

const baseUserConverter = makeConverter<UserDoc>();
export const userConverter: FirestoreDataConverter<UserDoc> = {
  ...baseUserConverter,
  fromFirestore(snapshot, options) {
    const user = baseUserConverter.fromFirestore(snapshot, options);
    return { ...user, displayName: normalizePersonName(user.displayName) };
  },
};
const baseProjectConverter = makeConverter<ProjectDoc>();
export const projectConverter: FirestoreDataConverter<ProjectDoc> = {
  ...baseProjectConverter,
  fromFirestore(snapshot, options) {
    const project = baseProjectConverter.fromFirestore(snapshot, options);
    return {
      ...project, title: formatProjectTitle(project.title ?? ""),
      studentName: normalizePersonName(project.studentName),
      supervisorName: normalizePersonName(project.supervisorName),
      ...(project.memberNames ? { memberNames: project.memberNames.map(normalizePersonName) } : {}),
    };
  },
};
export const ticketConverter = makeConverter<TicketDoc>();
export const submissionConverter = makeConverter<SubmissionDoc>();
export const commentConverter = makeConverter<CommentDoc>();
const baseStatsConverter = makeConverter<DashboardStatsDoc>();
export const dashboardStatsConverter: FirestoreDataConverter<DashboardStatsDoc> = {
  ...baseStatsConverter,
  fromFirestore(snapshot, options) {
    const stats = baseStatsConverter.fromFirestore(snapshot, options);
    return { ...stats, supervisorName: normalizePersonName(stats.supervisorName) };
  },
};

/** Marker used by mutation helpers where a server-resolved time is required. */
export const now = serverTimestamp;
