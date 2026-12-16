// @vitest-environment happy-dom
import { arduinoProject, exerciseProjectIssues, type ExerciseProject } from '@cove/shared';
import { act, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';

import { contextToDraft, withSubmissionPolicy } from '../_lib/exercise-draft';
import { ProjectEditor } from './project-editor';
import { SubmissionPolicyEditor } from './submission-policy-editor';

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('@/components/programming-review/use-review-translation', () => ({ useReviewTranslation: () => (key: string) => key }));
vi.mock('next/dynamic', () => ({ default: () => function Editor({ value, language }: { value: string; language: string }) {
  return <pre data-language={language}>{value}</pre>;
} }));
vi.mock('@/lib/monaco/theme', () => ({ EDITOR_FONT_FAMILY: 'monospace', registerPaircodeTheme: () => {} }));

const roots: ReturnType<typeof createRoot>[] = [];
function mount() {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  roots.push(root);
  return root;
}

afterEach(async () => {
  for (const root of roots.splice(0)) await act(() => root.unmount());
  vi.unstubAllGlobals();
  document.body.innerHTML = '';
});

function button(text: string) {
  return [...document.querySelectorAll('button')].find((item) => item.textContent === text)!;
}

it('keeps the fixed Arduino entry point writable and protects headers when loading a starter', async () => {
  const header = { path: 'pins.h', content: 'const int pin = 8;', readOnly: true, hidden: false, openByDefault: true };
  const project = arduinoProject();
  project.files.push(header);
  let current: ExerciseProject = project;
  function Editor() {
    const [value, setValue] = useState(project);
    return <ProjectEditor language="ARDUINO" editable project={value} onChange={(next) => {
      current = next;
      setValue(next);
    }} />;
  }
  const root = mount();
  await act(() => root.render(<Editor />));
  expect(document.querySelector('pre')?.dataset.language).toBe('cpp');
  expect(document.querySelector('input[type="checkbox"]')).toBeNull();
  expect(document.body.textContent).not.toContain('g++');
  await act(() => button('arduino.lcd').click());
  expect(current.files[0].content).toContain('lcd.init()');
  expect(current.files[1]).toEqual(header);
  expect(exerciseProjectIssues(current, 'ARDUINO')).toEqual([]);
  const confirm = vi.fn(() => false);
  vi.stubGlobal('confirm', confirm);
  await act(() => button('arduino.blank').click());
  expect(current.files[0].content).toContain('lcd.init()');
  confirm.mockReturnValue(true);
  await act(() => button('arduino.blank').click());
  expect(current.files[0].content).toBe('');
  await act(() => button('pins.h').click());
  expect(document.querySelector('pre')?.textContent).toBe(header.content);
  const lock = [...document.querySelectorAll('label')].find((item) => item.textContent === 'read_only')?.querySelector('input');
  expect(lock?.checked).toBe(true);
  await act(() => lock!.click());
  expect(current.files[1].readOnly).toBe(false);
  expect(current.sources).toEqual(['sketch.ino']);
  expect(exerciseProjectIssues(current, 'ARDUINO')).toEqual([]);
});

it('keeps manual and practice as the only two reachable modes with the keyboard', async () => {
  const initial = contextToDraft({
    course: { id: '10000000-0000-4000-8000-000000000001', title: 'Course', language: 'ARDUINO', aiTeacherEnabled: false },
    module: { id: '20000000-0000-4000-8000-000000000001', title: 'Module' },
    lecture: { id: '30000000-0000-4000-8000-000000000001', title: 'Lecture' },
    material: null,
  });
  function Editor({ exam = false }) {
    const [draft, setDraft] = useState(initial);
    return <SubmissionPolicyEditor exam={exam} draft={draft} editable
      onChange={(policy) => setDraft(withSubmissionPolicy(draft, policy))}
      onAssessmentChange={(manualAssessment) => setDraft({ ...draft, manualAssessment })} />;
  }
  const root = mount();
  await act(() => root.render(<Editor />));
  const modes = document.querySelectorAll<HTMLButtonElement>('[role="radio"]');
  expect(modes.length).toBe(2);
  expect(modes[1].getAttribute('aria-checked')).toBe('true');
  expect(document.querySelector<HTMLInputElement>('input[type=checkbox]')?.checked).toBe(true);
  await act(() => { modes[1].dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true })); });
  expect(modes[0].getAttribute('aria-checked')).toBe('true');
  expect(document.querySelector('input[type=checkbox]')).toBeNull();
  await act(() => { modes[0].dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true })); });
  expect(modes[1].getAttribute('aria-checked')).toBe('true');
  await act(() => root.render(<Editor exam />));
  const examModes = document.querySelectorAll('[role="radio"]');
  expect(examModes.length).toBe(1);
  expect(examModes[0].getAttribute('aria-checked')).toBe('true');
});
