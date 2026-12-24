"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { videoExtensions, videoMaxBytes, type VideoAssetSummary } from "@cove/shared";
import { videoApi, type VideoTarget } from "@/lib/video-api";
import { useVideoTranslation } from "./use-video-translation";
import { formatVideoBytes } from "./video-upload-field";

/**
 * Uploading one video file to a lesson, for a video lesson and for a video in
 * a text. An upload is discarded with its dialog unless `keep` says it was used.
 */
export function useVideoUpload(
  target: VideoTarget,
  options: { editable?: boolean; onStart?: () => void; onUploaded?: () => void } = {},
) {
  const { t } = useVideoTranslation();
  const editable = options.editable ?? true;
  const { academyId, courseId, lectureId } = target;
  const callbacks = useRef(options);
  useEffect(() => { callbacks.current = options; });
  const [asset, setAsset] = useState<VideoAssetSummary | null>(null),
    [busy, setBusy] = useState(false),
    [paused, setPaused] = useState(false),
    [percent, setPercent] = useState(0),
    [error, setError] = useState("");
  const lastFile = useRef<File | null>(null),
    transfer = useRef<ReturnType<typeof videoApi.upload> | null>(null),
    created = useRef<string | null>(null),
    alive = useRef(true);
  const assetId = asset?.id;
  const state = asset?.state;
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      void transfer.current?.abort();
    };
  }, []);
  useEffect(() => {
    if (
      !assetId ||
      !created.current ||
      ["READY", "FAILED", "CANCELLED"].includes(state ?? "")
    )
      return;
    const timer = setInterval(() => {
      void videoApi
        .status({ academyId, courseId, lectureId, assetId })
        .then((a) => {
          if (alive.current) setAsset(a);
        })
        .catch((e) => {
          if (alive.current) setError(e.message);
        });
    }, 2000);
    return () => clearInterval(timer);
  }, [assetId, state, academyId, courseId, lectureId]);
  async function choose(file?: File) {
    if (!file) return;
    if (!editable || busy || paused) return;
    setError("");
    if (
      !file.size ||
      file.size > videoMaxBytes ||
      !videoExtensions.includes(
        file.name
          .split(".")
          .at(-1)
          ?.toLowerCase() as (typeof videoExtensions)[number],
      )
    ) {
      setError(t("invalid_file"));
      return;
    }
    setBusy(true);
    callbacks.current.onStart?.();
    setPaused(false);
    lastFile.current = file;
    setPercent(0);
    try {
      const limits = await videoApi.capabilities();
      if (!limits.enabled) throw new Error(t("disabled"));
      if (BigInt(file.size) > BigInt(limits.maxBytes))
        throw new Error(
          t("file_too_large", { size: formatVideoBytes(limits.maxBytes) }),
        );
      const key = `cove-video-upload:${target.academyId}:${target.courseId}:${target.lectureId}:${file.name}:${file.size}:${file.lastModified}`;
      const id = localStorage.getItem(key) ?? crypto.randomUUID();
      localStorage.setItem(key, id);
      const grant = await videoApi.reserve({
        ...target,
        filename: file.name,
        byteSize: String(file.size),
        requestKey: id,
      });
      created.current = grant.assetId;
      setAsset({
        id: grant.assetId,
        state: "UPLOADING",
        filename: file.name,
        byteSize: String(file.size),
        durationMs: 0,
        failureCode: null,
        renditions: [],
        masterPath: "",
        mp4Path: "",
        posterPath: "",
      });
      transfer.current = videoApi.upload(file, grant, (n) => {
        if (alive.current) setPercent(n);
      });
      await transfer.current.promise;
      await videoApi.finish({ ...target, assetId: grant.assetId });
      localStorage.removeItem(key);
      if (alive.current) {
        setAsset(await videoApi.status({ ...target, assetId: grant.assetId }));
        callbacks.current.onUploaded?.();
      }
    } catch (e) {
      if (alive.current)
        setError(e instanceof Error ? e.message : t("upload_failed"));
    } finally {
      if (alive.current) setBusy(false);
    }
  }
  const discard = () => {
    void transfer.current?.abort();
    if (created.current)
      void videoApi.cancel({ ...target, assetId: created.current }).catch(() => undefined);
  };
  const keep = useCallback(() => { created.current = null; }, []);
  const uploading = editable && state === "UPLOADING";
  return {
    asset, setAsset, busy, paused, percent, error, setError, choose, discard, keep,
    pause: uploading && busy
      ? () => {
          void transfer.current?.abort();
          setBusy(false);
          setPaused(true);
        }
      : undefined,
    resume: uploading && (paused || Boolean(error))
      ? () => {
          if (paused) {
            setPaused(false);
            setBusy(true);
            transfer.current?.resume();
          } else if (lastFile.current) void choose(lastFile.current);
        }
      : undefined,
    retry: asset && editable && !busy && asset.failureCode?.startsWith("TRANSIENT")
      ? () => {
          void videoApi
            .retry({ ...target, assetId: asset.id })
            .then(() => {
              setError("");
              setAsset({ ...asset, state: "VERIFYING", failureCode: null });
            })
            .catch((cause) => setError(cause.message));
        }
      : undefined,
  };
}
