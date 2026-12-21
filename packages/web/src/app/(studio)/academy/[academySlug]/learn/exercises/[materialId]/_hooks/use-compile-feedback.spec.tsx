// @vitest-environment happy-dom
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { useCompileFeedback } from './use-compile-feedback';

it('discards late compiler responses after edits, retries, navigation and reset', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const root = createRoot(document.createElement('div'));
  let state!: ReturnType<typeof useCompileFeedback>;
  function Probe({ id, code }: { id: string; code: string }) {
    state = useCompileFeedback(id, code);
    return null;
  }
  const render = (id: string, code: string) => React.act(() => { root.render(<Probe id={id} code={code} />); });
  const error = { compileFailed: true, compileDiagnostics: 'diagnostic', outcome: null, verdict: null };
  let finish!: ReturnType<typeof state.begin>;
  const start = () => React.act(() => { finish = state.begin(); });
  try {
    render('a', 'old');
    start();
    render('a', 'edited');
    render('a', 'old');
    React.act(() => finish(error));
    expect(state.feedback).toBeNull();
    start();
    const earlier = finish;
    start();
    React.act(() => { finish(null); earlier(error); });
    expect(state.feedback).toBeNull();
    start();
    React.act(() => finish(error));
    expect(state.feedback?.failed).toBe(true);
    render('a', 'changed');
    render('a', 'old');
    expect(state.feedback).toBeNull();
    start();
    React.act(() => state.clear());
    React.act(() => finish(error));
    expect(state.feedback).toBeNull();
    start();
    render('b', 'old');
    React.act(() => finish(error));
    expect(state.feedback).toBeNull();
  } finally {
    React.act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});
