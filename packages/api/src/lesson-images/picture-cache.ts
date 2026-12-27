import type { Picture } from "./smaller-picture.js";

/**
 * Recently shown pictures, so a class opening a lesson together costs one
 * storage download and one conversion. Callers check access before asking.
 */
export class PictureCache {
  private readonly ready = new Map<string, Picture>();
  private readonly pending = new Map<string, Promise<Picture>>();
  private size = 0;

  constructor(private readonly maxBytes = 32 * 1024 * 1024) {}

  get(key: string, load: () => Promise<Picture>): Promise<Picture> {
    const known = this.ready.get(key);
    if (known) {
      // The last one shown is the last one dropped.
      this.ready.delete(key);
      this.ready.set(key, known);
      return Promise.resolve(known);
    }
    const running = this.pending.get(key);
    if (running) return running;
    const started = load()
      .then((picture) => {
        this.keep(key, picture);
        return picture;
      })
      .finally(() => this.pending.delete(key));
    this.pending.set(key, started);
    return started;
  }

  private keep(key: string, picture: Picture): void {
    if (picture.bytes.length > this.maxBytes) return;
    this.ready.set(key, picture);
    this.size += picture.bytes.length;
    for (const [oldest, { bytes }] of this.ready) {
      if (this.size <= this.maxBytes) break;
      this.ready.delete(oldest);
      this.size -= bytes.length;
    }
  }
}
