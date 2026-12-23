'use client';

import type { LucideIcon } from 'lucide-react';
import * as React from 'react';

import { cn } from '@/lib/utils';

import { meterWidth } from '../../_lib/overview-view';

/**
 * The parts every academy overview is built from.
 *
 * They live here, above both the teacher's overview and the manager's control
 * tower, because the two pages have to read as one product. A panel header
 * always carries its own denominator, a measurement is always in tabular
 * figures, a missing number is always an em dash with a spoken label. Repeating
 * those decisions per surface is how a product ends up with four slightly
 * different progress bars and three ways of saying "no data" — and a manager
 * comparing their page to a teacher's would be right that they disagree.
 *
 * Nothing here reads a translation namespace. That is the line between this
 * file and the two beside it: a primitive that fetched its own copy could only
 * ever belong to one page.
 *
 * ## Why the pages are coloured
 *
 * Seven sections, seven questions, and — before this — seven identical white
 * cards. A reader scrolling past the third one had nothing to tell them which
 * question they had landed on, and these pages exist to be read quickly.
 *
 * So each section owns a hue, and the hue is the answer to "which question is
 * this": orange asks who needs me, blue asks how big this is, violet asks who
 * worked, green asks who is furthest along, teal asks how much time, amber asks
 * what is not ready, red asks what is blocking them. It appears as a rail
 * across the top of the card, an icon in the header, and the section's own
 * accents — the body of every panel stays a plain reading surface.
 *
 * The one rule that does not bend: colour identifies a *section* or a
 * *measurement*, never a child. There is no green student and no red student on
 * any of these pages. §4 rules out a page that sorts children into good and
 * bad, and a palette that cannot express it is how that stays true when
 * somebody adds a section next year.
 *
 * Rank markers on the class leaderboard carry the metal tokens. They colour a
 * position inside a period that resets monthly — a measurement — and they are
 * confined to the marker. Nothing tints a row, a name, or an avatar, because
 * that would colour a child.
 */

/* ------------------------------------------------------------------ tones */

export type PanelTone =
  | 'primary'
  | 'brand'
  | 'peer'
  | 'success'
  | 'teal'
  | 'warning'
  | 'danger'
  /**
   * Waiting to be reviewed.
   *
   * The same amber the PENDING chip wears in the applications table and the
   * count wears on the manager's nav. One state, one colour, on both sides of
   * the review: an applicant should not meet a different colour for the fact a
   * manager already reads as amber.
   */
  | 'draft';

/**
 * Each tone as complete class strings rather than composed ones.
 *
 * Tailwind reads source text, so `bg-${tone}/10` would be a class that never
 * ships. Written out, every variant is guaranteed to exist in the stylesheet —
 * and the table doubles as the page's colour legend in one place.
 */
export const toneStyles: Record<
  PanelTone,
  {
    rail: string;
    chip: string;
    pill: string;
    text: string;
    meter: string;
    /** The header wash — the same hue at reading strength, behind a title. */
    wash: string;
    /** A solid plate, for the one icon per section that should carry weight. */
    solid: string;
  }
> = {
  primary: {
    rail: 'bg-primary',
    chip: 'bg-primary/10 text-primary-text',
    pill: 'bg-primary/10 text-primary-text',
    text: 'text-primary-text',
    meter: 'bg-primary',
    wash: 'bg-primary/[0.06]',
    solid: 'bg-primary text-on-primary',
  },
  brand: {
    rail: 'bg-brand',
    chip: 'bg-brand/10 text-brand',
    pill: 'bg-brand/10 text-brand',
    text: 'text-brand',
    meter: 'bg-brand',
    wash: 'bg-brand/[0.06]',
    solid: 'bg-brand text-on-brand',
  },
  peer: {
    rail: 'bg-peer',
    chip: 'bg-peer/10 text-peer',
    pill: 'bg-peer/10 text-peer',
    text: 'text-peer',
    meter: 'bg-peer',
    wash: 'bg-peer/[0.06]',
    solid: 'bg-peer text-on-peer',
  },
  success: {
    rail: 'bg-success',
    chip: 'bg-success/10 text-success',
    pill: 'bg-success/10 text-success',
    text: 'text-success',
    meter: 'bg-success',
    wash: 'bg-success/[0.06]',
    solid: 'bg-success text-on-success',
  },
  teal: {
    rail: 'bg-teal',
    chip: 'bg-teal/10 text-teal',
    pill: 'bg-teal/10 text-teal',
    text: 'text-teal',
    meter: 'bg-teal',
    wash: 'bg-teal/[0.06]',
    solid: 'bg-teal text-on-teal',
  },
  warning: {
    rail: 'bg-warning',
    chip: 'bg-warning/10 text-warning',
    pill: 'bg-warning/10 text-warning',
    text: 'text-warning',
    meter: 'bg-warning',
    wash: 'bg-warning/[0.06]',
    solid: 'bg-warning text-on-warning',
  },
  danger: {
    rail: 'bg-danger',
    chip: 'bg-danger/10 text-danger',
    pill: 'bg-danger/10 text-danger',
    text: 'text-danger',
    meter: 'bg-danger',
    wash: 'bg-danger/[0.06]',
    solid: 'bg-danger text-on-danger',
  },
  draft: {
    rail: 'bg-draft',
    chip: 'bg-draft/10 text-draft',
    pill: 'bg-draft/10 text-draft',
    text: 'text-draft',
    meter: 'bg-draft',
    wash: 'bg-draft/[0.06]',
    solid: 'bg-draft text-on-draft',
  },
};

/* ------------------------------------------------------------------ panel */

/**
 * A region of the page.
 *
 * `meta` is the structural device the whole page uses: every panel states the
 * denominator its numbers are measured against, right beside its title. It is
 * information rather than decoration — a section that cannot name its own
 * denominator is a section whose numbers cannot be checked.
 *
 * The rail and the icon are the section's identity. They are the same hue by
 * construction rather than by two callers agreeing, so a section cannot end up
 * with a blue icon over a green rail.
 */
export function Panel({
  actions,
  children,
  className,
  description,
  icon: Icon,
  id,
  meta,
  scope,
  testId,
  tinted = false,
  title,
  tone = 'brand',
}: {
  actions?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
  description?: string;
  icon?: LucideIcon;
  id?: string;
  meta?: React.ReactNode;
  /** What window this section's numbers cover, stated in its own header. */
  scope?: React.ReactNode;
  testId?: string;
  tinted?: boolean;
  title: string;
  tone?: PanelTone;
}) {
  const headingId = id ? `${id}-title` : undefined;
  const styles = toneStyles[tone];

  return (
    <section
      aria-labelledby={headingId}
      className={cn(
        'overflow-hidden rounded-card border border-border bg-card',
        'shadow-[var(--shadow-card)]',
        className,
      )}
      data-testid={testId}
      id={id}
    >
      {/* The section's colour, as a band rather than a border: at a glance down
          a long page this is what says which question is below it. */}
      <div aria-hidden className={cn('h-1 w-full', styles.rail)} />

      <header
        className={cn(
          'flex flex-wrap items-start justify-between gap-x-4 gap-y-2.5 border-b border-border px-4 py-3.5',
          // Tinted, the hue reaches the whole header band instead of a rail
          // most readers never register. Opt-in, because a page of tinted
          // headers is a page with no hierarchy again.
          tinted && styles.wash,
        )}
      >
        <div className="flex min-w-0 flex-1 items-start gap-3">
          {Icon ? (
            <span
              aria-hidden
              className={cn(
                'mt-0.5 grid size-9 shrink-0 place-items-center rounded-xl',
                tinted ? styles.solid : styles.chip,
              )}
            >
              <Icon className="size-[1.15rem]" strokeWidth={2.25} />
            </span>
          ) : null}
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <h2 className="text-[15px] font-bold tracking-[-0.01em]" id={headingId}>
                {title}
              </h2>
              {meta ? (
                <span
                  className={cn(
                    'rounded-full px-2 py-0.5 font-mono text-[11px] font-bold tabular-nums',
                    tinted ? styles.solid : styles.pill,
                  )}
                >
                  {meta}
                </span>
              ) : null}
              {scope}
            </div>
            {description ? (
              <p className="mt-1 max-w-2xl text-[12.5px] leading-[1.55] text-sub">
                {description}
              </p>
            ) : null}
          </div>
        </div>
        {actions ? (
          <div className="flex shrink-0 flex-wrap items-center gap-2">
            {actions}
          </div>
        ) : null}
      </header>
      {children}
    </section>
  );
}

/**
 * The window a section's numbers cover, worn by the section itself.
 *
 * One period control at the top of a page where some sections are period-scoped
 * and some are not is how a reader ends up believing the blocker count is a
 * seven-day figure. Rather than splitting the control away from the sections it
 * governs, every section states its own scope beside its title — so the claim
 * and its window are never more than a few pixels apart, and the control can
 * live where a control belongs.
 */
export function ScopeChip({
  children,
  icon: Icon,
}: {
  children: React.ReactNode;
  icon?: LucideIcon;
}) {
  return (
    <span className="inline-flex items-center gap-1 rounded-full border border-border px-2 py-0.5 text-[10.5px] font-bold uppercase tracking-wide text-sub">
      {Icon ? <Icon aria-hidden className="size-3" strokeWidth={2.5} /> : null}
      {children}
    </span>
  );
}

/* ----------------------------------------------------------------- avatar */

/**
 * The six hues a student's initial disc can take.
 *
 * Identity, not judgement — the same idea as an avatar colour in any messaging
 * app. It is derived from the membership id so one child keeps one colour on
 * every list they appear in, which is what makes a roster scannable without
 * reading a single name.
 *
 * The two hues the page uses to *mean* something are deliberately absent:
 * action orange says "act on this" and red says "this is blocked", and a
 * student who happened to hash into either would look flagged when they are
 * not.
 */
const avatarTones = [
  'bg-brand/12 text-brand',
  'bg-peer/12 text-peer',
  'bg-teal/12 text-teal',
  'bg-success/12 text-success',
  'bg-draft/12 text-draft',
  'bg-unstable/12 text-unstable',
] as const;

export function Avatar({
  id,
  name,
  size = 'md',
}: {
  id: string;
  name: string;
  size?: 'sm' | 'md';
}) {
  // A cheap stable hash. It only has to spread six ways and never change for
  // the same student, and both are true of summing the code points.
  const hash = React.useMemo(
    () => [...id].reduce((total, character) => total + character.charCodeAt(0), 0),
    [id],
  );
  const initial = [...name.trim()][0]?.toUpperCase() ?? '?';

  return (
    <span
      aria-hidden
      className={cn(
        'grid shrink-0 place-items-center rounded-full font-bold',
        size === 'sm' ? 'size-7 text-[12px]' : 'size-9 text-[14px]',
        avatarTones[hash % avatarTones.length],
      )}
    >
      {initial}
    </span>
  );
}


/** A progress bar that always carries its own accessible name. */
export function Meter({
  label,
  percent,
  tone = 'brand',
}: {
  label: string;
  percent: number | null;
  tone?: PanelTone;
}) {
  return (
    <span
      aria-label={label}
      aria-valuemax={100}
      aria-valuemin={0}
      aria-valuenow={percent ?? 0}
      className="block h-2 w-full overflow-hidden rounded-full bg-accent"
      role="progressbar"
    >
      <span
        className={cn(
          'block h-full rounded-full transition-[width] duration-500 motion-reduce:transition-none',
          toneStyles[tone].meter,
        )}
        style={{ width: meterWidth(percent) }}
      />
    </span>
  );
}

/* ----------------------------------------------------------------- states */

/**
 * An empty state that says which emptiness this is, and what to do next.
 *
 * The icon is what stops it reading as a broken panel. A block of grey text in
 * the middle of a card looks like something failed; the same words under the
 * section's own quiet mark look like an answer, which is what they are.
 */
export function EmptyState({
  action,
  body,
  icon: Icon,
  title,
  tone = 'brand',
}: {
  action?: React.ReactNode;
  body: string;
  icon?: LucideIcon;
  title: string;
  tone?: PanelTone;
}) {
  return (
    <div className="flex flex-col items-center px-6 py-10 text-center">
      {Icon ? (
        <span
          aria-hidden
          className={cn(
            'mb-3 grid size-11 place-items-center rounded-2xl',
            toneStyles[tone].chip,
          )}
        >
          <Icon className="size-5" strokeWidth={2} />
        </span>
      ) : null}
      <h3 className="text-[14px] font-bold">{title}</h3>
      <p className="mt-1.5 max-w-md text-[12.5px] leading-[1.6] text-sub">
        {body}
      </p>
      {action ? <div className="mt-4">{action}</div> : null}
    </div>
  );
}
