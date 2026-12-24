"use client";

import { useEffect, useId, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { X } from "lucide-react";
import { parseYouTubeVideoId, type LessonVideo } from "@cove/shared";
import { Input, Modal, ModalContent } from "@/components/studio/primitives";
import { videoApi } from "@/lib/video-api";
import type { LessonVideoAuthoring, LessonVideoSource } from "./lesson-video-target";
import { useVideoTranslation } from "./use-video-translation";
import { useVideoUpload } from "./use-video-upload";
import { videoActionClass } from "./video-author-section";
import { VideoUploadField } from "./video-upload-field";
import { YouTubePlayer } from "./youtube-player";

/** Chooses one video for the text being edited: a file, or a YouTube link. */
export function LessonVideoDialog({ authoring, file, onInsert, onClose }: {
  authoring: LessonVideoAuthoring;
  /** A file dropped on the text, uploaded straight away. */
  file?: File;
  onInsert: (video: LessonVideo) => void;
  onClose: () => void;
}) {
  const { t } = useVideoTranslation();
  const { target, sources } = authoring;
  const id = useId();
  const [source, setSource] = useState<LessonVideoSource>(sources[0]!);
  const [url, setUrl] = useState("");
  const [touched, setTouched] = useState(false);
  const upload = useVideoUpload(target);
  const capability = useQuery({ queryKey: ["video-capabilities"], queryFn: videoApi.capabilities, retry: false, enabled: sources.includes("upload") });
  const dropped = useRef(file);
  useEffect(() => {
    const pending = dropped.current;
    dropped.current = undefined;
    if (pending && sources.includes("upload")) void upload.choose(pending);
    // Runs once, for the file the dialog was opened with.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const videoId = parseYouTubeVideoId(url);
  const uploaded = !upload.busy && upload.asset && ["VERIFYING", "PROCESSING", "READY"].includes(upload.asset.state) ? upload.asset.id : null;
  const video: LessonVideo | null = source === "youtube"
    ? videoId ? { kind: "youtube", videoId } : null
    : uploaded ? { kind: "upload", assetId: uploaded } : null;
  const close = () => {
    if (upload.asset && !window.confirm(t("text_video_discard"))) return;
    upload.discard();
    onClose();
  };
  const insert = () => {
    if (!video) return;
    if (video.kind === "upload") upload.keep();
    // An upload finished before the author switched to a YouTube link.
    else upload.discard();
    onInsert(video);
  };
  const invalid = touched && Boolean(url) && !videoId;
  return (
    <Modal open onOpenChange={(open) => { if (!open) close(); }}>
      <ModalContent title={t("text_video_add")} description={t("text_video_help")} className="max-w-2xl text-ink">
        <button type="button" onClick={close} aria-label={t("close")} className="absolute right-4 top-3.5 grid size-9 place-items-center rounded-lg text-sub transition-colors hover:bg-accent hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand">
          <X aria-hidden className="size-5" />
        </button>
        <div className="min-h-0 flex-1 space-y-5 overflow-y-auto p-5 sm:p-6">
          {sources.length > 1 ? (
            <div role="tablist" aria-label={t("text_video_source")} className="flex gap-1 rounded-lg bg-canvas p-1">
              {sources.map((value) => (
                <button key={value} type="button" role="tab" id={`${id}-${value}`} aria-selected={source === value} aria-controls={`${id}-panel`} disabled={upload.busy && source !== value} onClick={() => setSource(value)}
                  className={`h-9 flex-1 rounded-md px-3 text-sm font-semibold focus-visible:outline-2 focus-visible:outline-brand disabled:opacity-50 ${source === value ? "bg-card text-brand shadow-sm" : "text-sub hover:text-ink"}`}>
                  {t(value === "upload" ? "text_video_upload" : "youtube_title")}
                </button>
              ))}
            </div>
          ) : null}
          <div id={`${id}-panel`} role={sources.length > 1 ? "tabpanel" : undefined} aria-labelledby={sources.length > 1 ? `${id}-${source}` : undefined}>
            {source === "upload" ? (
              <VideoUploadField
                asset={upload.asset}
                percent={upload.percent}
                paused={upload.paused}
                disabled={upload.busy || upload.paused || capability.data?.enabled !== true}
                maxBytes={capability.data?.maxBytes}
                loadingLimit={capability.isPending}
                error={upload.error || (capability.isError ? t("limit_unavailable") : capability.data?.enabled === false ? t("disabled") : "")}
                onChoose={(chosen) => void upload.choose(chosen)}
                onPause={upload.pause}
                onResume={upload.resume}
                onRetry={upload.retry}
              />
            ) : (
              <div className="space-y-4">
                <label className="grid gap-2 text-sm font-semibold text-ink">{t("youtube_url")}
                  <Input value={url} type="url" inputMode="url" autoComplete="off" maxLength={2048} aria-invalid={invalid} aria-describedby={invalid ? `${id}-error` : undefined} placeholder="https://www.youtube.com/watch?v=…"
                    onChange={(event) => setUrl(event.target.value)} onBlur={() => setTouched(true)}
                    onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); insert(); } }} />
                </label>
                {invalid ? <p id={`${id}-error`} role="alert" className="text-sm text-error">{t("youtube_invalid")}</p> : null}
                {videoId ? <YouTubePlayer key={videoId} videoId={videoId} title={t("text_video")} /> : <div className="grid min-h-[200px] place-items-center rounded-xl border border-dashed border-border bg-canvas px-6 text-center text-sm text-sub">{t("youtube_empty")}</div>}
              </div>
            )}
          </div>
        </div>
        <div className="flex shrink-0 items-center justify-end gap-2 border-t border-border bg-card px-5 py-3 sm:px-6">
          <button type="button" className={videoActionClass} onClick={close}>{t("cancel")}</button>
          <button type="button" onClick={insert} disabled={!video} className="h-10 rounded-lg bg-brand px-4 text-sm font-semibold text-on-brand hover:bg-brand-deep focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand disabled:opacity-50">{t("text_video_insert")}</button>
        </div>
      </ModalContent>
    </Modal>
  );
}
