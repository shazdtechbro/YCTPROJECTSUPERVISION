"use client";

import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { api } from "@/lib/api";
import { isCalendarDate } from "@/lib/dates";
import type { ProjectDoc } from "@/lib/types";

type DefenceProject = Pick<ProjectDoc, "id" | "defenseDate" | "status">;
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
      <CardHeader><CardTitle>Project defence date</CardTitle></CardHeader>
      <CardContent className="space-y-3 text-sm">
        {current
          ? <p className="font-semibold"><time dateTime={current}>{format.format(new Date(`${current}T00:00:00+01:00`))}</time></p>
          : <p>No date set for this project.</p>}
        {canEdit && project.status !== "archived" && (
          <form onSubmit={save} className="space-y-3">
            <p>Set a date for this project. Its students will see it on their dashboards. The official department schedule is managed by the HOD.</p>
            <div className="max-w-sm space-y-1">
              <Label htmlFor={inputId}>Defence date</Label>
              <Input id={inputId} type="date" className="min-w-0 max-w-full" value={date} disabled={saving} onChange={(event) => setDraft(event.target.value)} />
            </div>
            <p className="text-muted-foreground">To clear the date, empty the field and save.</p>
            <Button loading={saving} disabled={saving || date === current}>Save project defence date</Button>
          </form>
        )}
      </CardContent>
    </Card>
  );
}
