"use client";

import { useMemo, type ReactNode } from "react";
import { publicConfig } from "@/lib/config";
import type { VideoTarget } from "@/lib/video-api";
import { LessonVideoScopeProvider } from "./lesson-video";
import { LessonVideoAuthoringContext, type LessonVideoAuthoring, type LessonVideoSource } from "./lesson-video-target";

const sources: LessonVideoSource[] = publicConfig.embeddedVideosEnabled ? [
  ...(publicConfig.videoEnabled ? ["upload" as const] : []),
  ...(publicConfig.youtubeVideoEnabled ? ["youtube" as const] : []),
] : [];

/** Lets the editors below add videos to this lesson, and play them before saving. */
export function LessonVideoAuthoringProvider({ target, children }: { target: VideoTarget; children: ReactNode }) {
  const { academyId, courseId, lectureId } = target;
  const authoring = useMemo<LessonVideoAuthoring | null>(
    () => sources.length ? { target: { academyId, courseId, lectureId }, sources } : null, [academyId, courseId, lectureId]);
  const scope = useMemo(() => ({ kind: "course" as const, academyId, id: courseId }), [academyId, courseId]);
  return <LessonVideoAuthoringContext.Provider value={authoring}><LessonVideoScopeProvider scope={scope}>{children}</LessonVideoScopeProvider></LessonVideoAuthoringContext.Provider>;
}
