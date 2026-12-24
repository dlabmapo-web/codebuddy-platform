import { BadRequestException, Controller, Get, Header, Headers, Query, Res, UnauthorizedException } from "@nestjs/common";
import { lessonVideoLimit, lessonVideoScopeSchema } from "@cove/shared";
import type { Response } from "express";
import { z } from "zod";

import { RateLimitService } from "../academies/rate-limit.service.js";
import { SupabaseAuthService } from "../auth/supabase-auth.service.js";
import { LessonVideoService } from "./lesson-video.service.js";
import { sendVideoMedia } from "./video-media.js";
import { VideoStorage } from "./video-storage.js";

const idsSchema = z.object({
  ids: z.string().transform((value) => [...new Set(value.toLowerCase().split(","))]).pipe(z.array(z.uuid()).min(1).max(lessonVideoLimit)),
});
const fileSchema = z.object({ assetId: z.uuid(), path: z.string().min(1).max(150) });

function parse<T>(schema: z.ZodType<T>, input: unknown): T {
  const result = schema.safeParse(input);
  if (!result.success) throw new BadRequestException("Invalid video request");
  return result.data;
}

@Controller("lesson-videos")
export class LessonVideoController {
  constructor(
    private readonly videos: LessonVideoService,
    private readonly storage: VideoStorage,
    private readonly auth: SupabaseAuthService,
    private readonly limits: RateLimitService,
  ) {}

  /** Media shares the video lesson allowance; both feed the same player. */
  private async identify(header: string | undefined, media: boolean) {
    if (!header?.startsWith("Bearer ")) throw new UnauthorizedException();
    const identity = await this.auth.verifyAccessToken(header.slice(7));
    this.limits.assert(media ? `video:media:${identity.authUserId}` : `lesson-video:read:${identity.authUserId}`, media ? 600 : 120, 60_000);
    return identity;
  }

  @Get()
  @Header("Cache-Control", "private, no-store")
  async read(@Query() query: unknown, @Headers("authorization") auth?: string) {
    return this.videos.read(await this.identify(auth, false), parse(lessonVideoScopeSchema, query), parse(idsSchema, query).ids);
  }

  @Get("media")
  async media(
    @Query() query: unknown,
    @Headers("authorization") auth: string | undefined,
    @Headers("range") range: string | undefined,
    @Res() res: Response,
  ) {
    const identity = await this.identify(auth, true);
    const { assetId, path } = parse(fileSchema, query);
    const key = await this.videos.mediaKey(identity, parse(lessonVideoScopeSchema, query), assetId, path);
    await sendVideoMedia(this.storage, key, range, res);
  }
}
