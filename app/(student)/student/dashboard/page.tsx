"use client";

import { LateRegistrationFlag, LateRegistrationPanel } from "@/components/shared/late-registration";
import { OfficialDefence } from "@/components/shared/official-defence";
import { ProjectDefenceDate } from "@/components/shared/project-defence-date";

import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { useEffect } from "react";
import { ProgressRing } from "@/components/app/stats";
import { useAuth } from "@/lib/auth/auth-context";
import { getStudentProjectsPage, getSubmissionsPage, getUser, subscribeProject } from "@/lib/firestore";
import { useAsyncData } from "@/hooks/use-async-data";
import { QueryState } from "@/components/shared/query-state";
import { PageHeader } from "@/components/shared/page-header";
import { StatusBadge } from "@/components/shared/status-badge";
import { StatCardsSkeleton } from "@/components/shared/skeletons";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { formatDate } from "@/lib/format";
import { activeStageDeadline, currentStage, isDefenceEligible, PROJECT_STAGES, stageDeadlineIsUnlocked, stageExtensionStatus, stageNeedsSubmission, stageLabel } from "@/lib/project-stages";
import type { ProjectDoc } from "@/lib/types";
import { ProjectRequestForm } from "@/components/student/project-request-form";
import { ProjectActivityLog } from "@/components/shared/project-activity-log";
import { MatricNumberSetup } from "@/components/student/matric-number-setup";

export default function StudentDashboardPage() {
  const { user } = useAuth();
  const uid = user?.uid ?? "";

  const profile = useAsyncData(() => uid ? getUser(uid) : Promise.resolve(null), [uid]);
  const project = useAsyncData(async () => {
    const page = await getStudentProjectsPage(uid, { pageSize: 1 });
    return page.items[0] ?? null;
  }, [uid]);
  const projectId = project.data?.id;
  const retryProject = project.retry;
  useEffect(() => {
    if (!projectId) return;
    let first = true;
    return subscribeProject(projectId, { next: () => {
      if (first) first = false;
      else retryProject();
    }, error: retryProject });
  }, [projectId, retryProject]);

  return (
    <div>
      <PageHeader title="Dashboard" />
      <MatricNumberSetup />
      {project.data?.supervisorId === "" && <p role="status" className="mb-5 rounded-lg border bg-card p-4 text-sm font-medium">
        You are currently unassigned to a supervisor. Please wait for departmental reassignment.
      </p>}
      {project.phase === "empty" && profile.data?.lateRegistration && <section className="mb-5 space-y-1 rounded-lg border bg-card p-4">
        <h2 className="font-semibold">Late Registration</h2>
        <p className="text-sm">Pending Supervisor Approval</p>
        <p className="text-sm">Choose a supervisor to submit your project for approval.</p>
      </section>}
      <div className="mb-5"><OfficialDefence startedAt={project.data?.createdAt?.toMillis?.()} actualProgress={project.data?.progressPct} /></div>
      {project.data?.defenseDate && isDefenceEligible(project.data) && <div className="mb-5"><ProjectDefenceDate project={project.data} /></div>}

      <QueryState
        phase={project.phase}
        error={project.error}
        onRetry={project.retry}
        skeleton={
          <div className="space-y-6">
            <Skeleton className="h-44 rounded-lg" />
            <StatCardsSkeleton count={3} />
          </div>
        }
        empty={<ProjectRequestForm onCreated={project.retry} />}
      >
        {project.data && (
          <DashboardBody project={project.data} />
        )}
      </QueryState>
    </div>
  );
}

function DashboardBody({ project }: { project: ProjectDoc }) {
  const stage = currentStage(project);
  const href = `/student/project/${project.id}`;
  const feedback = useAsyncData(async () => {
    const page = await getSubmissionsPage(project.id, { pageSize: 25 });
    const seen = new Set<string>();
    return page.items.filter((submission) => {
      const key = submission.chapterNumber ? `chapter${submission.chapterNumber}` : submission.kind;
      if (seen.has(key)) return false;
      seen.add(key);
      return submission.status === "changes_requested";
    });
  }, [project.id, project.updatedAt]);
  const openStages = PROJECT_STAGES.filter((stage) => stageNeedsSubmission(project, stage) && stageDeadlineIsUnlocked(project, stage));
  const deadlines = openStages.flatMap((key) => {
    const date = activeStageDeadline(project, key);
    return date ? [{ key, date, title: stageLabel(key) }] : [];
  });

  return (
    <div className="grid gap-5 lg:grid-cols-2">
      {project.lateRegistrationStatus && <div className="lg:col-span-2"><LateRegistrationPanel project={project} role="student" /></div>}
      <Card className="lg:col-span-2">
        <CardContent className="flex flex-wrap items-center justify-between gap-6 p-5 sm:p-6">
            <div className="min-w-0 flex-1 basis-full space-y-3 min-[400px]:basis-0">
            <div className="flex flex-wrap gap-2"><StatusBadge status={project.milestoneStatus} /><LateRegistrationFlag status={project.lateRegistrationStatus} /></div>
            <CardTitle className="break-words font-bold leading-snug">{project.title}</CardTitle>
            <p className="text-sm text-muted-foreground">{stage.label} · {project.progressPct}% chapter progress</p>
          <Link href={href} className="inline-flex items-center gap-1 font-medium text-primary hover:underline">
            Open My project <ArrowRight className="h-4 w-4" />
          </Link>
          </div>
          <div aria-hidden="true"><ProgressRing value={project.progressPct} size={80} stroke={7} /></div>
        </CardContent>
      </Card>
      <Card>
        <CardHeader><CardTitle>Needs your attention</CardTitle></CardHeader>
        <CardContent className="space-y-2 text-sm">
          {project.supervisorId === "" ? <p>Your work stays saved while the department assigns a supervisor.</p> : project.topicStatus === "pending" ? (
            <p><strong>Waiting for {project.supervisorName || "your supervisor"}.</strong> Upload your proposal while you wait. Chapter uploads open after approval.</p>
          ) : project.topicStatus === "declined" ? (
            <p><strong>Your topic needs changes.</strong> Open My project, read your supervisor’s feedback, and send a revised topic.</p>
          ) : <p>{project.milestoneReason}</p>}
          {stageExtensionStatus(project) === "pending" && <p>Your extension request is awaiting a decision.</p>}
          {project.topicStatus === "declined" && <Link className="text-primary underline" href={href}>Revise your project topic</Link>}
          {feedback.error && <button type="button" className="text-primary underline" onClick={feedback.retry}>Retry loading revision alerts</button>}
          {feedback.data?.map((submission) => (
            <p key={submission.id}>
              <Link className="text-primary underline" href={`${href}?tab=feedback`}>Changes requested · {submission.title}</Link>
              {submission.revisionDueDate && ` · Due ${formatDate(submission.revisionDueDate)}`}
            </p>
          ))}
        </CardContent>
      </Card>
      {openStages.length > 0 && <Card>
        <CardHeader><CardTitle>Stage deadlines</CardTitle></CardHeader>
        <CardContent className="text-sm">
          {deadlines.length > 0 ? (
            <ul className="space-y-2">
              {deadlines.map(({ key, date, title }) => <li className="flex flex-wrap justify-between gap-2" key={key}><span>{title}</span><time dateTime={date}>{formatDate(date)}</time></li>)}
            </ul>
          ) : <p className="text-muted-foreground">No deadlines have been set for stages you still need to submit.</p>}
        </CardContent>
      </Card>}
      <div className="lg:col-span-2"><ProjectActivityLog projectId={project.id} title="Recent activity" limit={5} /></div>
    </div>
  );
}
