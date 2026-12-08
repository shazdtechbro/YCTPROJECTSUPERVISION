"use client";

import { useState } from "react";
import { toast } from "sonner";

import { PageHeader } from "@/components/shared/page-header";
import { QueryState } from "@/components/shared/query-state";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useAsyncData } from "@/hooks/use-async-data";
import { normalizePersonName } from "@/lib/display-case";

type Member = { id: string; role: "student" | "supervisor"; name: string; matricNumber: string; removalRequested: boolean };

export default function DepartmentMembers() {
  const [selected, choose] = useState<Member | null>(null);
  const [role, setRole] = useState<Member["role"]>("supervisor");
  const [search, setSearch] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const roster = useAsyncData<Member[]>(async () => {
    const response = await fetch("/api/department/members", { cache: "no-store" });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "Could not load the department roster.");
    return data.members;
  });
  const searchText = search.trim().toLowerCase();
  const removalCount = (roster.data ?? []).filter(member => member.removalRequested).length;
  const members = (roster.data ?? []).filter(p => p.role === role &&
    `${p.name} ${p.matricNumber}`.toLowerCase().includes(searchText))
    .sort((a, b) => Number(b.removalRequested) - Number(a.removalRequested));

  async function remove() {
    if (!selected || busy) return;
    setBusy(true);
    setError("");
    try {
      const result = await fetch(`/api/department/members/${encodeURIComponent(selected.id)}`, { method: "DELETE" });
      const data = await result.json();
      if (!result.ok) throw new Error(data.error || "Could not remove this profile.");
      toast.success("Profile removed from the department roster.");
      if (data.signInDisabled === false) toast.warning("App access is blocked, but the sign-in provider could not be updated.");
      choose(null);
      roster.retry();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Could not remove this profile.");
    } finally {
      setBusy(false);
    }
  }

  return <div className="space-y-5">
    <PageHeader
      title="Manage Department Profiles"
      description="Remove accounts that no longer belong to your department. Project work and history are kept."
      crumbs={[{ label: "Supervisors", href: "/hod/supervisors" }, { label: "Manage Profiles" }]}
    />
    <QueryState phase={roster.phase} error={roster.error} onRetry={roster.retry}
      skeleton={<p role="status">Loading profiles…</p>} empty={<p>No profiles yet.</p>}>
      {removalCount > 0 && role !== "student" && <Button type="button" variant="outline" className="mb-4" onClick={() => { setRole("student"); setSearch(""); }}>
        Review student account deletion requests ({removalCount})
      </Button>}
      <div className="mb-4 flex flex-wrap gap-3">
        <div className="min-w-36 space-y-1">
          <Label htmlFor="member-role">Account type</Label>
          <select id="member-role" value={role} onChange={event => setRole(event.target.value as Member["role"])}
            className="block h-10 w-full rounded-xl border border-line bg-card px-3 text-sm">
            <option value="supervisor">Supervisors</option>
            <option value="student">Students</option>
          </select>
        </div>
        <div className="min-w-40 flex-1 space-y-1">
          <Label htmlFor="member-search">Search by name or matric number</Label>
          <Input id="member-search" value={search} onChange={e => setSearch(e.target.value)} />
        </div>
      </div>
      {members.length === 0 ? <p className="text-sm text-muted-foreground">No matching profiles.</p> :
        <ul className="divide-y rounded-xl border border-line bg-card">
          {members.map(member => <li key={member.id} className="flex flex-wrap items-center justify-between gap-2 p-3">
            <div className="min-w-0">
              <div className="break-words font-semibold">{normalizePersonName(member.name)}</div>
              {member.removalRequested && <div className="text-sm">Account deletion requested by student</div>}
              {member.matricNumber && <div className="text-sm text-muted-foreground">{member.matricNumber}</div>}
            </div>
            <Button type="button" variant="outline" size="sm" onClick={() => { setError(""); choose(member); }}>Remove Profile</Button>
          </li>)}
        </ul>}
    </QueryState>
    <Dialog open={selected !== null} onOpenChange={open => { if (!open && !busy) choose(null); }}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Remove Profile</DialogTitle>
          <DialogDescription>
            {normalizePersonName(selected?.name ?? "")} will lose access and be removed from the active department roster. Submitted files and academic history are retained.
            {selected?.role === "supervisor" && " Reassign their current projects first."}
            {selected?.role === "student" && " Any project they own alone will leave the active workspace. Shared projects must be reviewed first."}
          </DialogDescription>
        </DialogHeader>
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        <DialogFooter>
          <Button type="button" variant="outline" disabled={busy} onClick={() => choose(null)}>Cancel</Button>
          <Button type="button" variant="destructive" loading={busy} onClick={remove}>Remove Profile</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  </div>;
}
