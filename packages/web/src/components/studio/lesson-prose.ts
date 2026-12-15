/**
 * Chrome's “Always translate” can replace text before React hydrates. Accept
 * that browser-owned rendering only on a prose leaf or a frame's title.
 * Use a source key on changing text so replacing it never touches siblings.
 */
export function lessonProse(enabled: boolean) {
  return enabled
    ? { translate: 'yes' as const, suppressHydrationWarning: true }
    : { translate: 'no' as const };
}
