"use client";

import Link from "next/link";
import { countSupervisorWork, useDashboardWork } from "@/hooks/use-dashboard-work";
import { AlertTriangle, BarChart3, Clock, FileClock, FolderKanban, Users } from "lucide-react";

import { useAuth } from "@/lib/auth/auth-context";
import { getDepartmentActivity, getDepartmentDashboardStats } from "@/lib/firestore";
import { useAsyncData } from "@/hooks/use-async-data";
import { QueryState } from "@/components/shared/query-state";
import { EmptyState } from "@/components/shared/empty-state";
import { PageHeader } from "@/components/shared/page-header";
import { StatusBadge } from "@/components/shared/status-badge";
import { ActivityChart } from "@/components/shared/activity-chart";
import { ListSkeleton } from "@/components/shared/skeletons";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Initials, SectionCard, StatCard } from "@/components/app/stats";
import { Reveal, Stagger, StaggerItem } from "@/components/app/motion";
import { EmptyAllCaughtUp } from "@/components/illustrations";
import type { ActivityPointDoc, DashboardStatsDoc } from "@/lib/types";

export default function HodDashboard() {
  const { claims, user } = useAuth();
  const work = useDashboardWork(user?.uid ?? "");
  const dept = claims.department ?? "";

  const rollups = useAsyncData<DashboardStatsDoc[]>(() => getDepartmentDashboardStats(dept), [dept]);
  const activity = useAsyncData<ActivityPointDoc[]>(() => getDepartmentActivity(dept, 30), [dept]);
  const attention = (work.data?.attention ?? work.data?.overdue ?? []).slice(0, 5);
  const bySupervisor = countSupervisorWork(work.data);
  const list = (rollups.data ?? []).map(record => ({
    ...record,
    activeProjects: bySupervisor.get(record.supervisorId)?.active ?? 0,
    overdueCount: bySupervisor.get(record.supervisorId)?.overdue ?? 0,
  }));
  const idle = list.filter(record => record.activeProjects === 0).length;
  const responders = list.filter((r) => r.avgResponseHours != null);
  const avg = responders.length ? Math.round((responders.reduce((s, r) => s + (r.avgResponseHours ?? 0), 0) / responders.length) * 10) / 10 : null;
  const maxLoad = Math.max(1, ...list.map((r) => r.activeProjects));

  return (
    <div>
      <section className="mb-6 rounded-[24px] border border-line bg-card p-5 sm:p-7">
        <PageHeader
          title="Department oversight"
          description={dept || undefined}
          actions={<Button asChild><Link href="/hod/reports"><BarChart3 /> View reports</Link></Button>}
        />
        <nav aria-label="Department tools" className="flex flex-wrap gap-3">
          <Button asChild variant="outline"><Link href="/hod/projects"><FolderKanban /> Department projects</Link></Button>
          <Button asChild variant="outline"><Link href="/hod/supervisors"><Users /> Supervisor workload</Link></Button>
        </nav>
      </section>

      <Stagger className="grid grid-cols-2 gap-3 md:gap-4 xl:grid-cols-5">
          <StaggerItem><StatCard dark label="Supervisors" value={rollups.data ? list.length : "—"} icon={Users} href="/hod/supervisors" sub={work.data && list.length ? (idle ? `${idle} with no active projects` : "All have active projects") : undefined} /></StaggerItem>
          <StaggerItem><StatCard label="Active projects" value={work.data?.active.length ?? "—"} icon={FolderKanban} href="/hod/work?filter=active" sub="All supervisors in this department" /></StaggerItem>
          <StaggerItem><StatCard label="Overdue projects" value={work.data?.overdue.length ?? "—"} icon={AlertTriangle} overdue={Boolean(work.data?.overdue.length)} href="/hod/work?filter=overdue" /></StaggerItem>
          <StaggerItem><StatCard label="Pending reviews" value={work.data?.pending.length ?? "—"} icon={FileClock} href="/hod/work?filter=pending" /></StaggerItem>
          <StaggerItem><StatCard label="Avg. response" value={avg == null ? "No replies yet" : `${avg}h`} icon={Clock} sub="Time to first reply" /></StaggerItem>
      </Stagger>

      {Boolean((work.data?.registrations.length ?? 0) + (work.data?.unassigned.length ?? 0)) && <Link className="mt-4 inline-block font-medium text-primary underline" href="/hod/work?filter=registrations">Late registrations</Link>}
      {Boolean(work.data?.reassignments.length) && <p className="mt-3"><Link className="font-medium text-primary underline" href="/hod/work?filter=reassignments">Reassignment requests ({work.data?.reassignments.length})</Link></p>}
      <details className="mt-3 rounded-lg border bg-card p-4" open={Boolean(work.data?.unassignedProjects?.length)}>
        <summary className="cursor-pointer font-semibold">Unassigned{work.data ? ` (${work.data.unassignedProjects?.length ?? 0})` : ""}</summary>
        <ul className="mt-2 space-y-2 text-sm">
          {work.data?.unassignedProjects?.map(project => <li key={project.id}>
            <Link className="font-medium text-primary underline" href={`/hod/projects/${project.id}#reassignment`}>
              {project.student || "Student"} · {project.title}
            </Link>
          </li>)}
          {work.phase === "ready" && !work.data?.unassignedProjects?.length && <li>No unassigned projects.</li>}
          {work.error && <li><button type="button" className="underline" onClick={work.retry}>Retry loading unassigned projects</button></li>}
        </ul>
      </details>
      {Boolean(work.data?.accountDeletions.length) && <details className="mt-3 rounded-lg border bg-card p-4">
        <summary className="cursor-pointer font-semibold">Account deletion requests ({work.data?.accountDeletions.length})</summary>
        <Link className="mt-2 inline-block text-sm text-primary underline" href="/hod/members">Review student requests in Manage Profiles</Link>
      </details>}
      <div className="mt-5 grid gap-5 xl:grid-cols-[1fr_340px]">
        <Reveal>
          <SectionCard title="Supervision activity · last 30 days">
            <QueryState
              phase={activity.phase}
              error={activity.error}
              onRetry={activity.retry}
              skeleton={<Skeleton className="h-64" />}
              empty={<EmptyState className="min-h-[200px] border-0 bg-transparent" title="No activity recorded yet" />}
            >
              <ActivityChart data={activity.data ?? []} />
            </QueryState>
          </SectionCard>
        </Reveal>
        <Reveal delay={0.06}>
          <SectionCard title="Needs Attention" action={<Link href="/hod/projects" className="text-[13px] font-semibold text-brand-700">All projects</Link>}>
            {attention.length > 0 && <p className="mb-3 text-xs text-muted-foreground">Showing up to five projects that need attention.</p>}
            <QueryState
              phase={work.phase === "ready" && !attention.length ? "empty" : work.phase}
              error={work.error}
              onRetry={work.retry}
              skeleton={<ListSkeleton rows={3} />}
              empty={<EmptyState className="min-h-[200px] border-0 bg-transparent p-0" art={<EmptyAllCaughtUp />} title="Everything is on track" />}
            >
              <ul className="space-y-3">
                {attention.map((p) => (
                  <li key={p.id}>
                    <Link href={`/hod/projects/${p.id}`} className="block rounded-xl border border-line p-3 hover:border-ink-3">
                      <div className="flex items-start justify-between gap-2"><span className="line-clamp-2 text-[13px] font-semibold">{p.title}</span><StatusBadge status={p.milestoneStatus} /></div>
                      <div className="mt-1 text-xs text-ink-3">{p.supervisor} · {p.milestoneReason}</div>
                    </Link>
                  </li>
                ))}
              </ul>
            </QueryState>
          </SectionCard>
        </Reveal>
      </div>

      <Reveal className="mt-5">
        <SectionCard title="Supervisor workload" action={<Link href="/hod/supervisors" className="text-[13px] font-semibold text-brand-700">See all</Link>}>
          {rollups.phase === "loading" ? <ListSkeleton rows={4} /> : list.length === 0 ? (
            <p className="text-sm text-ink-3">Supervisor accounts with projects show up here.</p>
          ) : (
            <div>
              <div className="hidden grid-cols-[1.6fr_1.4fr_70px_70px_120px] gap-4 pb-2 text-xs font-medium text-ink-3 md:grid">
                <span>Supervisor</span><span>Workload</span><span className="text-right">Active</span><span className="text-right">Overdue</span><span className="text-right">Avg. response</span>
              </div>
              <ul className="divide-y divide-line">
                {list.slice().sort((a, b) => b.overdueCount - a.overdueCount).map((r) => (
                  <li key={r.id}>
                    <Link href={`/hod/supervisors/${r.supervisorId}`} className="grid grid-cols-[1fr_auto] items-center gap-x-4 gap-y-2 py-3 md:grid-cols-[1.6fr_1.4fr_70px_70px_120px]">
                      <span className="flex min-w-0 items-center gap-3"><Initials name={r.supervisorName} /><b className="truncate text-sm font-semibold">{r.supervisorName}</b></span>
                      <span className="order-last col-span-2 md:order-none md:col-span-1">
                        <span className="block h-2 rounded-full bg-cream-2"><span className="block h-full rounded-full bg-brand-700" style={{ width: `${(r.activeProjects / maxLoad) * 100}%` }} /></span>
                      </span>
                      <span className="text-right text-sm tnum"><span className="text-ink-3 md:hidden">Active </span>{r.activeProjects}</span>
                      <span className={`hidden text-right text-sm tnum md:block ${r.overdueCount ? "font-semibold text-behind" : ""}`}>{r.overdueCount}</span>
                      <span className="hidden text-right text-sm tnum md:block">{r.avgResponseHours == null ? <span className="text-ink-3">No replies yet</span> : `${r.avgResponseHours}h`}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </SectionCard>
      </Reveal>
    </div>
  );
}
