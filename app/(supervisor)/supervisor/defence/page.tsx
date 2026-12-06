"use client";

import Link from "next/link";
import { OfficialDefence } from "@/components/shared/official-defence";
import { PageHeader } from "@/components/shared/page-header";
import { QueryState } from "@/components/shared/query-state";
import { Button } from "@/components/ui/button";
import { usePaginatedQuery } from "@/hooks/use-paginated-query";
import { useAuth } from "@/lib/auth/auth-context";
import { getAssignedProjectsPage } from "@/lib/firestore";
import { lateRegistrationBlocksChapters } from "@/lib/late-registration";
import { isDefenceEligible } from "@/lib/project-stages";

export default function DefencePage() {
  const { user } = useAuth();
  const uid = user?.uid ?? "";
  const projects = usePaginatedQuery(
    (params) => uid ? getAssignedProjectsPage(uid, params) : Promise.resolve({ items: [], hasMore: false, cursor: null }),
    [uid],
  );
  const visible = projects.items.filter(p => p.status !== "archived");
  return (
    <div className="space-y-5">
      <PageHeader title="Defence" />
      <OfficialDefence />
      <section aria-labelledby="defence-eligibility" className="space-y-3 rounded-lg border bg-card p-4 sm:p-5">
        <h2 id="defence-eligibility" className="font-semibold">Project Eligibility</h2>
        <QueryState phase={projects.phase} error={projects.error} onRetry={projects.retry} skeleton={<p>Loading projects…</p>} empty={<p>No projects assigned to you.</p>}>
          <ul className="divide-y">
            {visible.map(project => {
              const eligible = isDefenceEligible(project);
              const reason = lateRegistrationBlocksChapters(project.lateRegistrationStatus) ? "Late registration approval is required."
                : project.chapterStatuses?.length !== 5 || project.chapterStatuses.some(status => status !== "approved") ? "All five chapters need approval."
                : !project.finalApproved ? "The final project needs approval."
                : "The project needs an On track status.";
              return <li key={project.id} className="space-y-1 py-3">
                <Link className="break-words font-semibold text-primary underline" href={`/supervisor/projects/${project.id}${project.lateRegistrationStatus === "pending" ? "#late-registration" : ""}`}>{project.title}</Link>
                <p className="text-sm">{project.studentName}</p>
                <p className="text-sm font-medium">{eligible ? "Eligible for defence" : "Not yet eligible for defence"}</p>
                {!eligible && <p className="text-sm text-muted-foreground">{reason}</p>}
              </li>;
            })}
          </ul>
          {projects.hasMore && <Button variant="outline" loading={projects.loadingMore} onClick={projects.loadMore}>Load more projects</Button>}
        </QueryState>
      </section>
    </div>
  );
}
