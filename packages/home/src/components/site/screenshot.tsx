"use client";

import Image from "next/image";
import {
  BookOpen, Braces, ChartNoAxesCombined, CheckCheck, CirclePlay, ClipboardList,
  FileCode2, FileText, Hand, History, ListChecks, Maximize2,
  Moon, MousePointer2, NotebookPen, Play, Sparkles, Sun, Users,
  X, ZoomIn, ZoomOut,
} from "lucide-react";
import { useRef, useState } from "react";

import { cn } from "@/lib/utils";

const icons = {
  workspace: ListChecks, run: Play, ai: Sparkles, grade: CheckCheck,
  c: FileCode2, cpp: FileCode2, requests: Hand, collaboration: MousePointer2,
  history: History, "lead-history": ChartNoAxesCombined,
  roster: Users,
  video: CirclePlay, theory: BookOpen, quiz: ClipboardList, short: Braces,
  written: NotebookPen, pdf: FileText,
};

type Screen = {
  id: keyof typeof icons | "turtle";
  file: string;
  label: string;
  description: string;
  alt: string;
};

type Props = {
  screens: Screen[];
  labels: {
    group: string;
    expand: string;
    close: string;
    light: string;
    dark: string;
    zoomIn: string;
    zoomOut: string;
  };
  layout: "stage" | "library" | "teacher" | "classroom" | "turtle";
  initialDark: boolean;
};

const control = "grid size-10 shrink-0 cursor-pointer place-items-center rounded-lg transition-colors hover:bg-white/15 hover:text-white focus-visible:outline-white! motion-reduce:transition-none";

/** Load only the selected capture. The full-resolution image also powers the magnifier. */
export function Screenshot({ screens, labels, layout, initialDark }: Props) {
  const [index, setIndex] = useState(0);
  const [dark, setDark] = useState(initialDark);
  const [zoom, setZoom] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const screen = screens[index];
  const stage = layout === "stage";
  const library = layout === "library";
  const teacher = layout === "teacher";
  const classroom = layout === "classroom";
  const src = `/shots/${screen.file}-${dark ? "dark" : "light"}.webp`;
  const themeLabel = dark ? labels.light : labels.dark;

  return (
    <div className={cn(
      "min-w-0",
      library && "grid items-center gap-6 lg:grid-cols-[15rem_1fr] lg:gap-12",
    )}>
      {screens.length > 1 && (
        <div
          role="group"
          aria-label={labels.group}
          className={cn(
            "flex flex-wrap justify-center gap-1.5 sm:gap-2",
            !library && "mb-5 sm:mb-6",
            library && "lg:flex-col lg:gap-1",
            classroom && "max-sm:grid max-sm:grid-cols-2",
            teacher && "grid grid-cols-2 lg:grid-cols-4 lg:gap-4",
          )}
        >
          {screens.map((item, i) => {
            const Icon = item.id === "turtle" ? null : icons[item.id];
            const active = i === index;
            return (
              <button
                key={item.id}
                type="button"
                aria-label={item.label}
                aria-pressed={active}
                onClick={() => setIndex(i)}
                className={cn(
                  "inline-flex min-h-11 cursor-pointer items-center justify-center gap-2 rounded-xl px-3 text-sm font-semibold transition-colors motion-reduce:transition-none sm:px-5 sm:text-base",
                  library && "lg:min-h-15 lg:justify-start lg:gap-3 lg:text-[18px]",
                  (classroom || teacher) && "max-sm:px-1 max-[23rem]:[&_svg]:hidden",
                  classroom && "max-sm:last:col-span-2 max-sm:last:justify-self-center max-sm:last:px-4",
                  teacher && "bg-paper lg:flex-col lg:items-start lg:justify-start lg:gap-3 lg:rounded-2xl lg:p-5 lg:text-left lg:shadow-card lg:inset-ring lg:inset-ring-line lg:hover:inset-ring-cove-blue lg:aria-pressed:inset-ring-cove-blue",
                  stage
                    ? "text-white hover:bg-white/15 focus-visible:outline-white! aria-pressed:bg-white aria-pressed:text-cove-blue-deep aria-pressed:shadow-card"
                    : "text-sub hover:bg-white hover:text-cove-blue aria-pressed:bg-cove-blue aria-pressed:text-white aria-pressed:shadow-brand",
                )}
              >
                <span className={cn("inline-flex items-center gap-2", teacher && "lg:text-lg lg:font-bold")}>
                  {Icon && <Icon aria-hidden className="size-[18px] shrink-0" />}
                  {item.label}
                </span>
                {teacher && (
                  <span className="hidden text-sm leading-relaxed font-normal text-pretty lg:block">
                    {item.description}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      )}

      <figure className="min-w-0">
        <div className={cn("overflow-hidden rounded-2xl border bg-[#121e32] text-white/85", stage ? "cove-studio-screen border-white/20" : "border-line shadow-lift")}>
          <div className="flex items-center gap-1 px-2 py-1">
            <span aria-hidden className="ml-3 mr-2 hidden gap-1.5 sm:flex">
              <span className="size-2.5 rounded-full bg-cove-coral" />
              <span className="size-2.5 rounded-full bg-cove-sun" />
              <span className="size-2.5 rounded-full bg-cove-teal" />
            </span>
            <span className="font-display mr-auto ml-2 truncate text-xs tracking-wide text-white/75">
              cs.coveedu.com{screen.id === "turtle" && "/turtle"}
            </span>
            <button
              type="button"
              className={cn(control, "sm:flex sm:w-auto sm:gap-2 sm:px-3 sm:text-xs sm:font-semibold")}
              onClick={() => setDark(!dark)}
              aria-label={themeLabel}
              title={themeLabel}
            >
              {dark ? <Sun size={18} aria-hidden /> : <Moon size={18} aria-hidden />}
              <span className="hidden sm:inline">{themeLabel}</span>
            </button>
            <button type="button" className={control} onClick={() => dialog.current?.showModal()} aria-label={labels.expand} title={labels.expand}>
              <Maximize2 size={17} aria-hidden />
            </button>
          </div>
          <button
            type="button"
            className="block w-full cursor-zoom-in focus-visible:-outline-offset-4!"
            onClick={() => dialog.current?.showModal()}
            aria-label={`${screen.alt} · ${labels.expand}`}
          >
            <Image
              unoptimized
              src={src}
              alt={screen.alt}
              width={1280}
              height={800}
              className="aspect-[8/5] h-auto w-full object-contain"
            />
          </button>
        </div>
        {screen.description && (
          <figcaption aria-live="polite" aria-atomic="true" className={cn("mt-5 min-h-[3.25em] text-center text-[15px] leading-relaxed text-balance sm:text-base", teacher && "lg:sr-only", stage ? "text-white/90" : "text-sub")}>
            {screen.description}
          </figcaption>
        )}
      </figure>

      <dialog
        ref={dialog}
        aria-label={screen.label}
        onClose={() => setZoom(false)}
        onClick={(event) => { if (event.target === event.currentTarget) dialog.current?.close(); }}
        className="fixed inset-0 m-auto w-fit max-w-[96vw] overflow-hidden rounded-xl bg-cove-deep text-white backdrop:bg-[#040e20]/90"
      >
        <div className="flex items-center gap-2 p-1 pl-4">
          <span className="mr-auto truncate text-sm font-semibold">{screen.label}</span>
          <button type="button" className={control} onClick={() => setZoom(!zoom)} aria-label={zoom ? labels.zoomOut : labels.zoomIn}>
            {zoom ? <ZoomOut size={20} /> : <ZoomIn size={20} />}
          </button>
          <button type="button" className={control} aria-label={labels.close} onClick={() => dialog.current?.close()}>
            <X size={21} />
          </button>
        </div>
        <div className="max-h-[calc(94dvh-48px)] w-[min(96vw,calc(150dvh-80px),1600px)] overflow-auto" tabIndex={zoom ? 0 : -1}>
          <Image unoptimized src={src} alt={screen.alt} width={1280} height={800}
            className={cn("h-auto max-w-none", zoom ? "w-[max(1152px,165%)]" : "w-full")} />
        </div>
      </dialog>
    </div>
  );
}
