// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { manualConfigSchema, type MultipleChoiceDefinition } from '@cove/shared';
import { ContentBasePathProvider } from '@/components/studio/content-base-path-provider';
import { ManualAuthorDialog } from './manual-author-dialog';

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
const api = vi.hoisted(() => ({ read: vi.fn(), upload: vi.fn(), capabilities: vi.fn(async () => ({ multipleChoice: true, shortAnswer: true })), save: vi.fn(async () => undefined) }));
const editor = vi.hoisted(() => vi.fn());
vi.mock('@/lib/manual-api', () => ({ manualApi: api }));
vi.mock('@/lib/config', () => ({ publicConfig: { guiEnabled: false } }));
vi.mock('./use-manual-translation', () => ({ useManualTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('@/components/editor/RichEditor', () => ({
  RichEditor: (props: { onImageUploadStateChange?: (state: { pending: boolean; error: boolean }) => void }) => {
    editor(props);
    const { onImageUploadStateChange } = props;
    return (
    <div>
      <button onClick={() => onImageUploadStateChange?.({ pending: true, error: false })}>start image</button>
      <button onClick={() => onImageUploadStateChange?.({ pending: false, error: true })}>failed image</button>
      <button onClick={() => onImageUploadStateChange?.({ pending: false, error: false })}>finish image</button>
    </div>
    );
  },
}));
vi.mock('./choice-fields', () => ({ ChoiceFields: ({ value, onChange, additionalSettings }: { value: MultipleChoiceDefinition; onChange: (value: MultipleChoiceDefinition) => void; additionalSettings: React.ReactNode }) => <div><button onClick={() => onChange({ ...value, question: 'What is 1 + 1?', options: value.options.map((option, index) => ({ ...option, content: index ? '3' : '2' })), correctOptionIds: [value.options[0]!.id] })}>complete essentials</button>{additionalSettings}</div> }));
const roots: Array<ReturnType<typeof createRoot>> = [];
afterEach(async () => { for (const root of roots.splice(0)) await act(() => root.unmount()); document.body.innerHTML = ''; vi.clearAllMocks(); });
it.each([undefined, 'Custom material name'])('saves a quiz using only its essentials (custom name: %s)', async (customName) => {
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host); roots.push(root);
  const onClose = vi.fn();
  await act(() => root.render(<ContentBasePathProvider academySlug="academy" surface="console"><ManualAuthorDialog target={{ academyId: '10000000-0000-4000-8000-000000000001', courseId: '10000000-0000-4000-8000-000000000002', lectureId: '10000000-0000-4000-8000-000000000003' }} type="MULTIPLE_CHOICE" onClose={onClose} onSaved={async () => undefined} /></ContentBasePathProvider>));
  await act(() => [...document.querySelectorAll<HTMLButtonElement>('button')].find(node => node.textContent === 'complete essentials')!.click());
  if (customName) {
    const input = document.querySelector<HTMLInputElement>('input[maxlength="128"]')!;
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')!.set!;
    await act(() => { setter.call(input, customName); input.dispatchEvent(new Event('input', { bubbles: true })); });
  }
  const save = [...document.querySelectorAll<HTMLButtonElement>('button')].find(node => node.textContent === 'save_activity')!;
  expect(save.disabled).toBe(false);
  await act(async () => save.click());
  expect(api.save).toHaveBeenCalledWith(expect.objectContaining({ title: customName ?? 'What is 1 + 1?', type: 'MULTIPLE_CHOICE', multipleChoice: expect.objectContaining({ question: 'What is 1 + 1?' }) }));
  expect(onClose).toHaveBeenCalledOnce();
});

it('preserves written-response images and keeps private attachments separate on save', async () => {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  roots.push(root);
  const target = { academyId: crypto.randomUUID(), courseId: crypto.randomUUID(), lectureId: crypto.randomUUID() };
  const material = { id: crypto.randomUUID(), title: 'Project', type: 'WRITTEN_RESPONSE' };
  const assets = [{ assetId: crypto.randomUUID(), name: 'diagram.png', byteSize: 100 }];
  const solutionAssets = [{ assetId: crypto.randomUUID(), name: 'answer.png', byteSize: 200 }];
  api.read.mockResolvedValueOnce({ config: {
    ...manualConfigSchema.parse({
      assets, solutionAssets, description: `<img src="cove-asset:${assets[0]!.assetId}">`,
      shortAnswer: { question: 'Why?', gradingMode: 'MANUAL', explanationEnabled: true, explanation: `<img src="cove-asset:${solutionAssets[0]!.assetId}">` },
    }),
    revision: 2,
  } });
  await act(async () => root.render(
    <ContentBasePathProvider academySlug="academy" surface="console">
      <ManualAuthorDialog target={target} material={material} type="WRITTEN_RESPONSE"
        onClose={vi.fn()} onSaved={async () => undefined} />
    </ContentBasePathProvider>,
  ));
  const save = [...document.querySelectorAll<HTMLButtonElement>('button')].find(node => node.textContent === 'save_activity')!;
  const imageButton = (text: string) => [...document.querySelectorAll('button')].find(b => b.textContent === text)!;
  await act(async () => imageButton('start image').click());
  expect(save.disabled).toBe(true);
  await act(async () => imageButton('failed image').click());
  expect(save.disabled).toBe(true);
  await act(async () => imageButton('finish image').click());
  expect(save.disabled).toBe(false);
  const answerButton = (text: string) => [...document.querySelectorAll('button')].filter(b => b.textContent === text)[1]!;
  const toggle = [...document.querySelectorAll('label')].find(node => node.textContent?.includes('write_explanation'))!.querySelector('input')!;
  await act(async () => answerButton('start image').click());
  expect(toggle.disabled).toBe(true);
  expect(save.disabled).toBe(true);
  await act(async () => answerButton('finish image').click());
  expect(toggle.disabled).toBe(false);
  expect(save.disabled).toBe(false);
  await act(async () => save.click());
  expect(api.save).toHaveBeenCalledWith(expect.objectContaining({ assets, solutionAssets, revision: 2 }));
});

it('accepts simultaneous clipboard pictures with the same name and drops only removed inline links', async () => {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  roots.push(root);
  const target = { academyId: crypto.randomUUID(), courseId: crypto.randomUUID(), lectureId: crypto.randomUUID() };
  const material = { id: crypto.randomUUID(), title: 'Directions', type: 'WRITTEN_RESPONSE' };
  const previous = { assetId: crypto.randomUUID(), name: 'old.png', byteSize: 100 };
  const other = { assetId: crypto.randomUUID(), name: 'data.csv', byteSize: 200 };
  api.read.mockResolvedValueOnce({ config: {
    ...manualConfigSchema.parse({ assets: [previous, other], description: `<img src="cove-asset:${previous.assetId}">` }),
    revision: 2,
  } });
  api.upload.mockImplementation(async (_, file: File) => ({ assetId: crypto.randomUUID(), name: file.name, byteSize: file.size }));
  await act(async () => root.render(
    <ContentBasePathProvider academySlug="academy" surface="console">
      <ManualAuthorDialog target={target} material={material} type="WRITTEN_RESPONSE"
        onClose={vi.fn()} onSaved={async () => undefined} />
    </ContentBasePathProvider>,
  ));
  const { onImageUpload, onChange } = editor.mock.lastCall![0];
  await act(async () => {
    const images = await Promise.all(['one', 'two', 'removed'].map(text =>
      onImageUpload(new File([text], 'image.png', { type: 'image/png' }))));
    onChange(images.slice(0, 2).map(src => `<img src="${src}">`).join(''));
  });
  const names = api.upload.mock.calls.map(([, file]) => file.name);
  expect(new Set(names).size).toBe(3);
  expect(names[0]).toBe('image.png');
  await act(async () => [...document.querySelectorAll('button')].find(b => b.textContent === 'save_activity')!.click());
  expect(api.save).toHaveBeenCalledWith(expect.objectContaining({
    assets: [other, expect.objectContaining({ name: names[0] }), expect.objectContaining({ name: names[1] })],
    solutionAssets: [],
  }));
});
