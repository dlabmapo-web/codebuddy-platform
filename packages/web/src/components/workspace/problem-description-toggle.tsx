'use client';

import { useId, useSyncExternalStore } from 'react';
import { PanelLeftClose, PanelLeftOpen } from 'lucide-react';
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

export function ProblemDescriptionToggle({ collapsed, panelId, setCollapsed, className = 'inline-flex', editorChrome = false }: ReturnType<typeof useProblemDescription> & { className?: string; editorChrome?: boolean }) {
  const { t } = usePracticeTranslation();
  const label = t(collapsed ? 'show_problem_description' : 'hide_problem_description');
  const Icon = collapsed ? PanelLeftOpen : PanelLeftClose;
  return <button type="button" aria-label={label} title={label} aria-controls={panelId} aria-expanded={!collapsed}
    onClick={() => setCollapsed(!collapsed)}
    className={`${className} size-8 shrink-0 items-center justify-center rounded-lg focus-visible:outline-2 ${editorChrome
      ? 'text-white/80 hover:bg-white/10 hover:text-white focus-visible:outline-white/80'
      : 'text-sub hover:bg-canvas hover:text-ink focus-visible:outline-brand'}`}>
    <Icon aria-hidden className="size-4" />
  </button>;
}
