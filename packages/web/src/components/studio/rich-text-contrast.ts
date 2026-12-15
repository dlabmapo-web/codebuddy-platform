type Rgb = [red: number, green: number, blue: number];
type Paint = { rgb: Rgb; alpha: number };

const readingBackdrop: Rgb = [23, 28, 38];
const lightInk: Rgb = [230, 233, 239];
const darkInk: Rgb = [11, 16, 23];
const white: Rgb = [255, 255, 255];
const black: Rgb = [0, 0, 0];
const measuredRoots = new WeakSet<HTMLElement>();

function mix(from: Rgb, to: Rgb, fraction: number): Rgb {
  return [
    Math.round(from[0] + (to[0] - from[0]) * fraction),
    Math.round(from[1] + (to[1] - from[1]) * fraction),
    Math.round(from[2] + (to[2] - from[2]) * fraction),
  ];
}

function luminance(rgb: Rgb) {
  const [r, g, b] = rgb.map((value) => {
    const channel = value / 255;
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(foreground: Rgb, background: Rgb) {
  const a = luminance(foreground) + 0.05;
  const b = luminance(background) + 0.05;
  return Math.max(a, b) / Math.min(a, b);
}

function readableColor(foreground: Rgb, background: Rgb, minimum: number): Rgb {
  const candidates = [lightInk, darkInk, white, black];
  const neutral = candidates.find((candidate) => contrast(candidate, background) >= minimum) ?? white;
  // Plain gray text takes the reading foreground. Lift or darken saturated
  // emphasis toward that foreground so the color can still carry meaning.
  if (Math.max(...foreground) - Math.min(...foreground) >= 16) {
    for (const fraction of [0.25, 0.5, 0.75]) {
      const accent = mix(foreground, neutral, fraction);
      if (contrast(accent, background) >= minimum) return accent;
    }
  }
  return neutral;
}

const cssColor = (rgb: Rgb) => `rgb(${rgb.join(', ')})`;

/** Adjust only the current reading surface, leaving saved HTML untouched. */
export function enhanceRichTextContrast(surface: HTMLElement, root: HTMLElement) {
  const document = root.ownerDocument;
  const view = document.defaultView;
  if (!view || measuredRoots.has(root)) return;
  const framed = surface !== root;
  if (framed && document.readyState === 'loading') return;
  if (view.getComputedStyle(framed ? document.documentElement : root).colorScheme !== 'dark') return;

  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 1;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) return;
  measuredRoots.add(root);

  const paints = new Map<string, Paint>();
  // Let the browser resolve CSS color syntax, including color(srgb …) and
  // translucent colors, to the sRGB channels used for contrast calculations.
  const paint = (css: string): Paint => {
    const existing = paints.get(css);
    if (existing) return existing;
    context.clearRect(0, 0, 1, 1);
    context.fillStyle = css;
    context.fillRect(0, 0, 1, 1);
    const [red, green, blue, alpha] = context.getImageData(0, 0, 1, 1).data;
    const result: Paint = { rgb: [red, green, blue], alpha: alpha / 255 };
    paints.set(css, result);
    return result;
  };

  const styles = new WeakMap<Element, CSSStyleDeclaration>();
  function styleOf(element: Element) {
    const existing = styles.get(element);
    if (existing) return existing;
    const style = element.ownerDocument.defaultView!.getComputedStyle(element);
    styles.set(element, style);
    return style;
  }

  const backgrounds = new WeakMap<Element, Rgb | null>();
  function backgroundOf(element: Element, fallback: Rgb | null): Rgb | null {
    const cached = backgrounds.get(element);
    if (cached !== undefined) return cached;
    const style = styleOf(element);
    let background: Rgb | null = null;
    if (style.backgroundImage === 'none') {
      const layer = paint(style.backgroundColor);
      if (layer.alpha === 1) background = layer.rgb;
      else {
        const under = element.parentElement ? backgroundOf(element.parentElement, fallback) : fallback;
        if (under) background = mix(under, layer.rgb, layer.alpha);
      }
    }
    backgrounds.set(element, background);
    return background;
  }

  const backdrop = backgroundOf(surface, readingBackdrop);
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const changes: { node: Node; foreground: Rgb; backing: boolean }[] = [];
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const parent = node.parentElement;
    if (!node.textContent?.trim() || parent?.namespaceURI !== 'http://www.w3.org/1999/xhtml' ||
      parent.closest('script,style,template,noscript,textarea,select')) continue;
    const style = styleOf(parent);
    const size = Number.parseFloat(style.fontSize);
    const minimum = size >= 24 || (size >= 18.6667 && Number(style.fontWeight) >= 700) ? 3 : 4.5;
    const background = backgroundOf(parent, backdrop);
    const foreground = paint(style.color);
    const surface = background ?? readingBackdrop;
    const visibleColor = mix(surface, foreground.rgb, foreground.alpha);
    const alreadyReadable = contrast(visibleColor, surface) >= minimum;
    if (background && alreadyReadable) continue;
    changes.push({ node, foreground: alreadyReadable ? visibleColor : readableColor(foreground.rgb, surface, minimum), backing: !background });
  }

  // Style only the affected text runs. Updating an ancestor's color would
  // also recolor its nested highlights, even when those already pass.
  for (const { node, foreground, backing } of changes) {
    const span = document.createElement('span');
    span.style.setProperty('display', 'inline', 'important');
    span.style.setProperty('font', 'inherit', 'important');
    span.style.setProperty('color', cssColor(foreground), 'important');
    span.style.setProperty('background', backing ? cssColor(readingBackdrop) : 'transparent', 'important');
    node.parentNode?.insertBefore(span, node);
    span.append(node);
  }
}
