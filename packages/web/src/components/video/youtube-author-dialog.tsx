"use client";

import { useId, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { SquarePlay } from "lucide-react";
import { parseYouTubeVideoId, type SaveYouTubeVideo, type VideoReadResult } from "@cove/shared";
import { Input, Modal, ModalContent } from "@/components/studio/primitives";
import { videoApi, type VideoTarget } from "@/lib/video-api";
import { useVideoTranslation } from "./use-video-translation";
import { videoActionClass } from "./video-author-section";
import { YouTubePlayer } from "./youtube-player";

type AuthorProps = {
  target: VideoTarget;
  material?: { id: string; title: string };
  editable?: boolean;
  onClose: () => void;
  onSaved: () => Promise<unknown>;
};
type YouTubeVideo = Extract<VideoReadResult, { source: "YOUTUBE" }>;

function isYouTubeVideo(data: VideoReadResult | undefined): data is YouTubeVideo {
  return data?.source === "YOUTUBE";
}

export function YouTubeAuthorDialog(props: AuthorProps) {
  const { t } = useVideoTranslation();
  const { material, target, onClose } = props;
  const detail = useQuery({
    queryKey: ["youtube-author", target.academyId, material?.id],
    queryFn: () => videoApi.read({ academyId: target.academyId, materialId: material!.id, preview: true }),
    enabled: Boolean(material), staleTime: 0, gcTime: 0, retry: false,
  });
  const data = detail.data;
  const initial = isYouTubeVideo(data) ? data : undefined;
  if (!material || initial) return <YouTubeAuthorForm {...props} initial={initial} />;
  return <Modal open onOpenChange={(open) => { if (!open) onClose(); }}>
    <ModalContent title={t("youtube_title")} description={t("youtube_help")} className="max-w-2xl">
      <div className="space-y-3 p-6 text-sm">
        {detail.isPending ? <p role="status">{t("loading")}</p> : <p role="alert">{t("unavailable")}</p>}
        <button type="button" className={videoActionClass} onClick={onClose}>{t("close")}</button>
      </div>
    </ModalContent>
  </Modal>;
}

function YouTubeAuthorForm({ target, material, editable = true, onClose, onSaved, initial }: AuthorProps & { initial?: YouTubeVideo }) {
  const { t } = useVideoTranslation();
  const id = useId();
  const [requestKey] = useState(() => crypto.randomUUID());
  const [title, setTitle] = useState(initial?.title ?? "");
  const [url, setUrl] = useState(initial ? `https://www.youtube.com/watch?v=${initial.config.youtubeVideoId}` : "");
  const [placement, setPlacement] = useState<SaveYouTubeVideo["placement"]>(initial?.config.placement ?? "MAIN");
  const [dirty, setDirty] = useState(false);
  const [touchedUrl, setTouchedUrl] = useState(false);
  const videoId = parseYouTubeVideoId(url);
  const invalid = touchedUrl && !videoId;
  const save = useMutation({ mutationFn: videoApi.save,
    onSuccess: async () => { try { await onSaved(); } finally { onClose(); } },
  });
  const stale = (save.error as (Error & { status?: number }) | null)?.status === 409;
  const dismiss = () => {
    if (save.isPending || (dirty && !window.confirm(t("discard")))) return;
    onClose();
  };
  return <Modal open onOpenChange={(open) => { if (!open) dismiss(); }}>
    <ModalContent title={t("youtube_title")} description={t("youtube_help")} className="max-w-2xl">
      <form id={id} className="min-h-0 flex-1 space-y-5 overflow-y-auto p-5 sm:p-6" onSubmit={(event) => {
        event.preventDefault();
        if (!videoId || !title.trim() || !editable || save.isPending) return;
        save.mutate({ ...target, source: "YOUTUBE", materialId: material?.id, title, url, placement, requestKey, revision: initial?.config.revision ?? 1 });
      }}>
        <div className="grid gap-3 sm:grid-cols-[1fr_12rem]">
          <label className="grid gap-2 text-sm font-semibold text-ink">{t("title")}
            <Input value={title} maxLength={128} required disabled={!editable || save.isPending} onChange={(event) => { setTitle(event.target.value); setDirty(true); }} />
          </label>
          <label className="grid gap-2 text-sm font-semibold text-ink">{t("placement")}
            <select className="h-10 w-full rounded-lg border border-border bg-card px-3 font-normal text-ink focus-visible:outline-2 focus-visible:outline-brand" value={placement} disabled={!editable || save.isPending} onChange={(event) => { setPlacement(event.target.value as SaveYouTubeVideo["placement"]); setDirty(true); }}>
              <option value="MAIN">{t("main")}</option><option value="BOTH">{t("both")}</option><option value="SUPPLEMENTARY">{t("supplementary")}</option>
            </select>
          </label>
        </div>
        <label className="grid gap-2 text-sm font-semibold text-ink">{t("youtube_url")}
          <Input value={url} type="url" inputMode="url" autoComplete="off" maxLength={2048} required disabled={!editable || save.isPending} aria-invalid={invalid} aria-describedby={invalid ? `${id}-url-error` : undefined} placeholder="https://www.youtube.com/watch?v=…" onChange={(event) => { setUrl(event.target.value); setDirty(true); }} onBlur={() => { if (url) setTouchedUrl(true); }} />
        </label>
        {invalid ? <p id={`${id}-url-error`} role="alert" className="text-sm text-error">{t("youtube_invalid")}</p> : null}
        <section aria-label={t("preview")}>
          <p className="mb-2 flex items-center gap-2 text-sm font-semibold text-ink"><SquarePlay aria-hidden className="size-5 text-[#ff0033]" />{t("preview")}</p>
          {videoId ? <YouTubePlayer key={videoId} videoId={videoId} title={t("youtube_title")} /> : <div className="grid min-h-[200px] place-items-center rounded-xl border border-dashed border-border bg-canvas px-6 text-center text-sm text-sub">{t("youtube_empty")}</div>}
        </section>
        {save.isError ? <p role="alert" className="text-sm text-error">{t(stale ? "youtube_stale" : "save_failed")}</p> : null}
      </form>
      <div className="flex shrink-0 items-center justify-end gap-2 border-t border-border bg-card px-5 py-3 sm:px-6">
        <button type="button" className={videoActionClass} onClick={dismiss} disabled={save.isPending}>{t("cancel")}</button>
        {editable ? <button className="h-10 rounded-lg bg-brand px-4 text-sm font-semibold text-on-brand hover:bg-brand-deep focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand disabled:opacity-50" type="submit" form={id} disabled={!videoId || !title.trim() || save.isPending}>{t("save")}</button> : null}
      </div>
    </ModalContent>
  </Modal>;
}
