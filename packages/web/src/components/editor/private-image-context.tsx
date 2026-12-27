"use client";
import { createContext, useContext } from "react";
import type { LessonImageQuery } from "@cove/shared";

type PrivateImageResolver = {
  (src: string): Promise<string>;
  /** Only saved lessons can name their authenticated image URLs during render. */
  lessonScope?: LessonImageQuery | null;
};
export const PrivateImageContext = createContext<PrivateImageResolver | null>(null);
export function usePrivateImageResolver() {
  return useContext(PrivateImageContext);
}
