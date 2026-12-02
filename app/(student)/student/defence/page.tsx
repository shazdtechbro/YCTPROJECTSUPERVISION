"use client";

import { OfficialDefence } from "@/components/shared/official-defence";
import { PageHeader } from "@/components/shared/page-header";
import { ProjectDefenceDate } from "@/components/shared/project-defence-date";
import { useAsyncData } from "@/hooks/use-async-data";
import { useAuth } from "@/lib/auth/auth-context";
import { getStudentProjectsPage } from "@/lib/firestore";

export default function DefencePage() {
  const { user } = useAuth();
  const uid = user?.uid ?? "";
  const project = useAsyncData(async () => (await getStudentProjectsPage(uid, { pageSize: 1 })).items[0] ?? null, [uid]);
  return (
    <div>
      <PageHeader title="Defence" description="Check your project’s defence date and the official department schedule." />
      <div className="space-y-5">
        {project.data && <ProjectDefenceDate project={project.data} />}
        {project.error && <p role="alert">Could not load your project defence date. <button type="button" className="underline" onClick={project.retry}>Try again</button></p>}
        <OfficialDefence />
      </div>
    </div>
  );
}
