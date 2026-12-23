'use client';

import * as React from 'react';

import { navigatorFloats, type NavigatorDock } from './navigator-geometry';

function onWindowResize(onChange: () => void) {
  window.addEventListener('resize', onChange);
  return () => window.removeEventListener('resize', onChange);
}

/**
 * The navigator's visibility, for a header trigger and a panel that are not
 * siblings.
 *
 * The panel is non-modal by design — the workspace beside it stays operable,
 * so focus is not trapped and nothing behind it is inerted. What that does
 * require is somewhere sensible for focus to land when the panel closes:
 * whichever of the three ways it closed, it returns to the trigger, which is
 * the element the reader used to get here.
 */
export function useNavigatorPanel(panelId: string, initiallyOpen = true, dockAt: NavigatorDock = 'md') {
  // Every fresh student or teacher problem workspace starts with its course
  // context visible, where the panel has a column of its own. Where it would
  // float it starts closed, because there it covers the problem itself. This
  // state stays local to the mounted workspace: closing survives in-place
  // problem movement, while leaving and re-entering starts afresh without
  // persisting a preference.
  //
  // Null until the reader decides. The server cannot know the window size and
  // renders the panel open; `data-settling` hides it in CSS until hydration.
  const [choice, setChoice] = React.useState<boolean | null>(null);
  const floats = React.useSyncExternalStore(
    onWindowResize,
    () => navigatorFloats(dockAt),
    () => false,
  );
  const open = choice ?? (initiallyOpen && !floats);
  const triggerRef = React.useRef<HTMLButtonElement>(null);

  const close = React.useCallback(() => {
    setChoice(false);
    triggerRef.current?.focus();
  }, []);

  const toggle = React.useCallback(() => setChoice(!open), [open]);

  React.useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      // Escape closes the panel and changes nothing else: not the displayed
      // exercise, not a teacher's preview, not the live watch.
      if (event.key !== 'Escape') return;
      // ...and not a dialog's Escape. A modal owns that key while it is open,
      // and dismissing one must not also dismiss the panel behind it — which
      // the reader cannot see past, so the panel's disappearance reads as the
      // workspace rearranging itself for no reason.
      if (document.querySelector('[role="dialog"][data-state="open"]')) return;
      close();
    };
    // Capture, so this runs before the dialog's own handler on `document` and
    // can still see it open. On the bubble path the dialog has already begun
    // closing and the check above would miss it.
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [close, open]);

  return { close, open, panelId, toggle, triggerRef };
}
