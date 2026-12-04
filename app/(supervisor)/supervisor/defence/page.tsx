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
import { getDefenceEligibleProjectsPage } from "@/lib/firestore";

export default function DefencePage() {
  const { user } = useAuth();
  const uid = user?.uid ?? "";
  const [selectedId, setSelectedId] = useState("");
  const [savedDates, setSavedDates] = useState<Record<string, string | null>>({});
  const query = usePaginatedQuery(
    (params) => uid ? getDefenceEligibleProjectsPage(uid, params) : Promise.resolve({ items: [], hasMore: false, cursor: null }),
    [uid],
  );
  const selected = query.items.find((project) => project.id === selectedId);
  return (
    <div>
      <PageHeader title="Defence" />
      <div className="space-y-5">
        <section aria-labelledby="defence-scheduling" className="min-w-0 space-y-3 rounded-lg border bg-card p-4 sm:p-5">
            <h2 id="defence-scheduling" className="font-semibold">Set a project defence date</h2>
            <QueryState phase={query.phase} error={query.error} onRetry={query.retry} skeleton={<p className="text-sm">Loading eligible projects…</p>} empty={<p className="text-sm">Projects appear here once all five chapters and the final project are approved and the project is On track.</p>}>
              <div className="min-w-0 max-w-2xl space-y-1">
                <Label htmlFor="defence-project">Eligible projects</Label>
                <select id="defence-project" className="block h-10 w-full min-w-0 rounded-md border bg-background px-2 text-sm" value={selectedId} onChange={(event) => setSelectedId(event.target.value)}>
                  <option value="">Choose a project</option>
                  {query.items.map((project) => <option key={project.id} value={project.id}>{project.title} · {project.studentName}</option>)}
                </select>
                {query.hasMore && <Button type="button" variant="outline" size="sm" loading={query.loadingMore} onClick={query.loadMore}>Load more projects</Button>}
              </div>
            </QueryState>
        </section>
        {selected && <ProjectDefenceDate key={selected.id}
          project={selected.id in savedDates ? { ...selected, defenseDate: savedDates[selected.id] } : selected}
          canEdit onSaved={(date) => setSavedDates((dates) => ({ ...dates, [selected.id]: date }))} />}
        <OfficialDefence />
      </div>
    </div>
  );
}
