"use client";

import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { api } from "@/lib/api";
import { isCalendarDate } from "@/lib/dates";
import { isDefenceEligible } from "@/lib/project-stages";
import type { ProjectDoc } from "@/lib/types";

type DefenceProject = Pick<ProjectDoc, "id" | "defenseDate" | "status" | "finalApproved" | "chapterStatuses" | "milestoneStatus" | "lateRegistrationStatus">;
const format = new Intl.DateTimeFormat("en-NG", { dateStyle: "long", timeZone: "Africa/Lagos" });

export function ProjectDefenceDate({ project, canEdit = false, onSaved }: {
  project: DefenceProject;
  canEdit?: boolean;
  onSaved?: (date: string | null) => void;
}) {
  const [savedDate, setSavedDate] = useState<string | null>(null);
  const current = savedDate ?? (isCalendarDate(project.defenseDate) ? project.defenseDate : "");
  const [draft, setDraft] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const date = draft ?? current;
  const inputId = `project-defence-date-${project.id}`;
  const eligible = isDefenceEligible(project);

  async function save(event: React.FormEvent) {
    event.preventDefault();
    if (saving || date === current) return;
    setSaving(true);
    try {
      await api.updateProject(project.id, { defenseDate: date || null });
      setSavedDate(date);
      setDraft(null);
      toast.success(date ? "Project defence date saved" : "Project defence date cleared");
      onSaved?.(date || null);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not save the project defence date.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Card>
      <CardHeader><CardTitle>Defence Eligibility</CardTitle></CardHeader>
      <CardContent className="min-w-0 space-y-3 text-sm">
        <p className={eligible ? "font-semibold text-primary" : "font-semibold"}>{eligible ? "Eligible for defence" : "Not yet eligible for defence"}</p>
        {!eligible && project.status !== "archived" && <p className="text-muted-foreground">Defence requires five approved chapters and final project approval. If you registered late, your assigned supervisor must also approve your registration.</p>}
        {eligible && current && <p><time dateTime={current}>{format.format(new Date(`${current}T00:00:00+01:00`))}</time></p>}
        {eligible && !current && !canEdit && <p>No project defence date set.</p>}
        {canEdit && eligible && (
          <form onSubmit={save} className="space-y-3">
            <div className="min-w-0 max-w-sm space-y-1">
              <Label htmlFor={inputId}>Defence date</Label>
              <Input id={inputId} type="date" className="min-w-0 max-w-full" value={date} disabled={saving} onChange={(event) => setDraft(event.target.value)} />
            </div>
            <Button loading={saving} disabled={saving || date === current}>{!date && current ? "Clear defence date" : "Save defence date"}</Button>
          </form>
        )}
      </CardContent>
    </Card>
  );
}
