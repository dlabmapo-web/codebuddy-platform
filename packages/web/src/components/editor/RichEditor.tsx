'use client';

import { hasExplanationContent, lessonCalloutTones } from '@cove/shared';
import dynamic from 'next/dynamic';
import { insertLessonVideo, LessonDocument, LessonVideoNode } from './lesson-video-node';
import { LessonVideoReads } from '@/components/video/lesson-video';
import { useLessonVideoAuthoring } from '@/components/video/lesson-video-target';
import { LessonCallout } from './lesson-callout';
import { CodeExample } from './code-example';
import { ChoiceSelector } from '@/components/studio/choice-selector';
import { useEditorTranslation } from './use-editor-translation';
import { usePrivateImageResolver } from './private-image-context';
import { LessonImageError, prepareLessonImage } from '@/lib/lesson-images';
import { openRichTextLink } from '@/lib/open-rich-text-link';
import { useEditor, EditorContent, NodeViewWrapper, ReactNodeViewRenderer } from '@tiptap/react';
import type { NodeViewProps } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import ImageBase from '@tiptap/extension-image';
import { Table } from '@tiptap/extension-table';
import { TableRow } from '@tiptap/extension-table';
import { TableHeader } from '@tiptap/extension-table';
import { TableCell } from '@tiptap/extension-table';
import Color from '@tiptap/extension-color';
import { TextStyle } from '@tiptap/extension-text-style';
import Underline from '@tiptap/extension-underline';
import Highlight from '@tiptap/extension-highlight';
import TextAlign from '@tiptap/extension-text-align';
import Link from '@tiptap/extension-link';
import Placeholder from '@tiptap/extension-placeholder';
import { mergeAttributes } from '@tiptap/react';
import { useEffect, useRef, useCallback, useState } from 'react';
import {
  Code2, Bold, Italic, UnderlineIcon, Strikethrough, AlignLeft, AlignCenter, AlignRight,
  List, ListOrdered, Table as TableIcon, ImageIcon, Link as LinkIcon,
  Minus, Highlighter, Type, Undo, Redo,
  ArrowDownToLine, ArrowUpToLine, ArrowLeftToLine, ArrowRightToLine,
  Trash2, Video, TableCellsMerge, TableCellsSplit,
} from 'lucide-react';

const LessonVideoDialog = dynamic(() => import('@/components/video/lesson-video-dialog').then((module) => module.LessonVideoDialog), { ssr: false });

// ─── Resizable Image NodeView ─────────────────────────────────────────────────

function ResizableImageView({ node, updateAttributes, selected }: NodeViewProps) {
  const { t } = useEditorTranslation();
  const { src, alt, width } = node.attrs as { src: string; alt?: string; width?: number };
  const resolvePrivate=usePrivateImageResolver();
  const [resolvedSrc,setResolvedSrc]=useState(src.startsWith('cove-asset:')?'':src);
  useEffect(()=>{let active=true;if(src.startsWith('cove-asset:')&&resolvePrivate)void resolvePrivate(src).then(url=>{if(active)setResolvedSrc(url);}).catch(()=>{if(active)setResolvedSrc('');});else setResolvedSrc(src);return ()=>{active=false;};},[src,resolvePrivate]);
  const containerRef = useRef<HTMLDivElement>(null);
  const startX = useRef(0);
  const startW = useRef(0);
  const [hovering, setHovering] = useState(false);

  const onHandleMouseDown = useCallback((e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    startX.current = e.clientX;
    startW.current = containerRef.current?.offsetWidth ?? (width ?? 400);

    const onMove = (me: MouseEvent) => {
      const newW = Math.max(60, startW.current + (me.clientX - startX.current));
      updateAttributes({ width: newW });
    };
    const onUp = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  }, [updateAttributes, width]);

  return (
    <NodeViewWrapper
      as="span"
      className="cove-editor-image"
      style={{ display: 'inline-block', position: 'relative', maxWidth: '100%', lineHeight: 0, verticalAlign: 'middle' }}
      onMouseEnter={() => setHovering(true)}
      onMouseLeave={() => setHovering(false)}
    >
      <span ref={containerRef as React.RefObject<HTMLSpanElement>} style={{ display: 'inline-block', position: 'relative' }}>
        <img
          src={resolvedSrc || undefined}
          alt={alt ?? ''}
          crossOrigin="anonymous"
          style={{
            width: width ? `${width}px` : 'auto',
            maxWidth: '100%',
            borderRadius: 6,
            display: 'block',
            outline: selected ? '2px solid #1B64DA' : (hovering ? '2px solid #93C5FD' : 'none'),
            outlineOffset: 2,
          }}
          draggable={false}
        />
        {(hovering || selected) && (
          <>
            {/* right drag handle */}
            <span
              onMouseDown={onHandleMouseDown}
              style={{
                position: 'absolute', right: -6, top: '50%', transform: 'translateY(-50%)',
                width: 12, height: 36, borderRadius: 6,
                background: '#1B64DA', cursor: 'ew-resize',
                display: 'flex', alignItems: 'center', justifyContent: 'center',
                boxShadow: '0 1px 4px rgba(0,0,0,0.25)',
              }}
              title={t('resize_image')}
            >
              <span style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                {[0,1,2].map(i => (
                  <span key={i} style={{ width: 2, height: 2, borderRadius: '50%', background: 'white' }} />
                ))}
              </span>
            </span>
            {/* width badge */}
            {width && (
              <span style={{
                position: 'absolute', bottom: 6, right: 14,
                background: 'rgba(0,0,0,0.55)', color: '#fff',
                fontSize: 10, padding: '1px 5px', borderRadius: 4,
              }}>
                {width}px
              </span>
            )}
          </>
        )}
      </span>
    </NodeViewWrapper>
  );
}

const ResizableImage = ImageBase.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      width: {
        default: null,
        parseHTML: el => {
          const w = el.getAttribute('width') ?? el.style.width?.replace('px', '');
          return w ? parseInt(w, 10) : null;
        },
        renderHTML: attrs => attrs.width ? { width: attrs.width, style: `width:${attrs.width}px` } : {},
      },
    };
  },
  renderHTML({ HTMLAttributes }) {
    return ['img', mergeAttributes(this.options.HTMLAttributes, HTMLAttributes)];
  },
  addNodeView() {
    return ReactNodeViewRenderer(ResizableImageView);
  },
});

// ─── Toolbar helpers ──────────────────────────────────────────────────────────

function ToolBtn({
  onClick, active, title, children, danger, disabled,
}: {
  onClick: () => void; active?: boolean; title: string;
  children: React.ReactNode; danger?: boolean; disabled?: boolean;
}) {
  return (
    <button
      type="button"
      onMouseDown={(e) => { e.preventDefault(); if (!disabled) onClick(); }}
      title={title}
      disabled={disabled}
      className="flex items-center justify-center rounded transition-colors shrink-0"
      style={{
        width: 28, height: 28,
        backgroundColor: danger ? '#FEF2F2' : active ? '#EFF6FF' : 'transparent',
        color: danger ? '#DC2626' : active ? '#1B64DA' : '#5A6270',
        opacity: disabled ? 0.35 : 1,
        cursor: disabled ? 'not-allowed' : 'pointer',
      }}
    >
      {children}
    </button>
  );
}

function Divider() {
  return <div className="shrink-0" style={{ width: 1, height: 20, backgroundColor: '#D1D5DB', margin: '0 3px' }} />;
}

// ─── Props ────────────────────────────────────────────────────────────────────

type Props = {
  value: string;
  onChange: (html: string) => void;
  placeholder?: string;
  minHeight?: number;
  onImageUpload?: (file: File) => Promise<string>;
  onImageUploadStateChange?: (state: { pending: boolean; error: boolean }) => void;
  editable?: boolean;
  codeExamples?: boolean;
  /** Offers videos, uploaded to the lesson `LessonVideoAuthoringProvider` names. */
  videos?: boolean;
  openLinksInNewTab?: boolean;
};

const FONT_SIZES = ['12', '14', '16', '18', '20', '24', '28', '32'];
const COLORS = [
  { value: '#16181D', name: 'black' },
  { value: '#DC2626', name: 'red' },
  { value: '#D97706', name: 'orange' },
  { value: '#16A34A', name: 'green' },
  { value: '#1B64DA', name: 'blue' },
  { value: '#7C3AED', name: 'purple' },
  { value: '#DB2777', name: 'pink' },
  { value: '#6B7280', name: 'gray' },
] as const;

// ─── Main Component ───────────────────────────────────────────────────────────

export function RichEditor({ value, onChange, onImageUpload, onImageUploadStateChange, editable = true, codeExamples = false, videos = false, openLinksInNewTab = false, placeholder, minHeight = 280 }: Props) {
  const { t } = useEditorTranslation();
  const editorPlaceholder = placeholder ?? t('placeholder');
  const imageInputRef = useRef<HTMLInputElement>(null);
  const [uploadError,setUploadError]=useState("");
  const uploadFiles = useRef<(files: File[]) => void>(() => {});
  const pendingUploads = useRef(0);
  const videoAuthoring = useLessonVideoAuthoring();
  const canAddVideo = videos && Boolean(videoAuthoring);
  const [videoDialog, setVideoDialog] = useState<{ file?: File } | null>(null);
  const openVideoFile = useRef<(files: File[]) => boolean>(() => false);
  const [inTable, setInTable] = useState(false);

  const editor = useEditor({
    extensions: [
      LessonDocument,
      LessonVideoNode,
      StarterKit.configure({ document: false, link: false, underline: false, ...(codeExamples ? { codeBlock: false } : {}) }),
      ...(codeExamples ? [CodeExample, LessonCallout] : []),
      Underline,
      TextStyle,
      Color,
      Highlight.configure({ multicolor: true }),
      TextAlign.configure({ types: ['heading', 'paragraph'] }),
      ResizableImage.configure({
        // Pictures flow with the text, as on Elice: two in a row sit side by
        // side, and a picture can share a line with words. Stored top-level
        // pictures are wrapped in a paragraph when they are next edited.
        inline: true,
        // COEP `require-corp` needs cross-origin images to use CORS. Uploaded
        // problem assets are public Supabase Storage URLs, so anonymous is
        // both sufficient and avoids sending credentials to the asset host.
        HTMLAttributes: { crossorigin: 'anonymous' },
      }),
      Table.configure({ resizable: true }),
      TableRow,
      TableHeader,
      TableCell,
      Link.configure({
        openOnClick: false,
        HTMLAttributes: { target: '_blank', rel: 'noopener noreferrer', style: 'color:#1B64DA;text-decoration:underline;' },
      }),
      Placeholder.configure({ placeholder: editorPlaceholder }),
    ],
    immediatelyRender: false,
    editable,
    content: value,
    onUpdate({ editor }) {
      onChange(editor.getHTML());
      setInTable(editor.isActive('table'));
    },
    onSelectionUpdate({ editor }) {
      setInTable(editor.isActive('table'));
    },
    editorProps: {
      handleDOMEvents: {
        click: (view, event) => openLinksInNewTab && openRichTextLink(event, view.dom),
      },
      handlePaste: (_view, event) => {
        if (openVideoFile.current([...(event.clipboardData?.files ?? [])])) { event.preventDefault(); return true; }
        const files = [...(event.clipboardData?.files ?? [])].filter(file => file.type.startsWith('image/'));
        if (!onImageUpload || !editable || !files.length) return false;
        event.preventDefault(); uploadFiles.current(files); return true;
      },
      handleDrop: (_view, event) => {
        if (openVideoFile.current([...(event.dataTransfer?.files ?? [])])) { event.preventDefault(); return true; }
        const files = [...(event.dataTransfer?.files ?? [])].filter(file => file.type.startsWith('image/'));
        if (!onImageUpload || !editable || !files.length) return false;
        event.preventDefault(); uploadFiles.current(files); return true;
      },
      attributes: {
        ...(openLinksInNewTab ? { 'data-open-links-in-new-tab': '' } : {}),
        style: `min-height: ${minHeight}px; padding: 16px; outline: none; font-size: 15px; line-height: 1.8; color: var(--ink); background: var(--card);`,
      },
    },
  });

  useEffect(() => {
    if (editor && value !== editor.getHTML()) {
      editor.commands.setContent(value, { emitUpdate: false });
    }
  }, [value, editor]);

  useEffect(() => { editor?.setEditable(editable); }, [editor, editable]);

  // Only an editor given an uploader can take pictures; v2 has no generic upload route.
  const uploadImage = useCallback(async (file: File) => {
    if (!editor || !onImageUpload) return;
    // A laptop photo is shrunk and a non-ASCII name made safe before upload;
    // the original name stays as the alt text.
    pendingUploads.current += 1;
    setUploadError("");
    onImageUploadStateChange?.({ pending: true, error: false });
    let failed = false;
    try {
      const prepared = await prepareLessonImage(file);
      const src = await onImageUpload(prepared);
      if (!editor.isDestroyed) editor.chain().focus().setImage({ src, alt: file.name }).run();
    } catch (error) { failed = true; throw error; }
    finally { pendingUploads.current -= 1; onImageUploadStateChange?.({ pending: pendingUploads.current > 0, error: failed }); }
  }, [editor, onImageUpload, onImageUploadStateChange]);

  const handleImageChange = useCallback(async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      try { setUploadError(""); await uploadImage(file); }
      catch (error) {
        setUploadError(error instanceof LessonImageError
          ? t(error.reason === 'too-large' ? 'image_too_large' : 'image_too_large_unshrinkable')
          : error instanceof Error ? error.message : t("image_upload_failed"));
      }
    }
    e.target.value = '';
  }, [uploadImage, t]);

  uploadFiles.current = (files) => { void (async () => {
    for (const file of files) {
      try { await uploadImage(file); }
      catch (error) { setUploadError(error instanceof LessonImageError ? t(error.reason === 'too-large' ? 'image_too_large' : 'image_too_large_unshrinkable') : t('image_upload_failed')); break; }
    }
  })(); };

  // A video file needs its upload dialog; it is never written into the text.
  openVideoFile.current = (files) => {
    const file = files.find((entry) => entry.type.startsWith('video/'));
    if (!file || !canAddVideo || !editable) return false;
    setVideoDialog({ file });
    return true;
  };

  const setLink = useCallback(() => {
    const url = window.prompt(t('link_prompt'));
    if (!url) return;
    editor?.chain().focus().setLink({ href: url }).run();
  }, [editor, t]);

  const setFontSize = useCallback((size: string) => {
    editor?.chain().focus().setMark('textStyle', { fontSize: `${size}px` }).run();
  }, [editor]);

  if (!editor) return null;

  function toggleCodeExample() {
    if (!editor) return;
    editor.chain().toggleCodeBlock({ language: 'python' }).run();
    // Resolve the caret after the React code view mounts, even if the editor already has focus.
    editor.commands.focus(editor.state.selection.from);
  }

  return (
    <div className="rounded-xl overflow-hidden" style={{ border: '1px solid #E5E8EC' }}>

      {/* ── Main Toolbar ─────────────────────────────────────────────────── */}
      <div
        className="flex flex-wrap items-center gap-0.5 px-3 py-2 bg-card"
        style={{ borderBottom: '1px solid #E5E8EC' }}
      >
        <ToolBtn onClick={() => editor.chain().focus().undo().run()} title={t('undo')}><Undo size={14} /></ToolBtn>
        <ToolBtn onClick={() => editor.chain().focus().redo().run()} title={t('redo')}><Redo size={14} /></ToolBtn>
        <Divider />

        <ChoiceSelector
          label={t('font_size')}
          className="h-8 w-20 shrink-0 bg-card px-2 text-xs"
          selectedId={editor.getAttributes('textStyle').fontSize?.replace('px', '') ?? ''}
          list={[{ id: '', name: t('size'), disabled: true }, ...FONT_SIZES.map((size) => ({ id: String(size), name: `${size}px`, disabled: false }))]}
          onSelect={(item) => setFontSize(item.id)}
          onCloseAutoFocus={(event) => { event.preventDefault(); editor.commands.focus(); }}
        />
        <Divider />

        <ToolBtn onClick={() => editor.chain().focus().toggleBold().run()} active={editor.isActive('bold')} title={t('bold')}><Bold size={14} /></ToolBtn>
        <ToolBtn onClick={() => editor.chain().focus().toggleItalic().run()} active={editor.isActive('italic')} title={t('italic')}><Italic size={14} /></ToolBtn>
        <ToolBtn onClick={() => editor.chain().focus().toggleUnderline().run()} active={editor.isActive('underline')} title={t('underline')}><UnderlineIcon size={14} /></ToolBtn>
        <ToolBtn onClick={() => editor.chain().focus().toggleStrike().run()} active={editor.isActive('strike')} title={t('strikethrough')}><Strikethrough size={14} /></ToolBtn>
        <Divider />

        <div className="flex items-center gap-0.5 shrink-0" title={t('text_color')}>
          <Type size={12} style={{ color: '#9CA3AF' }} />
          {COLORS.map(({ value: color, name }) => (
            // The dot is small; the button around it is a full target.
            <button
              key={color}
              type="button"
              aria-label={`${t('text_color')}: ${t(`color.${name}`)}`}
              onMouseDown={(e) => { e.preventDefault(); editor.chain().focus().setColor(color).run(); }}
              onKeyDown={(e) => { if (e.key !== 'Enter' && e.key !== ' ') return; e.preventDefault(); editor.chain().focus().setColor(color).run(); }}
              className="grid size-6 shrink-0 place-items-center rounded-full focus-visible:outline-2 focus-visible:outline-brand"
              title={t(`color.${name}`)}
            >
              <span aria-hidden className="rounded-full" style={{ width: 15, height: 15, backgroundColor: color, boxShadow: '0 0 0 1.5px var(--border)' }} />
            </button>
          ))}
        </div>
        <Divider />

        <ToolBtn onClick={() => editor.chain().focus().toggleHighlight({ color: '#FEF08A' }).run()} active={editor.isActive('highlight')} title={t('highlight')}><Highlighter size={14} /></ToolBtn>
        <Divider />

        <ToolBtn onClick={() => editor.chain().focus().setTextAlign('left').run()} active={editor.isActive({ textAlign: 'left' })} title={t('align_left')}><AlignLeft size={14} /></ToolBtn>
        <ToolBtn onClick={() => editor.chain().focus().setTextAlign('center').run()} active={editor.isActive({ textAlign: 'center' })} title={t('align_center')}><AlignCenter size={14} /></ToolBtn>
        <ToolBtn onClick={() => editor.chain().focus().setTextAlign('right').run()} active={editor.isActive({ textAlign: 'right' })} title={t('align_right')}><AlignRight size={14} /></ToolBtn>
        <Divider />

        <ToolBtn onClick={() => editor.chain().focus().toggleBulletList().run()} active={editor.isActive('bulletList')} title={t('bullet_list')}><List size={14} /></ToolBtn>
        <ToolBtn onClick={() => editor.chain().focus().toggleOrderedList().run()} active={editor.isActive('orderedList')} title={t('numbered_list')}><ListOrdered size={14} /></ToolBtn>
        {codeExamples ? <><Divider /><select aria-label={t('insert_banner')} value="" disabled={!editable} className="max-w-36 rounded border border-border bg-card px-2 py-1 text-xs text-ink" onChange={event => { const tone = lessonCalloutTones.find(tone => tone === event.target.value); if (tone) editor.chain().focus().insertContent({ type: 'lessonCallout', attrs: { tone }, content: [{ type: 'text', text: t(`banner_${tone}`) }] }).run(); }}><option value="">{t('insert_banner')}</option>{lessonCalloutTones.map(tone => <option key={tone} value={tone}>{t(`banner_${tone}`)}</option>)}</select>
        <button type="button" title={t('add_file')} disabled={!editable} className="h-7 shrink-0 whitespace-nowrap rounded border border-border bg-card px-2 text-xs text-ink hover:bg-canvas disabled:cursor-not-allowed disabled:opacity-35" onMouseDown={event => { event.preventDefault(); if (editable) editor.chain().focus().insertContent('<pre data-language="javascript" data-filename="script.js"><code class="language-javascript">// JavaScript</code></pre><p></p>').run(); }}>{t('add_file')}</button></> : null}
        {codeExamples ? <ToolBtn onClick={toggleCodeExample} active={editor.isActive('codeBlock')} title={t('code_example')}><Code2 size={16} /></ToolBtn> : null}
        <ToolBtn onClick={() => editor.chain().focus().setHorizontalRule().run()} title={t('divider')}><Minus size={14} /></ToolBtn>
        <Divider />

        <ToolBtn
          onClick={() => editor.chain().focus().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run()}
          title={t('insert_table')}
        >
          <TableIcon size={14} />
        </ToolBtn>
        <ToolBtn onClick={setLink} active={editor.isActive('link')} title={t('insert_link')}><LinkIcon size={14} /></ToolBtn>
        {onImageUpload && <ToolBtn onClick={() => imageInputRef.current?.click()} title={t('attach_image')}><ImageIcon size={14} /></ToolBtn>}
        {canAddVideo && <ToolBtn onClick={() => setVideoDialog({})} disabled={!editable} title={t('add_video')}><Video size={16} /></ToolBtn>}
      </div>

      {/* ── Table Context Toolbar ─────────────────────────────────────────── */}
      {inTable && (
        <div
          className="flex items-center gap-0.5 px-3 py-1.5 overflow-x-auto"
          style={{ borderBottom: '1px solid #BFDBFE', background: '#EFF6FF' }}
        >
          {/* label */}
          <span className="shrink-0 flex items-center gap-1 mr-1" style={{ fontSize: 11, color: '#1B64DA', fontWeight: 700 }}>
            <TableIcon size={12} />
            {t('edit_table')}
          </span>

          {/* row section */}
          <span className="shrink-0" style={{ fontSize: 10, color: '#93C5FD', marginRight: 1 }}>{t('row')}</span>
          <ToolBtn onClick={() => editor.chain().focus().addRowBefore().run()} title={t('row_before')}>
            <ArrowUpToLine size={13} />
          </ToolBtn>
          <ToolBtn onClick={() => editor.chain().focus().addRowAfter().run()} title={t('row_after')}>
            <ArrowDownToLine size={13} />
          </ToolBtn>
          <ToolBtn onClick={() => editor.chain().focus().deleteRow().run()} title={t('delete_row')} danger>
            <Trash2 size={12} />
          </ToolBtn>

          <Divider />

          {/* col section */}
          <span className="shrink-0" style={{ fontSize: 10, color: '#93C5FD', marginRight: 1 }}>{t('column')}</span>
          <ToolBtn onClick={() => editor.chain().focus().addColumnBefore().run()} title={t('column_before')}>
            <ArrowLeftToLine size={13} />
          </ToolBtn>
          <ToolBtn onClick={() => editor.chain().focus().addColumnAfter().run()} title={t('column_after')}>
            <ArrowRightToLine size={13} />
          </ToolBtn>
          <ToolBtn onClick={() => editor.chain().focus().deleteColumn().run()} title={t('delete_column')} danger>
            <Trash2 size={12} />
          </ToolBtn>

          <Divider />

          {/* cell section */}
          <span className="shrink-0" style={{ fontSize: 10, color: '#93C5FD', marginRight: 1 }}>{t('cell')}</span>
          <ToolBtn onClick={() => editor.chain().focus().mergeCells().run()} title={t('merge_cells')}>
            <TableCellsMerge size={13} />
          </ToolBtn>
          <ToolBtn onClick={() => editor.chain().focus().splitCell().run()} title={t('split_cell')}>
            <TableCellsSplit size={13} />
          </ToolBtn>

          <Divider />

          {/* delete table */}
          <ToolBtn onClick={() => editor.chain().focus().deleteTable().run()} title={t('delete_table')} danger>
            <Trash2 size={13} />
          </ToolBtn>
          <span className="shrink-0" style={{ fontSize: 11, color: '#DC2626', fontWeight: 600 }}>{t('delete_table_label')}</span>
        </div>
      )}

      {uploadError ? <div role="alert" className="flex items-center gap-3 bg-danger/10 px-4 py-3 text-sm text-danger"><p className="flex-1">{uploadError}</p><button type="button" onClick={() => { setUploadError(''); onImageUploadStateChange?.({ pending: pendingUploads.current > 0, error: false }); }} className="font-semibold underline">{t('dismiss_error')}</button></div> : null}
      {onImageUpload && <input ref={imageInputRef} type="file" accept="image/png,image/jpeg,image/gif,image/webp,image/avif,image/bmp,image/svg+xml,.png,.jpg,.jpeg,.gif,.webp,.avif,.bmp,.svg" className="hidden" onChange={handleImageChange} />}

      {codeExamples && !hasExplanationContent(value) ? <div className="flex flex-wrap gap-2 border-b border-border bg-canvas p-3">
        <button type="button" disabled={!editable} className="rounded-lg border border-border bg-card px-3 py-2 text-sm font-semibold text-brand" onClick={() => editor.commands.setContent(`<div data-callout="practice">${t('practice_prompt')}</div><pre data-language="html" data-filename="index.html"><code class="language-html">&lt;h1&gt;Hello, web!&lt;/h1&gt;</code></pre><h2>${t('expected_result')}</h2><p>${t('image_placeholder')}</p>`)}>{t('practice_template')}</button>
        <button type="button" disabled={!editable} className="rounded-lg border border-border bg-card px-3 py-2 text-sm font-semibold text-brand" onClick={() => editor.commands.setContent(`<div data-callout="mission">${t('mission_prompt')}</div><h2>${t('mission_question')}</h2><p></p><h2>${t('expected_result')}</h2><p>${t('image_placeholder')}</p>`)}>{t('mission_template')}</button>
      </div> : null}
      <div className="bg-card">
        <LessonVideoReads html={value}><EditorContent editor={editor} /></LessonVideoReads>
      </div>
      {videoDialog && videoAuthoring ? <LessonVideoDialog authoring={videoAuthoring} file={videoDialog.file} onClose={() => setVideoDialog(null)}
        onInsert={(video) => { insertLessonVideo(editor, video); setVideoDialog(null); }} /> : null}

      <style>{`
        .tiptap [data-callout="practice"] { background: var(--lesson-practice); color: var(--on-lesson-callout); }
        .tiptap [data-callout="mission"] { background: var(--lesson-mission); color: var(--on-lesson-callout); }
        .tiptap [data-callout="note"] { background: var(--canvas); color: var(--ink); }
        .tiptap [data-callout="warning"] { background: color-mix(in srgb, var(--warning) 14%, transparent); color: var(--ink); }
        /* ── editor typography ─────────────────────────── */
        .tiptap p { margin: 0.4em 0; }
        .tiptap h1 { font-size: 1.6em; font-weight: 700; margin: 0.8em 0 0.4em; }
        .tiptap h2 { font-size: 1.3em; font-weight: 700; margin: 0.7em 0 0.3em; }
        .tiptap h3 { font-size: 1.1em; font-weight: 600; margin: 0.6em 0 0.3em; }
        .tiptap ul { padding-left: 1.4em; list-style-type: disc; }
        .tiptap ol { padding-left: 1.4em; list-style-type: decimal; }
        .tiptap li { margin: 0.2em 0; }
        .tiptap blockquote { border-left: 3px solid var(--border); padding-left: 12px; color: var(--sub); margin: 0.6em 0; }
        .tiptap code { background: var(--surface); padding: 1px 5px; border-radius: 4px; font-family: monospace; font-size: 0.9em; }
        .tiptap pre { background: #1E1E1E; color: #D4D4D4; padding: 12px 16px; border-radius: 8px; overflow-x: auto; }
        .tiptap pre code { background: none; color: inherit; }
        .tiptap hr { border: none; border-top: 1px solid #E5E8EC; margin: 1em 0; }
        .tiptap .cove-editor-image:has(+ .cove-editor-image) { margin-right: 0.5em; }
        .tiptap p.is-editor-empty:first-child::before { content: attr(data-placeholder); color: var(--sub); pointer-events: none; float: left; height: 0; }

        /* ── table ─────────────────────────────────────── */
        .tiptap table { border-collapse: collapse; width: 100%; margin: 0.8em 0; table-layout: fixed; }
        .tiptap th { background: #F0F7FF; font-weight: 600; padding: 8px 12px; border: 1px solid #BFDBFE; text-align: left; }
        .tiptap td { padding: 8px 12px; border: 1px solid #E5E8EC; vertical-align: top; }
        .tiptap td, .tiptap th { position: relative; min-width: 40px; }
        .tiptap .selectedCell:after {
          z-index: 2; position: absolute; content: "";
          left: 0; right: 0; top: 0; bottom: 0;
          background: rgba(27,100,218,0.12); pointer-events: none;
        }

        /* ── column resize handle (prosemirror-tables) ── */
        .tiptap .column-resize-handle {
          position: absolute; right: -3px; top: 0; bottom: 0;
          width: 5px; cursor: col-resize;
          background: transparent; z-index: 10;
        }
        .tiptap .column-resize-handle:hover,
        .tiptap.resize-cursor .column-resize-handle {
          background: #1B64DA;
          opacity: 0.5;
        }
        .tiptap.resize-cursor { cursor: col-resize !important; }
      `}</style>
    </div>
  );
}
