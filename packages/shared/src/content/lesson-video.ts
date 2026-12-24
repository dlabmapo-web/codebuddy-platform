import { z } from "zod";
import { youtubeVideoIdSchema } from "./video.js";

/**
 * Videos placed between the paragraphs of an authored text.
 *
 * The text stores a reference, never a file address. Showing a video in a text
 * is what lets that text's readers play it, so every place that decides what a
 * text contains (save, access, copies, the page) must use this one reader.
 */
export type LessonVideo =
  | { kind: "upload"; assetId: string }
  | { kind: "youtube"; videoId: string };
export type LessonTextPart = { kind: "html"; html: string } | LessonVideo;

export const lessonVideoLimit = 10;
export const lessonVideoAttribute = "data-lesson-video";
export const lessonYouTubeAttribute = "data-lesson-youtube";

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// Comments, raw-text elements and tags with quoted attributes, in that order.
const markup = /<!--[\s\S]*?(?:-->|$)|<(script|style|template|textarea|title)\b[\s\S]*?(?:<\/\1\s*>|$)|<(\/?)([a-z][a-z0-9-]*)((?:[^<>"']|"[^"]*"|'[^']*')*)>/gi;
const voidTags = new Set(["area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "source", "track", "wbr"]);

/** The video a block's attributes name, or null when they name none. */
export function lessonVideoFrom(attributes: Record<string, string | undefined>): LessonVideo | null {
  const assetId = attributes[lessonVideoAttribute];
  const videoId = attributes[lessonYouTubeAttribute];
  if (assetId !== undefined && videoId !== undefined) return null;
  if (assetId !== undefined) return uuid.test(assetId) ? { kind: "upload", assetId: assetId.toLowerCase() } : null;
  if (videoId !== undefined) return youtubeVideoIdSchema.safeParse(videoId).success ? { kind: "youtube", videoId } : null;
  return null;
}

export function lessonVideoHtml(video: LessonVideo): string {
  return video.kind === "upload"
    ? `<div ${lessonVideoAttribute}="${video.assetId}"></div>`
    : `<div ${lessonYouTubeAttribute}="${video.videoId}"></div>`;
}

function attributesOf(source: string): Record<string, string> {
  const found: Record<string, string> = {};
  for (const [, name, double, single] of source.matchAll(/([a-z][\w-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/gi))
    found[name!.toLowerCase()] ??= double ?? single ?? "";
  return found;
}

/**
 * Splits a text at its videos. Only an empty block at the top level is a
 * video: one inside a table, list, comment or code example is not.
 */
export function lessonTextParts(html: string): LessonTextPart[] {
  if (!/data-lesson-(?:video|youtube)\s*=/i.test(html)) return html ? [{ kind: "html", html }] : [];
  const parts: LessonTextPart[] = [];
  let start = 0;
  let depth = 0;
  let open: { at: number; end: number; video: LessonVideo } | null = null;
  for (const match of html.matchAll(markup)) {
    const [token, , closing, rawName, rawAttributes = ""] = match;
    const name = rawName?.toLowerCase();
    if (!name) { open = null; continue; }
    if (closing) {
      depth = Math.max(0, depth - 1);
      if (open && name === "div" && !html.slice(open.end, match.index).trim()) {
        if (open.at > start) parts.push({ kind: "html", html: html.slice(start, open.at) });
        parts.push(open.video);
        start = match.index + token.length;
      }
      open = null;
      continue;
    }
    open = null;
    if (name === "div" && depth === 0) {
      const video = lessonVideoFrom(attributesOf(rawAttributes));
      if (video) open = { at: match.index, end: match.index + token.length, video };
    }
    if (!voidTags.has(name)) depth += 1;
  }
  if (start < html.length) parts.push({ kind: "html", html: html.slice(start) });
  return parts;
}

export function lessonVideos(...bodies: (string | null | undefined)[]): LessonVideo[] {
  return bodies.flatMap((html) => lessonTextParts(html ?? "")).filter((part): part is LessonVideo => part.kind !== "html");
}

/** The uploaded videos a text shows, each once. */
export function lessonVideoIds(...bodies: (string | null | undefined)[]): string[] {
  return [...new Set(lessonVideos(...bodies).flatMap((video) => (video.kind === "upload" ? [video.assetId] : [])))];
}

export function hasLessonVideo(html: string): boolean {
  return lessonVideos(html).length > 0;
}

/**
 * Where a text is being read, which decides who may play its videos:
 * the material itself, a past submission, a test attempt, or the course being
 * edited (an author's upload plays before its material is saved).
 */
export const lessonVideoScopeSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("material"), academyId: z.uuid(), id: z.uuid() }),
  z.object({ kind: z.literal("submission"), academyId: z.uuid(), id: z.uuid(), classId: z.uuid(), extra: z.uuid() }),
  z.object({ kind: z.literal("attempt"), academyId: z.uuid(), id: z.uuid(), extra: z.uuid() }),
  z.object({ kind: z.literal("course"), academyId: z.uuid(), id: z.uuid() }),
]);
export type LessonVideoScope = z.infer<typeof lessonVideoScopeSchema>;
export type LessonVideoState = "READY" | "PREPARING" | "FAILED";
/** Playback facts only: no filename, size or failure detail reaches a student. */
export type LessonVideoRead = {
  id: string;
  state: LessonVideoState;
  durationMs: number;
  masterPath: string;
  mp4Path: string;
  posterPath: string;
  renditions: Array<{ height: number; path: string }>;
};
