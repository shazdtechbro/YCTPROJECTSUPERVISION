"use client";

import Link from "next/link";
import { ChevronRight, HelpCircle, Users } from "lucide-react";

import { countSupervisorWork, useDashboardWork } from "@/hooks/use-dashboard-work";
import { useAuth } from "@/lib/auth/auth-context";
import { getDepartmentDashboardStats } from "@/lib/firestore";
import { useAsyncData } from "@/hooks/use-async-data";
import { QueryState } from "@/components/shared/query-state";
import { EmptyState } from "@/components/shared/empty-state";
import { Button } from "@/components/ui/button";
import { PageHeader } from "@/components/shared/page-header";
import { CardGridSkeleton } from "@/components/shared/skeletons";
import { Initials } from "@/components/app/stats";
import { Stagger, StaggerItem } from "@/components/app/motion";
import { cn } from "@/lib/utils";
import type { DashboardStatsDoc } from "@/lib/types";

export default function HodSupervisors() {
  const { claims, user } = useAuth();
  const work = useDashboardWork(user?.uid ?? "");
  const counts = countSupervisorWork(work.data);
  const dept = claims.department ?? "";
  const rollups = useAsyncData<DashboardStatsDoc[]>(() => getDepartmentDashboardStats(dept), [dept]);

  return (
    <div>
      <PageHeader title="Supervisors" description="Each supervisor card shows their own projects, not the department total." actions={<><Button asChild variant="outline"><Link href="/hod/work?filter=active">All Active Projects{work.data ? ` (${work.data.active.length})` : ""}</Link></Button><Button asChild variant="outline"><Link href="/hod/members">Manage Profiles</Link></Button></>} />
      <QueryState
        phase={rollups.phase}
        error={rollups.error}
        onRetry={rollups.retry}
        skeleton={<CardGridSkeleton count={6} />}
        empty={<EmptyState icon={Users} title="No supervisors yet" description="Supervisor accounts with active projects appear here." />}
      >
        <Stagger className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {(rollups.data ?? []).map(r => ({ ...r, activeProjects: counts.get(r.supervisorId)?.active ?? 0, overdueCount: counts.get(r.supervisorId)?.overdue ?? 0, pendingReviews: counts.get(r.supervisorId)?.pending ?? 0 })).sort((a, b) => b.overdueCount - a.overdueCount).map((r) => (
            <StaggerItem key={r.id}>
              <article className="h-full rounded-[20px] border border-line bg-card p-5 shadow-card">
                <Link href={`/hod/supervisors/${r.supervisorId}`} className="flex items-center gap-3 rounded-lg focus-visible:ring-2">
                  <Initials name={r.supervisorName} size="lg" />
                  <div className="min-w-0 flex-1"><div className="truncate font-semibold">{r.supervisorName}</div><div className="text-xs text-ink-3">Supervisor · {r.department}</div></div>
                  <span className="grid h-10 w-10 place-items-center rounded-xl border border-line"><ChevronRight className="h-4 w-4" /></span>
                </Link>
                <div className="mt-5 grid grid-cols-2 gap-2 text-center">
                  <Tile label="Active" value={work.data ? r.activeProjects : "—"} href={`/hod/work?filter=active&supervisor=${encodeURIComponent(r.supervisorId)}`} />
                  <Tile label="Overdue" value={work.data ? r.overdueCount : "—"} warn={r.overdueCount > 0} href={`/hod/work?filter=overdue&supervisor=${encodeURIComponent(r.supervisorId)}`} />
                  <Tile label="Pending reviews" value={work.data ? r.pendingReviews : "—"} href={`/hod/work?filter=pending&supervisor=${encodeURIComponent(r.supervisorId)}`} />
                  <Tile label="Response" value={r.avgResponseHours == null ? "None yet" : `${r.avgResponseHours}h`} small={r.avgResponseHours == null} />
                </div>
                {work.data && r.activeProjects === 0 && <div className="mt-4 flex items-center gap-1.5 text-xs text-ink-3"><HelpCircle className="h-4 w-4" />No projects assigned yet</div>}
              </article>
            </StaggerItem>
          ))}
        </Stagger>
      </QueryState>
    </div>
  );
}

function Tile({ label, value, warn, small, href }: { label: string; value: number | string; warn?: boolean; small?: boolean; href?: string }) {
  const tile = (
    <div className="rounded-xl bg-cream-2 py-3">
      <div className={cn("font-display font-extrabold tnum", small ? "pt-1.5 text-sm" : "text-[22px]", warn && "text-behind")}>{value}</div>
      <div className="text-xs text-ink-3">{label}</div>
    </div>
  );
  return href ? <Link href={href} className="rounded-xl hover:bg-cream-2 hover:underline focus-visible:ring-2">{tile}</Link> : tile;
}
