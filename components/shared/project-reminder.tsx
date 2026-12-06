"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useAsyncData } from "@/hooks/use-async-data";

export function ProjectReminder({ projectId, supervisorId, supervisorName }: {
  projectId: string; supervisorId: string; supervisorName: string;
}) {
  const url = `/api/projects/${projectId}/reminders`;
  const previous = useAsyncData<number>(async () => {
    const response = await fetch(url, { cache: "no-store" });
    if (!response.ok) throw new Error("Could not check the last reminder.");
    return (await response.json()).sentAt;
  }, [url]);
  const [sentAt, setSentAt] = useState<number | null>(null);
  const [note, setNote] = useState("");
  const [id, setId] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function send(event: React.FormEvent) {
    event.preventDefault();
    if (busy || !supervisorId) return;
    const requestId = id || crypto.randomUUID();
    setId(requestId);
    setBusy(true);
    setError("");
    try {
      const response = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ requestId, note, supervisorId }) });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error);
      setSentAt(result.sentAt);
      setId("");
      setNote("");
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Could not send the reminder.");
    } finally { setBusy(false); }
  }
  const last = sentAt ?? previous.data;
  return <section id="project-reminder" className="scroll-mt-24 space-y-3 rounded-lg border bg-card p-4 sm:p-5">
    <h2 className="font-semibold">Private Supervisor Reminder</h2>
    {supervisorId ? <form className="space-y-2" onSubmit={send}>
      <p className="text-sm">To {supervisorName || "the assigned supervisor"}</p>
      <Label htmlFor="reminder-note">Note (optional)</Label>
      <Textarea id="reminder-note" maxLength={300} value={note} onChange={event => setNote(event.target.value)} />
      <Button disabled={busy} loading={busy}>Send reminder</Button>
    </form> : <p className="text-sm">No supervisor assigned.</p>}
    {last && <p role="status" className="text-sm">Last sent {new Intl.DateTimeFormat("en-NG", { dateStyle: "medium", timeStyle: "short", timeZone: "Africa/Lagos" }).format(last)} WAT</p>}
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
  </section>;
}
