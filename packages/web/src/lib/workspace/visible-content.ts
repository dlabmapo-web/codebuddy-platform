import { lessonImageRoute } from '@cove/shared';

/** What a student is waiting to see: the code editor, a PDF, and pictures not drawn yet. */
const unfinishedContent = '.cove-code-loading, [data-pdf-loading], [data-choice-loading], img[data-lesson-image]:not([data-loaded])';

// Explanation and choice images may already have a src in the server HTML.
// A failed request also counts as finished.
function waitingForContent() {
  if (document.querySelector(unfinishedContent)) return true;
  for (const image of document.querySelectorAll<HTMLImageElement>(`img[src^="${lessonImageRoute}"]`))
    if (!image.complete) return true;
  return false;
}

/**
 * Runs `start` once the visible content has arrived, and at the latest after
 * `latestMs`. Returns a cancel function.
 */
export function afterVisibleContent(start: () => void, latestMs: number): () => void {
  const latest = Date.now() + latestMs;
  let timer: ReturnType<typeof setTimeout>;
  const check = () => {
    if (Date.now() < latest && waitingForContent()) timer = setTimeout(check, 100);
    else start();
  };
  // Not at once: an effect that React runs twice must be able to cancel the first.
  timer = setTimeout(check, 0);
  return () => clearTimeout(timer);
}
