import { computeMilestoneStatus } from "@/lib/milestone";
import { defenceInstant, type DefenceSchedule } from "@/lib/defence-schedule";
import { isCalendarDate } from "@/lib/dates";
import { departmentDefencePublication, departmentDefenceRef, isLateStudent } from "@/lib/server/department-defence";
import { formatProjectTitle } from "@/lib/project-title";
import { NextResponse, type NextRequest } from "next/server";
import { FieldValue } from "firebase-admin/firestore";

import { getAdminDb } from "@/lib/firebase-admin";
import { getSessionUser } from "@/lib/auth/session";
import { bumpStats } from "@/lib/server/stats";
import { queueNotification } from "@/lib/server/notify";
import { isMatricNumber, normalizeMatricNumber } from "@/lib/matric";

function initialProjectHealth(schedule: DefenceSchedule | null, lateRegistration: boolean) {
  return computeMilestoneStatus({
    defenseDate: null, officialDefenceAt: schedule ? defenceInstant(schedule) : undefined, allChaptersApproved: false,
    chapterProgress: 0, lateRegistration, finalApproved: false, waitingForReview: true,
    lastSubmissionDate: null, lastActivityDate: null, ticketsLast30Days: 0,
  });
}

export const runtime = "nodejs";

/**
 * POST { studentId, title, abstract, defenseDate? }
 * Supervisor creates a project for one of their department's students.
 * Batched with users/{studentId} link + dashboard_stats.
 */
export async function POST(req: NextRequest) {
  const user = await getSessionUser();
  if (!user)
    return NextResponse.json({ error: "Not authenticated" }, { status: 401 });
  if (user.role !== "supervisor" && user.role !== "student") {
    return NextResponse.json(
      { error: "Only supervisors can create projects" },
      { status: 403 },
    );
  }

  let body: {
    studentId?: string;
    studentEmail?: string;
    studentMatricNumber?: string;
    title?: string;
    abstract?: string;
    defenseDate?: string | null;
    proposalDate?: string | null;
    supervisorId?: string;
    partnerMatricNumbers?: string[];
  };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  if (user.role === "student") {
    const {
      supervisorId,
      title,
      abstract = "",
      partnerMatricNumbers = [],
    } = body;
    if (
      typeof supervisorId !== "string" ||
      supervisorId.includes("/") ||
      typeof title !== "string" ||
      title.trim().length < 8 ||
      title.trim().length > 300 ||
      typeof abstract !== "string" ||
      abstract.length > 5000
    ) {
      return NextResponse.json(
        {
          error:
            "Choose a supervisor and enter a project topic of at least 8 characters.",
        },
        { status: 400 },
      );
    }
    if (
      !Array.isArray(partnerMatricNumbers) ||
      partnerMatricNumbers.length > 4 ||
      partnerMatricNumbers.some((m) => typeof m !== "string")
    ) {
      return NextResponse.json(
        { error: "A project can include up to four partners." },
        { status: 400 },
      );
    }
    const matrics = [
      ...new Set(partnerMatricNumbers.map((m) => normalizeMatricNumber(m))),
    ];
    if (matrics.some((matric) => !isMatricNumber(matric))) {
      return NextResponse.json(
        { error: "Check the partner matric numbers and try again." },
        { status: 400 },
      );
    }

    const db = getAdminDb();
    const ownerRef = db.doc(`users/${user.uid}`);
    const supervisorRef = db.doc(`users/${supervisorId}`);
    const ownerSnap = await ownerRef.get();
    if (
      !ownerSnap.exists ||
      ownerSnap.get("role") !== "student" ||
      ownerSnap.get("deactivated") === true ||
      ownerSnap.get("department") !== user.department
    ) {
      return NextResponse.json(
        { error: "Your student profile could not be verified." },
        { status: 403 },
      );
    }
    const ownerData = ownerSnap.data()!;
    if (ownerData.projectId)
      return NextResponse.json(
        { error: "You already belong to a project." },
        { status: 409 },
      );
    if (
      ownerData.matricNumber &&
      matrics.includes(normalizeMatricNumber(ownerData.matricNumber))
    ) {
      return NextResponse.json(
        {
          error: "You cannot add your own matric number as a project partner.",
        },
        { status: 400 },
      );
    }

    const partnerRefs = matrics.map((matric) =>
      db.doc(`matric_index/${matric.replaceAll("/", "_")}`),
    );
    const partnerIndexes = await Promise.all(
      partnerRefs.map((ref) => ref.get()),
    );
    if (
      partnerIndexes.some(
        (snap) => !snap.exists || snap.get("uid") === user.uid,
      )
    ) {
      return NextResponse.json(
        { error: "One or more partner matric numbers could not be found." },
        { status: 404 },
      );
    }
    const partnerUserRefs = partnerIndexes.map((snap) =>
      db.doc(`users/${snap.get("uid")}`),
    );
    const projectRef = db.collection("projects").doc();
    try {
      await db.runTransaction(async (tx) => {
        const supervisorSnap = await tx.get(supervisorRef);
        const currentOwner = await tx.get(ownerRef);
        const partners = await Promise.all(
          partnerUserRefs.map((ref) => tx.get(ref)),
        );
        const publication = departmentDefencePublication(await tx.get(departmentDefenceRef(user.department)));
        const lateRegistrationStudentIds = [currentOwner, ...partners].filter((student) => isLateStudent(student, publication.firstPublishedAt)).map(student => student.id);
        const late = lateRegistrationStudentIds.length > 0;
        const verdict = initialProjectHealth(publication.schedule, late);
        if (
          !supervisorSnap.exists ||
          supervisorSnap.get("role") !== "supervisor" ||
          supervisorSnap.get("deactivated") === true ||
          supervisorSnap.get("department") !== user.department
        ) {
          throw new Error("Choose a supervisor in your department.");
        }
        if (currentOwner.get("deactivated") === true) throw new Error("Your student profile is no longer active.");
        if (currentOwner.get("projectId"))
          throw new Error("You already belong to a project.");
        if (
          partners.some(
            (p) =>
              !p.exists ||
              p.get("role") !== "student" ||
              p.get("deactivated") === true ||
              p.get("department") !== user.department ||
              p.get("projectId"),
          )
        ) {
          throw new Error(
            "Every partner must be an unassigned student in your department.",
          );
        }
        const memberIds = [user.uid, ...partnerUserRefs.map((ref) => ref.id)];
        const memberNames = [
          ownerData.displayName,
          ...partners.map((p) => p.get("displayName") as string),
        ];
        const memberMatricNumbers = [
          ownerData.matricNumber ?? "",
          ...partners.map((p) => p.get("matricNumber") as string),
        ];
        const projectData = {
          title: formatProjectTitle(title),
          abstract: abstract.trim(),
          department: user.department,
          status: "active",
          topicStatus: "pending",
          topicDecisionNote: "",
          milestoneStatus: verdict.status,
          milestoneReason: verdict.reason,
          ...(late ? { lateRegistrationStatus: "pending", lateRegistrationStudentIds } : {}),
          studentId: user.uid,
          studentName: ownerData.displayName,
          studentMatricNumber: ownerData.matricNumber ?? "",
          memberIds,
          memberNames,
          memberMatricNumbers,
          supervisorId,
          supervisorName: supervisorSnap.get("displayName"),
          nextDeadline: null,
          defenseDate: null,
          proposalDate: null,
          progressPct: 0,
          chapterStatuses: [
            "not_started",
            "not_started",
            "not_started",
            "not_started",
            "not_started",
          ],
          openTicketCount: 0,
          ticketsLast30Days: 0,
          lastSubmissionAt: null,
          finalApproved: false,
          extensionStatus: null,
          extensionRequestedUntil: null,
          createdAt: FieldValue.serverTimestamp(),
          updatedAt: FieldValue.serverTimestamp(),
          lastActivityAt: FieldValue.serverTimestamp(),
        };
        tx.create(projectRef, projectData);
        tx.set(
          db.doc(`dashboard_stats/${supervisorId}`),
          {
            activeProjects: FieldValue.increment(1),
            ...(verdict.status === "stalled" ? { overdueCount: FieldValue.increment(1) } : {}),
            byMilestoneStatus: { [projectData.milestoneStatus]: FieldValue.increment(1) },
            updatedAt: FieldValue.serverTimestamp(),
            lastActivityAt: FieldValue.serverTimestamp(),
          },
          { merge: true },
        );
        tx.create(projectRef.collection("activity").doc(), {
          kind: "topic",
          title: "Topic submitted: pending supervisor review",
          actorId: user.uid,
          actorName: ownerData.displayName,
          note: formatProjectTitle(title),
          createdAt: FieldValue.serverTimestamp(),
        });
        tx.set(
          ownerRef,
          {
            projectId: projectRef.id,
            supervisorId,
            updatedAt: FieldValue.serverTimestamp(),
          },
          { merge: true },
        );
        partners.forEach((_partner, i) => {
          tx.set(
            partnerUserRefs[i],
            {
              projectId: projectRef.id,
              supervisorId,
              updatedAt: FieldValue.serverTimestamp(),
            },
            { merge: true },
          );
        });
        const supervisorNotice = db
          .collection(`users/${supervisorId}/notifications`)
          .doc();
        tx.create(supervisorNotice, {
          kind: "project",
          title: late ? `Late registration needs approval: ${formatProjectTitle(title)}` : `Project topic submitted: ${formatProjectTitle(title)}`,
          href: `/supervisor/projects/${projectRef.id}${late ? "#late-registration" : ""}`,
          actorName: ownerData.displayName,
          read: false,
          createdAt: FieldValue.serverTimestamp(),
        });
        partners.forEach((partner) => {
          const notice = db
            .collection(`users/${partner.id}/notifications`)
            .doc();
          tx.create(notice, {
            kind: "project",
            title: `${ownerData.displayName} added you to project “${formatProjectTitle(title)}”`,
            href: `/student/project/${projectRef.id}`,
            actorName: ownerData.displayName,
            read: false,
            createdAt: FieldValue.serverTimestamp(),
          });
        });
      });
    } catch (error) {
      return NextResponse.json(
        {
          error:
            error instanceof Error
              ? error.message
              : "Could not submit project topic.",
        },
        { status: 409 },
      );
    }
    return NextResponse.json({
      status: "ok",
      projectId: projectRef.id,
      topicStatus: "pending",
    });
  }

  if (body.proposalDate !== undefined && body.proposalDate !== null && !isCalendarDate(body.proposalDate)) {
    return NextResponse.json({ error: "Enter a valid proposal date." }, { status: 400 });
  }
  const {
    studentId,
    studentEmail,
    studentMatricNumber,
    title,
    abstract,
    defenseDate = null,
  } = body;
  if (
    (!studentId && !studentEmail && !studentMatricNumber) ||
    !title?.trim() ||
    !abstract?.trim()
  ) {
    return NextResponse.json(
      { error: "A student (id or email), title and abstract are required" },
      { status: 400 },
    );
  }

  const db = getAdminDb();
  let studentSnap;
  if (studentId) {
    studentSnap = await db.doc(`users/${studentId}`).get();
  } else if (studentMatricNumber) {
    const normalized = normalizeMatricNumber(studentMatricNumber);
    if (!isMatricNumber(normalized))
      return NextResponse.json(
        { error: "Enter a valid matric number." },
        { status: 400 },
      );
    const index = await db
      .doc(`matric_index/${normalized.replaceAll("/", "_")}`)
      .get();
    if (index.exists)
      studentSnap = await db.doc(`users/${index.get("uid")}`).get();
  } else {
    const q = await db
      .collection("users")
      .where("email", "==", studentEmail!.trim().toLowerCase())
      .limit(1)
      .get();
    studentSnap = q.docs[0];
  }
  const student = studentSnap?.data();
  if (!studentSnap?.exists || student?.role !== "student" || student.deactivated === true) {
    return NextResponse.json(
      { error: "No student account found for that matric number" },
      { status: 404 },
    );
  }
  if (student.department !== user.department) {
    return NextResponse.json(
      { error: "Student is in another department" },
      { status: 403 },
    );
  }
  if (student.projectId) {
    return NextResponse.json(
      { error: "That student already has a project" },
      { status: 409 },
    );
  }

  const resolvedStudentId = studentSnap.id;
  const publication = departmentDefencePublication(await departmentDefenceRef(user.department).get());
  const late = isLateStudent(studentSnap, publication.firstPublishedAt);
  const verdict = initialProjectHealth(publication.schedule, late);
  const projectRef = db.collection("projects").doc();
  const batch = db.batch();

  batch.set(projectRef, {
    title: formatProjectTitle(title),
    abstract: abstract.trim(),
    department: user.department,
    status: "active",
    milestoneStatus: verdict.status,
    milestoneReason: verdict.reason,
    ...(late ? { lateRegistrationStatus: "pending", lateRegistrationStudentIds: [resolvedStudentId] } : {}),
    topicStatus: "pending",
    topicDecisionNote: "",
    memberIds: [resolvedStudentId],
    memberNames: [student.displayName],
    memberMatricNumbers: [student.matricNumber ?? ""],
    chapterStatuses: [
      "not_started",
      "not_started",
      "not_started",
      "not_started",
      "not_started",
    ],
    studentId: resolvedStudentId,
    studentName: student.displayName,
    studentMatricNumber: student.matricNumber ?? "",
    supervisorId: user.uid,
    supervisorName: user.name ?? "",
    nextDeadline: null,
    defenseDate: defenseDate || null,
    proposalDate: body.proposalDate ?? null,
    progressPct: 0,
    openTicketCount: 0,
    ticketsLast30Days: 0,
    lastSubmissionAt: null,
    finalApproved: false,
    createdAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp(),
    lastActivityAt: FieldValue.serverTimestamp(),
  });

  batch.set(
    studentSnap.ref,
    {
      supervisorId: user.uid,
      projectId: projectRef.id,
      updatedAt: FieldValue.serverTimestamp(),
    },
    { merge: true },
  );

  bumpStats(batch, db, user.uid, { activeProjects: 1, overdueCount: Number(verdict.status === "stalled") });
  batch.set(
    db.doc(`dashboard_stats/${user.uid}`),
    { byMilestoneStatus: { [verdict.status]: FieldValue.increment(1) } },
    { merge: true },
  );

  queueNotification(batch, db, resolvedStudentId, {
    kind: "project",
    title: `${user.name ?? "Your supervisor"} created your project "${formatProjectTitle(title)}"`,
    href: `/student/project/${projectRef.id}`,
    actorName: user.name ?? "",
  });
  if (late) queueNotification(batch, db, user.uid, {
    kind: "project", title: `Late registration needs approval: ${formatProjectTitle(title)}`,
    href: `/supervisor/projects/${projectRef.id}#late-registration`, actorName: student.displayName,
  });

  await batch.commit();
  return NextResponse.json({ status: "ok", projectId: projectRef.id });
}
