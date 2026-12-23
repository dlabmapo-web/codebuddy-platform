import { clsx, type ClassValue } from 'clsx';
import { extendTailwindMerge } from 'tailwind-merge';

/**
 * The type scale from `globals.css`, by name. Without this the merge reads
 * `text-body` as a colour and drops it beside `text-sub`.
 */
const twMerge = extendTailwindMerge({
  extend: {
    theme: { text: ['label', 'secondary', 'body', 'card-title', 'section-title', 'page-title'] },
  },
});

/** Merge conditional class names, letting later Tailwind utilities win. */
export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}
