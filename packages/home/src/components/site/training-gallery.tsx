"use client";

import Image from "next/image";
import { useLayoutEffect, useRef, useState } from "react";

import { ArrowLeft, ArrowRight } from "@/components/ui/icons";

type TrainingGalleryProps = {
  label: string;
  previousLabel: string;
  nextLabel: string;
  photos: [TrainingPhoto, TrainingPhoto, ...TrainingPhoto[]];
};

type TrainingPhoto = { src: string; alt: string; caption: string; position: string };

const arrowStyle =
  "grid size-11 cursor-pointer place-items-center rounded-full border border-white/60 bg-cove-deep/35 backdrop-blur-sm transition-colors hover:bg-white hover:text-ink motion-reduce:transition-none sm:size-12";

export function TrainingGallery({
  label,
  previousLabel,
  nextLabel,
  photos,
}: TrainingGalleryProps) {
  const track = useRef<HTMLDivElement>(null);
  const queuedStep = useRef(0);
  const [current, setCurrent] = useState(0);

  // Repeat the first two frames so there is an identical landing point at
  // each end. The server and the initial scroll position both show photo 1.
  const frames = [...photos, ...photos.slice(0, 2)];
  useLayoutEffect(() => {
    const node = track.current;
    if (node) {
      node.scrollTo({ left: photos.length * node.clientWidth, behavior: "instant" });
    }
  }, [photos.length]);

  function moveBy(step: number) {
    const node = track.current;
    if (!node) return;
    // Native snapping can swallow a second press while a slide is still moving.
    const slot = Math.round(node.scrollLeft / node.clientWidth);
    if (Math.abs(node.scrollLeft - slot * node.clientWidth) > 0.5) {
      queuedStep.current = step;
      return;
    }
    node.scrollBy({ left: step * node.clientWidth });
  }

  return (
    <div
      role="group"
      aria-label={label}
      className="relative overflow-hidden rounded-2xl bg-cove-deep text-white shadow-card sm:rounded-cove"
      onKeyDown={(event) => {
        if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
        event.preventDefault();
        moveBy(event.key === "ArrowLeft" ? -1 : 1);
      }}
    >
      <div
        ref={track}
        tabIndex={-1}
        className="flex aspect-[4/3] snap-x snap-mandatory overflow-x-auto overscroll-x-none [scrollbar-width:none] motion-safe:scroll-smooth sm:aspect-video lg:aspect-21/9"
        onScroll={({ currentTarget }) => {
          const { scrollLeft, clientWidth } = currentTarget;
          if (!clientWidth) return;
          const slot = Math.round(scrollLeft / clientWidth);
          setCurrent(slot % photos.length);
          if (Math.abs(scrollLeft - slot * clientWidth) > 0.5) return;

          // Move between identical frames only once the slide fills the viewport.
          if (slot === 0) {
            currentTarget.scrollTo({ left: photos.length * clientWidth, behavior: "instant" });
          } else if (slot === frames.length - 1) {
            currentTarget.scrollTo({ left: clientWidth, behavior: "instant" });
          } else if (queuedStep.current) {
            moveBy(queuedStep.current);
            queuedStep.current = 0;
          }
        }}
      >
        {frames.map(({ src, alt, caption, position }, index) => (
          <figure
            key={index}
            aria-hidden={index >= photos.length}
            className="relative w-full shrink-0 snap-start snap-always"
          >
            <Image
              src={src}
              alt={alt}
              fill
              sizes="(min-width: 1200px) 1120px, 100vw"
              className="object-cover"
              style={{ objectPosition: position }}
            />
            <figcaption className="absolute inset-x-0 bottom-0 flex flex-col gap-1 bg-linear-to-t from-cove-deep/95 to-transparent pt-20 pr-30 pb-4 pl-4 text-sm leading-snug font-semibold sm:flex-row sm:items-center sm:gap-5 sm:pt-28 sm:pb-9 sm:pl-8 sm:text-lg">
              <span className="font-display tabular flex items-center gap-2 text-xs sm:text-sm">
                {String((index % photos.length) + 1).padStart(2, "0")}
                <span className="text-white/70">/</span>
                {String(photos.length).padStart(2, "0")}
              </span>
              <span aria-hidden="true" className="hidden h-0.5 w-7 bg-cove-coral sm:block" />
              {caption}
            </figcaption>
          </figure>
        ))}
      </div>

      <div className="cove-gallery-controls absolute right-4 bottom-4 flex gap-2 sm:right-8 sm:bottom-6 sm:gap-3">
        <span className="sr-only" aria-live="polite" aria-atomic="true">
          {current + 1} / {photos.length} {photos[current].caption}
        </span>
        <button
          type="button"
          aria-label={previousLabel}
          className={arrowStyle}
          onClick={() => moveBy(-1)}
        >
          <ArrowLeft className="size-5" />
        </button>
        <button
          type="button"
          aria-label={nextLabel}
          className={arrowStyle}
          onClick={() => moveBy(1)}
        >
          <ArrowRight className="size-5" />
        </button>
      </div>
    </div>
  );
}
