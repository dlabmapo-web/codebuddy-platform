'use client';

import * as React from 'react';

const never = () => () => {};

/** True in the server's HTML and until hydration, when the window size is unknown. */
export function useNavigatorSettling(): boolean {
  return React.useSyncExternalStore(never, () => false, () => true);
}
