"use client";

import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import type { ProjectDoc } from "@/lib/types";

export function ArchiveProjectAction({ project, onChanged }: {
  project: Pick<ProjectDoc, "id" | "status">; onChanged: () => void;
}) {
  const archived = project.status === "archived";
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const label = archived ? "Restore project" : "Archive project";

  async function save() {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const response = await fetch(`/api/projects/${project.id}`, {
        method: "PATCH", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: archived ? "active" : "archived" }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Could not update the project.");
      toast.success(archived ? "Project restored." : "Project archived.");
      setOpen(false);
      onChanged();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Could not update the project.");
    } finally {
      setBusy(false);
    }
  }

  return <>
    <Button type="button" variant="outline" onClick={() => { setError(""); setOpen(true); }}>{label}</Button>
    <Dialog open={open} onOpenChange={value => { if (!busy) setOpen(value); }}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{label}</DialogTitle>
          <DialogDescription>{archived
            ? "Move this project back to its previous status in your workspace."
            : "Move this project out of your active work queues. The student account, files, and project history stay intact. You can restore it from Projects → Archived."}</DialogDescription>
        </DialogHeader>
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        <DialogFooter>
          <Button type="button" variant="outline" disabled={busy} onClick={() => setOpen(false)}>Cancel</Button>
          <Button type="button" loading={busy} onClick={save}>{label}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  </>;
}
