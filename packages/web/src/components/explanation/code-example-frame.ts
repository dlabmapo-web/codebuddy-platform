import {
  explanationFilename,
  explanationCodeLanguage,
  explanationCodeLanguages,
} from '@cove/shared';
import { copyButtonClass, copyButtonCornerClass, copyButtonStyles } from '@/components/studio/copy-button-styles';

export type CodeExampleLabels = {
  copy: string;
  copyAriaLabel?: string;
  copied: string;
  copyFailed: string;
} & ({ corner: true } | { corner?: false; plainText: string });

const maxSourceLength = 50_000;

/** Keep authored text available during loading and restore it on frame reattachment. */
function highlightExample(block: HTMLElement, target: HTMLElement, language: string, source: string) {
  if ((language !== 'html' && language !== 'css' && language !== 'javascript') ||
      !source || source.length > maxSourceLength || target.childElementCount) return;

  let disposed = false;
  let original: ChildNode[] | undefined;
  void import('./code-example-tokens').then(({ codeTokens, codeFragment }) => {
    if (disposed || !block.isConnected || !block.contains(target) ||
        target.childElementCount || target.textContent !== source) return;
    const fragment = codeFragment(target.ownerDocument, source, codeTokens(language, source));
    if (!fragment) return;
    original = Array.from(target.childNodes);
    target.replaceChildren(fragment);
  }).catch(() => {
    // A missing chunk or parser failure leaves the original, copyable example intact.
  });
  return () => {
    disposed = true;
    if (original) target.replaceChildren(...original);
  };
}

/** Scope controls to this reader, even when two panes share one document. */
export function enhanceCodeExamples(
  root: Document | HTMLElement,
  labels: CodeExampleLabels,
  writeText: (text: string) => Promise<void> = async (text) => {
    await navigator.clipboard.writeText(text);
  },
): () => void {
  const cleanup: Array<() => void> = [];
  for (const pre of root.querySelectorAll<HTMLPreElement>('pre')) {
    if (pre.dataset.codeExampleReady) continue;
    const document = pre.ownerDocument;
    const code = pre.querySelector('code');
    const source = code?.textContent ?? pre.textContent ?? '';
    const block = document.createElement('section');
    block.setAttribute('translate', 'no');
    block.className = labels.corner ? 'cove-code-example cove-code-example--corner' : 'cove-code-example';
    const originalClass = pre.className;
    pre.replaceWith(block);
    pre.dataset.codeExampleReady = 'true';
    const button = document.createElement('button');
    button.type = 'button';
    button.className = `${copyButtonClass} ${copyButtonCornerClass}`;
    button.setAttribute('aria-label', labels.copyAriaLabel ?? labels.copy);
    const buttonLabel = document.createElement('span');
    buttonLabel.setAttribute('aria-live', 'polite');
    buttonLabel.textContent = labels.copy;
    button.append(buttonLabel);
    let timer: ReturnType<typeof setTimeout> | undefined;
    const copy = () => {
      void writeText(source)
        .then(() => {
          if (!button.isConnected) return;
          buttonLabel.textContent = labels.copied;
          button.removeAttribute('title');
          clearTimeout(timer);
          timer = setTimeout(() => {
            buttonLabel.textContent = labels.copy;
          }, 1800);
        })
        .catch(() => {
          if (button.isConnected) {
            buttonLabel.textContent = labels.copyFailed;
            button.title = labels.copyFailed;
          }
        });
    };
    button.addEventListener('click', copy);
    cleanup.push(() => {
      button.removeEventListener('click', copy);
      clearTimeout(timer);
      block.replaceWith(pre);
      delete pre.dataset.codeExampleReady;
      pre.className = originalClass;
    });
    if (labels.corner) {
      // Leave the original code and syntax markup in place. The button is
      // outside the scrollable <pre>, so horizontal scrolling cannot hide it.
      block.append(pre, button);
      continue;
    }
    pre.className = 'cove-code-source';
    const language = explanationCodeLanguage(
      pre.dataset.language ?? code?.dataset.language ??
      Array.from(code?.classList ?? []).find(name => name.startsWith('language-'))?.slice('language-'.length),
    );
    const header = document.createElement('div');
    header.className = 'cove-code-header';
    const label = document.createElement('span');
    label.textContent =
      language === 'plaintext'
        ? labels.plainText
        : explanationCodeLanguages.find((item) => item.id === language)!.label;
    const filename = explanationFilename(pre.dataset.filename);
    if (filename) label.textContent = `${filename} · ${label.textContent}`;
    header.append(label);
    const body = document.createElement('div');
    body.className = 'cove-code-body';
    const numbers = document.createElement('div');
    numbers.className = 'cove-code-numbers';
    numbers.setAttribute('aria-hidden', 'true');
    numbers.textContent = source
      .split('\n')
      .map((_, index) => index + 1)
      .join('\n');
    body.append(numbers, pre, button);
    block.append(header, body);
    const restore = highlightExample(block, code ?? pre, language, source);
    if (restore) cleanup.push(restore);
  }
  return () => cleanup.forEach((dispose) => dispose());
}

export const codeExampleFrameStyles = `
${copyButtonStyles}
.cove-code-example{margin:1.25em 0;border:1px solid #3b3d41;border-radius:12px;overflow:hidden;background:#1e1e1e;color:#e2e8f0;color-scheme:dark}
.cove-code-header{display:flex;align-items:center;justify-content:space-between;gap:12px;min-height:44px;padding:7px 16px;border-bottom:1px solid #3b3d41;background:#2a2a2a;font:12px ui-monospace,Menlo,Consolas,monospace;color:#cbd5e1}
.cove-code-body{position:relative;display:flex;min-width:0}.cove-code-numbers{flex-shrink:0;min-width:3.5em;white-space:pre;padding:28px 12px 16px;border-right:1px solid #ffffff0d;color:#9AA5B1;text-align:right;font:14px/1.75 ui-monospace,Menlo,Consolas,monospace;user-select:none}
.cove-code-example .cove-code-source{flex:1;min-width:0;overflow-x:auto;margin:0;border-radius:0;background:transparent;color:inherit;padding:28px 16px 16px;white-space:pre;tab-size:4;font:14px/1.75 ui-monospace,Menlo,Consolas,monospace}
.cove-code-source code{background:transparent;padding:0;color:inherit;font:inherit;white-space:pre}
.cove-code-source .syntax-tag{color:#e88f97}
.cove-code-source .syntax-attribute{color:#e5b580}
.cove-code-source .syntax-string{color:#a8cf89}
.cove-code-source .syntax-value{color:#86bdf2}
.cove-code-source .syntax-keyword{color:#c6a0f6}
.cove-code-source .syntax-comment{color:#9aa5b1}
.cove-code-example--corner{position:relative;margin:0 0 0.75em;border-color:#5a5c6c;border-radius:9px;background:#20202a}
.cove-code-example--corner>pre{margin:0;border-radius:0;background:transparent;padding:28px 14px 14px;white-space:pre}
`;
