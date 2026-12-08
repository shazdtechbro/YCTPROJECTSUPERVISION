"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { normalizePersonName } from "@/lib/display-case";
import { DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuItem } from "@/components/ui/dropdown-menu";
import { Label } from "@/components/ui/label";
import { useAsyncData } from "@/hooks/use-async-data";
import type { ProjectDoc } from "@/lib/types";

export function Reassignment({ project, role, onChanged }: {
  project: ProjectDoc; role: "supervisor" | "hod"; onChanged: () => void;
}) {
  const [confirm, setConfirm] = useState<"reassign" | "remove" | null>(null);
  const [selected, setSelected] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [requested, setRequested] = useState(false);
  const [unassigned, setUnassigned] = useState(false);
  const reassignmentPending = Boolean(project.reassignmentRequestedBy) || requested;
  const shared = project.memberIds?.some(id => id !== project.studentId);
  const url = `/api/projects/${project.id}/reassignment`;
  const staff = useAsyncData<{ id: string; name: string }[]>(async () => {
    if (role !== "hod" || project.status === "archived") return null;
    const response = await fetch(url);
    if (response.status === 404) return null;
    if (!response.ok) throw new Error("Could not load receiving supervisors.");
    return (await response.json()).supervisors;
  }, [url, role, project.reassignmentRequestedBy, project.status, project.supervisorId]);
  async function save(event: React.FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const response = await fetch(url, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify(confirm === "remove"
          ? { intent: "unassign", expectedStudentId: project.studentId }
          : { supervisorId: selected, expectedSupervisorId: project.supervisorId }),
      });
      if (!response.ok) throw new Error((await response.json()).error);
      if (confirm === "remove") setUnassigned(true);
      else setRequested(true);
      setConfirm(null);
      setSelected("");
      onChanged();
    } catch (failure) { setError(failure instanceof Error ? failure.message : confirm === "remove" ? "Could not remove the student from your list." : "Could not save the reassignment."); }
    finally { setBusy(false); }
  }
  if (role === "hod" && !project.reassignmentRequestedBy && staff.phase !== "ready") return null;
  if (role === "supervisor" && (project.status === "archived" || unassigned)) return null;
  return <section id="reassignment" className="scroll-mt-24 space-y-3 rounded-lg border bg-card p-4">
    {role === "hod" && <h2 className="font-semibold">{project.supervisorId ? "Reassign Project" : "Assign Supervisor"}</h2>}
    {role === "supervisor" && <>
      {reassignmentPending && <p role="status" className="text-sm">Reassignment pending HOD approval.</p>}
      {shared && <p className="text-sm text-muted-foreground">For a shared project, request reassignment so the HOD can transfer the whole team.</p>}
    </>}
    {role === "supervisor" && !confirm ? (<DropdownMenu>
      <DropdownMenuTrigger asChild><Button type="button" variant="outline">Roster Actions</Button></DropdownMenuTrigger>
      <DropdownMenuContent align="start">
        <DropdownMenuItem disabled={reassignmentPending} onSelect={() => { setError(""); setConfirm("reassign"); }}>Request reassignment</DropdownMenuItem>
        <DropdownMenuItem disabled={Boolean(shared) || !project.studentId} onSelect={() => { setError(""); setConfirm("remove"); }}>Remove from list</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>) :
      <form className="space-y-3" onSubmit={save}>
        {role === "supervisor" ? <p className="text-sm">{confirm === "remove"
          ? "This removes the student from your roster. Their account, chapters and project history stay saved. The HOD can assign another supervisor."
          : "The HOD will choose a new supervisor. The student stays on your roster until the transfer and keeps their account and submissions."}</p> :
          <div className="space-y-1">
            <Label htmlFor={`receiving-${project.id}`}>Receiving supervisor</Label>
            <select className="block w-full min-w-0 rounded-md border bg-background p-2" id={`receiving-${project.id}`} required value={selected} onChange={event => setSelected(event.target.value)}>
              <option value="">Choose a supervisor</option>
              {staff.data?.map(option => <option key={option.id} value={option.id}>{normalizePersonName(option.name)}</option>)}
            </select>
            {staff.phase === "loading" && <p role="status" className="text-sm">Loading supervisors…</p>}
            {staff.phase === "ready" && staff.data?.length === 0 && <p className="text-sm">No other active supervisors are registered in this department.</p>}
            {staff.error && <button type="button" className="text-sm underline" onClick={staff.retry}>Retry loading supervisors</button>}
          </div>}
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        <div className="flex flex-wrap gap-2">
          <Button loading={busy} disabled={busy || (role === "hod" && (!selected || staff.phase !== "ready"))}>{role === "hod" ? "Confirm reassignment" : confirm === "remove" ? "Remove from list" : "Request reassignment"}</Button>
          {role === "supervisor" && <Button type="button" variant="outline" disabled={busy} onClick={() => setConfirm(null)}>Cancel</Button>}
        </div>
      </form>}
  </section>;
}
