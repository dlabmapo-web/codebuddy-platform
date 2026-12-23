// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { ExerciseActions } from './exercise-actions';
import { RunControls } from './run-controls';

vi.mock('@/i18n', () => ({ useLayoutTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));

let root: ReturnType<typeof createRoot>;
let host: HTMLDivElement;
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  host = document.createElement('div');
  root = createRoot(host);
});
afterEach(async () => {
  await act(() => root.unmount());
  vi.unstubAllGlobals();
});

async function render(practiceOnly = false, busy = false) {
  const onRun = vi.fn(), onReset = vi.fn(), onSubmit = vi.fn(), onStop = vi.fn();
  await act(() => root.render(
    <ExerciseActions onReset={onReset} resetDisabled={busy} practiceOnly={practiceOnly}
      onSubmit={onSubmit} submitDisabled={busy} summary="Score" aiHelpButton={<button>Help</button>}>
      <RunControls onRun={onRun} running={busy} ready sampleTestCases={[]} activeSample={null}
        onRunSample={vi.fn()} onStop={onStop} />
    </ExerciseActions>
  ));
  return { onRun, onReset, onSubmit, onStop, buttons: Array.from(host.querySelectorAll('button')) };
}

it('keeps the regular Run controls in order and each action independent', async () => {
  const { onRun, onReset, onSubmit, buttons } = await render();
  expect(buttons.map(button => button.textContent)).toEqual([
    'workspace.reset', 'workspace.run', 'workspace.submit', 'Help',
  ]);
  expect(host.textContent).toMatch(/HelpScore$/);
  buttons[1].click();
  expect(onRun).toHaveBeenCalledOnce();
  expect(onReset).not.toHaveBeenCalled();
  expect(onSubmit).not.toHaveBeenCalled();
  buttons[0].click();
  buttons[2].click();
  expect(onReset).toHaveBeenCalledOnce();
  expect(onSubmit).toHaveBeenCalledOnce();
});

it('allows Stop while Reset and Submit are blocked', async () => {
  const { buttons, onStop, onReset, onSubmit } = await render(false, true);
  buttons.forEach(button => button.click());
  expect(onStop).toHaveBeenCalledOnce();
  expect(onReset).not.toHaveBeenCalled();
  expect(onSubmit).not.toHaveBeenCalled();
});

it('omits submission and score for practice', async () => {
  const { buttons } = await render(true);
  expect(buttons.map(button => button.textContent)).toEqual(['workspace.reset', 'workspace.run', 'Help']);
  expect(host.textContent).not.toContain('Score');
});

it('makes Submit the only solid button', async () => {
  const { buttons } = await render();
  expect(buttons.filter(button => button.className.split(' ').includes('bg-brand')).map(button => button.textContent))
    .toEqual(['workspace.submit']);
});
