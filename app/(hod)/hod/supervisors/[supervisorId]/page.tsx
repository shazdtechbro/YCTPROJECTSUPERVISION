"use client";

import { AlertTriangle, Clock, FileClock, FolderKanban } from "lucide-react";

import { useAuth } from "@/lib/auth/auth-context";
import {
  getDashboardStats,
  getDepartmentSupervisorProjectsPage,
} from "@/lib/firestore";
import { usePaginatedQuery } from "@/hooks/use-paginated-query";
import { useDashboardWork, countSupervisorWork } from "@/hooks/use-dashboard-work";
import { Button } from "@/components/ui/button";
import { useAsyncData } from "@/hooks/use-async-data";
import { QueryState } from "@/components/shared/query-state";
import { EmptyState } from "@/components/shared/empty-state";
import { PageHeader } from "@/components/shared/page-header";
import {
  StatCardsSkeleton,
  TableSkeleton,
} from "@/components/shared/skeletons";
import { StatCard } from "@/components/app/stats";
import { ProjectTable } from "@/components/app/project-list";
import type { DashboardStatsDoc } from "@/lib/types";

export default function SupervisorDrilldown({
  params,
}: {
  params: { supervisorId: string };
}) {
  const { claims, user } = useAuth();
  const work = useDashboardWork(user?.uid ?? "");
  const dept = claims.department ?? "";
  const sid = params.supervisorId;

  const stats = useAsyncData<DashboardStatsDoc | null>(
    () => getDashboardStats(sid),
    [sid]
  );
  const projects = usePaginatedQuery(
    (page) => getDepartmentSupervisorProjectsPage(dept, sid, page),
    [dept, sid]
  );
  const queueHref = (filter: string) => `/hod/work?filter=${filter}&supervisor=${encodeURIComponent(sid)}`;
  const counts = countSupervisorWork(work.data).get(sid);

  return (
    <div className="space-y-6">
      <PageHeader
        crumbs={[
          { label: "Supervisors", href: "/hod/supervisors" },
          { label: stats.data?.supervisorName ?? "Supervisor" },
        ]}
        title={stats.data?.supervisorName ?? "Supervisor"}
        description="Projects assigned to this supervisor. Department totals include all supervisors."
      />

      <QueryState
        phase={stats.phase}
        error={stats.error}
        onRetry={stats.retry}
        skeleton={<StatCardsSkeleton count={4} />}
        empty={
          <EmptyState
            title="No rollup for this supervisor"
            description="They have no active projects yet."
          />
        }
      >
        {stats.data && (
          <div className="grid grid-cols-2 gap-3 md:gap-4 xl:grid-cols-4">
            <StatCard dark label="Active projects" value={work.data ? (counts?.active ?? 0) : "—"} icon={FolderKanban} href={queueHref("active")} />
            <StatCard label="Overdue" value={work.data ? (counts?.overdue ?? 0) : "—"} icon={AlertTriangle} overdue={Boolean(counts?.overdue)} href={queueHref("overdue")} />
            <StatCard label="Pending reviews" value={work.data ? (counts?.pending ?? 0) : "—"} icon={FileClock} href={queueHref("pending")} />
            <StatCard label="Avg. response" value={stats.data.avgResponseHours == null ? "No replies yet" : `${stats.data.avgResponseHours}h`} icon={Clock} />
          </div>
        )}
      </QueryState>

      <section>
        <h2 className="mb-3 font-display text-lg font-bold">Projects</h2>
        <div>
          <QueryState
            phase={projects.phase}
            error={projects.error}
            onRetry={projects.retry}
            skeleton={<TableSkeleton rows={5} columns={5} />}
            empty={
              <EmptyState
                icon={FolderKanban}
                
                title="No projects"
                description="This supervisor has no projects in the department."
              />
            }
          >
            <ProjectTable items={projects.items} hrefFor={(p) => `/hod/projects/${p.id}`} showSupervisor={false} showStage />
            {projects.hasMore && <Button className="mt-4" variant="outline" onClick={projects.loadMore} disabled={projects.loadingMore}>{projects.loadingMore ? "Loading…" : "Load more projects"}</Button>}
          </QueryState>
        </div>
      </section>
    </div>
  );
}

