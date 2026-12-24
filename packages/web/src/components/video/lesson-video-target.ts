"use client";

import { createContext, useContext } from "react";
import type { VideoTarget } from "@/lib/video-api";

export type LessonVideoSource = "upload" | "youtube";
/** The lesson new videos go to, and the ways this deployment offers to add one. */
export type LessonVideoAuthoring = { target: VideoTarget; sources: LessonVideoSource[] };

export const LessonVideoAuthoringContext = createContext<LessonVideoAuthoring | null>(null);
export const useLessonVideoAuthoring = () => useContext(LessonVideoAuthoringContext);
