import { describe, expect, it } from 'vitest';

import {
  isEndOfInputKey,
  isImeComposing,
  isSubmitLineKey,
  normalizeTerminalPaste,
} from './terminal-keys';

describe('isSubmitLineKey', () => {
  it('submits on a plain Enter', () => {
    expect(isSubmitLineKey({ key: 'Enter', keyCode: 13, isComposing: false })).toBe(true);
  });

  it('ignores the Enter that commits a Hangul syllable in Chromium', () => {
    expect(isSubmitLineKey({ key: 'Enter', keyCode: 229, isComposing: true })).toBe(false);
  });

  it('ignores it in Safari, where composition has already ended', () => {
    expect(isSubmitLineKey({ key: 'Enter', keyCode: 229, isComposing: false })).toBe(false);
  });

  it('ignores other keys', () => {
    expect(isSubmitLineKey({ key: 'a', keyCode: 65 })).toBe(false);
  });
});

describe('isImeComposing', () => {
  it('is false for ordinary typing', () => {
    expect(isImeComposing({ key: 'a', keyCode: 65, isComposing: false })).toBe(false);
  });
});

describe('isEndOfInputKey', () => {
  it('accepts Ctrl+D in either case', () => {
    expect(isEndOfInputKey({ key: 'd', ctrlKey: true })).toBe(true);
    expect(isEndOfInputKey({ key: 'D', ctrlKey: true })).toBe(true);
  });

  it('leaves Cmd+D and modified variants to the browser', () => {
    expect(isEndOfInputKey({ key: 'd', metaKey: true })).toBe(false);
    expect(isEndOfInputKey({ key: 'd', ctrlKey: true, metaKey: true })).toBe(false);
    expect(isEndOfInputKey({ key: 'd', ctrlKey: true, shiftKey: true })).toBe(false);
    expect(isEndOfInputKey({ key: 'd' })).toBe(false);
  });
});

describe('normalizeTerminalPaste', () => {
  it('reads Windows and old Mac line breaks as line breaks', () => {
    expect(normalizeTerminalPaste('1\r\n2\r3\r\n')).toBe('1\n2\n3');
  });

  it('removes only the final separator and keeps meaningful spaces and blank lines', () => {
    expect(normalizeTerminalPaste(' a \n\n b\n')).toBe(' a \n\n b');
    expect(normalizeTerminalPaste('a\n\n')).toBe('a\n');
  });

  it('leaves a single line unchanged except for a copied line terminator', () => {
    expect(normalizeTerminalPaste('1 2 3')).toBe('1 2 3');
    expect(normalizeTerminalPaste('42\n')).toBe('42');
  });
});
