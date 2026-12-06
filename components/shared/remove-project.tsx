"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";

export function RemoveProjectAction({ projectId }: { projectId: string }) {
  const router = useRouter();
  const [approved, setApproved] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const url = `/api/projects/${encodeURIComponent(projectId)}/removal`;
  useEffect(() => {
    const controller = new AbortController();
    setApproved(false);
    fetch(url, { cache: "no-store", signal: controller.signal })
      .then(response => setApproved(response.ok)).catch(() => undefined);
    return () => controller.abort();
  }, [url]);
  async function remove() {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const response = await fetch(url, { method: "DELETE" });
      if (!response.ok) {
        const body = await response.json().catch(() => null);
        throw new Error(body?.error || "Could not remove this project.");
      }
      toast.success("Project removed from the active workspace.");
      setConfirm(false);
      router.replace("/hod/projects");
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Could not remove this project.");
    } finally { setBusy(false); }
  }
  if (!approved) return null;
  return <section className="rounded-lg border bg-card p-4">
    <Button variant="outline" onClick={() => { setError(""); setConfirm(true); }}>Remove Project</Button>
    <Dialog open={confirm} onOpenChange={open => { if (!busy) setConfirm(open); }}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Remove Project</DialogTitle>
          <DialogDescription>
            This removes the project from every member’s workspace and unlinks it from their profiles. Academic records and submitted files are retained.
          </DialogDescription>
        </DialogHeader>
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        <DialogFooter>
          <Button variant="outline" onClick={() => setConfirm(false)} disabled={busy}>Cancel</Button>
          <Button variant="destructive" onClick={remove} loading={busy}>Remove Project</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  </section>;
}
