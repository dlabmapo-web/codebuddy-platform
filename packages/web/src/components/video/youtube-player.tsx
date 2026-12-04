"use client";

import { useEffect, useRef, useState } from "react";
import { ExternalLink } from "lucide-react";
import { useOptionalAcademySlug } from "@/components/studio/academy-route-provider";
import { useLocale } from "@/i18n";
import { routes } from "@/lib/routes";
import { useVideoTranslation } from "./use-video-translation";

type Player = { destroy(): void };
type PlayerApi = { Player: new (iframe: HTMLIFrameElement, options: {
  events: { onReady(): void; onError(): void };
}) => Player };
type YouTubeWindow = Window & { YT?: PlayerApi; onYouTubeIframeAPIReady?: () => void };
const loadDeadline = 12_000;
let apiPromise: Promise<PlayerApi> | undefined;

function loadPlayerApi() {
  const target = window as YouTubeWindow;
  if (target.YT?.Player) return Promise.resolve(target.YT);
  if (!apiPromise) {
    apiPromise = new Promise<PlayerApi>((resolve, reject) => {
      const script = document.createElement("script");
      const previous = target.onYouTubeIframeAPIReady;
      const dispose = () => {
        window.clearTimeout(timeout);
        target.onYouTubeIframeAPIReady = previous;
      };
      const fail = () => {
        dispose();
        script.remove();
        reject(new Error("YouTube player API unavailable"));
      };
      const timeout = window.setTimeout(fail, loadDeadline);
      target.onYouTubeIframeAPIReady = () => {
        if (!target.YT?.Player) { fail(); return; }
        dispose();
        resolve(target.YT);
        previous?.();
      };
      script.src = "https://www.youtube.com/iframe_api";
      script.referrerPolicy = "strict-origin-when-cross-origin";
      script.async = true;
      script.onerror = fail;
      document.head.append(script);
    }).catch((error: unknown) => {
      apiPromise = undefined;
      throw error;
    });
  }
  return apiPromise;
}

export function YouTubePlayer({ videoId, title }: { videoId: string; title: string }) {
  const { t } = useVideoTranslation();
  const locale = useLocale();
  const academySlug = useOptionalAcademySlug();
  const frameTitle = t("youtube_player", { title });
  const host = useRef<HTMLDivElement>(null);
  const [failed, setFailed] = useState(false);
  const [compatibilityLink, setCompatibilityLink] = useState(false);

  useEffect(() => {
    if (!host.current) return;
    const container = host.current;
    const iframe = document.createElement("iframe");
    // The app's cross-origin isolation is needed by the classroom coding
    // runtime. Give the public provider a fresh credentialless context.
    iframe.setAttribute("credentialless", "");
    const embed = new URL(`https://www.youtube-nocookie.com/embed/${videoId}`);
    embed.search = new URLSearchParams({ autoplay: "0", playsinline: "1", hl: locale, enablejsapi: "1", origin: window.location.origin }).toString();
    iframe.src = embed.href;
    iframe.title = frameTitle;
    iframe.className = "absolute inset-0 size-full border-0";
    iframe.referrerPolicy = "strict-origin-when-cross-origin";
    iframe.allow = "encrypted-media; picture-in-picture; fullscreen";
    iframe.allowFullscreen = true;
    container.replaceChildren(iframe);
    let active = true;
    let player: Player | undefined;
    function fail() { if (active) setFailed(true); }
    const timeout = window.setTimeout(fail, loadDeadline + 2_000);
    if (window.crossOriginIsolated && !("credentialless" in iframe)) {
      queueMicrotask(() => { if (active) setCompatibilityLink(true); });
    }
    void loadPlayerApi().then((api) => {
      if (!active) return;
      player = new api.Player(iframe, { events: {
        onReady: () => { if (active) { window.clearTimeout(timeout); setFailed(false); } },
        onError: () => { window.clearTimeout(timeout); fail(); },
      } });
    }).catch(fail);
    return () => {
      active = false;
      window.clearTimeout(timeout);
      player?.destroy();
      container.replaceChildren();
    };
  }, [frameTitle, locale, videoId]);

  return (
    <div className="min-w-0">
      <div ref={host} className="relative aspect-video min-h-[200px] w-full overflow-hidden rounded-xl bg-black" />
      {compatibilityLink && academySlug ? <a className="mt-3 inline-flex items-center gap-1.5 text-sm font-semibold text-brand hover:underline" href={routes.academyYouTubePlayer(academySlug, videoId)} target="_blank" rel="noopener">
        {t("youtube_compatibility")}<ExternalLink aria-hidden className="size-4" />
      </a> : null}
      {failed ? <div role="alert" className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-card px-4 py-3 text-sm text-ink">
        <span>{t("youtube_unavailable")}</span>
        <a className="inline-flex items-center gap-1.5 font-semibold text-brand underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-brand" href={`https://www.youtube.com/watch?v=${videoId}`} target="_blank" rel="noreferrer">
          {t("youtube_open")}<ExternalLink aria-hidden className="size-4" />
        </a>
      </div> : null}
    </div>
  );
}
