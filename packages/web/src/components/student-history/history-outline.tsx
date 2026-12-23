"use client";
import * as React from "react";
import { BookOpen, CheckCircle2, ChevronRight } from "lucide-react";
import type { HistorySummary } from "@cove/shared";

/**
 * Every module and lecture of the student's courses, closed until chosen.
 *
 * One lecture is open at a time, so the page stays short however long the
 * course is and only that lecture's work is read.
 */
export function HistoryOutline({
  data,
  course,
  moduleId,
  lectureId,
  onToggle,
  returning,
  scroller,
  children,
}: {
  data: HistorySummary;
  course: string;
  moduleId: string;
  lectureId: string;
  onToggle: (open: { module: string; lecture: string }) => void;
  /** Back from this student's work: show the open lecture, not the page top. */
  returning: boolean;
  scroller: React.RefObject<HTMLElement | null>;
  /** The open lecture's work. */
  children: React.ReactNode;
}) {
  // Opening one row closes another, possibly a long one above it. The row the
  // teacher pressed stays under their pointer.
  const pressed = React.useRef<{ row: HTMLElement; top: number } | null>(null);
  React.useLayoutEffect(() => {
    if (!pressed.current || !scroller.current) return;
    const { row, top } = pressed.current;
    pressed.current = null;
    scroller.current.scrollBy(0, row.getBoundingClientRect().top - top);
  }, [moduleId, lectureId, scroller]);
  const outline = React.useRef<HTMLDivElement>(null);
  React.useEffect(() => {
    const row = outline.current?.querySelector('h5 [aria-expanded="true"]');
    const view = scroller.current;
    if (!returning || !row || !view) return;
    // Below the top edge, so the module it belongs to is on screen too.
    view.scrollBy(0, row.getBoundingClientRect().top - view.getBoundingClientRect().top - 120);
  }, [returning, scroller]);
  const toggle = (row: HTMLElement, open: { module: string; lecture: string }) => {
    pressed.current = { row, top: row.getBoundingClientRect().top };
    onToggle(open);
  };
  const courses = data.courses.filter((item) => !course || item.id === course);

  return (
    <div ref={outline} className="space-y-6" data-testid="history-outline">
      {courses.map((item) => {
        const modules = data.modules.filter((row) => row.courseId === item.id);
        if (!modules.length) return null;
        return (
          <section key={item.id} aria-label={item.title} className="space-y-2">
            {courses.length > 1 ? (
              <p className="text-sm font-bold text-sub">{item.title}</p>
            ) : null}
            {modules.map((row) => {
              const lectures = data.lectures.filter((lecture) => lecture.moduleId === row.id);
              const open = row.id === moduleId;
              return (
                <div key={row.id} className="overflow-hidden rounded-xl border border-border bg-card">
                  <h4>
                    <OutlineRow
                      completed={lectures.reduce((sum, lecture) => sum + lecture.completed, 0)}
                      eligible={lectures.reduce((sum, lecture) => sum + lecture.eligible, 0)}
                      onClick={(target) => toggle(target, { module: open ? "" : row.id, lecture: "" })}
                      open={open}
                      title={row.title}
                    />
                  </h4>
                  {open ? (
                    <ul className="divide-y divide-border border-t border-border">
                      {lectures.map((lecture) => {
                        const shown = lecture.id === lectureId;
                        return (
                          <li key={lecture.id}>
                            <h5>
                              <OutlineRow
                                completed={lecture.completed}
                                eligible={lecture.eligible}
                                nested
                                onClick={(target) => toggle(target, { module: row.id, lecture: shown ? "" : lecture.id })}
                                open={shown}
                                title={lecture.title}
                              />
                            </h5>
                            {shown ? <div className="border-t border-border">{children}</div> : null}
                          </li>
                        );
                      })}
                    </ul>
                  ) : null}
                </div>
              );
            })}
          </section>
        );
      })}
    </div>
  );
}

function OutlineRow({
  completed,
  eligible,
  nested = false,
  onClick,
  open,
  title,
}: {
  completed: number;
  eligible: number;
  nested?: boolean;
  onClick: (row: HTMLElement) => void;
  open: boolean;
  title: string;
}) {
  const done = eligible > 0 && completed >= eligible;
  const Icon = done ? CheckCircle2 : BookOpen;
  return (
    <button
      type="button"
      aria-expanded={open}
      onClick={(event) => onClick(event.currentTarget)}
      className={`flex w-full items-center gap-3 px-4 py-3 text-left text-sm outline-none transition-colors hover:bg-canvas focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand/40 ${nested ? "pl-8 font-semibold" : "font-bold"} ${nested && open ? "bg-brand-soft/40" : ""}`}
    >
      <ChevronRight
        aria-hidden
        className={`size-4 shrink-0 text-sub transition-transform motion-reduce:transition-none ${open ? "rotate-90" : ""}`}
      />
      <span className="min-w-0 flex-1 break-words">{title}</span>
      {eligible > 0 ? (
        <span className={`flex shrink-0 items-center gap-2 text-xs font-semibold tabular-nums ${done ? "text-success" : "text-brand"}`}>
          <Icon aria-hidden className="size-4" />
          {completed} / {eligible}
        </span>
      ) : null}
    </button>
  );
}
