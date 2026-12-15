import { chromium, type Page } from '@playwright/test';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/** Opt-in only. Chrome may send the synthetic page text to Google's translation service. */
export async function withLessonChrome(target: 'en' | 'vi' | null, run: (page: Page) => Promise<void>) {
  const profile = await mkdtemp(join(tmpdir(), 'cove-lesson-chrome-'));
  try {
    await mkdir(join(profile, 'Default'));
    await writeFile(join(profile, 'Default', 'Preferences'), JSON.stringify({
      intl: { accept_languages: 'en-US,en' },
      translate: { enabled: !!target },
      translate_allowlists: target ? { ko: target } : {},
      translate_recent_target: target ?? 'en',
      translate_blocked_languages: ['en'],
    }));
    // Playwright disables Chrome Translate by default. Use the installed browser
    // and a fresh profile with "Always translate Korean" for this single run.
    const context = await chromium.launchPersistentContext(profile, {
      channel: 'chrome', headless: false, ignoreDefaultArgs: true,
      baseURL: 'http://127.0.0.1:3309', viewport: { width: 1440, height: 960 },
      args: ['--no-first-run', '--no-default-browser-check', '--remote-debugging-pipe',
        '--user-data-dir=' + profile, '--lang=en-US', 'about:blank'],
    });
    try {
      console.info('Installed Chrome', context.browser()?.version(), 'ko →', target ?? 'disabled');
      await run(await context.newPage());
    } finally {
      await context.close();
    }
  } finally {
    await rm(profile, { recursive: true, force: true, maxRetries: 3 });
  }
}

/** Stress React and frame resizing without a translation service in CI.
 * Only replace text in explicit opt-ins. No translated strings are fixtures
 * for the installed Chrome test above. */
export async function replaceReadingText(page: Page, restore = false) {
  return page.evaluate(revert => {
    let changes = 0;
    const docs = [document, ...Array.from(document.querySelectorAll<HTMLIFrameElement>('iframe[translate="yes"]'), f => f.contentDocument)];
    for (const doc of docs) {
      if (!doc) continue;
      if (revert) {
        for (const span of doc.querySelectorAll<HTMLElement>('[data-test-original]')) {
          span.replaceWith(doc.createTextNode(span.dataset.testOriginal!));
          changes++;
        }
        continue;
      }
      const walker = doc.createTreeWalker(doc.body, NodeFilter.SHOW_TEXT);
      const nodes: Node[] = [];
      while (walker.nextNode()) {
        const node = walker.currentNode;
        if (node.parentElement?.closest('[translate]')?.getAttribute('translate') === 'yes'
            && /[가-힣]/.test(node.nodeValue ?? '')) nodes.push(node);
      }
      for (const node of nodes) {
        const span = doc.createElement('span');
        span.dataset.testOriginal = node.nodeValue!;
        span.appendChild(doc.createElement('span')).textContent = 'Longer replacement text for a reading exercise. '.repeat(3);
        node.parentNode!.replaceChild(span, node);
        changes++;
      }
    }
    return changes;
  }, restore);
}
