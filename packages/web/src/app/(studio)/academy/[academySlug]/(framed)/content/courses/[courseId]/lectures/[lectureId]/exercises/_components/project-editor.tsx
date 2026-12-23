'use client';

import { monacoLanguageFor, projectCommand } from '@/lib/workspace/exercise-language';

import {
  exerciseFileTreeModes,
  exerciseProjectIssues,
  isCompiledSource,
  sourceExtensionsFor,
  sourcePathError,
  sourceFileLimits,
  type ProjectLanguage,
  type ExerciseFileTreeMode,
  type ExerciseProject,
  type ExerciseProjectFile,
} from '@cove/shared';
import { Code2, FileCode2, MoreVertical, Pencil, Plus, Trash2, Upload } from 'lucide-react';
import dynamic from 'next/dynamic';
import * as React from 'react';
import { useTranslation } from 'react-i18next';

import { Button } from '@/components/studio/button';
import { ChoiceSelector } from '@/components/studio/choice-selector';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/studio/overlays';
import { Modal, ModalContent } from '@/components/studio/primitives';
import { importSketch } from '@/lib/arduino/import';
import { EDITOR_FONT_FAMILY, registerPaircodeTheme } from '@/lib/monaco/theme';
import { projectTemplate } from '@/lib/workspace/file-bundle';

import { SectionCard } from './authoring-fields';

const sketchStarters = {
  blank: '',
  blink: [
    'void setup() {',
    '  pinMode(LED_BUILTIN, OUTPUT);',
    '}',
    '',
    'void loop() {',
    '  digitalWrite(LED_BUILTIN, HIGH);',
    '  delay(500);',
    '  digitalWrite(LED_BUILTIN, LOW);',
    '  delay(500);',
    '}',
    '',
  ].join('\n'),
  serial: [
    'void setup() {',
    '  Serial.begin(9600);',
    '}',
    '',
    'void loop() {',
    '  if (Serial.available() > 0) {',
    '    Serial.write(Serial.read());',
    '  }',
    '}',
    '',
  ].join('\n'),
  lcd: [
    '#include <Wire.h>',
    '#include <LiquidCrystal_I2C.h>',
    '',
    'LiquidCrystal_I2C lcd(0x27, 16, 2);',
    '',
    'void setup() {',
    '  lcd.init();',
    '  lcd.backlight();',
    '  lcd.setCursor(0, 0);',
    '  lcd.print("Hello, Cove!");',
    '}',
    '',
    'void loop() {}',
    '',
  ].join('\n'),
};

const MonacoEditor = dynamic(() => import('@/lib/monaco/editor'), { ssr: false });

/**
 * Authoring files for a native project or Arduino sketch.
 *
 * The author lists files, marks each read-only, hidden or open at start, ticks
 * the files that are compiled, and decides whether a student's own files are
 * compiled too. Each file row has a ⋮ menu for Rename and Delete. The command
 * it amounts to is shown, read-only, below.
 */
export function ProjectEditor({
  project,
  language,
  editable,
  onChange,
}: {
  project: ExerciseProject;
  language: ProjectLanguage;
  editable: boolean;
  onChange: (project: ExerciseProject) => void;
}) {
  const { t } = useTranslation('exercise-files');
  const [selected, setSelected] = React.useState(project.files[0]?.path ?? '');
  const [adding, setAdding] = React.useState<string | null>(null);
  const [renaming, setRenaming] = React.useState<{ from: string; value: string } | null>(null);
  const [deleting, setDeleting] = React.useState<string | null>(null);
  const current = project.files.find((file) => file.path === selected) ?? project.files[0];
  const arduino = language === 'ARDUINO';
  const isEntry = arduino && current?.path === 'sketch.ino';
  const issues = exerciseProjectIssues(project, language);
  const atLimit = project.files.length >= sourceFileLimits.files;
  const compiled = new Set(project.sources);

  const nameError = (name: string, except?: string) =>
    sourcePathError(name, language)
      ? `${sourceExtensionsFor(language).join(' ')}`
      : project.files.some((file) => file.path !== except && file.path.toLowerCase() === name.toLowerCase())
        ? 'duplicate'
        : null;

  const setFile = (path: string, patch: Partial<ExerciseProjectFile>) =>
    onChange({ ...project, files: project.files.map((file) => (file.path === path ? normalize({ ...file, ...patch }) : file)) });
  const setCompiled = (path: string, on: boolean) =>
    onChange({
      ...project,
      // Kept in file order: the compile order is the list order.
      sources: project.files.map((file) => file.path).filter((item) => (item === path ? on : compiled.has(item))),
    });
  const addFile = (path: string) => {
    onChange({
      ...project,
      files: [...project.files, { path, content: '', readOnly: false, hidden: false, openByDefault: true }],
      sources: isCompiledSource(path, language) ? [...project.sources, path] : project.sources,
    });
    setSelected(path);
    setAdding(null);
  };
  const renameFile = (from: string, to: string) => {
    onChange({
      ...project,
      files: project.files.map((file) => (file.path === from ? { ...file, path: to } : file)),
      sources: project.sources
        .map((source) => (source === from ? to : source))
        .filter((source) => source !== to || isCompiledSource(to, language)),
    });
    setSelected(to);
    setRenaming(null);
  };
  const deleteFile = (path: string) => {
    setDeleting(null);
    onChange({ ...project, files: project.files.filter((file) => file.path !== path), sources: project.sources.filter((source) => source !== path) });
    setSelected(project.files.find((file) => file.path !== path)?.path ?? '');
  };

  const flag = 'inline-flex items-center gap-1.5 text-xs';
  return (
    <SectionCard description={t(arduino ? 'arduino.help' : language === 'JAVA' ? 'java_help' : 'help')} icon={Code2} title={t(arduino ? 'arduino.title' : 'title')}>
      <div className="space-y-4">
        {arduino && editable ? (
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <SketchImport project={project} apply={next => {
              onChange(next);
              setSelected('sketch.ino');
              setAdding(null);
              setRenaming(null);
            }} />
            <span className="mr-1 text-sub">{t('template')}</span>
            {(['blank', 'blink', 'serial', 'lcd'] as const).map((key) => (
              <button
                key={key}
                type="button"
                className="rounded-lg border border-border px-3 py-1.5 font-semibold hover:border-brand/50 hover:bg-brand-soft focus-visible:ring-2 focus-visible:ring-brand"
                onClick={() => {
                  const entry = project.files[0];
                  const content = sketchStarters[key];
                  if (entry.content && entry.content !== content && !window.confirm(t('arduino.replace'))) return;
                  setFile('sketch.ino', { content });
                  setSelected('sketch.ino');
                }}
              >
                {t(`arduino.${key}`)}
              </button>
            ))}
          </div>
        ) : editable && !arduino ? (
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <span className="text-sub">{t('template')}:</span>
            <button type="button" className="rounded-lg border border-border px-3 py-1.5" onClick={() => {
              const template = projectTemplate(language);
              onChange(template);
              setSelected(template.files[0]!.path);
            }}>{language === 'JAVA' ? 'Main.java + Calculator.java' : language === 'C' ? 'main.c + sum.c + sum.h' : 'main.cpp + rectangle.cpp + rectangle.h'}</button>
          </div>
        ) : null}

        <div className="flex min-h-[320px] overflow-hidden rounded-xl border border-editor-bar bg-editor-bg text-[13px] text-white/80">
          <aside className="flex w-56 shrink-0 flex-col border-r border-white/10">
            <ul className="flex-1 overflow-y-auto py-1">
              {project.files.map((file) => (
                <li key={file.path}>
                  {renaming?.from === file.path ? (
                    <NameField
                      placeholder={arduino ? 'helper.h' : language === 'JAVA' ? 'Helper.java' : 'helper.c'}
                      value={renaming.value}
                      error={renaming.value.trim() ? nameError(renaming.value.trim(), file.path) : null}
                      label={t('file_name')}
                      onChange={(value) => setRenaming({ from: file.path, value })}
                      onCommit={() => renameFile(file.path, renaming.value.trim())}
                      onCancel={() => setRenaming(null)}
                    />
                  ) : (
                    <div className={`group flex items-center ${file.path === current?.path ? 'bg-white/10 text-white' : 'hover:bg-white/5'}`}>
                      <button
                        type="button"
                        onClick={() => setSelected(file.path)}
                        onDoubleClick={() => editable && (!arduino || file.path !== 'sketch.ino') && setRenaming({ from: file.path, value: file.path })}
                        className="flex min-w-0 flex-1 items-center gap-1.5 py-1 pl-3 pr-1 text-left"
                      >
                        <FileCode2 aria-hidden className={`size-3.5 shrink-0 ${file.path.endsWith('.h') || file.path.endsWith('.hpp') ? 'text-violet-300' : 'text-sky-300'}`} />
                        <span className={`truncate ${file.hidden ? 'italic opacity-60' : ''}`}>{file.path}</span>
                        {compiled.has(file.path) ? <span className="ml-auto shrink-0 rounded bg-emerald-400/15 px-1 text-[10px] text-emerald-300">{t('compiled')}</span> : null}
                      </button>
                      {editable && (!arduino || file.path !== 'sketch.ino') ? (
                        <DropdownMenu>
                          <DropdownMenuTrigger asChild>
                            <button
                              type="button"
                              aria-label={t('file_actions', { path: file.path })}
                              className={`mr-1 grid size-6 shrink-0 place-items-center rounded text-white/60 outline-none hover:bg-white/10 hover:text-white focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-brand/60 data-[state=open]:bg-white/10 data-[state=open]:opacity-100 ${file.path === current?.path ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'}`}
                            >
                              <MoreVertical aria-hidden className="size-3.5" />
                            </button>
                          </DropdownMenuTrigger>
                          <DropdownMenuContent align="start" className="w-44 text-[14px]" onCloseAutoFocus={(event) => event.preventDefault()}>
                            <DropdownMenuItem onSelect={() => setRenaming({ from: file.path, value: file.path })}>
                              <Pencil />{t('rename')}
                            </DropdownMenuItem>
                            <DropdownMenuItem
                              disabled={project.files.length === 1}
                              className="text-danger focus:bg-danger/10 focus:text-danger"
                              onSelect={() => setDeleting(file.path)}
                            >
                              <Trash2 />{t('delete')}
                            </DropdownMenuItem>
                          </DropdownMenuContent>
                        </DropdownMenu>
                      ) : null}
                    </div>
                  )}
                </li>
              ))}
              {adding !== null ? (
                <li>
                  <NameField
                    placeholder={arduino ? 'helper.h' : language === 'JAVA' ? 'Helper.java' : 'helper.c'}
                    value={adding}
                    error={adding.trim() ? nameError(adding.trim()) : null}
                    label={t('file_name')}
                    onChange={setAdding}
                    onCommit={() => addFile(adding.trim())}
                    onCancel={() => setAdding(null)}
                  />
                </li>
              ) : null}
            </ul>
            {editable && !atLimit ? (
              <div className="flex border-t border-white/10">
                <button type="button" onClick={() => setAdding('')} className="flex flex-1 items-center gap-1.5 px-3 py-2 text-left hover:bg-white/5">
                  <Plus aria-hidden className="size-3.5" />{t(arduino ? 'arduino.header' : 'add_file')}
                </button>
                <label title={t('upload')} aria-label={t('upload')} className="flex cursor-pointer items-center px-3 hover:bg-white/5">
                  <Upload aria-hidden className="size-3.5" />
                  <input type="file" multiple className="sr-only" accept={sourceExtensionsFor(language).join(',')} onChange={async (event) => {
                    const picked = Array.from(event.target.files ?? []);
                    event.target.value = '';
                    let next = project;
                    for (const file of picked) {
                      if (next.files.length >= sourceFileLimits.files) break;
                      if (sourcePathError(file.name, language) || next.files.some((item) => item.path.toLowerCase() === file.name.toLowerCase()) || file.size > 100_000) continue;
                      const content = (await file.text()).replace(/\r\n?/g, '\n');
                      next = {
                        ...next,
                        files: [...next.files, { path: file.name, content, readOnly: false, hidden: false, openByDefault: true }],
                        sources: isCompiledSource(file.name, language) ? [...next.sources, file.name] : next.sources,
                      };
                    }
                    if (next !== project) { onChange(next); setSelected(next.files[next.files.length - 1]!.path); }
                  }} />
                </label>
              </div>
            ) : null}
          </aside>

          {current ? (
            <div className="flex min-w-0 flex-1 flex-col">
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-b border-white/10 bg-editor-tabs px-3 py-1.5">
                <span className="font-semibold text-white">{current.path}</span>
                {!isEntry && <label className={flag} title={t('read_only_help')}>
                  <input type="checkbox" disabled={!editable || current.hidden} checked={current.readOnly} onChange={(event) => setFile(current.path, { readOnly: event.target.checked })} />{t('read_only')}
                </label>}
                {!arduino && <label className={flag} title={t('hidden_help')}>
                  <input type="checkbox" disabled={!editable} checked={current.hidden} onChange={(event) => setFile(current.path, { hidden: event.target.checked })} />{t('hidden')}
                </label>}
                {!isEntry && <label className={flag} title={t('open_help')}>
                  <input type="checkbox" disabled={!editable || current.hidden || (arduino && project.fileTree === 'DISABLED')} checked={current.openByDefault} onChange={(event) => setFile(current.path, { openByDefault: event.target.checked })} />{t('open_by_default')}
                </label>}
                {!arduino && isCompiledSource(current.path, language) ? (
                  <label className={flag} title={t(language === 'JAVA' ? 'java_compiled_help' : 'compiled_help')}>
                    <input type="checkbox" disabled={!editable} checked={compiled.has(current.path)} onChange={(event) => setCompiled(current.path, event.target.checked)} />{t('compiled')}
                  </label>
                ) : null}
              </div>
              <div className="min-h-[280px] flex-1">
                <MonacoEditor
                  key={current.path}
                  beforeMount={registerPaircodeTheme}
                  height="100%"
                  language={monacoLanguageFor(language)}
                  theme="paircode-dark"
                  value={current.content}
                  onChange={(content) => setFile(current.path, { content: content ?? '' })}
                  options={{ automaticLayout: true, fontFamily: EDITOR_FONT_FAMILY, fontSize: 13, lineNumbers: 'on', minimap: { enabled: false }, readOnly: !editable, scrollBeyondLastLine: false, tabSize: 4, wordWrap: 'off' }}
                />
              </div>
            </div>
          ) : null}
        </div>

        <div className="grid gap-3 text-sm sm:grid-cols-2">
          {arduino ? (
            <div className="rounded-lg border border-border bg-canvas px-3 py-2">
              <p className="font-semibold">{t('arduino.targets')}</p>
              <p className="mt-1 text-xs text-sub">{t('arduino.libraries')}</p>
            </div>
          ) : <label className="flex items-start gap-2">
            <input type="checkbox" className="mt-1" disabled={!editable} checked={project.includeLearnerSources} onChange={(event) => onChange({ ...project, includeLearnerSources: event.target.checked })} />
            <span>{t('learner_sources')}<span className="block text-xs text-sub">{t(project.includeLearnerSources ? language === 'JAVA' ? 'java_learner_sources' : 'learner_sources_on' : 'learner_sources_off')}</span></span>
          </label>}
          <div>
            <p>{t('file_tree')}</p>
            <ChoiceSelector
              label={t('file_tree')}
              className="mt-1"
              disabled={!editable}
              selectedId={project.fileTree}
              list={exerciseFileTreeModes.map((mode) => ({ id: mode, name: t(`file_tree_${treeKey(mode)}`) }))}
              onSelect={(item) => onChange({
                ...project,
                fileTree: item.id,
                files: arduino && item.id === 'DISABLED'
                  ? project.files.map((file) => ({ ...file, openByDefault: true }))
                  : project.files,
              })}
            />
            <p className="mt-1 text-xs text-sub">{arduino ? t('arduino.files') : t(`file_tree_${treeKey(project.fileTree)}_help`)}</p>
          </div>
        </div>

        {!arduino && <div className="text-sm">
          <p className="text-sub">{t('command')}</p>
          <code className="mt-1 block overflow-x-auto rounded-lg bg-editor-bg px-3 py-2 font-mono text-[12px] text-white/80">
            {projectCommand(language, project.sources, project.includeLearnerSources)}
          </code>
        </div>}

        {issues.length ? (
          <div role="alert" className="rounded-lg border border-danger/40 bg-danger/5 p-3 text-sm text-danger">
            <p className="font-semibold">{t('issues')}</p>
            <ul className="mt-1 list-disc pl-5">{issues.map((issue) => <li key={issue}>{issue}</li>)}</ul>
          </div>
        ) : null}
      </div>

      <Modal open={deleting !== null} onOpenChange={(open) => { if (!open) setDeleting(null); }}>
        <ModalContent title={t('delete_confirm', { path: deleting ?? '' })} description={t('delete_help')}>
          <div className="flex justify-end gap-2 px-6 py-4">
            <Button type="button" variant="ghost" onClick={() => setDeleting(null)}>{t('cancel')}</Button>
            <Button type="button" variant="danger" onClick={() => deleting && deleteFile(deleting)}>{t('delete')}</Button>
          </div>
        </ModalContent>
      </Modal>
    </SectionCard>
  );
}

function treeKey(mode: ExerciseFileTreeMode) {
  return mode.toLowerCase() as 'closed' | 'open' | 'disabled';
}

/** A hidden file is never read-only or open at start; the switches follow. */
function normalize(file: ExerciseProjectFile): ExerciseProjectFile {
  return file.hidden ? { ...file, readOnly: false, openByDefault: false } : file;
}

function NameField({ value, error, label, placeholder, onChange, onCommit, onCancel }: {
  value: string; error: string | null; label: string; placeholder: string;
  onChange: (value: string) => void; onCommit: () => void; onCancel: () => void;
}) {
  return (
    <div className="px-2 py-1">
      <input
        autoFocus
        aria-label={label}
        aria-invalid={Boolean(error)}
        spellCheck={false}
        value={value}
        placeholder={placeholder}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter' && value.trim() && !error) onCommit();
          if (event.key === 'Escape') onCancel();
        }}
        onBlur={() => (value.trim() && !error ? onCommit() : onCancel())}
        className="w-full rounded border border-white/20 bg-black/30 px-1.5 py-0.5 text-white outline-none focus:border-brand"
      />
      {error ? <p role="alert" className="pt-0.5 text-[10px] text-red-300">{error === 'duplicate' ? '✕' : error}</p> : null}
    </div>
  );
}

function SketchImport({ project, apply }: { project: ExerciseProject; apply: (next: ExerciseProject) => void }) {
  const { t } = useTranslation('exercise-files');
  const picker = React.useRef<HTMLInputElement>(null);
  const [busy, setBusy] = React.useState(false);
  const [result, setResult] = React.useState<Awaited<ReturnType<typeof importSketch>> | null>(null);
  return (
    <>
      <input hidden ref={picker} type="file" multiple accept=".ino,.h" onChange={async event => {
        const files = Array.from(event.target.files ?? []);
        event.target.value = '';
        if (!files.length) return;
        setBusy(true);
        try {
          setResult(await importSketch(files, project));
        } finally {
          setBusy(false);
        }
      }} />
      <Button type="button" variant="ghost" disabled={busy} onClick={() => picker.current?.click()}>
        <Upload aria-hidden className="size-4" />{t('arduino.import.pick')}
      </Button>
      <Modal open={!!result} onOpenChange={open => { if (!open) setResult(null); }}>
        <ModalContent title={t('arduino.import.review')} description={t('arduino.import.notice')}>
          <div className="max-h-[50vh] overflow-auto px-6">
            {result?.ok ? result.project.files.map(file => (
              <details key={file.path} open={file.path === 'sketch.ino'}>
                <summary className="cursor-pointer py-2 font-semibold">
                  {file.path === 'sketch.ino' && result.entry !== file.path ? result.entry + ' → ' : ''}
                  {file.path}
                </summary>
                <pre className="overflow-auto rounded bg-canvas p-3 text-xs">{file.content}</pre>
              </details>
            )) : result && (
              <p role="alert" className="break-words text-danger">{t(`arduino.import.${result.reason}`)} {result.path}</p>
            )}
          </div>
          <div className="flex justify-end gap-2 px-6 py-4">
            <Button type="button" variant="ghost" onClick={() => setResult(null)}>{t('cancel')}</Button>
            {result?.ok && <Button type="button" onClick={() => {
              apply(result.project);
              setResult(null);
            }}>{t('arduino.import.apply')}</Button>}
          </div>
        </ModalContent>
      </Modal>
    </>
  );
}
