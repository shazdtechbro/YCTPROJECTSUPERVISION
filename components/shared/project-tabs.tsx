"use client";

import { Suspense, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { CalendarClock, GraduationCap, User } from "lucide-react";

import { getProject, subscribeProject } from "@/lib/firestore";
import { useAsyncData } from "@/hooks/use-async-data";
import { QueryState } from "./query-state";
import { EmptyState } from "./empty-state";
import { PageHeader } from "./page-header";
import { StatusBadge, TopicStatusBadge } from "./status-badge";
import { TicketList } from "./ticket-list";
import { FocusedSubmission, SubmissionList } from "./submission-list";
import { FeedbackPanel } from "./feedback-panel";
import { currentStage } from "@/lib/project-stages";
import { LateRegistrationFlag, LateRegistrationPanel } from "./late-registration";
import { lateRegistrationBlocksChapters } from "@/lib/late-registration";
import { ProjectDefenceDate } from "./project-defence-date";
import { ProjectWorkflowPanel } from "./project-workflow-panel";
import { ProjectReminder } from "./project-reminder";
import { ArchiveProjectAction } from "./archive-project";
import { RemoveProjectAction } from "./remove-project";
import { Reassignment } from "./reassignment";
import {
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from "@/components/ui/tabs";
import { Card, CardContent } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { Skeleton } from "@/components/ui/skeleton";
import type { Role } from "@/lib/types";

const TABS = ["overview", "tickets", "submissions", "feedback"] as const;
type Tab = (typeof TABS)[number];

/**
 * Shared project workspace for student & supervisor. `role` decides which
 * actions are available (upload vs review, edit defense date).
 */
export function ProjectTabs({
  projectId,
  role,
  backHref,
}: {
  projectId: string;
  role: Role;
  backHref: string;
}) {
  return (
    <Suspense fallback={<Skeleton className="h-64 rounded-lg" />}>
      <Inner projectId={projectId} role={role} backHref={backHref} />
    </Suspense>
  );
}

function Inner({
  projectId,
  role,
  backHref,
}: {
  projectId: string;
  role: Role;
  backHref: string;
}) {
  const router = useRouter();
  const params = useSearchParams();
  const requestedTab = params.get("tab") as Tab | null;
  const tab: Tab = requestedTab && TABS.includes(requestedTab) ? requestedTab : "overview";
  const [nonce, setNonce] = useState(0);

  const project = useAsyncData(() => getProject(projectId), [projectId, nonce]);
  const retryProject = project.retry;
  useEffect(() => {
    let first = true;
    return subscribeProject(projectId, { next: () => {
      if (first) first = false;
      else retryProject();
    }, error: retryProject });
  }, [projectId, retryProject]);
  useEffect(() => {
    if (project.phase === "ready" && window.location.hash) {
      document.getElementById(window.location.hash.slice(1))?.scrollIntoView({ block: "start" });
    }
  }, [project.phase]);

  function changeTab(t: string) {
    const q = new URLSearchParams(params.toString());
    q.set("tab", t);
    router.replace(`?${q.toString()}`, { scroll: false });
  }

  return (
    <div>
      <QueryState
        phase={project.phase}
        error={project.error}
        onRetry={project.retry}
        skeleton={
          <div className="mb-6 space-y-2">
            <Skeleton className="h-7 w-2/3" />
            <Skeleton className="h-4 w-1/3" />
          </div>
        }
        empty={
          <EmptyState
            title="Project not found"
            description="It may have been archived, or you don't have access."
          />
        }
      >
        {project.data && (
          <>
            <PageHeader
              crumbs={[
                { label: "Projects", href: backHref },
                { label: "Project details" },
              ]}
              title={
                <span className="flex flex-wrap items-center gap-2">
                  <span className="min-w-0 break-words">{project.data.title}</span>
                  {project.data.status === "archived" ? <span className="rounded-full bg-secondary px-3 py-1 text-sm">Archived</span> : <StatusBadge status={project.data.milestoneStatus} />}
                  <TopicStatusBadge status={project.data.topicStatus} />
                  <LateRegistrationFlag status={project.data.lateRegistrationStatus} />
                </span>
              }
              description={project.data.milestoneReason}
            />

            <Tabs value={tab} onValueChange={changeTab}>
              <TabsList className="flex h-auto w-full flex-wrap justify-start gap-1">
                <TabsTrigger value="overview">Overview</TabsTrigger>
                <TabsTrigger value="submissions">Submissions</TabsTrigger>
                <TabsTrigger value="feedback">Comment</TabsTrigger>
                <TabsTrigger value="tickets">Tasks and activity</TabsTrigger>
              </TabsList>

              <TabsContent value="overview" className="mt-4">
                <div className="space-y-4">
                <Card>
                  <CardContent className="space-y-5 p-5">
                    <div>
                      <p className="text-2xs uppercase tracking-wide text-muted-foreground">
                        Project topic
                      </p>
                      <h2 className="mt-1 break-words font-semibold">{project.data.title}</h2>
                      <p className="mt-1 whitespace-pre-wrap break-words text-sm leading-relaxed text-foreground/90">
                        {project.data.abstract}
                      </p>
                    </div>
                    <div>
                      <div className="mb-1 flex items-center justify-between text-xs text-muted-foreground">
                        <span>Progress</span>
                        <span className="tnum">
                          {project.data.progressPct}%
                        </span>
                      </div>
                      <Progress value={project.data.progressPct} />
                    </div>
                    <div className="grid gap-4 sm:grid-cols-3">
                      {role !== "student" && (
                        <Fact
                          icon={User}
                          label="Student"
                          value={`${project.data.studentName} · ${project.data.studentMatricNumber || "Matric number not recorded"}`}
                        />
                      )}
                      {role !== "supervisor" && (
                        <Fact
                          icon={GraduationCap}
                          label="Supervisor"
                          value={project.data.supervisorName}
                        />
                      )}
                      <Fact
                        icon={CalendarClock}
                        label="Current stage"
                        value={currentStage(project.data).label}
                      />
                      <Fact
                        label="Open tasks"
                        value={String(project.data.openTicketCount)}
                      />
                    </div>
                    {project.data.memberMatricNumbers?.length ? <div><p className="text-xs uppercase tracking-wide text-muted-foreground">Project team</p><ul className="mt-2 flex flex-wrap gap-2">{project.data.memberMatricNumbers.map((matric, index) => <li key={`${matric}-${index}`} className="rounded-full bg-secondary px-3 py-1 text-sm">{project.data?.memberNames?.[index] ?? "Student"}{matric ? ` · ${matric}` : ""}</li>)}</ul></div> : null}
                  </CardContent>
                </Card>
                <LateRegistrationPanel project={project.data} role={role} onChanged={() => setNonce((n) => n + 1)} />
                {role === "hod" && <ProjectReminder key={projectId} projectId={projectId} supervisorId={project.data.supervisorId} supervisorName={project.data.supervisorName} />}
                {role === "hod" && <Reassignment key={projectId} project={project.data} role="hod" onChanged={() => setNonce(n => n + 1)} />}
                <ProjectWorkflowPanel project={project.data} role={role} onChanged={() => setNonce((n) => n + 1)} />
                {role === "supervisor" && <ArchiveProjectAction key={projectId} project={project.data} onChanged={() => setNonce(n => n + 1)} />}
                {role === "hod" && <RemoveProjectAction projectId={projectId} />}
                <ProjectDefenceDate key={project.data.id} project={project.data} canEdit={role === "supervisor" && project.data.status !== "archived"} onSaved={() => setNonce((n) => n + 1)} />
                </div>
              </TabsContent>

              <TabsContent value="tickets" className="mt-4">
                <TicketList projectId={projectId} canPost={role !== "hod"} />
              </TabsContent>

              <TabsContent value="submissions" className="mt-4">
                {role !== "student" && params.get("submission") ? (
                  <FocusedSubmission role={role} project={project.data} submissionId={params.get("submission")!} onChanged={() => setNonce(n => n + 1)} />
                ) : <SubmissionList
                  projectId={projectId}
                  projectTopic={project.data.title}
                  allChaptersApproved={project.data.chapterStatuses?.length === 5 && project.data.chapterStatuses.every(s => s === "approved")}
                  canUpload={role === "student" && !project.data.finalApproved && project.data.status !== "archived"}
                  chapterWorkAllowed={(project.data.topicStatus ?? "approved") === "approved" && !lateRegistrationBlocksChapters(project.data.lateRegistrationStatus)}
                  chapterLockReason={lateRegistrationBlocksChapters(project.data.lateRegistrationStatus) ? "Chapter uploads require supervisor approval of your late registration." : undefined}
                  onProjectChanged={() => setNonce(n => n + 1)}
                  canReview={role === "supervisor" && project.data.status !== "archived"}
                />}
              </TabsContent>

              <TabsContent value="feedback" className="mt-4">
                <FeedbackPanel key={params.get("submission") ?? projectId} projectId={projectId} initialSubmission={params.get("submission") ?? undefined} />
              </TabsContent>
            </Tabs>
          </>
        )}
      </QueryState>
    </div>
  );
}

function Fact({
  icon: Icon,
  label,
  value,
}: {
  icon?: React.ElementType;
  label: string;
  value: string;
}) {
  return (
    <div>
      <p className="flex items-center gap-1 text-2xs uppercase tracking-wide text-muted-foreground">
        {Icon && <Icon className="h-3 w-3" />}
        {label}
      </p>
      <p className="mt-0.5 truncate text-sm font-medium">{value}</p>
    </div>
  );
}
