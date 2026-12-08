import { activeStageDeadline, isDefenceEligible, isProjectStage, isStageDeadlineInOrder, stageDeadlineIsUnlocked, stageExtensionStatus, stageLabel, stageNeedsSubmission } from "@/lib/project-stages";
import { isMatricNumber, normalizeMatricNumber } from "@/lib/matric";
import { isCalendarDate } from "@/lib/dates";
import { formatProjectTitle } from "@/lib/project-title";
import { LATE_REGISTRATION_MESSAGES } from "@/lib/late-registration";
import { NextResponse, type NextRequest } from "next/server";
import { FieldValue, type WriteBatch } from "firebase-admin/firestore";

import { getAdminDb } from "@/lib/firebase-admin";
import { getSessionUser } from "@/lib/auth/session";
import { canReadProject } from "@/lib/server/project-access";
import { applyMilestone, loadProjectAdmin } from "@/lib/server/project-writes";
import { departmentDefencePublication, departmentDefenceRef, firstDefencePublication, isLateStudent, loadDepartmentDefence } from "@/lib/server/department-defence";

import { projectMilestoneVerdict } from "@/lib/milestone";

export const runtime = "nodejs";

/** GET -> on-the-fly milestone verdict for one project (read access required). */
export async function GET(
  _req: NextRequest,
  { params }: { params: { projectId: string } },
) {
  const user = await getSessionUser();
  if (!user)
    return NextResponse.json({ error: "Not authenticated" }, { status: 401 });
  if (!(await canReadProject(user, params.projectId))) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  const p = await loadProjectAdmin(params.projectId);
  if (!p)
    return NextResponse.json({ error: "Project not found" }, { status: 404 });

  const schedule = await loadDepartmentDefence(p.department);
  const verdict = projectMilestoneVerdict(p, schedule);
  return NextResponse.json(verdict);
}

/**
 * PATCH { defenseDate?, nextDeadline?, progressPct?, abstract?, status? }
 *  - supervisor of the project: defenseDate, nextDeadline, status
 *  - student of the project: abstract, progressPct
 * Recomputes milestone + folds any status change into dashboard_stats.
 */
export async function PATCH(
  req: NextRequest,
  { params }: { params: { projectId: string } },
) {
  const user = await getSessionUser();
  if (!user)
    return NextResponse.json({ error: "Not authenticated" }, { status: 401 });

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const db = getAdminDb();
  return db.runTransaction(async (tx) => {
    const projectSnap = await tx.get(db.doc(`projects/${params.projectId}`));
    const project = projectSnap.exists
      ? ({
          id: projectSnap.id,
          ...projectSnap.data()!,
        } as import("@/lib/server/project-writes").AdminProject)
      : null;
    if (!project)
      return NextResponse.json({ error: "Project not found" }, { status: 404 });

    const isSupervisor =
      user.role === "supervisor" && project.supervisorId === user.uid;
    const isStudent =
      user.role === "student" &&
      (project.studentId === user.uid ||
        !!project.memberIds?.includes(user.uid));
    if (!isSupervisor && !isStudent) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const projectRef = db.doc(`projects/${params.projectId}`);
    const members: string[] = Array.isArray(project.memberIds)
      ? project.memberIds
      : [project.studentId];
    const batch = tx as unknown as WriteBatch;
    async function refreshProgress(changes: Partial<typeof project>, options?: Parameters<typeof applyMilestone>[3]) {
      if (!project) return;
      const verdict = await applyMilestone(batch, projectRef, { ...project, ...changes }, options);
      const before = project.milestoneStatus;
      if (project.supervisorId && before !== verdict.status) {
        batch.set(db.doc(`dashboard_stats/${project.supervisorId}`), {
          overdueCount: FieldValue.increment(Number(verdict.status === "stalled") - Number(before === "stalled")),
          byMilestoneStatus: { [before]: FieldValue.increment(-1), [verdict.status]: FieldValue.increment(1) },
          updatedAt: FieldValue.serverTimestamp(),
        }, { merge: true });
      }
    }
    const notifyMembers = (title: string, actorName: string, recipients = members) => {
      for (const memberId of recipients) {
        const notification = db
          .collection(`users/${memberId}/notifications`)
          .doc();
        batch.set(notification, {
          kind: "review",
          title,
          href: `/student/project/${params.projectId}`,
          actorName,
          read: false,
          createdAt: FieldValue.serverTimestamp(),
        });
      }
    };

    if ("status" in body) {
      if (!isSupervisor || project.department !== user.department) return NextResponse.json({ error: "Only the assigned supervisor can archive or restore this project." }, { status: 403 });
      if (Object.keys(body).length !== 1 || (body.status !== "archived" && body.status !== "active")) {
        return NextResponse.json({ error: "Choose Archive or Restore. Final approval is handled in the review workspace." }, { status: 400 });
      }
      const archive = body.status === "archived";
      if ((project.status === "archived") === archive) {
        return NextResponse.json({ status: "ok", projectStatus: project.status });
      }
      const prior = project.archivedFromStatus;
      const restored = project.finalApproved ? "approved" : prior === "submitted" || prior === "approved" ? prior : "active";
      const next = archive ? "archived" : restored;
      const sign = archive ? -1 : 1;
      const wasOrWillBeActive = archive ? project.status === "active" : next === "active";
      batch.set(projectRef, {
        status: next, archivedFromStatus: archive ? project.status : null,
        updatedAt: FieldValue.serverTimestamp(), lastActivityAt: FieldValue.serverTimestamp(),
      }, { merge: true });
      batch.set(db.doc(`dashboard_stats/${user.uid}`), {
        activeProjects: FieldValue.increment(wasOrWillBeActive ? sign : 0),
        overdueCount: FieldValue.increment(project.milestoneStatus === "stalled" ? sign : 0),
        byMilestoneStatus: { [project.milestoneStatus]: FieldValue.increment(sign) },
        updatedAt: FieldValue.serverTimestamp(),
      }, { merge: true });
      batch.create(projectRef.collection("activity").doc(), {
        kind: "project", title: archive ? "Project archived" : "Project restored",
        actorId: user.uid, actorName: user.name ?? "Supervisor", createdAt: FieldValue.serverTimestamp(),
      });
      return NextResponse.json({ status: "ok", projectStatus: next });
    }

    if (project.status === "archived") {
      return NextResponse.json({ error: "Restore the project before making changes." }, { status: 409 });
    }

    if ("lateRegistrationDecision" in body) {
      if (!isSupervisor) return NextResponse.json({ error: "Only the assigned supervisor can review this registration." }, { status: 403 });
      const decision = body.lateRegistrationDecision;
      if (decision !== "approved" && decision !== "declined") return NextResponse.json({ error: "Choose Approve or Decline." }, { status: 400 });
      if (project.lateRegistrationStatus === decision) return NextResponse.json({ status: "ok" });
      if (project.finalApproved || project.lateRegistrationStatus !== "pending") return NextResponse.json({ error: "There is no pending registration to decide." }, { status: 409 });
      const reason = decision === "declined" && typeof body.reason === "string" ? body.reason.trim().slice(0, 1000) : "";
      batch.set(projectRef, {
        lateRegistrationStatus: decision, lateRegistrationDecidedAt: FieldValue.serverTimestamp(),
        lateRegistrationDecidedBy: user.uid, updatedAt: FieldValue.serverTimestamp(),
      }, { merge: true });
      if (reason) batch.set(projectRef.collection("registration_decisions").doc("latest"), { reason });
      batch.set(projectRef.collection("activity").doc(), {
        kind: "project", title: `Late registration ${decision}`, actorId: user.uid,
        actorName: user.name ?? "Supervisor", createdAt: FieldValue.serverTimestamp(),
      });
      notifyMembers(LATE_REGISTRATION_MESSAGES[decision], user.name ?? "Supervisor",
        project.lateRegistrationStudentIds?.filter(uid => members.includes(uid)) ?? members);
      return NextResponse.json({ status: "ok" });
    }

    if (
      project.finalApproved &&
      ("topicRevision" in body ||
        "topicStatus" in body ||
        "extensionRequestedUntil" in body)
    )
      return NextResponse.json(
        { error: "This project already has final approval." },
        { status: 409 },
      );
    if ("topicRevision" in body) {
      const revisedTopic =
        typeof body.topicRevision === "string" ? formatProjectTitle(body.topicRevision) : "";
      if (
        !isStudent ||
        user.uid !== project.studentId ||
        project.topicStatus !== "declined" ||
        revisedTopic.length < 8 ||
        revisedTopic.length > 300
      ) {
        return NextResponse.json(
          {
            error:
              "Only the project lead can resubmit a declined topic (8–300 characters).",
          },
          { status: 400 },
        );
      }
      const { schedule } = departmentDefencePublication(await tx.get(departmentDefenceRef(project.department)));
      batch.set(
        projectRef,
        {
          title: revisedTopic,
          topicStatus: "pending",
          topicDecisionNote: "",
          updatedAt: FieldValue.serverTimestamp(),
          lastActivityAt: FieldValue.serverTimestamp(),
        },
        { merge: true },
      );
      if (project.supervisorId) {
        const notice = db
          .collection(`users/${project.supervisorId}/notifications`)
          .doc();
        batch.set(notice, {
          kind: "project",
          title: `Revised topic submitted: ${revisedTopic}`,
          href: `/supervisor/projects/${params.projectId}`,
          actorName: user.name ?? "Project lead",
          read: false,
          createdAt: FieldValue.serverTimestamp(),
        });
      }
      const event = db
        .collection(`projects/${params.projectId}/activity`)
        .doc();
      batch.set(event, {
        kind: "topic",
        title: "Revised topic submitted",
        actorId: user.uid,
        actorName: user.name ?? "Project lead",
        note: revisedTopic,
        createdAt: FieldValue.serverTimestamp(),
      });
      await refreshProgress({ topicStatus: "pending" }, { schedule });
      return NextResponse.json({ status: "ok", topicStatus: "pending" });
    }

    if ("topicStatus" in body) {
      const value = body.topicStatus;
      if (
        !isSupervisor ||
        (value !== "pending" && value !== "approved" && value !== "declined")
      ) {
        return NextResponse.json(
          { error: "Only the assigned supervisor can decide a project topic." },
          { status: 403 },
        );
      }
      const note =
        typeof body.topicDecisionNote === "string"
          ? body.topicDecisionNote.trim().slice(0, 2000)
          : "";
      batch.set(
        projectRef,
        {
          topicStatus: value,
          topicDecisionNote: note,
          updatedAt: FieldValue.serverTimestamp(),
          lastActivityAt: FieldValue.serverTimestamp(),
        },
        { merge: true },
      );
      notifyMembers(
        `Project topic ${value}: ${project.title}`,
        user.name ?? "Your supervisor",
      );
      const event = db
        .collection(`projects/${params.projectId}/activity`)
        .doc();
      batch.set(event, {
        kind: "topic",
        title: `Topic ${value}`,
        actorId: user.uid,
        actorName: user.name ?? "Supervisor",
        note,
        createdAt: FieldValue.serverTimestamp(),
      });
      await refreshProgress({ topicStatus: value });
      return NextResponse.json({ status: "ok", topicStatus: value });
    }

    if ("partners" in body) {
      if (!isStudent || user.uid !== project.studentId) {
        return NextResponse.json({ error: "Only the project lead can manage partners." }, { status: 403 });
      }
      if (project.finalApproved) {
        return NextResponse.json({ error: "This project is closed to membership changes." }, { status: 409 });
      }
      const operation = body.partners as { addPartner?: unknown; removePartner?: unknown } | null;
      const adding = typeof operation?.addPartner === "string";
      const removing = typeof operation?.removePartner === "string";
      const raw = adding ? operation?.addPartner : operation?.removePartner;
      if (adding === removing || typeof raw !== "string" || (adding && !isMatricNumber(raw))) {
        return NextResponse.json({ error: "Enter a valid partner matriculation number." }, { status: 400 });
      }
      const matric = adding ? normalizeMatricNumber(raw) : "";
      const partnerId = adding
        ? (await tx.get(db.doc(`matric_index/${matric.replaceAll("/", "_")}`))).get("uid")
        : members.find((id) => id === raw);
      if (typeof partnerId !== "string" || partnerId === project.studentId) {
        return NextResponse.json({ error: "Choose a registered partner other than the project lead." }, { status: 400 });
      }
      const memberIds = [project.studentId, ...members.filter((id) => id !== project.studentId)];
      const partnerRef = db.doc(`users/${partnerId}`);
      const partner = await tx.get(partnerRef);
      const existing = memberIds.includes(partnerId);
      if (adding && existing) return NextResponse.json({ status: "ok" });
      if (adding && (memberIds.length >= 5 || partner.get("role") !== "student" || partner.get("deactivated") === true ||
          partner.get("department") !== project.department || partner.get("projectId"))) {
        return NextResponse.json({ error: "A project can have four unassigned student partners from your department." }, { status: 409 });
      }
      const lateStudentIds = project.lateRegistrationStudentIds ?? [];
      const latePartner = adding && isLateStudent(partner, firstDefencePublication(await tx.get(departmentDefenceRef(project.department))));
      if (latePartner && project.lateRegistrationStatus && project.lateRegistrationStatus !== "pending") {
        return NextResponse.json({ error: "This project already has a late-registration decision. Contact your supervisor before adding another late registration." }, { status: 409 });
      }
      const nextPartners = adding ? [...memberIds.slice(1), partnerId] : memberIds.slice(1).filter((id) => id !== partnerId);
      const profiles = await Promise.all(nextPartners.map((id) => tx.get(db.doc(`users/${id}`))));
      const registrationOpened = latePartner && !project.lateRegistrationStatus;
      const registrationCleared = !adding && project.lateRegistrationStatus === "pending" && lateStudentIds.length === 1 && lateStudentIds[0] === partnerId;
      if (registrationOpened || registrationCleared) {
        await refreshProgress({ lateRegistrationStatus: registrationOpened ? "pending" : undefined });
      }
      batch.set(projectRef, {
        memberIds: [project.studentId, ...nextPartners],
        memberNames: [project.studentName, ...profiles.map((p) => p.get("displayName") ?? "Student")],
        memberMatricNumbers: [project.studentMatricNumber ?? project.memberMatricNumbers?.[0] ?? "", ...profiles.map((p) => p.get("matricNumber") ?? "")],
        ...(latePartner ? { lateRegistrationStatus: "pending", lateRegistrationStudentIds: FieldValue.arrayUnion(partnerId) } : {}),
        ...(registrationCleared ? { lateRegistrationStatus: FieldValue.delete(), lateRegistrationStudentIds: FieldValue.delete() } :
          !adding && project.lateRegistrationStatus === "pending" ? { lateRegistrationStudentIds: FieldValue.arrayRemove(partnerId) } : {}),
        updatedAt: FieldValue.serverTimestamp(),
        lastActivityAt: FieldValue.serverTimestamp(),
      }, { merge: true });
      if (adding || partner.get("projectId") === project.id) {
        batch.set(partnerRef, { projectId: adding ? project.id : null }, { merge: true });
      }
      const title = adding ? "Project partner added" : "Project partner removed";
      batch.set(db.collection(`projects/${params.projectId}/activity`).doc(), {
        kind: "membership", title, actorId: user.uid, actorName: user.name ?? "Project lead",
        note: partner.get("displayName") ?? partner.get("matricNumber") ?? "Student", createdAt: FieldValue.serverTimestamp(),
      });
      batch.set(db.collection(`users/${partnerId}/notifications`).doc(), {
        kind: "project", title, href: adding ? `/student/project/${project.id}` : "/student/dashboard",
        actorName: user.name ?? "Project lead", read: false, createdAt: FieldValue.serverTimestamp(),
      });
      if (latePartner && project.supervisorId) {
        batch.set(db.collection(`users/${project.supervisorId}/notifications`).doc(), {
          kind: "project", title: `Late registration needs approval: ${project.title}`,
          href: `/supervisor/projects/${project.id}#late-registration`,
          actorName: user.name ?? "Project lead", read: false, createdAt: FieldValue.serverTimestamp(),
        });
      }
      return NextResponse.json({ status: "ok" });
    }

    if ("stageDeadline" in body) {
      const input = body.stageDeadline as { stage?: unknown; date?: unknown } | null;
      if (!isSupervisor) return NextResponse.json({ error: "Only the assigned supervisor can set deadlines." }, { status: 403 });
      if (!input || !isProjectStage(input.stage) || (input.date !== null && !isCalendarDate(input.date))) {
        return NextResponse.json({ error: "Choose a stage and enter a valid deadline." }, { status: 400 });
      }
      if (!stageNeedsSubmission(project, input.stage)) {
        return NextResponse.json({ error: "This stage does not currently need a submission." }, { status: 409 });
      }
      if (!stageDeadlineIsUnlocked(project, input.stage)) {
        return NextResponse.json({ error: "Approve the preceding stages before setting this deadline." }, { status: 409 });
      }
      if (input.date !== null && !isStageDeadlineInOrder(project, input.stage, input.date)) {
        return NextResponse.json({ error: "Choose a deadline that follows the order of the project stages." }, { status: 409 });
      }
      if (stageExtensionStatus(project, input.stage) === "pending") {
        return NextResponse.json({ error: "Decide the pending extension request before changing this deadline." }, { status: 409 });
      }
      const label = stageLabel(input.stage);
      batch.set(projectRef, {
        stageDeadlines: { [input.stage]: input.date },
        updatedAt: FieldValue.serverTimestamp(),
        lastActivityAt: FieldValue.serverTimestamp(),
      }, { merge: true });
      const title = input.date ? `${label} deadline set for ${input.date}` : `${label} deadline cleared`;
      notifyMembers(title, user.name ?? "Supervisor");
      batch.set(db.collection(`projects/${params.projectId}/activity`).doc(), {
        kind: "deadline", title, actorId: user.uid, actorName: user.name ?? "Supervisor",
        createdAt: FieldValue.serverTimestamp(),
      });
      await refreshProgress({ stageDeadlines: { ...project.stageDeadlines, [input.stage]: input.date } });
      return NextResponse.json({ status: "ok" });
    }

    if ("extensionRequestedUntil" in body) {
      const stage = body.extensionStage;
      const reason = typeof body.extensionReason === "string" ? body.extensionReason.trim() : "";
      const deadline = isProjectStage(stage) ? activeStageDeadline(project, stage) : null;
      if (!isStudent || !isProjectStage(stage) || !deadline || !reason || reason.length > 2000) {
        return NextResponse.json({ error: "Choose a stage with a supervisor-set deadline and provide a reason." }, { status: 400 });
      }
      const proposedDate =
        typeof body.extensionRequestedUntil === "string"
          ? new Date(`${body.extensionRequestedUntil}T00:00:00.000Z`)
          : new Date(NaN);
      const currentDeadline = new Date(`${deadline}T00:00:00.000Z`);
      const validDate =
        typeof body.extensionRequestedUntil === "string" &&
        /^\d{4}-\d{2}-\d{2}$/.test(body.extensionRequestedUntil) &&
        !Number.isNaN(proposedDate.getTime()) &&
        proposedDate.toISOString().slice(0, 10) ===
          body.extensionRequestedUntil &&
        proposedDate > currentDeadline &&
        proposedDate > new Date(new Date().toISOString().slice(0, 10)) &&
        proposedDate.getTime() <= Date.now() + 180 * 86_400_000;
      if (!isStudent || !validDate) {
        return NextResponse.json(
          { error: "Enter a valid requested extension date." },
          { status: 400 },
        );
      }
      if (!isStageDeadlineInOrder(project, stage, proposedDate.toISOString().slice(0, 10))) {
        return NextResponse.json({ error: "That date would put the stage deadlines out of order." }, { status: 409 });
      }
      if (stageExtensionStatus(project, stage) === "pending")
        return NextResponse.json(
          { error: "An extension request is already pending." },
          { status: 409 },
        );
      batch.set(
        projectRef,
        {
          extensionStatus: "pending",
          extensionStage: stage,
          extensionReason: reason,
          extensionDecisionNote: "",
          extensionRequestedUntil: body.extensionRequestedUntil,
          updatedAt: FieldValue.serverTimestamp(),
          lastActivityAt: FieldValue.serverTimestamp(),
        },
        { merge: true },
      );
      if (project.supervisorId) {
        const notice = db
          .collection(`users/${project.supervisorId}/notifications`)
          .doc();
        batch.set(notice, {
          kind: "project",
          title: `Extension requested for ${project.title}`,
          href: `/supervisor/projects/${params.projectId}`,
          actorName: user.name ?? "Project student",
          read: false,
          createdAt: FieldValue.serverTimestamp(),
        });
      }
      const event = db
        .collection(`projects/${params.projectId}/activity`)
        .doc();
      batch.set(event, {
        kind: "extension",
        title: `${stageLabel(stage)} deadline extension requested`,
        note: reason,
        actorId: user.uid,
        actorName: user.name ?? "Student",
        date: body.extensionRequestedUntil,
        createdAt: FieldValue.serverTimestamp(),
      });
      return NextResponse.json({ status: "ok", extensionStatus: "pending" });
    }

    if ("extensionStatus" in body) {
      if (
        !isSupervisor ||
        !["approved", "declined"].includes(String(body.extensionStatus)) ||
        project.extensionStatus !== "pending"
      ) {
        return NextResponse.json(
          { error: "There is no pending extension request to decide." },
          { status: 400 },
        );
      }
      if ("extensionStage" in body && body.extensionStage !== project.extensionStage) {
        return NextResponse.json({ error: "The selected stage no longer has this request. Refresh the project and try again." }, { status: 409 });
      }
      const note =
        typeof body.extensionDecisionNote === "string"
          ? body.extensionDecisionNote.trim().slice(0, 2000)
          : "";
      const decision = body.extensionStatus as "approved" | "declined";
      if (decision === "approved" && (project.finalApproved || (project.extensionStage && !activeStageDeadline(project, project.extensionStage)))) {
        return NextResponse.json({ error: "This stage no longer needs an extension. You can decline the request to close it." }, { status: 409 });
      }
      if (decision === "approved" && project.extensionStage &&
          (!isCalendarDate(project.extensionRequestedUntil) || !isStageDeadlineInOrder(project, project.extensionStage, project.extensionRequestedUntil))) {
        return NextResponse.json({ error: "That date would put the stage deadlines out of order." }, { status: 409 });
      }
      batch.set(
        projectRef,
        {
          extensionStatus: decision,
          extensionDecisionNote: note,
          ...(decision === "approved"
            ? (project.extensionStage
                ? { stageDeadlines: { [project.extensionStage]: project.extensionRequestedUntil } }
                : { nextDeadline: project.extensionRequestedUntil })
            : {}),
          updatedAt: FieldValue.serverTimestamp(),
          lastActivityAt: FieldValue.serverTimestamp(),
        },
        { merge: true },
      );
      notifyMembers(
        `Deadline extension ${decision} for ${project.title}`,
        user.name ?? "Your supervisor",
      );
      const event = db
        .collection(`projects/${params.projectId}/activity`)
        .doc();
      batch.set(event, {
        kind: "extension",
        title: `Deadline extension ${decision}`,
        actorId: user.uid,
        actorName: user.name ?? "Supervisor",
        note,
        createdAt: FieldValue.serverTimestamp(),
      });
      if (decision === "approved" && project.extensionStage) {
        await refreshProgress({ stageDeadlines: { ...project.stageDeadlines, [project.extensionStage]: project.extensionRequestedUntil ?? null } });
      }
      return NextResponse.json({ status: "ok", extensionStatus: decision });
    }

    const patch: Record<string, unknown> = {
      updatedAt: FieldValue.serverTimestamp(),
    };
    const defenceDate = "defenseDate" in body ? body.defenseDate : project.defenseDate ?? null;
    if ("defenseDate" in body) {
      if (!isSupervisor) return NextResponse.json({ error: "Only the assigned supervisor can set the project defence date." }, { status: 403 });
      if (defenceDate !== null && !isCalendarDate(defenceDate)) {
        return NextResponse.json({ error: "Enter a valid defence date." }, { status: 400 });
      }
      if (defenceDate !== null && !isDefenceEligible(project)) {
        return NextResponse.json({ error: "Defence requires five approved chapters and final project approval." }, { status: 409 });
      }
      patch.defenseDate = defenceDate;
      if (defenceDate !== (project.defenseDate ?? null)) {
        const title = defenceDate ? `Project defence date set for ${defenceDate}` : "Project defence date cleared";
        notifyMembers(title, user.name ?? "Supervisor");
        batch.set(db.collection(`projects/${params.projectId}/activity`).doc(), {
          kind: "deadline", title, actorId: user.uid, actorName: user.name ?? "Supervisor",
          createdAt: FieldValue.serverTimestamp(),
        });
      }
    }
    if (isSupervisor) {
      if ("proposalDate" in body) {
        if (body.proposalDate !== null && !isCalendarDate(body.proposalDate))
          return NextResponse.json({ error: "Enter a valid proposal date." }, { status: 400 });
        patch.proposalDate = body.proposalDate;
      }
      if ("nextDeadline" in body)
        patch.nextDeadline = (body.nextDeadline as string) || null;
    }
    if (isStudent) {
      if (typeof body.abstract === "string" && body.abstract.trim()) {
        patch.abstract = body.abstract.trim();
      }
    }
    if (Object.keys(patch).length === 1) {
      return NextResponse.json({ error: "Nothing to update" }, { status: 400 });
    }

    batch.set(projectRef, patch, { merge: true });

    if ("defenseDate" in patch && Object.keys(patch).length === 2 && project.finalApproved) {
      return NextResponse.json({ status: "ok", milestone: { status: project.milestoneStatus, reason: project.milestoneReason } });
    }

    const before = project.milestoneStatus;
    const verdict = await applyMilestone(batch, projectRef, {
      ...project,
      defenseDate: patch.defenseDate === null || typeof patch.defenseDate === "string" ? patch.defenseDate : project.defenseDate,
    });
    if (project.supervisorId && before !== verdict.status) {
      const delta =
        (verdict.status === "stalled" ? 1 : 0) -
        (before === "stalled" ? 1 : 0);
      batch.set(
        db.doc(`dashboard_stats/${project.supervisorId}`),
        {
          overdueCount: FieldValue.increment(delta),
          byMilestoneStatus: {
            [before]: FieldValue.increment(-1),
            [verdict.status]: FieldValue.increment(1),
          },
          updatedAt: FieldValue.serverTimestamp(),
        },
        { merge: true },
      );
    }

    return NextResponse.json({ status: "ok", milestone: verdict });
  });
}
