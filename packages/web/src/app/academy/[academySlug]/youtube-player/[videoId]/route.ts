import { youtubeVideoIdSchema } from '@cove/shared';
import { cookies } from 'next/headers';
import { requireAcademyRoute } from '@/lib/academy-route';

// A deliberately separate document, not a SPA route. No Cove app or provider
// script runs in this document. The single allowed frame runs the native player.
export async function GET(_request: Request, { params }: {
  params: Promise<{ academySlug: string; videoId: string }>;
}) {
  const { academySlug, videoId } = await params;
  if (!youtubeVideoIdSchema.safeParse(videoId).success) return new Response(null, { status: 404 });
  await requireAcademyRoute(academySlug);
  const korean = (await cookies()).get('i18next')?.value === 'ko';
  const title = korean ? 'YouTube 동영상' : 'YouTube video';
  const open = korean ? 'YouTube에서 열기' : 'Open on YouTube';
  return new Response(`<!doctype html>
<html lang="${korean ? 'ko' : 'en'}"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title} · Cove Studio</title><style>
:root{font-family:system-ui,sans-serif;color-scheme:light dark}body{margin:0;background:Canvas;color:CanvasText}
main{max-width:1100px;margin:auto;padding:16px}header{display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:18px}
h1{font-size:18px;margin:0}a{color:LinkText}iframe{display:block;width:100%;aspect-ratio:16/9;min-height:200px;border:0;border-radius:12px;background:#000}
</style><main><header><h1>${title} · Cove Studio</h1><a href="https://www.youtube.com/watch?v=${videoId}" target="_blank" rel="noreferrer">${open}</a></header>
<iframe title="${title}" src="https://www.youtube-nocookie.com/embed/${videoId}?playsinline=1&amp;autoplay=0&amp;hl=${korean ? 'ko' : 'en'}" allow="encrypted-media; picture-in-picture; fullscreen" allowfullscreen referrerpolicy="strict-origin-when-cross-origin"></iframe></main></html>`, {
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'private, no-store',
      'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; frame-src https://www.youtube-nocookie.com; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
      'Cross-Origin-Embedder-Policy': 'unsafe-none',
      'Referrer-Policy': 'strict-origin-when-cross-origin',
      'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'DENY',
    },
  });
}
