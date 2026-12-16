// @vitest-environment happy-dom
import * as React from 'react';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Build } from '@/lib/arduino/builds';
import { trackSharedSketch } from '@/lib/arduino/sketch';
import { ArduinoConsole } from './arduino-console';

vi.mock('@/i18n', () => ({ useLocale: () => 'en', useLayoutTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));

class Events {
  static latest: Events;
  onmessage?: (event: {data:string}) => void;
  close = vi.fn();
  constructor(public url: string) { Events.latest = this; }
  emit(build: Build) { this.onmessage?.({data: JSON.stringify(build)}); }
}

const starter = '//@cove-file sketch.ino\nvoid setup(){}\nvoid loop(){}\n//@cove-file kit.h\n#define PIN 13';
const scope = { academyId: 'academy', classId: 'class', userId: 'learner', materialId: 'material', projectFingerprint: 'fp' };
const run: Build = { id: 'run', createdAt: '2026-12-12T01:00:00Z', status: 'queued', targets: [], sourceHash: 'hash' };
const success: Build = { ...run, status: 'succeeded', finishedAt: '2026-12-12T01:00:02Z', expiresAt: new Date(Date.now() + 900000).toISOString(),
  targets: [{ board: 'uno', ok: true, diagnostics: 'Sketch uses 34 bytes. Global variables use 3 bytes', durationMs: 900, size: 100, sha256: 'uno' },
    {board: 'mega', ok:true, diagnostics:'', durationMs:980, size:100, sha256:'mega'}] };
const options: React.ComponentProps<typeof ArduinoConsole> = {
  scope, code: starter, starterCode: starter, onRestore: vi.fn(), height: 284, project: {
    files: [{path:'sketch.ino',readOnly:false,compiled:true,openByDefault:true},{path:'kit.h',readOnly:true,compiled:false,openByDefault:false}],
    includeLearnerSources:false,fileTree:'CLOSED',
  }, onReset:vi.fn(),onDiagnostics:vi.fn(),onReveal:vi.fn(),onSubmit:vi.fn(),practiceOnly:false,
  canSubmit:true, submitting:false, showReview:false, review:'receipt', summary:'summary',
};
let root: ReturnType<typeof createRoot>;
let host: HTMLDivElement;
const request = vi.fn();
const render = async (changes: Partial<typeof options> = {}) => {
  await act(async () => root.render(<ArduinoConsole {...options} {...changes} />));
};
const button = (label: string) => Array.from(host.querySelectorAll('button')).find(button => button.textContent === label)!;
const click = async (label: string) => { await act(async () => button(label).click()); };
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  localStorage.setItem('cove:arduino:hide-welcome:learner', '1');
  vi.stubGlobal('EventSource', Events);
  vi.stubGlobal('fetch', request);
  request.mockImplementation(async () => Response.json(run));
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

describe('Arduino learner console', () => {
  it('uses each student’s own welcome preference on a shared browser', async () => {
    await render();
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    await render({ scope: { ...scope, userId: 'next-student' } });
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain('guideReplace');
    expect(request).not.toHaveBeenCalled();
  });
  it('allows the guide to close even when browser storage is unavailable', async () => {
    const blocked = () => { throw new DOMException('Blocked', 'SecurityError'); };
    vi.stubGlobal('localStorage', { getItem: blocked, setItem: blocked });
    await render();
    const dialog = document.querySelector('[role="dialog"]')!;
    await act(async () => dialog.querySelector('input')!.click());
    await act(async () => Array.from(dialog.querySelectorAll('button')).find(node => node.textContent === 'close')!.click());
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(button('compile').disabled).toBe(false);
  });
  it('keeps the guide available without interrupting a timed attempt', async () => {
    await render({ scope: { ...scope, userId: 'exam-student', attemptId: 'attempt' } });
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="help"]')!.click());
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain('guideCompile');
  });
  it('distinguishes the editor’s network status from the USB connection', async () => {
    vi.stubGlobal('navigator', { onLine: false });
    await render();
    expect(host.textContent).toContain('editorOffline');
    vi.stubGlobal('navigator', { onLine: true });
    await act(async () => { window.dispatchEvent(new Event('online')); });
    expect(host.textContent).toContain('editorReady');
    expect(host.textContent).toContain('disconnected');
  });
  it('compiles an independent snapshot over a scoped event stream and invalidates upload after local or peer edits', async () => {
    await render();
    expect(request).not.toHaveBeenCalled();
    expect(button('upload').disabled).toBe(true);
    expect(button('workspace.submit').disabled).toBe(false);
    await click('compile');
    const payload = JSON.parse(request.mock.calls[0][1].body);
    expect(payload).toMatchObject({ code: starter, academyId: 'academy', classId: 'class', materialId: 'material', projectFingerprint: 'fp' });
    expect(payload.userId).toBeUndefined();
    expect(Events.latest.url).toBe('/api/arduino/builds/run/events');
    await act(async () => Events.latest.emit(success));
    expect(Events.latest.close).toHaveBeenCalledOnce();
    expect(host.textContent).toContain('succeeded');
    expect(button('upload').disabled).toBe(false);
    await render({code: starter.replace('loop(){}', 'loop(){ }')});
    await render();
    expect(host.textContent).toContain('stale');
    expect(button('upload').disabled).toBe(true);
    expect(options.onSubmit).not.toHaveBeenCalled();
  });
  it('labels reused outputs and shows short elapsed times without suggesting a zero-second build', async () => {
    await render();
    await click('compile');
    await act(async () => Events.latest.emit({
      ...success,
      finishedAt: '2026-12-12T01:00:00.023Z',
      targets: success.targets.map(target => ({ ...target, cached: true, durationMs: 0 })),
    }));
    expect(host.textContent).toContain('<0.1 s');
    expect(host.textContent?.match(/reused/g)).toHaveLength(2);
    expect(host.textContent).not.toContain('0.00 s');
    expect(button('upload').disabled).toBe(false);
  });
  it('keeps a newer edit after a late success and allows hand-in without a valid build', async () => {
    await render();
    await click('compile');
    await render({code: starter.replace('loop(){}', 'loop(){ }')});
    await act(async () => Events.latest.emit(success));
    expect(button('upload').disabled).toBe(true);
    await click('workspace.submit');
    expect(options.onSubmit).toHaveBeenCalledOnce();
    expect(host.textContent).toContain('receipt');
  });
  it('reports errors on the right file and never enables stale firmware after a failed compile', async () => {
    await render();
    await click('compile');
    await act(async () => Events.latest.emit({ ...run, status:'failed', targets:[
      {board:'uno',ok:false,diagnostics:'kit.h:7:4: error: typo',durationMs:400},
    ] }));
    await click('kit.h:7:4: error: typo');
    expect(options.onReveal).toHaveBeenCalledWith('kit.h',7,4);
    expect(button('upload').disabled).toBe(true);
    expect(button('compile').disabled).toBe(false);
  });
  it('only loads history on request and never promotes a historical Run to an upload', async () => {
    request.mockResolvedValueOnce(Response.json({builds:[success],next:null})).mockResolvedValueOnce(Response.json({...success,code:starter}));
    await render();
    await click('runs');
    const row = Array.from(host.querySelectorAll('button')).find(node => node.textContent?.includes('succeeded'))!;
    await act(async () => row.click());
    expect(host.textContent).toContain('#define PIN 13');
    expect(button('upload').disabled).toBe(true);
    expect(options.onSubmit).not.toHaveBeenCalled();
  });
  it('follows the history cursor without pulling source or opening a device', async () => {
    request.mockResolvedValueOnce(Response.json({builds:[success], next:'older-id'}))
      .mockResolvedValueOnce(Response.json({builds:[{ ...run, status:'failed' }],next:null}))
      .mockResolvedValueOnce(Response.json({builds:[success], next:'older-id'}));
    await render();
    await click('runs');
    await click('older');
    expect(request.mock.calls[1][0]).toContain('classId=class&cursor=older-id');
    expect(host.textContent).toContain('failed');
    await click('newer');
    expect(request.mock.calls[2][0]).not.toContain('cursor');
    expect(host.textContent).toContain('succeeded');
    expect(button('upload').disabled).toBe(true);
  });
  it('asks for a USB port only on a user action and cancellation leaves hand-in available', async () => {
    const requestPort = vi.fn().mockRejectedValue(new DOMException('Canceled', 'NotFoundError'));
    Object.defineProperty(window, 'isSecureContext', {value:true,configurable:true});
    vi.stubGlobal('navigator',{serial:{requestPort}});
    await render();
    await click('compile');
    await act(async () => Events.latest.emit(success));
    expect(requestPort).not.toHaveBeenCalled();
    await click('upload');
    expect(requestPort).toHaveBeenCalledOnce();
    expect(request).toHaveBeenCalledOnce();
    expect(button('connect').disabled).toBe(false);
    expect(button('workspace.submit').disabled).toBe(false);
  });
  it('asks about MakeWare before opening CH340 and forgets the selection on disconnect', async () => {
    const open = vi.fn().mockResolvedValue(undefined);
    const close = vi.fn().mockResolvedValue(undefined);
    const port = {
      getInfo: () => ({ usbVendorId: 0x1a86, usbProductId: 0x7523 }),
      open, close, readable: new ReadableStream(), writable: new WritableStream(),
    };
    const requestPort = vi.fn().mockResolvedValue(port);
    vi.stubGlobal('isSecureContext', true);
    vi.stubGlobal('navigator', { serial: { requestPort } });
    async function decide(label: string) {
      const dialog = document.querySelector('[role="dialog"]')!;
      expect(dialog.textContent).toContain('confirmMakeWare');
      await act(async () => Array.from(dialog.querySelectorAll('button')).find(node => node.textContent === label)!.click());
    }
    await render();
    await click('compile');
    await act(async () => Events.latest.emit(success));
    await click('upload');
    await decide('cancel');
    expect(open).not.toHaveBeenCalled();
    expect(request).toHaveBeenCalledOnce();
    await click('upload');
    await render({ code: starter.replace('loop(){}', 'loop(){ delay(1); }') });
    await decide('useMakeWare');
    expect(host.textContent).toContain('stale');
    expect(open).not.toHaveBeenCalled();
    expect(request).toHaveBeenCalledOnce();
    await click('connect');
    await decide('useMakeWare');
    expect(open).toHaveBeenCalledWith({ baudRate: 9600 });
    expect(host.textContent).toContain('A.I MakeWare (Uno)');
    await click('disconnect');
    expect(close).toHaveBeenCalledOnce();
    await click('connect');
    await decide('cancel');
    expect(open).toHaveBeenCalledOnce();
    expect(host.textContent).not.toContain('A.I MakeWare (Uno)');
  });
  it('hides practice-only hand-in and refuses empty editable files even if a read-only header contains text', async () => {
    await render({practiceOnly:true});
    expect(button('workspace.submit')).toBeUndefined();
    await render({code:'//@cove-file sketch.ino\n\n//@cove-file kit.h\n#define PIN 13'});
    expect(button('workspace.submit').disabled).toBe(true);
  });
  it('keeps historical attempts locked until the learner explicitly restores a copy', async () => {
    await render({reviewing:true});
    expect(button('compile').disabled).toBe(true);
    expect(button('workspace.submit').disabled).toBe(true);
    await click('restoreCopy');
    expect(options.onRestore).not.toHaveBeenCalled();
    await click('cancel');
    await click('restoreCopy');
    await click('confirmRestore');
    expect(options.onRestore).toHaveBeenCalledWith(starter);
    expect(request).not.toHaveBeenCalled();
  });
  it.each([false, true])('requires a backup and explicit merge after a locked header changes (practice %s)', async practice => {
    const original = starter.replace('loop(){}', 'loop(){ delay(90); }').replace('PIN 13', 'PIN 12');
    const download = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    await render({scope:{ ...scope, practice }, code:original});
    expect(button('compile').disabled).toBe(true);
    expect(button('workspace.submit').disabled).toBe(true);
    await click('updateFiles');
    expect(options.onRestore).not.toHaveBeenCalled();
    await click('backupUpdate');
    expect(download).toHaveBeenCalledOnce();
    expect(options.onRestore).toHaveBeenCalledWith(original.replace('PIN 12','PIN 13'));
    expect(request).not.toHaveBeenCalled();
    download.mockRestore();
  });
  it('retains sketch edits and recovers added or removed files from the new starter', async () => {
    const original = starter.replace('kit.h', 'old.h').replace('setup(){}', 'setup(){ delay(1); }');
    const download = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    await render({code:original});
    expect(button('compile').disabled).toBe(true);
    await click('updateFiles');
    await click('backupUpdate');
    expect(options.onRestore).toHaveBeenCalledWith(original.replace('old.h', 'kit.h'));
    download.mockRestore();
  });
  it('invalidates the upload when a tutoring replacement bypasses local Monaco edit events', async () => {
    const apply = vi.fn();
    let code = starter;
    const shared = trackSharedSketch({
      apply, read: () => code, onLocalChange: () => ({dispose:vi.fn()}),
    }, value => { code = value; });
    await render();
    await click('compile');
    await act(async () => Events.latest.emit(success));
    expect(button('upload').disabled).toBe(false);
    shared.apply(starter.replace('loop(){}','loop(){ delay(80); }'));
    await render({code});
    expect(apply).toHaveBeenCalledWith(code);
    expect(button('upload').disabled).toBe(true);
  });
  it('cancels a queued run and ignores a late success', async () => {
    await render();
    await click('compile');
    request.mockResolvedValueOnce(Response.json({...run,status:'canceled'}));
    await click('cancel');
    await act(async () => Events.latest.emit(success));
    expect(host.textContent).toContain('canceled');
    expect(button('upload').disabled).toBe(true);
    expect(Events.latest.close).toHaveBeenCalledOnce();
  });
});
