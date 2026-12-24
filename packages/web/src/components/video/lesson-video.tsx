"use client";

import dynamic from "next/dynamic";
import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { CircleAlert, FileVideo2, LoaderCircle } from "lucide-react";
import { lessonTextParts, lessonVideoIds, type LessonTextPart, type LessonVideo, type LessonVideoScope } from "@cove/shared";
import { useVideoTranslation } from "./use-video-translation";

// Most texts have no video, so the players load with the first one that does.
const VideoPlayer = dynamic(() => import("./video-player").then((module) => module.VideoPlayer), { ssr: false });
const YouTubePlayer = dynamic(() => import("./youtube-player").then((module) => module.YouTubePlayer), { ssr: false });

const preparingRefreshMs = 15_000;
const ScopeContext = createContext<LessonVideoScope | null>(null);
const TextVideosContext = createContext<string[]>([]);

/** Says where the texts below are being read, which decides who may play their videos. */
export function LessonVideoScopeProvider({ scope, children }: { scope: LessonVideoScope | null; children: ReactNode }) {
  return <ScopeContext.Provider value={scope}>{children}</ScopeContext.Provider>;
}

/** The scope of a quiz or written material: its answer's own text once there is one. */
export function manualVideoScope(scope: { academyId: string; materialId: string; classId?: string; submissionId?: string }): LessonVideoScope {
  const { academyId, materialId: id, classId, submissionId } = scope;
  return submissionId && classId
    ? { kind: "submission", academyId, id, classId, extra: submissionId }
    : { kind: "material", academyId, id };
}

/** The pieces of a text around its videos, or null when it has none. */
export function textAroundVideos(html: string): LessonTextPart[] | null {
  const parts = lessonTextParts(html);
  if (!parts.some((part) => part.kind !== "html")) return null;
  // The editor keeps an empty line after a video; it should not leave a gap.
  return parts.filter((part) => part.kind !== "html" || /<(?:img|hr|table|pre)\b/i.test(part.html) || part.html.replace(/<[^>]*>|&nbsp;|\s/g, ""));
}

/** Names all the videos of one text, so its blocks read them together in one request. */
export function LessonVideoReads({ html, children }: { html: string; children: ReactNode }) {
  const key = lessonVideoIds(html).sort().join(",");
  const ids = useMemo(() => (key ? key.split(",") : []), [key]);
  return <TextVideosContext.Provider value={ids}>{children}</TextVideosContext.Provider>;
}

/** One video between two paragraphs. Must be inside `LessonVideoReads`. */
export function LessonVideoBlock({ video }: { video: LessonVideo }) {
  const { t } = useVideoTranslation();
  const block = useRef<HTMLDivElement>(null);
  // Past submissions repeat their question in closed sections; those load no player.
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    const observer = new IntersectionObserver((entries) => {
      if (!entries.some((entry) => entry.isIntersecting)) return;
      setSeen(true);
      observer.disconnect();
    }, { rootMargin: "400px" });
    observer.observe(block.current!);
    return () => observer.disconnect();
  }, []);
  return (
    <div ref={block} className="mx-auto my-4 w-full max-w-3xl" data-testid="lesson-text-video" translate="no">
      {!seen ? <div className="aspect-video w-full rounded-xl border border-border bg-canvas" /> : video.kind === "youtube" ? <YouTubePlayer key={video.videoId} videoId={video.videoId} title={t("text_video")} /> : <UploadedVideo assetId={video.assetId} />}
    </div>
  );
}

/** Matches the media route; "-" stands for a scope part that does not apply. */
const mediaBase = (scope: LessonVideoScope, assetId: string) =>
  `/api/learn/lesson-videos/${[scope.academyId, scope.kind, scope.id, "classId" in scope ? scope.classId : "-", "extra" in scope ? scope.extra : "-", assetId].join("/")}/`;

function UploadedVideo({ assetId }: { assetId: string }) {
  const { t } = useVideoTranslation();
  const scope = useContext(ScopeContext);
  const ids = useContext(TextVideosContext);
  const query = useQuery({
    queryKey: ["lesson-videos", scope, ids],
    // The client loads with the first video too.
    queryFn: async () => (await import("@/lib/video-api")).lessonVideoApi.read(scope!, ids),
    enabled: Boolean(scope) && ids.length > 0,
    placeholderData: keepPreviousData,
    refetchInterval: ({ state }) => state.data?.some((video) => video.state === "PREPARING") ? preparingRefreshMs : false,
  });
  const read = query.data?.find((video) => video.id === assetId);
  if (scope && read?.state === "READY")
    return <VideoPlayer preview academyId={scope.academyId} embeddedBase={mediaBase(scope, assetId)}
      data={{ materialId: assetId, title: t("text_video"), asset: read, config: { captions: [] }, canTrack: false, trackingAvailable: false, progress: null }} />;
  // Library comparisons show the text without a course to play it from.
  if (!scope) return <Notice icon={<FileVideo2 aria-hidden className="size-6" />}>{t("text_video")}</Notice>;
  if (read?.state === "PREPARING") return <Notice icon={<LoaderCircle aria-hidden className="size-6 animate-spin motion-reduce:animate-none" />}>{t("text_video_preparing")}</Notice>;
  if (!read && query.isFetching) return <Notice icon={<LoaderCircle aria-hidden className="size-6 animate-spin motion-reduce:animate-none" />}>{t("loading")}</Notice>;
  return <Notice icon={<CircleAlert aria-hidden className="size-6" />}>{t("text_video_unavailable")}</Notice>;
}

function Notice({ icon, children }: { icon: ReactNode; children: ReactNode }) {
  return <div role="status" className="grid aspect-video w-full place-content-center justify-items-center gap-2 rounded-xl border border-border bg-canvas px-6 text-center text-sm text-sub">{icon}{children}</div>;
}
