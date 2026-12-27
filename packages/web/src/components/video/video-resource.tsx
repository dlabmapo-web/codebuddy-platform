"use client";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useVideoTranslation } from "./use-video-translation";
import { Modal, ModalContent } from "@/components/studio/primitives";
import { videoApi } from "@/lib/video-api";
import dynamic from "next/dynamic";
import { retryVideoRead, videoReadRetryDelay } from "./video-read-recovery";
// An optional video should not put the streaming library on every lesson's critical path.
const VideoPlayer = dynamic(() => import("./video-player").then((module) => module.VideoPlayer), { ssr: false });
const YouTubePlayer = dynamic(() => import("./youtube-player").then((module) => module.YouTubePlayer), { ssr: false });

export function VideoResource({
  academyId,
  materialId,
  classId,
  title,
  preview = false,
}: {
  academyId: string;
  materialId: string;
  classId?: string;
  title: string;
  preview?: boolean;
}) {
  const [open, setOpen] = useState(false),
    { t } = useVideoTranslation();
  const query = useQuery({
    queryKey: ["video-resource", academyId, materialId, classId, preview],
    queryFn: () =>
      videoApi.read({ academyId, materialId, classId, preview, resource: true }),
    enabled: open,
    retry: retryVideoRead,
    retryDelay: videoReadRetryDelay,
  });
  return (
    <>
      <button
        type="button"
        className="text-brand"
        onClick={() => {
          document.querySelectorAll("video").forEach((v) => v.pause());
          setOpen(true);
        }}
      >
        {title}
      </button>
      {open ? (
        <Modal open onOpenChange={setOpen}>
          <ModalContent title={title} className="max-w-5xl">
            <h2>{title}</h2>
            {query.data?.source === "YOUTUBE" ? (
              <div className="p-4"><YouTubePlayer videoId={query.data.config.youtubeVideoId} title={title} /></div>
            ) : query.data ? (
              <VideoPlayer
                data={query.data}
                academyId={academyId}
                classId={classId}
                preview={preview}
                resource
              />
            ) : (
              <div role={query.isError ? "alert" : "status"}>
                <p>{t(query.isError ? "unavailable" : "loading")}</p>
                {query.isError ? (
                  <button
                    type="button"
                    disabled={query.isFetching}
                    onClick={() => void query.refetch()}
                  >
                    {t("retry")}
                  </button>
                ) : null}
              </div>
            )}
            <button type="button" onClick={() => setOpen(false)}>
              {t("close")}
            </button>
          </ModalContent>
        </Modal>
      ) : null}
    </>
  );
}
