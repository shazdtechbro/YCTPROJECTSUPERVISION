"use client";

import { useState } from "react";
import { CheckCircle2, Circle, Clock3 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useAuth } from "@/lib/auth/auth-context";
import { api } from "@/lib/api";
import { activeStageDeadline, isStageDeadlineInOrder, PROJECT_STAGES, stageDeadlineBounds, stageDeadlineIsUnlocked, stageLabel, stageNeedsSubmission, stageStatus, type ProjectStage } from "@/lib/project-stages";
import { type ProjectDoc, type Role } from "@/lib/types";

export function ProjectWorkflowPanel({
  project,
  role,
  onChanged,
}: {
  project: ProjectDoc;
  role: Role;
  onChanged: () => void;
}) {
  const { user } = useAuth();
  const [partnerMatric, setPartnerMatric] = useState("");
  const [note, setNote] = useState("");
  const [extensionDate, setExtensionDate] = useState("");
  const [extensionStage, setExtensionStage] = useState<ProjectStage | "">("");
  const [extensionReason, setExtensionReason] = useState("");
  const [deadlineDraft, setDeadlineDraft] = useState<{ stage: ProjectStage; date: string | null } | null>(null);
  const openStages = PROJECT_STAGES.filter((stage) => stageNeedsSubmission(project, stage) && stageDeadlineIsUnlocked(project, stage));
  const editingStage = deadlineDraft && openStages.includes(deadlineDraft.stage) ? deadlineDraft.stage : openStages[0];
  const editingDate = deadlineDraft?.stage === editingStage ? deadlineDraft?.date ?? null : null;
  const availableStages = openStages.filter((stage) => activeStageDeadline(project, stage));
  const selectedDeadline = extensionStage ? activeStageDeadline(project, extensionStage) : null;
  const deadlineBounds = editingStage ? stageDeadlineBounds(project, editingStage) : undefined;
  const extensionBounds = extensionStage ? stageDeadlineBounds(project, extensionStage) : undefined;
  const extensionStillNeeded = !project.extensionStage || Boolean(activeStageDeadline(project, project.extensionStage));
  const extensionDateInOrder = !project.extensionStage || Boolean(
    project.extensionRequestedUntil && isStageDeadlineInOrder(project, project.extensionStage, project.extensionRequestedUntil)
  );
  const [revisedTopic, setRevisedTopic] = useState("");
  const [busy, setBusy] = useState(false);

  const stages = project.chapterStatuses ?? [
    "not_started",
    "not_started",
    "not_started",
    "not_started",
    "not_started",
  ];

  async function change(action: () => Promise<unknown>, success: string) {
    setBusy(true);
    try {
      await action();
      toast.success(success);
      setNote("");
      onChanged();
    } catch (error) {
      toast.error("Could not update project", {
        description: (error as Error).message,
      });
    } finally {
      setBusy(false);
    }
  }

  const topicStatus = project.topicStatus ?? "approved";
  return (
    <div className="space-y-5">
      <section className="rounded-lg border bg-card p-4 sm:p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="font-semibold">Project topic approval</h2>
            <p className="mt-1 text-sm text-muted-foreground">
              <span className="font-medium capitalize text-foreground">
                {topicStatus === "pending" ? "Waiting for supervisor approval" : topicStatus === "declined" ? "Needs a revised topic" : "Approved"}
              </span>
            </p>
            {topicStatus === "pending" && (
              <p className="mt-2 text-sm text-muted-foreground">
                {role === "supervisor"
                  ? "Approve the topic to allow chapter uploads."
                  : role === "student"
                    ? "Upload your proposal while you wait. Chapter uploads open after approval."
                    : "The assigned supervisor must approve the topic before the student can upload chapters."}
              </p>
            )}
            {topicStatus === "declined" && role === "student" && (
              <p className="mt-2 text-sm text-muted-foreground">Read the feedback below, then enter and resubmit a revised topic.</p>
            )}
          </div>
          {role === "supervisor" && (
            <div className="flex flex-wrap gap-2">
              <Button
                size="sm"
                disabled={busy}
                onClick={() =>
                  void change(
                    () => api.decideTopic(project.id, "approved", note),
                    "Topic approved",
                  )
                }
              >
                Approve topic
              </Button>
              <Button
                size="sm"
                variant="outline"
                disabled={busy}
                onClick={() =>
                  void change(
                    () => api.decideTopic(project.id, "declined", note),
                    "Topic declined",
                  )
                }
              >
                Decline
              </Button>
              <Button
                size="sm"
                variant="outline"
                disabled={busy}
                onClick={() =>
                  void change(
                    () => api.decideTopic(project.id, "pending", note),
                    "Topic marked pending",
                  )
                }
              >
                Mark pending
              </Button>
            </div>
          )}
        </div>
        {project.topicDecisionNote && (
          <p className="mt-3 rounded-md bg-secondary/60 p-3 text-sm">
            {project.topicDecisionNote}
          </p>
        )}
        {role === "supervisor" && (
          <div className="mt-3">
            <Label htmlFor="topic-note">Comment / feedback (optional)</Label>
            <Textarea
              id="topic-note"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              rows={3}
              placeholder="Add a comment or feedback about the project topic."
            />
          </div>
        )}
        {role === "student" && topicStatus === "declined" && (
          <form
            className="mt-3 space-y-2"
            onSubmit={(e) => {
              e.preventDefault();
              void change(
                () => api.resubmitTopic(project.id, revisedTopic),
                "Revised topic sent to your supervisor",
              );
            }}
          >
            <Label htmlFor="revised-topic">
              Revise and resubmit your topic
            </Label>
            <Input
              id="revised-topic"
              value={revisedTopic}
              onChange={(e) => setRevisedTopic(e.target.value)}
              minLength={8}
              maxLength={300}
              required
            />
            <Button disabled={busy || revisedTopic.trim().length < 8}>
              Resubmit topic
            </Button>
          </form>
        )}
      </section>

      <section className="rounded-lg border bg-card p-4 sm:p-5">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 className="font-semibold">Proposal and chapter progress</h2>
            <p className="mt-1 text-sm text-muted-foreground">
              Each approved chapter contributes 20% to project completion.
            </p>
          </div>
          <span className="rounded-full bg-secondary px-3 py-1 text-sm font-semibold">
            {stages.filter((status) => status === "approved").length}/5 approved
          </span>
        </div>
        <ol className="mt-4 space-y-2">
          {PROJECT_STAGES.map((stage) => {
            const status = stageStatus(project, stage);
            const deadline = activeStageDeadline(project, stage);
            const Icon =
              status === "approved"
                ? CheckCircle2
                : status === "in_review"
                  ? Clock3
                  : Circle;
            return (
              <li
                key={stage}
                className="flex items-center gap-3 rounded-md border px-3 py-3"
              >
                <Icon
                  className={`h-4 w-4 shrink-0 ${status === "approved" ? "text-primary" : "text-muted-foreground"}`}
                />
                <div className="min-w-0 flex-1 text-sm">
                  <p>{stageLabel(stage)}</p>
                  {openStages.includes(stage) && <p className="text-xs text-muted-foreground">{deadline ? `Deadline ${deadline}` : "No deadline set"}</p>}
                </div>
                <span className="text-xs capitalize text-muted-foreground">
                  {status.replaceAll("_", " ")}
                </span>
              </li>
            );
          })}
        </ol>
        <p className="mt-3 text-sm font-medium">
          {project.finalApproved
            ? "Final project approval granted"
            : stages.length === 5 && stages.every((status) => status === "approved")
              ? "All five chapters are approved. The student can now upload the final project for the supervisor’s review."
              : "The supervisor must approve all five chapters before the student can upload the final project."}
        </p>
      </section>

      {role === "supervisor" && editingStage && (
        <form aria-labelledby="stage-deadline-heading" className="min-w-0 space-y-3 rounded-lg border bg-card p-4 sm:p-5" onSubmit={(event) => {
          event.preventDefault();
          const date = editingDate ?? activeStageDeadline(project, editingStage);
          void change(() => api.setStageDeadline(project.id, editingStage, date || null), "Stage deadline saved");
        }}>
          <h2 id="stage-deadline-heading" className="font-semibold">Stage deadline</h2>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="min-w-0 space-y-1">
              <Label htmlFor="deadline-stage">Stage</Label>
              <select id="deadline-stage" className="h-10 w-full rounded-md border bg-background px-2 text-sm" value={editingStage} onChange={(event) => {
                setDeadlineDraft({ stage: event.target.value as ProjectStage, date: null });
              }}>
                {openStages.map((stage) => <option key={stage} value={stage}>{stageLabel(stage)}</option>)}
              </select>
            </div>
            <div className="min-w-0 space-y-1">
              <Label htmlFor="stage-deadline">Deadline</Label>
              <Input id="stage-deadline" type="date" min={deadlineBounds?.min} max={deadlineBounds?.max} value={editingDate ?? activeStageDeadline(project, editingStage) ?? ""} onChange={(event) => setDeadlineDraft({ stage: editingStage, date: event.target.value })} />
            </div>
          </div>
          <Button disabled={busy || editingDate === null || (project.extensionStatus === "pending" && project.extensionStage === editingStage)}>Save deadline</Button>
        </form>
      )}

      {role !== "hod" && !project.finalApproved && (project.extensionStatus || (role === "student" && openStages.length > 0)) && (
        <section className="rounded-lg border bg-card p-4 sm:p-5">
          <div>
            <h2 className="font-semibold">{project.extensionStatus === "pending" && project.extensionStage ? `${stageLabel(project.extensionStage)} deadline extension` : extensionStage ? `${stageLabel(extensionStage)} deadline extension` : "Deadline extension"}</h2>
            {project.extensionStatus && (
              <p className="mt-1 text-sm text-muted-foreground">
                {project.extensionStatus === "pending"
                  ? !extensionStillNeeded
                    ? "This stage no longer needs an extension."
                    : !extensionDateInOrder
                      ? "The requested date conflicts with another stage deadline."
                      : `Request pending for ${project.extensionRequestedUntil ?? "a new deadline"}.`
                  : `Request ${project.extensionStatus}. ${project.extensionDecisionNote ?? ""}`}
              </p>
            )}
            {project.extensionReason && <p className="mt-2 whitespace-pre-wrap break-words text-sm">{project.extensionReason}</p>}
            {role === "student" && openStages.length > 0 && !availableStages.length && (
              <p className="text-sm text-muted-foreground">Ask your supervisor to set a deadline before requesting more time.</p>
            )}
          </div>
          {role === "student" &&
            project.extensionStatus !== "pending" &&
            availableStages.length > 0 && (
              <form
                className="mt-3 space-y-3"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (extensionDate && extensionStage && selectedDeadline)
                    void change(
                      () => api.requestExtension(project.id, extensionDate, extensionStage, extensionReason),
                      "Extension request sent to your supervisor",
                    );
                }}
              >
                <div className="space-y-1.5">
                  <Label htmlFor="extension-stage">Stage to extend</Label>
                  <select id="extension-stage" className="h-10 w-full rounded-md border bg-background px-2 text-sm" value={selectedDeadline ? extensionStage : ""} onChange={(event) => setExtensionStage(event.target.value as ProjectStage | "")} required>
                    <option value="">Choose a stage</option>
                    {availableStages.map((stage) => <option key={stage} value={stage}>{stageLabel(stage)}</option>)}
                  </select>
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="extension-reason">Reason for extension</Label>
                  <Textarea id="extension-reason" value={extensionReason} onChange={(event) => setExtensionReason(event.target.value)} maxLength={2000} disabled={!selectedDeadline} required />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="extension-date">Requested new deadline</Label>
                  {selectedDeadline && <p className="text-sm text-muted-foreground">Current deadline is {selectedDeadline}. Choose a later date.</p>}
                  <Input
                    id="extension-date"
                    type="date"
                    max={extensionBounds?.max}
                    value={extensionDate}
                    disabled={!selectedDeadline}
                    onChange={(e) => setExtensionDate(e.target.value)}
                    required
                  />
                </div>
                <Button type="submit" disabled={busy || !selectedDeadline || !extensionDate || !extensionReason.trim()}>
                  Request extension
                </Button>
              </form>
            )}
          {role === "supervisor" && project.extensionStatus === "pending" && (
            <div className="mt-3 space-y-3">
              <div className="space-y-1.5">
                <Label htmlFor="extension-note">Decision note (optional)</Label>
                <Textarea
                  id="extension-note"
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  rows={2}
                />
              </div>
              <div className="flex flex-wrap gap-2">
                <Button
                  disabled={busy || !extensionStillNeeded || !extensionDateInOrder}
                  onClick={() =>
                    void change(
                      () => api.decideExtension(project.id, "approved", note),
                      "Extension approved",
                    )
                  }
                >
                  Grant extension
                </Button>
                <Button
                  variant="outline"
                  disabled={busy}
                  onClick={() =>
                    void change(
                      () => api.decideExtension(project.id, "declined", note),
                      "Extension declined",
                    )
                  }
                >
                  Decline extension
                </Button>
              </div>
            </div>
          )}
        </section>
      )}

      {role === "student" && user?.uid === project.studentId && !project.finalApproved && project.status !== "archived" && (
        <section className="rounded-lg border bg-card p-4 sm:p-5">
          <h2 className="font-semibold">Project partners</h2>
          <ul className="mt-2 space-y-2">
            {(project.memberIds ?? []).slice(1).map((id, index) => (
              <li key={id} className="flex flex-wrap items-center justify-between gap-2 text-sm">
                <span>{project.memberNames?.[index + 1] ?? "Student"} {project.memberMatricNumbers?.[index + 1]}</span>
                <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => void change(() => api.updatePartners(project.id, undefined, id), "Partner removed")}>Remove</Button>
              </li>
            ))}
          </ul>
          <form className="mt-3 space-y-2" onSubmit={(event) => {
            event.preventDefault();
            void change(async () => {
              await api.updatePartners(project.id, partnerMatric);
              setPartnerMatric("");
            }, "Partner added");
          }}>
            <Label htmlFor="partner-matric">Partner matriculation number</Label>
            <Input id="partner-matric" placeholder="F/HD/24/3211001" value={partnerMatric} onChange={(event) => setPartnerMatric(event.target.value)} required />
            <Button disabled={busy || !partnerMatric.trim() || (project.memberIds?.length ?? 1) >= 5}>Add partner</Button>
          </form>
        </section>
      )}
    </div>
  );
}
