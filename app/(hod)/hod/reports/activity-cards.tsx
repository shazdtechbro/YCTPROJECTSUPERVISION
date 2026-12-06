"use client";

import Link from "next/link";
import { useRef, useState } from "react";
import { FileText, MessageSquare, Ticket } from "lucide-react";
import { StatCard } from "@/components/app/stats";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { useAsyncData } from "@/hooks/use-async-data";
import { REPORT_ACTIVITY_KINDS, REPORT_WINDOW_DAYS, type ReportActivity, type ReportActivityKind } from "@/lib/report-activity";

const OPTIONS = {
  submissions: { label: "Submissions", icon: FileText, action: "View submissions" },
  comments: { label: "Comments", icon: MessageSquare, action: "View comments" },
  tasks: { label: "Tasks", icon: Ticket, action: "View tasks" },
};

const dateFormat = new Intl.DateTimeFormat("en-NG", { dateStyle: "medium", timeStyle: "short", timeZone: "Africa/Lagos" });

export function ActivityCards({ department }: { department: string }) {
  const result = useAsyncData<ReportActivity>(async () => {
    if (!department) return null;
    const response = await fetch("/api/reports/activity", { cache: "no-store" });
    if (!response.ok) throw new Error("Could not load the activity records.");
    return response.json();
  }, [department]);
  const [selected, setSelected] = useState<ReportActivityKind | null>(null);
  const detailsRef = useRef<HTMLElement>(null);
  const items = selected ? result.data?.[selected] ?? [] : [];

  function open(kind: ReportActivityKind) {
    if (kind === selected) {
      setSelected(null);
      return;
    }
    setSelected(kind);
    requestAnimationFrame(() => {
      detailsRef.current?.focus({ preventScroll: true });
      detailsRef.current?.scrollIntoView({ block: "nearest" });
    });
  }

  return (
    <>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3 md:gap-4" aria-busy={result.phase === "loading"}>
        {REPORT_ACTIVITY_KINDS.map(kind => {
          const option = OPTIONS[kind];
          const count = result.phase === "ready" ? result.data?.[kind].length ?? 0 : "—";
          return (
            <button
              key={kind}
              type="button"
              onClick={() => open(kind)}
              className="w-full min-w-0 rounded-[20px] text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
              aria-label={`${option.action}: ${typeof count === "number" ? count : "unavailable"} in the last ${REPORT_WINDOW_DAYS} days`}
              aria-expanded={selected === kind}
              aria-controls="report-activity-details"
            >
              <StatCard dark={kind === "submissions"} label={`${option.label} · ${REPORT_WINDOW_DAYS} days`} value={count} icon={option.icon} sub={option.action} />
            </button>
          );
        })}
      </div>
      {result.phase === "error" && (
        <div className="flex flex-wrap items-center gap-2 text-sm" role="alert">
          <span>{result.error?.message}</span>
          <Button type="button" variant="outline" size="sm" onClick={result.retry}>Retry</Button>
        </div>
      )}
      <section
        id="report-activity-details"
        ref={detailsRef}
        tabIndex={-1}
        hidden={!selected}
        aria-labelledby="report-activity-title"
        className="scroll-mt-24 focus:outline-none"
      >
        {selected && (
          <Card>
            <CardHeader>
              <CardTitle id="report-activity-title">{OPTIONS[selected].label}</CardTitle>
              {result.phase === "ready" && <p className="text-sm text-muted-foreground">{items.length} in the last {REPORT_WINDOW_DAYS} days</p>}
            </CardHeader>
            <CardContent>
              {result.phase === "loading" && <p role="status" className="text-sm">Loading activity…</p>}
              {result.phase === "ready" && items.length === 0 && <p className="text-sm text-muted-foreground">No matching activity in this period.</p>}
              {result.phase === "ready" && items.length > 0 && (
                <>
                  <ul className="divide-y divide-line">
                    {items.map(item => (
                      <li key={item.id} className="min-w-0 py-3">
                        <Link href={item.href} className="break-words font-semibold text-primary underline">{item.title}</Link>
                        <p className="mt-1 break-words text-sm text-muted-foreground">{item.projectTitle}</p>
                        <p className="mt-1 flex flex-wrap items-baseline gap-x-2 text-xs text-muted-foreground">
                          {item.actorName && <span>{item.actorName}</span>}
                          <time dateTime={new Date(item.createdAt).toISOString()}>{dateFormat.format(item.createdAt)} WAT</time>
                        </p>
                        {item.detail && <p className="mt-1 break-words text-sm">{item.detail}</p>}
                      </li>
                    ))}
                  </ul>

                </>
              )}
            </CardContent>
          </Card>
        )}
      </section>
    </>
  );
}
