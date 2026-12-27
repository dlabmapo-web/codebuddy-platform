// Progressive enhancement for the streamed HTML before the app hydrates.
// Keep the state on this reader only. React adopts it in useOpeningControls.
(() => {
  // On a direct visit, start one module worker while the application loads.
  // A fetch preload is not reliably reused by a module worker. No document
  // or signed URL goes to this worker until the reader takes ownership.
  const script = document.currentScript;
  const src = script?.dataset.pdfWorker;
  const reader = document.querySelector('[data-pdf-start]');
  if (src && (reader ? !reader.pdfMounted : document.readyState === 'loading')) {
    try {
      const port = new Worker(src, { type: 'module' });
      // Wait for PDF.js to announce itself. A failed script or abandoned
      // navigation must not leave a live thread behind.
      const listeners = new AbortController();
      let expiry;
      const ready = new Promise(resolve => {
        const discard = () => {
          listeners.abort();
          clearTimeout(expiry);
          delete script.takePdfWorker;
          port.terminate();
          resolve(undefined);
        };
        expiry = setTimeout(discard, 10_000);
        port.addEventListener('error', discard, { signal: listeners.signal });
        port.addEventListener('message', () => resolve(port), { once: true, signal: listeners.signal });
      });
      script.takePdfWorker = async () => {
        delete script.takePdfWorker;
        const worker = await ready;
        clearTimeout(expiry);
        if (listeners.signal.aborted) return;
        listeners.abort();
        return worker;
      };
    } catch {
      // PDF.js handles browsers without module workers at mount.
    }
  }

  const field = (root, name) => root.querySelector('[data-pdf-action="' + name + '"]');
  const scale = sheet => Math.round(sheet.getBoundingClientRect().width * 100 / Number(sheet.dataset.width));
  function showScale(root, sheet) {
    const zoom = scale(sheet);
    if (!zoom) return;
    field(root, 'zoom').value = zoom;
    field(root, 'minus').disabled = zoom <= 25;
    field(root, 'plus').disabled = zoom >= 300;
  }

  function interact(event) {
    const target = event.target;
    if (!(target instanceof Element)) return;
    const root = target.closest('[data-pdf-start]');
    if (!root || root.pdfMounted) return;
    const control = target.closest('[data-pdf-action]');
    const action = control?.dataset.pdfAction;
    const viewport = root.querySelector('[role=region]');
    const number = field(root, 'page');
    if (!action && target !== viewport) return;
    const state = root.pdfOpening ??= { page: 1, fit: 'page', zoom: 100, fullscreen: false, download: false };
    const sheet = n => root.querySelector('[data-pdf-sheet="' + n + '"]');
    const current = sheet(state.page);
    const last = Number(number.max);
    const actualZoom = () => current ? scale(current) : state.zoom;
    const changeZoom = value => {
      state.fit = null;
      state.zoom = Math.min(300, Math.max(25, value));
    };
    let page = state.page;
    if (event.type === 'keydown') {
      if (target !== viewport && action !== 'next' && action !== 'previous') return;
      if (event.defaultPrevented || event.isComposing || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
      switch (event.key) {
        case 'Home': page = 1; break;
        case 'End': page = last; break;
        case 'ArrowLeft': case 'PageUp': page--; break;
        case 'ArrowRight': case 'PageDown': page++; break;
        default: return;
      }
      event.preventDefault();
      if (event.repeat) return;
    } else if (event.type === 'input') {
      if (action === 'page') page = Number(number.value);
      else if (action === 'zoom') changeZoom(Number(control.value));
      else return;
    } else {
      switch (action) {
        case 'minus': changeZoom(actualZoom() - 25); break;
        case 'plus': changeZoom(actualZoom() + 25); break;
        case 'fit-width': state.fit = 'width'; break;
        case 'fit-page': state.fit = 'page'; break;
        case 'previous': page--; break;
        case 'next': page++; break;
        // The normal download signs a fresh attachment URL after hydration.
        case 'download': state.download = true; break;
        case 'fullscreen':
          if (document.fullscreenElement) void document.exitFullscreen();
          else if (root.requestFullscreen) void root.requestFullscreen().catch(() => {});
          else {
            state.fullscreen = !state.fullscreen;
            root.classList.toggle('fixed', state.fullscreen);
            root.classList.toggle('inset-0', state.fullscreen);
            root.classList.toggle('z-[100]', state.fullscreen);
          }
          break;
        default: return;
      }
    }
    // Do not let React replay a click that already took effect.
    event.stopPropagation();
    if (Number.isInteger(page)) state.page = Math.min(last, Math.max(1, page));
    const next = sheet(state.page);
    if (current !== next) {
      if (current) current.hidden = true;
      viewport.scrollTop = viewport.scrollLeft = 0;
      if (event.type !== 'input') viewport.focus({ preventScroll: true });
    }
    number.value = state.page;
    field(root, 'previous').disabled = state.page <= 1;
    field(root, 'next').disabled = state.page >= last;
    field(root, 'fit-width').setAttribute('aria-pressed', String(state.fit === 'width'));
    field(root, 'fit-page').setAttribute('aria-pressed', String(state.fit === 'page'));
    const engine = root.querySelector('[data-pdf-renderer]');
    if (engine) engine.classList.toggle('invisible', Boolean(next));
    if (next) {
      next.hidden = false;
      next.style.width = state.fit === 'page' ? next.dataset.fitPage :
        state.fit === 'width' ? '100%' : Number(next.dataset.width) * state.zoom / 100 + 'px';
      showScale(root, next);
    }
  }

  const events = ['click', 'keydown', 'input'];
  function detachIfMounted() {
    if (document.readyState === 'loading') return;
    for (const root of document.querySelectorAll('[data-pdf-start]')) {
      if (!root.pdfMounted) return;
    }
    for (const name of events) window.removeEventListener(name, interact, true);
  }

  // The script can arrive either before or after the streamed toolbar.
  function attach() {
    for (const root of document.querySelectorAll('[data-pdf-start]')) {
      if (root.pdfMounted || root.pdfDetach || !field(root, 'fullscreen')) continue;
      const viewport = root.querySelector('[role=region]');
      const resize = new ResizeObserver(() => {
        const sheet = viewport.querySelector('[data-pdf-sheet]:not([hidden])');
        if (sheet) showScale(root, sheet);
      });
      resize.observe(viewport);
      root.pdfDetach = () => {
        resize.disconnect();
        detachIfMounted();
      };
    }
  }
  // Capture at the window before the app's document-level event replay.
  for (const name of events) window.addEventListener(name, interact, true);
  attach();
  if (document.readyState === 'loading') {
    const stream = new MutationObserver(attach);
    stream.observe(document.documentElement, { childList: true, subtree: true });
    document.addEventListener('DOMContentLoaded', () => {
      stream.disconnect();
      detachIfMounted();
    }, { once: true });
  } else detachIfMounted();
})();
