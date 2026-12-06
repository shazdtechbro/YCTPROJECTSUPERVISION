"use client";

import Link from "next/link";
import { Suspense } from "react";
import { useSearchParams } from "next/navigation";
import { useAuth } from "@/lib/auth/auth-context";
import { useDashboardWork, type WorkProject, type PendingReview } from "@/hooks/use-dashboard-work";
import { formatDate } from "@/lib/format";
import { Button } from "@/components/ui/button";
import { PageHeader } from "./page-header";
import { LateRegistrationFlag } from "./late-registration";
import { QueryState } from "./query-state";

const labels = { onTrack: "On track projects", behind: "Behind projects", active: "Active projects", overdue: "Overdue projects", pending: "Pending reviews", registrations: "Late registration approvals", reassignments: "Reassignment requests" };
type Filter = keyof typeof labels;

export function WorkQueue({ role }: { role: "supervisor" | "hod" }) {
  return <Suspense fallback={<p>Loading project work…</p>}><Queue role={role} /></Suspense>;
}

function Queue({ role }: { role: "supervisor" | "hod" }) {
  const { user } = useAuth();
  const query = useSearchParams();
  const filter = query.get("filter");
  const selected: Filter = filter === "onTrack" || filter === "behind" || filter === "overdue" || filter === "registrations" || filter === "pending" ||
    (role === "hod" && filter === "reassignments") ? filter : "active";
  const queue = useDashboardWork(user?.uid ?? "");
  const supervisorId = role === "hod" ? query.get("supervisor") : null;
  const items: (WorkProject | PendingReview)[] = queue.data?.[selected] ?? [];
  const rows = supervisorId ? items.filter(row => row.supervisorId === supervisorId) : items;
  const scope = supervisorId ? "assigned to this supervisor" : role === "hod" ? "across the department" : "assigned to you";
  return (
    <div>
      <PageHeader title={labels[selected]} description={queue.data ? `${rows.length} ${rows.length === 1 ? "record" : "records"} ${scope}` : undefined} actions={<Button asChild variant="outline"><Link href={supervisorId ? `/hod/supervisors/${encodeURIComponent(supervisorId)}` : `/${role}/projects`}>{supervisorId ? "Back to supervisor" : "All projects"}</Link></Button>} />
      <QueryState phase={queue.data ? "ready" : queue.phase} error={queue.error} onRetry={queue.retry} skeleton={<p>Loading project work…</p>} empty={<p>No matching records.</p>}>
        {rows.length ? <ul className="divide-y rounded-lg border bg-card">
          {rows.map(row => {
            const review = "reviewKind" in row ? row : null;
            const anchor = review?.reviewKind === "topic" ? "#topic-review"
              : review?.submissionId ? `?tab=submissions&submission=${encodeURIComponent(review.submissionId)}`
              : selected === "registrations" ? "#late-registration" : selected === "reassignments" ? "#reassignment" : "";
            return <li key={`${row.id}:${review?.submissionId ?? review?.reviewKind ?? "project"}`} data-work-row className="space-y-1 p-4">
              <Link className="break-words font-semibold text-primary underline" href={`/${role}/projects/${row.id}${anchor}`}>{row.title}</Link>
              <p className="break-words text-sm">{row.student}{role === "hod" && row.supervisor ? ` · ${row.supervisor}` : ""}</p>
              <p className="break-words text-sm text-muted-foreground">{review?.reviewKind === "topic" ? "Topic pending" : review?.fileName ?? row.stage}{!review && row.deadline ? ` · Due ${formatDate(row.deadline)}` : ""}</p>
              <LateRegistrationFlag status={row.lateRegistrationStatus} />
              {role === "hod" && selected === "overdue" && <Link className="block text-sm text-primary underline" href={`/hod/projects/${row.id}#project-reminder`}>Send reminder</Link>}
            </li>;
          })}
        </ul> : <p>No {labels[selected].toLowerCase()}.</p>}
      </QueryState>
      {role === "hod" && selected === "registrations" && Boolean(queue.data?.unassigned.length) && <section className="mt-5 space-y-2 rounded-lg border bg-card p-4">
        <h2 className="font-semibold">Awaiting a Supervisor</h2>
        <ul>{queue.data?.unassigned.map(student => <li key={student.id}>{student.name} · {student.matricNumber}</li>)}</ul>
      </section>}
    </div>
  );
}
