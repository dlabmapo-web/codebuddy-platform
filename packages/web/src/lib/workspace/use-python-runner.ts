'use client';

import * as React from 'react';

import {
  InteractiveRunner,
  isInteractiveSupported,
} from '@/lib/pyodide/interactiveRunner';
import { afterVisibleContent } from './visible-content';
import type { PythonExecutionError } from '@/lib/pyodide/pythonError';

import {
  nextStdinAction,
  createRunId,
  createSampleInputQueue,
} from './sample-run';
import {
  appendToTranscript,
  emptyTranscript,
  settleTranscript,
  startTranscript,
  type TerminalKind,
  type TerminalLifecycle,
  type TerminalLine,
  type TerminalTranscript,
} from './terminal-transcript';

export type { TerminalKind, TerminalLine };
/** What a C/C++ program waiting on the server receives next. */
/**
 * What a C/C++ Run's next step is given: the lines typed since the last one,
 * and whether Ctrl+D closed the input after them. Null when stopped.
 */
export type AwaitedInput = { lines: string[]; end?: true } | null;

export type RunOutcome = {
  stdout: string;
  stopped: boolean;
  failed: boolean;
  error: PythonExecutionError | null;
};

/**
 * What happened to the terminal, for anybody who needs to know.
 *
 * The runner publishes the very events that redraw its own panel, so a
 * subscriber cannot see a different terminal from the one on screen. It is
 * deliberately ignorant of who subscribes: there is no socket, teacher,
 * academy, or monitoring concept anywhere in this module, and the mirroring
 * adapter is the thing that knows about all four.
 */
export type TerminalEvent =
  /** A new execution: the previous transcript is replaced by this banner. */
  | {
      type: 'reset';
      clientRunId: string;
      lines: TerminalLine[];
      sampleCount: number;
      awaitingInput: boolean;
    }
  /** Output, submitted input, errors, and narration, in the order shown. */
  | { type: 'append'; lines: TerminalLine[] }
  | { type: 'waiting'; awaitingInput: boolean }
  | {
      type: 'finish';
      lifecycle: Exclude<TerminalLifecycle, 'STARTED'>;
      passedCount: number;
      sampleCount: number;
    }
  /** The transcript no longer describes anything on screen. */
  | { type: 'clear' };

/** Batches worker chunks into one render per frame rather than one per write. */
const FLUSH_INTERVAL_MS = 40;

/**
 * How a raised exception is written into the transcript.
 *
 * A callback rather than something this hook does itself: the terminal shows
 * the explanation in the reader's language, and the copy for that lives in a
 * page-scoped i18n namespace the route mounts. Passing it in keeps this module
 * free of translation and leaves the teacher's private runner — which mounts a
 * different namespace — on the raw traceback.
 */
export type PythonErrorFormatter = (
  error: PythonExecutionError,
  /** The source that was run, so the failing line can be quoted. */
  code: string,
) => TerminalLine[];

/** On a very slow connection the runtime still starts, so Run is not held back for long. */
const PRELOAD_LATEST_MS = 10_000;

export function usePythonRunner(options?: {
  formatError?: PythonErrorFormatter;
  /**
   * False for C and C++: their programs run on the server, so the 13 MB
   * Pyodide runtime is never downloaded and the terminal is ready at once.
   * The transcript, external runs and mirroring work the same either way.
   */
  browserRuntime?: boolean;
  /** Monitoring tabs only need a private Python worker when the teacher runs code. */
  preload?: boolean;
}) {
  const browserRuntime = options?.browserRuntime ?? true;
  const preload = options?.preload ?? true;
  const [transcript, setTranscript] =
    React.useState<TerminalTranscript>(emptyTranscript);
  const [running, setRunning] = React.useState(false);
  const [awaitingInput, setAwaitingInput] = React.useState(false);
  const [ready, setReady] = React.useState(!browserRuntime || !preload);
  /** The error the coach is explaining, until the next run replaces it. */
  const [lastError, setLastError] = React.useState<PythonExecutionError | null>(
    null,
  );

  const runnerRef = React.useRef<InteractiveRunner | null>(null);
  // Read at error time rather than closed over: `ensureRunner` subscribes once
  // and must not be rebuilt every time a new `t` arrives.
  const formatErrorRef = React.useRef(options?.formatError);
  /** The source of the run in flight, for the formatter to quote. */
  const ranCodeRef = React.useRef('');
  const finishRef = React.useRef<((outcome: RunOutcome) => void) | null>(null);
  const stdoutRef = React.useRef('');
  const failedRef = React.useRef(false);
  const errorRef = React.useRef<PythonExecutionError | null>(null);
  /** The run's own stdin, or `null` when the student is to be prompted. */
  const queueRef = React.useRef<string[] | null>(null);
  /**
   * End of input the student asked for while the program was not yet waiting —
   * Ctrl+D right after a partial line. Delivered on the next read: an EOF
   * written before the worker asks is overwritten by the ask itself.
   */
  const eofPendingRef = React.useRef(false);
  /**
   * Lines a person sent before the program asked for them — the later lines
   * of a multi-line paste. Each is already echoed; each later read takes the
   * next one without prompting, as a terminal's type-ahead does.
   */
  const typeAheadRef = React.useRef<string[]>([]);
  /**
   * A C/C++ Run on the server, between its steps: lines typed while its
   * program waits, Ctrl+D once pressed, and the step waiting for either.
   */
  const serverInputRef = React.useRef<{ queue: string[]; end: boolean; waiter: ((input: AwaitedInput) => void) | null } | null>(null);
  const [serverInputWaiting, setServerInputWaiting] = React.useState(false);
  const bufferRef = React.useRef<TerminalLine[]>([]);
  const flushTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  // The transcript as the last commit left it. Socket handlers and worker
  // callbacks both need to read it outside a render, and reading state there
  // would give them whichever value their closure was created with.
  const transcriptRef = React.useRef<TerminalTranscript>(emptyTranscript);
  const listenersRef = React.useRef(new Set<(event: TerminalEvent) => void>());
  const runRef = React.useRef<{
    clientRunId: string;
    sampleCount: number;
    lifecycle: Exclude<TerminalLifecycle, 'STARTED'> | null;
  } | null>(null);
  // Filling the output budget has to end the run, and the flush that discovers
  // it is defined before the callback that ends one.
  const stopRef = React.useRef<() => void>(() => undefined);

  const supported = React.useMemo(
    () => (typeof window === 'undefined' ? true : isInteractiveSupported()),
    [],
  );

  const publish = React.useCallback((event: TerminalEvent) => {
    for (const listener of listenersRef.current) listener(event);
  }, []);

  const commit = React.useCallback((next: TerminalTranscript) => {
    transcriptRef.current = next;
    setTranscript(next);
  }, []);

  const flush = React.useCallback(() => {
    flushTimerRef.current = null;
    if (bufferRef.current.length === 0) return;
    const pending = bufferRef.current;
    bufferRef.current = [];

    const previous = transcriptRef.current;
    const next = appendToTranscript(previous, pending);
    commit(next);
    // The raw lines, not the reduced ones: the subscriber folds them through
    // the same reducer and therefore reaches the same transcript, truncation
    // boundary included.
    publish({ type: 'append', lines: pending });

    // A runaway `while True: print(x)` has now filled the budget. Ending the
    // run here is what keeps the tab responsive; the boundary line the reducer
    // wrote is already on both screens, and the cancelled lifecycle follows it
    // rather than leaving both terminals running forever.
    if (next.truncated && !previous.truncated) stopRef.current();
  }, [commit, publish]);

  const append = React.useCallback(
    (text: string, kind: TerminalKind) => {
      if (text === '') return;
      bufferRef.current.push({ text, kind });
      if (flushTimerRef.current === null) {
        flushTimerRef.current = setTimeout(flush, FLUSH_INTERVAL_MS);
      }
    },
    [flush],
  );

  /** Waiting is a state change, so pending output is on screen before it. */
  const setWaiting = React.useCallback(
    (value: boolean) => {
      flush();
      setAwaitingInput(value);
      commit({ ...transcriptRef.current, awaitingInput: value });
      publish({ type: 'waiting', awaitingInput: value });
    },
    [commit, flush, publish],
  );

  const finishRun = React.useCallback(
    (lifecycle: Exclude<TerminalLifecycle, 'STARTED'>) => {
      const run = runRef.current;
      if (!run) return;
      run.lifecycle = lifecycle;
      flush();
      commit({ ...transcriptRef.current, lifecycle, awaitingInput: false });
      publish({
        type: 'finish',
        lifecycle,
        passedCount: 0,
        sampleCount: run.sampleCount,
      });
    },
    [commit, flush, publish],
  );

  const ensureRunner = React.useCallback(() => {
    if (runnerRef.current && !runnerRef.current.isFailed) {
      return runnerRef.current;
    }
    runnerRef.current?.dispose();
    setReady(false);
    const runner = new InteractiveRunner({ interactive: supported });
    runnerRef.current = runner;

    runner.on((event) => {
      switch (event.type) {
        case 'ready':
          setReady(true);
          break;
        case 'stdout':
        case 'stderr': {
          if (transcriptRef.current.truncated) break;
          if (event.type === 'stdout') stdoutRef.current += event.text;
          append(event.text, event.type === 'stdout' ? 'out' : 'err');
          break;
        }
        case 'pythonError': {
          failedRef.current = true;
          errorRef.current = event.error;
          setLastError(event.error);
          const written = formatErrorRef.current?.(
            event.error,
            ranCodeRef.current,
          );
          if (written) {
            for (const line of written) append(line.text, line.kind);
          } else {
            append(event.error.display, 'err');
          }
          break;
        }
        case 'stdin': {
          // A queued sample answers automatically and ends in EOF, as the
          // judge's stdin does; a plain run takes what was typed ahead, then
          // a pending Ctrl+D, then prompts the student, exactly as a terminal
          // would.
          const answer = nextStdinAction({
            sampleQueue: queueRef.current,
            typeAhead: typeAheadRef.current,
            eofPending: eofPendingRef.current,
          });
          if (answer.kind === 'line') {
            // A typed-ahead line was echoed when it was sent.
            if (queueRef.current !== null) append(`${answer.line}\n`, 'in');
            runner.provideInput(answer.line);
          } else if (answer.kind === 'eof') {
            eofPendingRef.current = false;
            runner.sendEOF();
          } else {
            setWaiting(true);
          }
          break;
        }
        case 'stdinServed':
          append(`${event.text}\n`, 'in');
          break;
        case 'fatal':
          failedRef.current = true;
          append(event.text, 'err');
          // A failed preload must not leave the only action disabled behind a
          // permanent "Preparing" label. Enabling it gives the student an
          // explicit retry; `ensureRunner` replaces the failed worker.
          setReady(true);
          break;
        case 'done':
          break;
      }

      if (event.type === 'done' || event.type === 'fatal') {
        flush();
        setAwaitingInput(false);
        setRunning(false);
        finishRun(failedRef.current ? 'FAILED' : 'COMPLETED');
        finishRef.current?.({
          stdout: stdoutRef.current,
          stopped: false,
          failed: failedRef.current,
          error: errorRef.current,
        });
        finishRef.current = null;
      }
    });

    return runner;
  }, [append, finishRun, flush, setWaiting, supported]);

  /**
   * Pyodide is ~13 MB. v1 began loading it on the first Run click, leaving the
   * student watching a spinner; starting on its own uses the time they spend
   * reading the problem instead. It is the largest download on the page, so it
   * waits for the editor, PDF and pictures rather than slowing them down.
   *
   * Preloaded whether or not the page is cross-origin isolated: without it the
   * runner works in buffered mode, and a Run button left on "Preparing…"
   * forever would be worse than the one capability that mode lacks.
   */
  React.useEffect(() => {
    if (!browserRuntime) return;
    const cancelPreload = preload ? afterVisibleContent(() => {
      const runner = ensureRunner();
      void runner.whenReady().then(() => {
        if (runnerRef.current === runner) setReady(true);
      });
    }, PRELOAD_LATEST_MS) : undefined;
    return () => {
      cancelPreload?.();
      runnerRef.current?.dispose();
      runnerRef.current = null;
      if (flushTimerRef.current) clearTimeout(flushTimerRef.current);
    };
  }, [browserRuntime, ensureRunner, preload]);

  const run = React.useCallback(
    (
      code: string,
      options?: {
        stdin?: string;
        banner?: TerminalLine[];
        /** Generated by the caller when it also reports the run elsewhere. */
        clientRunId?: string;
        /** How many public samples this run belongs to, zero for a plain run. */
        sampleCount?: number;
      },
    ) => {
      if (runnerRef.current?.isRunning) return Promise.resolve(null);

      stdoutRef.current = '';
      failedRef.current = false;
      errorRef.current = null;
      bufferRef.current = [];
      // Supplied stdin — an empty sample input included — is all the program
      // gets; only a run without any is interactive.
      eofPendingRef.current = false;
      typeAheadRef.current = [];
      queueRef.current =
        options?.stdin === undefined
          ? null
          : createSampleInputQueue(options.stdin);
      ranCodeRef.current = code;
      setLastError(null);
      const clientRunId = options?.clientRunId ?? createRunId();
      const sampleCount = options?.sampleCount ?? 0;
      const banner = options?.banner ?? [];
      runRef.current = { clientRunId, sampleCount, lifecycle: null };
      commit(
        startTranscript(transcriptRef.current, {
          clientRunId,
          lines: banner,
          sampleCount,
          awaitingInput: false,
        }),
      );
      publish({
        type: 'reset',
        clientRunId,
        lines: banner,
        sampleCount,
        awaitingInput: false,
      });
      setAwaitingInput(false);
      setRunning(true);

      const runner = ensureRunner();
      return new Promise<RunOutcome>((resolve) => {
        finishRef.current = resolve;
        void runner.run(code, options?.stdin);
      });
    },
    [commit, ensureRunner, publish],
  );

  const stop = React.useCallback(() => {
    const waiter = serverInputRef.current?.waiter;
    if (waiter) {
      serverInputRef.current!.waiter = null;
      setAwaitingInput(false);
      setServerInputWaiting(false);
      waiter(null);
      return;
    }
    const runner = runnerRef.current;
    if (!runner) return;
    runner.stop();
    typeAheadRef.current = [];
    flush();
    setRunning(false);
    setAwaitingInput(false);
    finishRun('CANCELLED');
    // `stop()` terminates the worker, so no `done` event arrives — the pending
    // promise has to be settled here or the caller waits forever.
    finishRef.current?.({
      stdout: stdoutRef.current,
      stopped: true,
      failed: failedRef.current,
      error: errorRef.current,
    });
    finishRef.current = null;
  }, [finishRun, flush]);

  React.useEffect(() => {
    stopRef.current = stop;
  }, [stop]);

  React.useEffect(() => {
    formatErrorRef.current = options?.formatError;
  }, [options?.formatError]);

  const submitInput = React.useCallback(
    (value: string) => {
      // Echo submitted input, including pasted blocks. A draft in the field
      // is theirs alone, and there is no event that could carry one.
      append(`${value}\n`, 'in');
      // A C/C++ Run on the server: the line goes to its next step. A pasted
      // block's lines arrive in one go, so they travel together.
      const session = serverInputRef.current;
      if (session) {
        flush();
        session.queue.push(value);
        const waiter = session.waiter;
        if (waiter) {
          session.waiter = null;
          setWaiting(false);
          setServerInputWaiting(false);
          // Settled a microtask later, so the rest of a paste — and a Ctrl+D
          // pressed with a line still in the field — go in this same step.
          queueMicrotask(() => waiter(takeServerInput(session)));
        }
        return;
      }
      // A line sent while the program is busy — a paste's second line onward —
      // waits for its next read.
      if (!transcriptRef.current.awaitingInput) {
        typeAheadRef.current.push(value);
        return;
      }
      setAwaitingInput(false);
      commit({ ...transcriptRef.current, awaitingInput: false });
      publish({ type: 'waiting', awaitingInput: false });
      runnerRef.current?.provideInput(value);
    },
    [append, commit, flush, publish, setWaiting],
  );

  /**
   * Ctrl+D: the student has nothing more to type.
   *
   * Without it a program reading to EOF — `sys.stdin.read()`,
   * `for line in sys.stdin` — could never finish a plain run.
   */
  const endInput = React.useCallback(() => {
    const session = serverInputRef.current;
    if (session) {
      append('^D\n', 'in');
      flush();
      const waiter = session.waiter;
      if (!waiter) {
        session.end = true;
        return;
      }
      session.waiter = null;
      setWaiting(false);
      setServerInputWaiting(false);
      session.end = true;
      waiter(takeServerInput(session));
      return;
    }
    const waiting = transcriptRef.current.awaitingInput;
    append('^D\n', 'in');
    if (!waiting) {
      eofPendingRef.current = true;
      return;
    }
    setAwaitingInput(false);
    commit({ ...transcriptRef.current, awaitingInput: false });
    publish({ type: 'waiting', awaitingInput: false });
    runnerRef.current?.sendEOF();
  }, [append, commit, flush, publish, setWaiting]);

  const appendLine = React.useCallback(
    (text: string, kind: TerminalKind) => {
      append(text, kind);
      flush();
    },
    [append, flush],
  );

  /**
   * The verdict, once the comparison has been made.
   *
   * A sample run's pass count exists only after its output has been compared,
   * which happens after the narration is on screen — so the lifecycle line is
   * refined here rather than guessed at when the worker stopped.
   */
  const settleRun = React.useCallback(
    (settlement: {
      passedCount: number;
      lifecycle?: Exclude<TerminalLifecycle, 'STARTED'>;
    }) => {
      const run = runRef.current;
      if (!run?.lifecycle) return;
      flush();
      const lifecycle = settlement.lifecycle ?? run.lifecycle;
      run.lifecycle = lifecycle;
      commit(
        settleTranscript(transcriptRef.current, {
          lifecycle,
          passedCount: settlement.passedCount,
          sampleCount: run.sampleCount,
        }),
      );
      publish({
        type: 'finish',
        lifecycle,
        passedCount: settlement.passedCount,
        sampleCount: run.sampleCount,
      });
    },
    [commit, flush, publish],
  );

  /**
   * A transcript for a program that runs somewhere else.
   *
   * A server-judged sample check executes in the grading sandbox, not in this
   * worker, but the student's terminal and the teacher's mirror of it must
   * still show one run with a beginning, narration and an end. This starts
   * that run exactly as `run` does — same reset, same event — without
   * executing anything here; `finishExternalRun` closes it.
   */
  const beginExternalRun = React.useCallback(
    (options: { clientRunId: string; banner: TerminalLine[]; sampleCount: number }) => {
      bufferRef.current = [];
      stdoutRef.current = '';
      failedRef.current = false;
      errorRef.current = null;
      setLastError(null);
      runRef.current = {
        clientRunId: options.clientRunId,
        sampleCount: options.sampleCount,
        lifecycle: null,
      };
      commit(
        startTranscript(transcriptRef.current, {
          clientRunId: options.clientRunId,
          lines: options.banner,
          sampleCount: options.sampleCount,
          awaitingInput: false,
        }),
      );
      publish({
        type: 'reset',
        clientRunId: options.clientRunId,
        lines: options.banner,
        sampleCount: options.sampleCount,
        awaitingInput: false,
      });
    },
    [commit, publish],
  );

  /**
   * The next input for a C/C++ program waiting on the server, typed into this
   * terminal as Python's would be: the terminal shows its prompt, and the
   * promise settles with the line(s) entered, with Ctrl+D, or with `null`
   * when stopped. `releaseInput` ends the session when the Run is over.
   */
  const awaitInput = React.useCallback((): Promise<AwaitedInput> => {
    const session = (serverInputRef.current ??= { queue: [], end: false, waiter: null });
    if (session.queue.length || session.end) return Promise.resolve(takeServerInput(session));
    return new Promise((resolve) => {
      session.waiter = resolve;
      setServerInputWaiting(true);
      setWaiting(true);
    });
  }, [setWaiting]);

  const releaseInput = React.useCallback(() => {
    const session = serverInputRef.current;
    serverInputRef.current = null;
    setServerInputWaiting(false);
    if (session?.waiter) {
      setAwaitingInput(false);
      session.waiter(null);
    }
  }, []);

  const finishExternalRun = React.useCallback(
    (lifecycle: Exclude<TerminalLifecycle, 'STARTED'>, passedCount: number) => {
      const run = runRef.current;
      if (!run) return;
      flush();
      run.lifecycle = lifecycle;
      commit(
        settleTranscript(transcriptRef.current, {
          lifecycle,
          passedCount,
          sampleCount: run.sampleCount,
        }),
      );
      publish({ type: 'finish', lifecycle, passedCount, sampleCount: run.sampleCount });
    },
    [commit, flush, publish],
  );

  const clear = React.useCallback(() => {
    // A C/C++ Run waiting for input goes with the transcript.
    const waiter = serverInputRef.current?.waiter;
    serverInputRef.current = null;
    setServerInputWaiting(false);
    if (waiter) {
      setAwaitingInput(false);
      waiter(null);
    }
    bufferRef.current = [];
    runRef.current = null;
    // The error goes with the transcript it belongs to. Navigating to another
    // exercise clears the terminal, and an explanation left behind would offer
    // to explain code that is no longer on screen.
    // The error goes with the transcript it belongs to: navigating to another
    // exercise must not leave the coach explaining code that is gone.
    failedRef.current = false;
    errorRef.current = null;
    setLastError(null);
    commit(emptyTranscript);
    publish({ type: 'clear' });
  }, [commit, publish]);

  /**
   * A terminal subscription, for anything that needs the same events the panel
   * draws. Returns its own removal, so a subscriber cannot outlive its effect.
   */
  const subscribeTerminal = React.useCallback(
    (listener: (event: TerminalEvent) => void) => {
      listenersRef.current.add(listener);
      return () => {
        listenersRef.current.delete(listener);
      };
    },
    [],
  );

  /** The current transcript, read outside React for a snapshot response. */
  const readTranscript = React.useCallback(() => transcriptRef.current, []);

  return {
    lines: transcript.lines,
    transcript,
    running,
    awaitingInput,
    ready,
    supported,
    lastError,
    run,
    stop,
    submitInput,
    endInput,
    appendLine,
    settleRun,
    beginExternalRun,
    awaitInput,
    releaseInput,
    /** A C/C++ Run on the server is waiting for the next input line. */
    serverInputWaiting,
    finishExternalRun,
    subscribeTerminal,
    readTranscript,
    clear,
  };
}

export type PythonRunnerState = ReturnType<typeof usePythonRunner>;

/** Everything typed for a C/C++ Run since its last step, and Ctrl+D if pressed. */
function takeServerInput(session: { queue: string[]; end: boolean }): { lines: string[]; end?: true } {
  const lines = session.queue.splice(0);
  if (!session.end) return { lines };
  session.end = false;
  return { lines, end: true };
}
