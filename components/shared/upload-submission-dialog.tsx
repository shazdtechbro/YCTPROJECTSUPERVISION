"use client";

import { useState } from "react";
import { Upload } from "lucide-react";
import { toast } from "sonner";

import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { FileUpload } from "./file-upload";
import { api } from "@/lib/api";
import { uploadSubmissionFile } from "@/lib/storage/submissions";
import type { SubmissionKind } from "@/lib/types";

const KINDS: { value: SubmissionKind; label: string }[] = [
  { value: "proposal", label: "Proposal" },
  { value: "chapter", label: "Chapter draft" },
  { value: "revision", label: "Revision" },
  { value: "final", label: "Final project" },
  { value: "other", label: "Other" },
];

export function UploadSubmissionDialog({
  projectId,
  onCreated,
  projectTopic,
  initialKind = "chapter",
  initialChapter = 1,
  triggerLabel = "Upload a document",
  chapterWorkAllowed = true,
  finalUploadAllowed = false,
}: {
  projectId: string;
  projectTopic: string;
  initialKind?: SubmissionKind;
  initialChapter?: number;
  triggerLabel?: string;
  chapterWorkAllowed?: boolean;
  finalUploadAllowed?: boolean;
  onCreated?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [kind, setKind] = useState<SubmissionKind>(initialKind);
  const [chapterNumber, setChapterNumber] = useState(String(initialChapter));
  const [file, setFile] = useState<File | null>(null);
  const [progress, setProgress] = useState(0);
  const [busy, setBusy] = useState(false);

  function categoryBlocked(category: SubmissionKind) {
    return (!chapterWorkAllowed && category !== "proposal") ||
      (category === "final" && !finalUploadAllowed);
  }

  const canSubmit = !!file && !busy && !categoryBlocked(kind);

  function reset() {
    setKind(initialKind);
    setChapterNumber(String(initialChapter));
    setFile(null);
    setProgress(0);
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!canSubmit || !file) return;
    setBusy(true);
    setProgress(0);
    try {
      // 1. reserve an id so the storage path matches the doc
      const submissionId = crypto.randomUUID();
      // 2. upload straight to Supabase with progress
      const uploaded = await uploadSubmissionFile({
        projectId,
        submissionId,
        file,
        kind,
        onProgress: setProgress,
      });
      // 3. record the submission (batches stats + milestone server-side)
      await api.createSubmission(projectId, {
        title: projectTopic,
        kind,
        storagePath: uploaded.storagePath,
        fileName: uploaded.fileName,
        fileSize: uploaded.fileSize,
        ...(kind === "chapter" || kind === "revision" ? { chapterNumber: Number(chapterNumber) } : {}),
      });
      toast.success("File sent to your supervisor for review");
      reset();
      setOpen(false);
      onCreated?.();
    } catch (err) {
      toast.error("Upload failed", { description: (err as Error).message });
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(v) => {
        if (!busy) setOpen(v);
      }}
    >
      <DialogTrigger asChild>
        <Button size="sm">
          <Upload className="h-4 w-4" />
          {triggerLabel}
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Upload submission</DialogTitle>
        </DialogHeader>
        <form className="space-y-4" onSubmit={submit}>
          <div className="rounded-md bg-secondary p-3 text-sm"><p className="font-medium">Project topic</p><p className="mt-1 break-words">{projectTopic}</p></div>
          <div className="space-y-1.5">
            <Label htmlFor="document-category">Document category</Label>
            <Select
              value={kind}
              onValueChange={(v) => setKind(v as SubmissionKind)}
            >
              <SelectTrigger id="document-category">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {KINDS.map((k) => (
                  <SelectItem key={k.value} value={k.value} disabled={categoryBlocked(k.value)}>
                    {k.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <p className="text-sm text-muted-foreground">
              {!chapterWorkAllowed
                ? "Only proposals can be uploaded until your supervisor approves your topic."
                : !finalUploadAllowed ? "Final project opens after your supervisor approves all five chapters." : "Choose the type of file you want your supervisor to review."}
            </p>
          </div>
          {(kind === "chapter" || kind === "revision") && <div className="space-y-1.5">
            <Label htmlFor="s-chapter">Chapter stage</Label>
            <Select value={chapterNumber} onValueChange={setChapterNumber}>
              <SelectTrigger id="s-chapter"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="1">Chapter One: Introduction</SelectItem>
                <SelectItem value="2">Chapter Two: Literature Review</SelectItem>
                <SelectItem value="3">Chapter Three: Methodology</SelectItem>
                <SelectItem value="4">Chapter Four: System Design and Implementation</SelectItem>
                <SelectItem value="5">Chapter Five: Summary and Conclusion</SelectItem>
              </SelectContent>
            </Select>
          </div>}
          <div className="space-y-1.5">
            <Label>File</Label>
            <FileUpload
              file={file}
              progress={progress}
              busy={busy}
              onSelect={setFile}
              onClear={() => setFile(null)}
            />
          </div>
          <div className="flex justify-end gap-2 pt-1">
            <Button
              type="button"
              variant="ghost"
              disabled={busy}
              onClick={() => setOpen(false)}
            >
              Cancel
            </Button>
            <Button type="submit" loading={busy} disabled={!canSubmit}>
              {busy ? `Uploading ${progress}%` : "Upload submission"}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
