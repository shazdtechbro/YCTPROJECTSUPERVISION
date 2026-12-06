import { NextResponse } from "next/server";
import { Timestamp, type Query, type QueryDocumentSnapshot } from "firebase-admin/firestore";
import { getSessionUser } from "@/lib/auth/session";
import { normalizePersonName } from "@/lib/display-case";
import { getAdminDb } from "@/lib/firebase-admin";
import { formatProjectTitle } from "@/lib/project-title";
import { REPORT_ACTIVITY_KINDS, REPORT_WINDOW_DAYS, type ReportActivity } from "@/lib/report-activity";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

function text(value: unknown) {
  return typeof value === "string" ? value.trim() : "";
}

async function eachBatch<T>(items: readonly T[], action: (item: T) => Promise<void>, size = 12) {
  for (let i = 0; i < items.length; i += size) {
    await Promise.all(items.slice(i, i + size).map(action));
  }
}

export async function GET() {
  const user = await getSessionUser();
  if (!user || user.role !== "hod" || !user.department) {
    return NextResponse.json({ error: "Only the department HOD can view these activity records." }, { status: 403 });
  }

  const now = Date.now();
  const startAt = now - REPORT_WINDOW_DAYS * 86_400_000;
  const from = Timestamp.fromMillis(startAt);
  const to = Timestamp.fromMillis(now);
  const isInWindow = (time: number) => Number.isFinite(time) && time >= startAt && time <= now;
  const recent = (query: Query) => query.where("createdAt", ">=", from).where("createdAt", "<=", to);
  const createdAt = (snap: QueryDocumentSnapshot): number => snap.get("createdAt")?.toMillis?.() ?? NaN;
  const activity: ReportActivity = { submissions: [], comments: [], tasks: [] };
  const db = getAdminDb();
  const projects = await db.collection("projects").where("department", "==", user.department).select("title").get();
  const contexts = projects.docs.map(project => ({
    project,
    projectId: project.id,
    projectTitle: formatProjectTitle(text(project.get("title"))) || "Untitled project",
    projectHref: `/hod/projects/${encodeURIComponent(project.id)}`,
  }));

  await eachBatch(contexts, async ({ project, projectId, projectTitle, projectHref }) => {
    const tasks = await recent(project.ref.collection("tickets"))
      .select("title", "authorName", "status", "createdAt").get();
    for (const task of tasks.docs) {
      const date = createdAt(task);
      if (!isInWindow(date)) continue;
      activity.tasks.push({
        id: task.ref.path, projectId, projectTitle, title: text(task.get("title")) || "Untitled task",
        actorName: normalizePersonName(text(task.get("authorName"))),
        createdAt: date,
        detail: text(task.get("status")).replaceAll("_", " "),
        href: `${projectHref}?tab=tickets`,
      });
    }
  });

  const commentSources: Array<{
    submission: QueryDocumentSnapshot;
    projectId: string;
    projectTitle: string;
    title: string;
    href: string;
  }> = [];
  await eachBatch(contexts, async ({ project, projectId, projectTitle, projectHref }) => {
    // A recent comment can belong to a submission made more than 60 days ago.
    // Read only metadata and scope the nested reads to verified department project parents.
    const submissions = await project.ref.collection("submissions")
      .select("title", "fileName", "version", "createdAt", "submittedByName", "status").get();
    for (const submission of submissions.docs) {
      const title = text(submission.get("fileName")) || text(submission.get("title")) || "Project submission";
      const version = submission.get("version");
      const href = `${projectHref}?tab=feedback&submission=${encodeURIComponent(submission.id)}`;
      commentSources.push({ submission, projectId, projectTitle, title, href });
      const date = createdAt(submission);
      if (!isInWindow(date)) continue;
      const status = text(submission.get("status")).replaceAll("_", " ");
      activity.submissions.push({
        id: submission.ref.path, projectId, projectTitle, title,
        actorName: normalizePersonName(text(submission.get("submittedByName"))),
        createdAt: date,
        detail: [typeof version === "number" ? `Version ${version}` : "", status].filter(Boolean).join(" · "),
        href,
      });
    }
  });

  await eachBatch(commentSources, async ({ submission, projectId, projectTitle, title, href }) => {
    const comments = await recent(submission.ref.collection("comments"))
      .select("body", "authorName", "createdAt").get();
    for (const comment of comments.docs) {
      const date = createdAt(comment);
      if (!isInWindow(date)) continue;
      const body = text(comment.get("body"));
      activity.comments.push({
        id: comment.ref.path, projectId, projectTitle,
        title: `Comment on ${title}`,
        actorName: normalizePersonName(text(comment.get("authorName"))),
        createdAt: date,
        detail: body.length > 200 ? `${body.slice(0, 197)}…` : body,
        href,
      });
    }
  });

  for (const kind of REPORT_ACTIVITY_KINDS) {
    activity[kind].sort((left, right) => right.createdAt - left.createdAt || left.id.localeCompare(right.id));
  }
  return NextResponse.json(activity, { headers: { "Cache-Control": "private, no-store" } });
}
