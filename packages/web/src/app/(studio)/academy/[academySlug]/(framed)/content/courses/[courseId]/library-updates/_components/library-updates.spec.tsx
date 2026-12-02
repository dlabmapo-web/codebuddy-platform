// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { LibraryUpdates, Version, changedLines } from './library-updates';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { LibrarySyncConflict, LibrarySyncConflictDetail } from '@cove/shared';
import { TestCaseReview } from '@/components/studio/test-case-comparison';
const api = vi.hoisted(() => ({ updates: vi.fn(), conflict: vi.fn(), resolve: vi.fn(), refresh: vi.fn(), replace: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: api.refresh, replace: api.replace }) }));
vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock('@/lib/orpc', () => ({ orpc: { academyLibrarySync: api } }));
vi.mock('@/i18n', () => ({ useLocale: () => 'en' }));
vi.mock('@/i18n/client/use-error-text', () => ({ useErrorText: () => String }));
vi.mock('@/components/studio/rich-text-frame', () => ({
  RichTextFrame: ({ content }: { content: string }) => (
    <div data-rich-text>{content}</div>
  ),
}));
const roots: ReturnType<typeof createRoot>[] = [];
afterEach(async () => {
  for (const root of roots.splice(0)) await act(() => root.unmount());
  document.body.innerHTML = '';
  vi.clearAllMocks();
});
async function show(
  unitKey: string,
  value: Parameters<typeof Version>[0]['value'],
  previous?: Parameters<typeof Version>[0]['value'],
) {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  roots.push(root);
  await act(() =>
    root.render(<Version label="Academy" unitKey={unitKey} value={value} previous={previous} />),
  );
  return host;
}
it('shows the solution title separately from editable code', async () => {
  const host = await show('exercise.solution:key', {
    kind: 'code',
    caption: 'Main solution',
    value: 'print(42)',
  });
  expect(host.querySelector('pre')?.textContent).toBe('print(42)');
  expect(host.textContent).toContain('Main solution');
});
it('shows test-case input and output without hiding fields inside a serialized object', async () => {
  const host = await show('exercise.testCase:key', {
    kind: 'json',
    value: { input: '1', expectedOutput: '2', visibility: 'HIDDEN' },
  });
  expect(host.querySelector('table')).toBeNull();
  expect([...host.querySelectorAll('pre')].map(node => node.getAttribute('aria-label'))).toEqual(['compare.case.input','compare.case.expectedOutput']);
  expect([...host.querySelectorAll('pre')].map(node => node.textContent)).toEqual(['1','2']);
  expect(host.textContent).toContain('compare.case.visibility_HIDDEN');
  expect(host.textContent).not.toContain('null');
  expect(host.querySelector('details')?.open).toBe(false);
});
it('shows structural sibling order as a numbered list', async () => {
  const host = await show('@order', {
    kind: 'json',
    value: ['Module › Lecture › A', 'Module › Lecture › B'],
  });
  expect([...host.querySelectorAll('li')].map((n) => n.textContent)).toEqual([
    'Module › Lecture › A',
    'Module › Lecture › B',
  ]);
});
it('keeps test-case field order stable and opens settings when a grading setting changed', async () => {
  const host = await show('exercise.testCase:key', {
    kind:'json',value:{weight:2,expectedOutput:'8\n10',softPenalty:null,input:'4\n5',comparator:'STDOUT',visibility:'SAMPLE'},
  }, {kind:'json',value:{input:'4\n5',expectedOutput:'8\n10',weight:1,visibility:'SAMPLE',comparator:'STDOUT'}});
  expect([...host.querySelectorAll('pre')].map(node=>node.textContent)).toEqual(['4\n5','8\n10']);
  expect(host.querySelector('details')?.open).toBe(true);
  expect(host.textContent).toContain('compare.case.settings_changed');
  expect(host.textContent).toContain('compare.case.comparator_STDOUT');
  expect(host.textContent).not.toContain('null');
});

it('starts with changes, separates the previous version, and can expand the unchanged context', async () => {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  roots.push(root);
  await act(() => root.render(<TestCaseReview
    ours={{kind: 'json', value: {input: 'header\n42\nfooter', expectedOutput: '84'}}}
    theirs={{kind: 'json', value: {input: 'header\n48\nfooter', expectedOutput: '96'}}}
    base={{kind: 'json', value: {input: 'header\n36\nfooter', expectedOutput: '72'}}}
  />));
  const button = (label: string) => [...host.querySelectorAll('button')].find(node => node.textContent === label)!;
  expect(button('compare.case.changes_only').getAttribute('aria-pressed')).toBe('true');
  expect([...host.querySelectorAll('mark')].map(node => node.textContent)).toEqual(['42', '48', '84', '96']);
  expect(host.textContent).not.toContain('header');
  await act(() => button('compare.case.full').click());
  expect(host.textContent).toContain('header');
  expect([...host.querySelectorAll('mark')].map(node => node.textContent)).toEqual(['42', '48', '84', '96']);
  await act(() => button('compare.case.show_previous').click());
  expect(host.querySelector('pre')?.textContent).toBe('header\n36\nfooter');
});

it('preserves access to both raw values when they exceed the inline diff budget', async () => {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  roots.push(root);
  const input = '0'.repeat(131_073);
  await act(() => root.render(<TestCaseReview
    ours={{kind: 'json', value: {input, expectedOutput: ''}}}
    theirs={{kind: 'json', value: {input: '1', expectedOutput: ''}}}
    base={{kind: 'unknown', value: null}}
  />));
  expect(host.textContent).toContain('compare.case.large_diff');
  expect(host.querySelector('pre')).toBeNull();
  await act(() => [...host.querySelectorAll('button')].find(node => node.textContent === 'compare.case.full')!.click());
  expect([...host.querySelectorAll('pre')].map(node => node.textContent)).toEqual([input, '1']);
});
it('distinguishes a missing item from an unknown historical base', async () => {
  expect(
    (await show('manual.file:x', { kind: 'absent', value: null })).textContent,
  ).toContain('compare.absent');
  expect(
    (await show('manual.file:x', { kind: 'unknown', value: null })).textContent,
  ).toContain('compare.unknown');
});
it('uses the rich-text frame for explanations and choice text', async () => {
  const host = await show('explanation.body', {
    kind: 'html',
    value: '<p>Changed lesson</p>',
  });
  expect(host.querySelector('[data-rich-text]')?.textContent).toBe(
    '<p>Changed lesson</p>',
  );
});

it('marks correct choice options and shows their wording', async () => {
  const host = await show('mc.structure', {
    kind: 'json',
    value: {
      options: [
        { key: 'a', content: 'Choice A', correct: false },
        { key: 'b', content: 'Choice B', correct: true },
      ],
    },
  });
  expect(host.querySelectorAll('[data-rich-text]')).toHaveLength(2);
  expect(host.textContent).toContain('Choice B');
  expect(host.textContent?.match(/compare.correct/g)).toHaveLength(1);
});
it('shows safe media metadata as an asset card', async () => {
  const host = await show('pdf.file', {
    kind: 'json',
    value: { assetId: 'asset', filename: 'notes.pdf', pages: 7, bytes: '1200' },
  });
  expect(host.querySelector('article')?.textContent).toContain('notes.pdf');
  expect(host.textContent).toContain('7');
});
it('renders video instructions as lesson text without exposing the image manifest', async () => {
  const host = await show('video.instructions', {kind:'json',value:{description:'<p>Watch the worked example.</p>',assets:[{assetId:'internal-asset-id'}]}});
  expect(host.querySelector('[data-rich-text]')?.textContent).toBe('<p>Watch the worked example.</p>');
  expect(host.textContent).not.toContain('internal-asset-id');
});
it('computes a changed code region without repeating unchanged context', () => {
  expect(changedLines('a\nb\nc', 'a\nx\nc')).toEqual({
    removed: 'b',
    added: 'x',
    truncated: false,
  });
  expect(changedLines('a\nc', 'a\nb\nc')).toEqual({
    removed: '',
    added: 'b',
    truncated: false,
  });
  expect(changedLines('x'.repeat(131073), 'a').truncated).toBe(true);
});

it('reviews one material with two explicit choices, without history or internal field keys', async () => {
  const conflict: LibrarySyncConflict = {
    id:'a',groupId:'a',nodeKey:'material-a',unitKey:'explanation.body',kind:'CONCURRENT_EDIT',
    path:['Module','Lecture','Explanation A'],materialType:'EXPLANATION',releaseNumber:2,
    message:null,reason:null,createdAt:'2026-11-18T00:00:00Z',actions:['ACCEPT_LIBRARY','KEEP_ACADEMY','MANUAL'],
  };
  const detail: LibrarySyncConflictDetail = {
    ...conflict,base:{kind:'html',value:'Original'},ours:{kind:'html',value:'Academy text'},
    theirs:{kind:'html',value:'Admin text'},expectedOursHash:'ours',expectedTheirsHash:'theirs',members:[],dependents:[],
  };
  api.conflict.mockResolvedValue(detail);
  api.resolve.mockResolvedValue({sync:null});
  api.updates.mockResolvedValue({sync:null,conflicts:[],runs:[]});
  const host=document.createElement('div');document.body.append(host);
  const root=createRoot(host);roots.push(root);
  await act(async()=>root.render(<QueryClientProvider client={new QueryClient()}><LibraryUpdates
    academyId="academy" courseId="course" canResolve nodeKey="material-a" courseHref="/academy/test/learn/courses/course"
    initial={{sync:null,conflicts:[conflict,{...conflict,id:'b',groupId:'b',nodeKey:'material-b',path:['Other material']}],runs:[]}}
  /></QueryClientProvider>));
  // React Query batches observer notifications onto the next task.
  await act(async()=>{await new Promise(resolve=>setTimeout(resolve,10));});
  expect(host.textContent).toContain('Academy text');expect(host.textContent).toContain('Admin text');
  expect(host.textContent).not.toContain('Other material');
  expect(host.textContent).not.toContain('explanation.body');
  expect(host.querySelector('[role="tablist"]')).toBeNull();
  const buttons=[...host.querySelectorAll('button')];
  expect(buttons.some(button=>button.textContent==='actions.MANUAL')).toBe(false);
  await act(async()=>buttons.find(button=>button.textContent==='actions.KEEP_ACADEMY')!.click());
  expect(api.resolve).toHaveBeenCalledWith(expect.objectContaining({action:'KEEP_ACADEMY',expectedOursHash:'ours',expectedTheirsHash:'theirs'}));
  expect(api.replace).toHaveBeenCalledWith('/academy/test/learn/courses/course');
});

it.each([true,false])('returns after a scoped review only when that material is finished (remaining here: %s)', async remainingHere => {
  const change: LibrarySyncConflict = {
    id:'one',groupId:'one',nodeKey:'material-a',unitKey:'exercise.description',kind:'CONCURRENT_EDIT',
    path:['Module','Problem'],materialType:'PROGRAMMING_EXERCISE',releaseNumber:2,
    message:null,reason:null,createdAt:'2026-11-18T00:00:00Z',actions:['ACCEPT_LIBRARY','KEEP_ACADEMY'],
  };
  const remaining = {...change,id:'two',groupId:'two',nodeKey:remainingHere?'material-a':'material-b',unitKey:'exercise.starterCode'};
  const details = (item: LibrarySyncConflict): LibrarySyncConflictDetail => ({...item,
    base:{kind:'text',value:'Original'},ours:{kind:'text',value:'Academy'},theirs:{kind:'text',value:'Admin'},
    expectedOursHash:'ours',expectedTheirsHash:'theirs',members:[],dependents:[],
  });
  api.conflict.mockImplementation(async({conflictId}:{conflictId:string})=>details(conflictId==='one'?change:remaining));
  api.resolve.mockResolvedValue({sync:null});
  api.updates.mockResolvedValue({sync:null,conflicts:[remaining],runs:[]});
  const host=document.createElement('div');document.body.append(host);
  const root=createRoot(host);roots.push(root);
  await act(async()=>root.render(<QueryClientProvider client={new QueryClient()}><LibraryUpdates
    academyId="academy" courseId="course" canResolve nodeKey="material-a" courseHref="/academy/test/learn/courses/course"
    initial={{sync:null,conflicts:[change,remaining],runs:[],detail:details(change)}}
  /></QueryClientProvider>));
  await act(async()=>[...host.querySelectorAll('button')].find(button=>button.textContent==='actions.ACCEPT_LIBRARY')!.click());
  if(remainingHere){
    expect(api.replace).not.toHaveBeenCalled();
    expect(host.textContent).toContain('fields.starterCode');
  } else expect(api.replace).toHaveBeenCalledWith('/academy/test/learn/courses/course');
});
