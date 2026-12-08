// @vitest-environment happy-dom
import type { AnyExtension } from '@tiptap/react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ extensions: [] as unknown[] }));
vi.mock('@/i18n', () => ({ useLocale: () => 'en' }));
vi.mock('@tiptap/react', async (original) => ({
  ...await original<typeof import('@tiptap/react')>(),
  useEditor: (options: { extensions: unknown[] }) => {
    state.extensions = options.extensions;
    return { isActive: () => false, getAttributes: () => ({}) };
  },
  EditorContent: () => <div />,
}));
import { Editor } from '@tiptap/react';
import { RichEditor } from './RichEditor';

function pictureLines(html: string) {
  const body = new DOMParser().parseFromString(html, 'text/html').body;
  return [...body.children].map((line) => ({
    tag: line.tagName,
    text: line.textContent,
    pictures: [...line.querySelectorAll('img')].map((image) => image.getAttribute('src')),
  }));
}

it('keeps pictures in the line with the text, as Elice shows them', () => {
  renderToStaticMarkup(<RichEditor value="" onChange={() => {}} />);
  const editor = new Editor({
    extensions: state.extensions as AnyExtension[],
    content: '<p>Look <img src="a.png"> here</p><img src="b.png"><img src="c.png">',
  });
  // A picture inside a sentence stays there instead of splitting it, and two
  // stored pictures in a row share one line.
  expect(pictureLines(editor.getHTML())).toEqual([
    { tag: 'P', text: 'Look  here', pictures: ['a.png'] },
    { tag: 'P', text: '', pictures: ['b.png', 'c.png'] },
  ]);
  editor.destroy();
});
