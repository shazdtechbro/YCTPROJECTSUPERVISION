"use client";

import { useState } from "react";
import { OfficialDefence } from "@/components/shared/official-defence";
import { PageHeader } from "@/components/shared/page-header";
import { ProjectDefenceDate } from "@/components/shared/project-defence-date";
import { QueryState } from "@/components/shared/query-state";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { usePaginatedQuery } from "@/hooks/use-paginated-query";
import { useAuth } from "@/lib/auth/auth-context";
import { getSupervisorProjectsPage } from "@/lib/firestore";
import type { ProjectStatus } from "@/lib/types";

export default function DefencePage() {
  const { user } = useAuth();
  const uid = user?.uid ?? "";
  const [status, setStatus] = useState<ProjectStatus>("active");
  const [selectedId, setSelectedId] = useState("");
  const [savedDates, setSavedDates] = useState<Record<string, string | null>>({});
  const query = usePaginatedQuery(
    (params) => uid ? getSupervisorProjectsPage(uid, status, params) : Promise.resolve({ items: [], hasMore: false, cursor: null }),
    [uid, status],
  );
  const selected = query.items.find((project) => project.id === selectedId);
  return (
    <div>
      <PageHeader title="Defence" description="Schedule a defence for an assigned project and check the department’s official schedule." />
      <div className="space-y-5">
        <section className="space-y-3 rounded-lg border bg-card p-4 sm:p-5">
          <h2 className="font-semibold">Schedule a project defence</h2>
          <div className="grid max-w-2xl gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <Label htmlFor="defence-project-status">Project status</Label>
              <select id="defence-project-status" className="h-10 w-full rounded-md border bg-background px-2 text-sm" value={status} onChange={(event) => {
                setStatus(event.target.value as ProjectStatus);
                setSelectedId("");
              }}>
                <option value="active">Active</option>
                <option value="submitted">Submitted</option>
                <option value="approved">Approved</option>
              </select>
            </div>
            <QueryState phase={query.phase} error={query.error} onRetry={query.retry} skeleton={<p className="self-end text-sm">Loading your projects…</p>} empty={<p className="self-end text-sm">No {status} projects assigned to you.</p>}>
              <div className="min-w-0 space-y-1">
                <Label htmlFor="defence-project">Project</Label>
                <select id="defence-project" className="h-10 w-full rounded-md border bg-background px-2 text-sm" value={selectedId} onChange={(event) => setSelectedId(event.target.value)}>
                  <option value="">Choose a project</option>
                  {query.items.map((project) => <option key={project.id} value={project.id}>{project.title} · {project.studentName}</option>)}
                </select>
                {query.hasMore && <Button type="button" variant="outline" size="sm" loading={query.loadingMore} onClick={query.loadMore}>Load more projects</Button>}
              </div>
            </QueryState>
          </div>
        </section>
        {selected && <ProjectDefenceDate key={selected.id}
          project={selected.id in savedDates ? { ...selected, defenseDate: savedDates[selected.id] } : selected}
          canEdit onSaved={(date) => setSavedDates((dates) => ({ ...dates, [selected.id]: date }))} />}
        <OfficialDefence />
      </div>
    </div>
  );
}
