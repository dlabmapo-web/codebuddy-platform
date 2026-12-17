import Image from "next/image";
import Link from "next/link";
import type { ComponentType } from "react";

import { Wave } from "@/components/brand/wave";
import { buttonVariants } from "@/components/ui/button";
import { hues, type Hue } from "@/lib/hues";
import { RichText } from "./rich-text";
import { Eyebrow, Shell } from "./section";

type Activity = {
  hue: Hue;
  title: string;
  body: string;
  Icon: ComponentType<{ className?: string }>;
  photo: string;
  alt: string;
};

export type HeroCopy = {
  eyebrow: string;
  titleLead: string;
  titleRest: string;
  lead: string;
  ctaPrimary: string;
  ctaSecondary: string;
  activitiesLabel: string;
};

export function Hero({
  copy,
  activities,
  studioHref,
  contactHref,
}: {
  copy: HeroCopy;
  activities: Activity[];
  studioHref: string;
  contactHref: string;
}) {
  return (
    <section className="cove-home-hero relative isolate overflow-hidden pt-[72px]">
      {/*
       * The aura: the mark's four blocks at page scale, blurred into the
       * paper. Positions follow the logo — teal upper left, blue upper right,
       * sun far right, coral low centre — so the wash behind the headline is
       * the logo's own arrangement rather than a stock mesh gradient.
       */}
      <div
        aria-hidden="true"
        className="cove-aura pointer-events-none absolute inset-x-0 top-0 h-[760px]"
      />

      <div className="cove-hero-current" aria-hidden="true">
        <Wave className="cove-hero-wave h-full w-full" />
      </div>
      <Shell className="relative">
        <div className="grid gap-6 pt-12 pb-10 md:pt-16 md:pb-14 lg:grid-cols-12 lg:gap-12 lg:pt-24 lg:pb-20">
          <div className="lg:col-span-8">
            <div className="cove-rise">
              <Eyebrow hue="blue">{copy.eyebrow}</Eyebrow>
            </div>
            <h1 className="mt-6 text-[clamp(2.25rem,5.3vw,4.6rem)] font-extrabold tracking-[-0.035em] text-ink">
              {/*
               * The two lines animate separately, 120ms apart. It is the only
               * choreographed moment on the page and it belongs to the
               * sentence, not to a decorative element.
               */}
              <span className="cove-rise block [animation-delay:80ms]">
                {copy.titleLead}
              </span>
              <span className="cove-rise cove-hero-title-accent block [animation-delay:200ms]">
                {copy.titleRest}
              </span>
            </h1>
          </div>

          <div className="flex flex-col justify-end lg:col-span-4">
            <div className="cove-rise [animation-delay:340ms]">
              <p className="max-w-[42ch] text-[17px] leading-[1.8] text-sub">
                <RichText>{copy.lead}</RichText>
              </p>
              <div className="mt-6 grid max-w-75 grid-cols-[3fr_2fr] gap-3 sm:mt-8 sm:flex sm:max-w-none lg:flex-col lg:items-start max-sm:[&_a]:px-3 max-sm:[&_a]:text-[15px] max-[22rem]:[&_a]:text-sm">
                <Link
                  href={studioHref}
                  className={buttonVariants({ size: "lg", className: "sm:min-w-51" })}
                >
                  {copy.ctaPrimary}
                </Link>
                <Link
                  href={contactHref}
                  className={buttonVariants({
                    size: "lg",
                    variant: "outline",
                    className: "sm:min-w-36",
                  })}
                >
                  {copy.ctaSecondary}
                </Link>
              </div>
            </div>
          </div>
        </div>
      </Shell>

      <Shell className="relative pb-16 lg:pb-24">
        <ul
          aria-label={copy.activitiesLabel}
          className="cove-activities grid grid-cols-2 gap-3 sm:gap-5 lg:grid-cols-4"
        >
          {activities.map(({ title, body, photo, alt, hue, Icon }, index) => (
            <li
              key={title}
              className="cove-wipe"
              style={{ animationDelay: `${520 + index * 90}ms` }}
            >
              <figure className="cove-activity group flex h-full flex-col overflow-hidden rounded-2xl bg-paper sm:rounded-cove">
                <div className="relative aspect-[4/3] overflow-hidden bg-mist">
                  <Image
                    src={photo}
                    alt={alt}
                    fill
                    loading="eager"
                    sizes="(min-width: 1200px) 265px, (min-width: 1024px) 23vw, 47vw"
                    className="object-cover motion-safe:transition-transform motion-safe:duration-700 motion-safe:ease-out motion-safe:group-hover:scale-105"
                  />
                </div>
                <figcaption className="p-3.5 sm:p-5">
                  <h2 className="flex items-center gap-2 text-[17px] font-bold sm:text-xl">
                    <Icon className={`size-5 shrink-0 sm:size-6 ${hues[hue].text}`} />
                    {title}
                  </h2>
                  <p className="mt-2 text-[13px] leading-relaxed text-balance text-sub sm:text-[15px]">
                    {body}
                  </p>
                </figcaption>
              </figure>
            </li>
          ))}
        </ul>
      </Shell>
    </section>
  );
}
