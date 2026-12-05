"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth/auth-context";
import { useAsyncData } from "@/hooks/use-async-data";
import { LATE_REGISTRATION_MESSAGES, type LateRegistrationStatus } from "@/lib/late-registration";
import type { ProjectDoc, Role } from "@/lib/types";

export function LateRegistrationFlag({ status }: { status?: LateRegistrationStatus }) {
  return status ? <span className="chip bg-sun-100 text-behind">Late Registration</span> : null;
}

export function LateRegistrationPanel({ project, role, onChanged }: {
  project: ProjectDoc; role: Role; onChanged?: () => void;
}) {
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const { user } = useAuth();
  const status = project.lateRegistrationStatus;
  const affected = !project.lateRegistrationStudentIds || project.lateRegistrationStudentIds.includes(user?.uid ?? "");
  const decision = useAsyncData<string>(async () => {
    if (status !== "declined" || (role === "student" && !affected)) return null;
    const response = await fetch(`/api/projects/${project.id}/late-registration`, { cache: "no-store" });
    if (!response.ok) throw new Error("Could not load the decision note.");
    return (await response.json()).reason;
  }, [project.id, status, role, affected]);
  if (!status) return null;
  async function decide(decision: "approved" | "declined") {
    setBusy(true);
    setError("");
    try { await api.updateProject(project.id, { lateRegistrationDecision: decision, reason }); onChanged?.(); }
    catch (failure) { setError(failure instanceof Error ? failure.message : "Could not save the decision."); }
    finally { setBusy(false); }
  }
  return (
    <section id="late-registration" className="scroll-mt-24 space-y-3 rounded-lg border bg-card p-4 sm:p-5">
      <h2 className="font-semibold">Late Registration</h2>
      <p className="text-sm font-medium">{status === "pending" ? "Pending Supervisor Approval" : status === "declined" ? "Registration Declined" : "Registration Approved"}</p>
      {role === "student" && affected &&
        <p className="text-sm">{status === "pending" ? "Not yet eligible for defence. Your supervisor must approve your late registration before you can upload chapters." : LATE_REGISTRATION_MESSAGES[status]}</p>}
      {decision.data && <p className="break-words text-sm">{decision.data}</p>}
      {decision.error && <button type="button" className="text-sm underline" onClick={decision.retry}>Retry loading the decision note</button>}
      {role === "supervisor" && status === "pending" && (
        <div className="space-y-2">
          <Label htmlFor="late-registration-reason">Reason for declining (optional)</Label>
          <Textarea id="late-registration-reason" maxLength={1000} value={reason} onChange={event => setReason(event.target.value)} />
          <div className="flex flex-wrap gap-2">
            <Button disabled={busy} onClick={() => void decide("approved")}>Approve registration</Button>
            <Button disabled={busy} variant="outline" onClick={() => void decide("declined")}>Decline registration</Button>
          </div>
        </div>
      )}
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    </section>
  );
}
