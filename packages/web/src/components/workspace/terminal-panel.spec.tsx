// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';

import { TerminalPanel } from './terminal-panel';

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
vi.mock('@/i18n', () => ({ useLayoutTranslation: () => ({ t: (key: string) => key }) }));

const roots: Array<ReturnType<typeof createRoot>> = [];
afterEach(async () => { for (const root of roots.splice(0)) await act(() => root.unmount()); document.body.innerHTML = ''; });

async function render(props: Partial<Parameters<typeof TerminalPanel>[0]> = {}) {
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host); roots.push(root);
  const onSubmitInput = vi.fn();
  const draw = (next: Partial<Parameters<typeof TerminalPanel>[0]> = {}) => act(() => root.render(
    <TerminalPanel awaitingInput lines={[]} onEndInput={vi.fn()} onSubmitInput={onSubmitInput} supported {...props} {...next} />,
  ));
  await draw();
  return { host, onSubmitInput, draw, field: () => host.querySelector('textarea') };
}

/** A paste as the browser delivers it, with the copied text on the clipboard. */
async function paste(field: HTMLTextAreaElement, text: string) {
  const event = new Event('paste', { bubbles: true, cancelable: true });
  Object.defineProperty(event, 'clipboardData', { value: { getData: () => text } });
  await act(async () => { field.dispatchEvent(event); });
  return event;
}

async function press(field: HTMLTextAreaElement, key: string, options?: KeyboardEventInit) {
  await act(async () => {
    field.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...options }));
  });
}

it('stages every line of a copied example until one Enter submits them all', async () => {
  const { field, onSubmitInput } = await render();
  const sample = '4 6\n101111\n101010\n101011\n111011';
  const event = await paste(field()!, sample);
  expect(event.defaultPrevented).toBe(true);
  expect(onSubmitInput).not.toHaveBeenCalled();
  expect(field()!.value).toBe(sample);
  await press(field()!, 'Enter', { isComposing: true });
  expect(onSubmitInput).not.toHaveBeenCalled();
  await press(field()!, 'Enter');
  expect(onSubmitInput.mock.calls.map(([line]) => line)).toEqual(sample.split('\n'));
  expect(field()!.value).toBe('');
});

it('discards an unsent draft when the prompt ends', async () => {
  const { field, draw } = await render();
  await paste(field()!, '1\n2');
  await draw({ awaitingInput: false });
  expect(field()).toBeNull();
  await draw({ awaitingInput: true });
  expect(field()!.value).toBe('');
});

it('stages a single line without sending it', async () => {
  const { field, onSubmitInput } = await render();
  await paste(field()!, '1 2 3');
  expect(field()!.value).toBe('1 2 3');
  expect(onSubmitInput).not.toHaveBeenCalled();
});

it('replaces the selection with the staged text', async () => {
  const { field, onSubmitInput } = await render();
  await paste(field()!, 'aoldz');
  field()!.setSelectionRange(1, 4);
  await paste(field()!, '1\n2');
  expect(field()!.value).toBe('a1\n2z');
  expect(onSubmitInput).not.toHaveBeenCalled();
});

it('refuses a paste too large for the terminal and says why', async () => {
  const { host, field, onSubmitInput } = await render();
  const event = await paste(field()!, `${'7 '.repeat(140_000)}\n`);
  expect(event.defaultPrevented).toBe(true);
  expect(onSubmitInput).not.toHaveBeenCalled();
  expect(host.querySelector('[role="status"]')?.textContent).toBe('workspace.paste_too_large');
  await paste(field()!, '5\n6');
  expect(host.querySelector('[role="status"]')).toBeNull();
  expect(field()!.value).toBe('5\n6');
  expect(onSubmitInput).not.toHaveBeenCalled();
});

it('offers no field to paste into on a mirrored terminal', async () => {
  const { field } = await render({ mode: 'mirror', onSubmitInput: undefined, onEndInput: undefined });
  expect(field()).toBeNull();
});

it('preserves blank input lines without treating a final separator as extra input or EOF', async () => {
  const onEndInput = vi.fn();
  const { field, onSubmitInput } = await render({ onEndInput });
  await paste(field()!, 'a\r\n\r\nb\r\n');
  expect(field()!.value).toBe('a\n\nb');
  expect(onSubmitInput).not.toHaveBeenCalled();
  await press(field()!, 'Enter');
  expect(onSubmitInput.mock.calls.map(([line]) => line)).toEqual(['a', '', 'b']);
  expect(field()!.value).toBe('');
  expect(onEndInput).not.toHaveBeenCalled();
});

it('still waits for Enter for a single pasted line with a trailing newline', async () => {
  const { field, onSubmitInput } = await render();
  await paste(field()!, '5 6\n');
  expect(onSubmitInput).not.toHaveBeenCalled();
  expect(field()!.value).toBe('5 6');
  await press(field()!, 'Enter');
  expect(onSubmitInput).toHaveBeenCalledExactlyOnceWith('5 6');
  expect(field()!.value).toBe('');
});

it('sends a draft before EOF on Ctrl+D', async () => {
  const onEndInput = vi.fn();
  const { host, field, onSubmitInput } = await render({ onEndInput });
  expect(host.querySelector('button')).toBeNull();
  await paste(field()!, '1\n2');
  await press(field()!, 'd', { ctrlKey: true });
  expect(onSubmitInput.mock.calls.map(([line]) => line)).toEqual(['1', '2']);
  expect(onEndInput).toHaveBeenCalledTimes(1);
  expect(onEndInput.mock.invocationCallOrder[0]).toBeGreaterThan(onSubmitInput.mock.invocationCallOrder[1]);
});
