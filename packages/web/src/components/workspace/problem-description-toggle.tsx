'use client';

import { useId, useRef, useSyncExternalStore, type ComponentProps } from 'react';
import { ChevronsLeft, ChevronsRight } from 'lucide-react';
import { cn } from '@/lib/utils';
import { usePracticeTranslation } from './use-practice-translation';

// The browser document owns this preference, including across route changes.
let collapsed = false;
const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

function setCollapsed(next: boolean) {
  if (collapsed === next) return;
  collapsed = next;
  for (const listener of listeners) listener();
}

export function useProblemDescription() {
  const isCollapsed = useSyncExternalStore(subscribe, () => collapsed, () => false);
  return { collapsed: isCollapsed, panelId: useId(), setCollapsed };
}

type DragEvents = 'onPointerDown' | 'onPointerUp' | 'onPointerMove' | 'onPointerCancel' | 'onLostPointerCapture';

export function ProblemDescriptionDivider({
  collapsed, panelId, setCollapsed, dragging = false, dragProps, buttonDragProps, stackedOnNarrow = false,
}: ReturnType<typeof useProblemDescription> & {
  dragging?: boolean;
  dragProps: Pick<ComponentProps<'div'>, DragEvents>;
  buttonDragProps: Pick<ComponentProps<'button'>, DragEvents | 'onClickCapture'>;
  stackedOnNarrow?: boolean;
}) {
  const { t } = usePracticeTranslation();
  const resizeHandle = useRef<HTMLDivElement>(null);
  const label = t(collapsed ? 'show_problem_description' : 'hide_problem_description');
  const Icon = collapsed ? ChevronsRight : ChevronsLeft;
  return (
    <div
      data-testid="problem-description-divider"
      data-collapsed={collapsed}
      className={cn(
        'group/description-divider relative z-10 shrink-0',
        stackedOnNarrow ? 'w-full lg:w-auto' : 'hidden md:block',
        collapsed
          ? cn('bg-[#2d2d2d]', stackedOnNarrow ? 'h-6 lg:h-auto lg:w-6' : 'w-6')
          : cn('bg-border group-hover/description-divider:bg-brand/60', stackedOnNarrow ? 'h-1 lg:h-auto lg:w-1' : 'w-1', dragging && 'bg-brand'),
      )}
    >
      {!collapsed && (
        <div
          aria-hidden
          ref={resizeHandle}
          data-testid="problem-description-resize"
          className={cn('absolute inset-0 cursor-col-resize touch-none', stackedOnNarrow && 'hidden lg:block')}
          {...dragProps}
        />
      )}
      <button
        {...buttonDragProps}
        type="button"
        aria-label={label}
        title={label}
        aria-controls={panelId}
        aria-expanded={!collapsed}
        onPointerDown={event => {
          if (resizeHandle.current?.getClientRects().length) buttonDragProps?.onPointerDown?.(event);
        }}
        onClickCapture={event => {
          if (resizeHandle.current?.getClientRects().length) buttonDragProps?.onClickCapture?.(event);
        }}
        onClick={() => setCollapsed(!collapsed)}
        className={cn(
          'absolute grid place-items-center focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-brand',
          stackedOnNarrow
            ? 'left-1/2 top-0 -translate-x-1/2 lg:left-0 lg:top-1/2 lg:translate-x-0 lg:-translate-y-1/2'
            : 'left-0 top-1/2 -translate-y-1/2',
          collapsed
            ? cn('text-white/90 hover:bg-white/15', stackedOnNarrow ? 'h-6 w-9 rounded-sm lg:h-9 lg:w-6' : 'h-9 w-6 rounded-sm')
            : cn(
              'bg-white text-slate-800 opacity-0 shadow-sm transition-opacity hover:opacity-100 focus-visible:opacity-100 group-hover/description-divider:opacity-100 [@media(pointer:coarse)]:opacity-100',
              stackedOnNarrow
                ? 'h-5 w-9 rounded-b-full lg:h-9 lg:w-5 lg:touch-none lg:cursor-col-resize lg:select-none lg:rounded-[0_999px_999px_0]'
                : 'h-9 w-5 cursor-col-resize touch-none select-none rounded-r-full',
            ),
        )}
      >
        <Icon aria-hidden className={cn('size-4', stackedOnNarrow && 'rotate-90 lg:rotate-0')} />
      </button>
    </div>
  );
}
