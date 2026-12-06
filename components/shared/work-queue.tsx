"use client";

import Link from "next/link";
import { Suspense, useState } from "react";
import { useSearchParams } from "next/navigation";
import { useAuth } from "@/lib/auth/auth-context";
import { useDashboardWork, type WorkProject } from "@/hooks/use-dashboard-work";
import { formatDate } from "@/lib/format";
import { Button } from "@/components/ui/button";
import { PageHeader } from "./page-header";
import { LateRegistrationFlag } from "./late-registration";
import { QueryState } from "./query-state";

const labels = { active: "Active projects", overdue: "Overdue projects", pending: "Pending reviews", registrations: "Late registration approvals", reassignments: "Reassignment requests" };
type Filter = keyof typeof labels;

export function WorkQueue({ role }: { role: "supervisor" | "hod" }) {
  return <Suspense fallback={<p>Loading project work…</p>}><Queue role={role} /></Suspense>;
}

function Queue({ role }: { role: "supervisor" | "hod" }) {
  const { user } = useAuth();
  const query = useSearchParams();
  const filter = query.get("filter");
  const selected: Filter = filter === "overdue" || filter === "registrations" || (role === "supervisor" && filter === "pending") ||
    (role === "hod" && filter === "reassignments") ? filter : "active";
  const queue = useDashboardWork(user?.uid ?? "");
  const rows: (WorkProject & { submissionId?: string; fileName?: string })[] = queue.data?.[selected] ?? [];
  const [count, setCount] = useState(25);
  return (
    <div>
      <PageHeader title={labels[selected]} description={queue.data ? `${rows.length} ${rows.length === 1 ? "record" : "records"} ${role === "hod" ? "across the department" : "assigned to you"}` : undefined} actions={<Button asChild variant="outline"><Link href={`/${role}/projects`}>All projects</Link></Button>} />
      <QueryState phase={queue.data ? "ready" : queue.phase} error={queue.error} onRetry={queue.retry} skeleton={<p>Loading project work…</p>} empty={<p>No matching records.</p>}>
        {rows.length ? <ul className="divide-y rounded-lg border bg-card">
          {rows.slice(0, count).map(row => <li key={row.submissionId ?? row.id} className="space-y-1 p-4">
            <Link className="break-words font-semibold text-primary underline" href={`/${role}/projects/${row.id}${row.submissionId ? `?tab=submissions&submission=${encodeURIComponent(row.submissionId)}` : selected === "registrations" ? "#late-registration" : selected === "reassignments" ? "#reassignment" : ""}`}>{row.title}</Link>
            <p className="break-words text-sm">{row.student}{role === "hod" && row.supervisor ? ` · ${row.supervisor}` : ""}</p>
            <p className="break-words text-sm text-muted-foreground">{row.fileName ?? row.stage}{row.deadline ? ` · Due ${formatDate(row.deadline)}` : ""}</p>
            <LateRegistrationFlag status={row.lateRegistrationStatus} />
            {role === "hod" && selected === "overdue" && <Link className="block text-sm text-primary underline" href={`/hod/projects/${row.id}#project-reminder`}>Send reminder</Link>}
          </li>)}
        </ul> : <p>No {labels[selected].toLowerCase()}.</p>}
        {rows.length > count && <Button className="mt-3" variant="outline" onClick={() => setCount(count + 25)}>Load more</Button>}
      </QueryState>
      {role === "hod" && selected === "registrations" && Boolean(queue.data?.unassigned.length) && <section className="mt-5 space-y-2 rounded-lg border bg-card p-4">
        <h2 className="font-semibold">Awaiting a Supervisor</h2>
        <ul>{queue.data?.unassigned.map(student => <li key={student.id}>{student.name} · {student.matricNumber}</li>)}</ul>
      </section>}
    </div>
  );
}
