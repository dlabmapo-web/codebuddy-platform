import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Header,
  Headers,
  Post,
  Query,
  Res,
  UnauthorizedException,
} from "@nestjs/common";
import type { Response } from "express";
import { z } from "zod";
import {
  reserveVideoSchema,
  saveVideoSchema,
  saveYouTubeVideoSchema,
  videoTargetSchema,
  videoReadSchema,
  videoCheckpointSchema,
  videoReportQuerySchema,
} from "@cove/shared";
import { SupabaseAuthService } from "../auth/supabase-auth.service.js";
import { RateLimitService } from "../academies/rate-limit.service.js";
import { VideoService } from "./video.service.js";
import { VideoStorage } from "./video-storage.js";
import { sendVideoMedia } from "./video-media.js";
const uploadTarget = videoTargetSchema.extend({ assetId: z.uuid() });
const querySchema = videoReadSchema.extend({
  preview: z
    .enum(["true", "false"])
    .optional()
    .transform((v) => v === "true"),
  resource: z
    .enum(["true", "false"])
    .optional()
    .transform((v) => v === "true"),
});
function parse<T>(schema: z.ZodType<T>, input: unknown): T {
  const result = schema.safeParse(input);
  if (!result.success)
    throw new BadRequestException(
      result.error.issues.map((x) => x.message).join("; "),
    );
  return result.data;
}
@Controller("videos")
export class VideoController {
  constructor(
    private readonly videos: VideoService,
    private readonly storage: VideoStorage,
    private readonly auth: SupabaseAuthService,
    private readonly limits: RateLimitService,
  ) {}
  private async identify(header?: string, media = false) {
    if (!header?.startsWith("Bearer ")) throw new UnauthorizedException();
    const identity = await this.auth.verifyAccessToken(header.slice(7));
    this.limits.assert(
      `video:${media ? "media" : "control"}:${identity.authUserId}`,
      media ? 600 : 120,
      60000,
    );
    return identity;
  }
  @Get("capabilities") capabilities() {
    return {
      enabled: this.videos.enabled(),
      maxBytes: String(
        Math.min(
          5000000000,
          Number(process.env.VIDEO_MAX_UPLOAD_BYTES ?? 5000000000),
        ),
      ),
    };
  }
  @Post("reserve") async reserve(
    @Body() body: unknown,
    @Headers("authorization") auth?: string,
  ) {
    return this.videos.reserve(
      await this.identify(auth),
      parse(reserveVideoSchema, body),
    );
  }
  @Post("finish") async finish(
    @Body() body: unknown,
    @Headers("authorization") auth?: string,
  ) {
    return this.videos.finish(
      await this.identify(auth),
      parse(uploadTarget, body),
    );
  }
  @Get("asset") async asset(
    @Query() query: unknown,
    @Headers("authorization") auth?: string,
  ) {
    return this.videos.status(
      await this.identify(auth),
      parse(uploadTarget, query),
    );
  }
  @Post("cancel") async cancel(
    @Body() body: unknown,
    @Headers("authorization") auth?: string,
  ) {
    return this.videos.cancel(
      await this.identify(auth),
      parse(uploadTarget, body),
    );
  }
  @Post("retry") async retry(
    @Body() body: unknown,
    @Headers("authorization") auth?: string,
  ) {
    return this.videos.retry(
      await this.identify(auth),
      parse(uploadTarget, body),
    );
  }
  @Post("caption") async caption(
    @Body() body: unknown,
    @Headers("authorization") auth?: string,
  ) {
    return this.videos.caption(
      await this.identify(auth),
      parse(
        uploadTarget.extend({
          language: z.string().max(35),
          label: z.string().max(80),
          content: z.string().max(2000000),
        }),
        body,
      ),
    );
  }
  @Post() async save(
    @Body() body: unknown,
    @Headers("authorization") auth?: string,
  ) {
    const identity = await this.identify(auth);
    return body && typeof body === "object" && "source" in body && body.source === "YOUTUBE"
      ? this.videos.saveYouTube(identity, parse(saveYouTubeVideoSchema, body))
      : this.videos.save(identity, parse(saveVideoSchema, body));
  }
  @Post("visibility") async visibility(
    @Body() body: unknown,
    @Headers("authorization") auth?: string,
  ) {
    const data = parse(
      videoTargetSchema.extend({
        materialId: z.uuid(),
        isVisible: z.boolean(),
      }),
      body,
    );
    return this.videos.mutate(await this.identify(auth), data, data.isVisible);
  }
  @Delete() async remove(
    @Body() body: unknown,
    @Headers("authorization") auth?: string,
  ) {
    return this.videos.mutate(
      await this.identify(auth),
      parse(videoTargetSchema.extend({ materialId: z.uuid() }), body),
    );
  }
  @Get("resources")
  @Header("Cache-Control", "private, no-store")
  async resources(
    @Query() query: unknown,
    @Headers("authorization") auth?: string,
  ) {
    return this.videos.resources(
      await this.identify(auth),
      parse(querySchema, query),
    );
  }
  @Get() @Header("Cache-Control", "private, no-store") async read(
    @Query() query: unknown,
    @Headers("authorization") auth?: string,
  ) {
    return this.videos.read(
      await this.identify(auth),
      parse(querySchema, query),
    );
  }
  @Post("session") async session(
    @Body() body: unknown,
    @Headers("authorization") auth?: string,
  ) {
    return this.videos.session(
      await this.identify(auth),
      parse(videoReadSchema.required({ classId: true }), body),
    );
  }
  @Post("checkpoint") async checkpoint(
    @Body() body: unknown,
    @Headers("authorization") auth?: string,
  ) {
    return this.videos.checkpoint(
      await this.identify(auth),
      parse(videoCheckpointSchema, body),
    );
  }
  @Get("report") @Header("Cache-Control", "private, no-store") async report(
    @Query() query: unknown,
    @Headers("authorization") auth?: string,
  ) {
    return this.videos.report(await this.identify(auth), parse(videoReportQuerySchema, query));
  }
  @Get("history") @Header("Cache-Control", "private, no-store") async history(
    @Query() query: unknown,
    @Headers("authorization") auth?: string,
  ) {
    return this.videos.history(
      await this.identify(auth),
      parse(
        querySchema
          .required({ classId: true })
          .extend({ userId: z.uuid().optional() }),
        query,
      ),
    );
  }
  @Get("media") async media(
    @Query() query: unknown,
    @Headers("authorization") auth: string | undefined,
    @Headers("range") range: string | undefined,
    @Res() res: Response,
  ) {
    const identity = await this.identify(auth, true);
    const input = parse(
      querySchema.extend({
        assetId: z.uuid(),
        path: z.string().min(1).max(150),
      }),
      query,
    );
    const key = await this.videos.mediaKey(identity, input);
    await sendVideoMedia(this.storage, key, range, res);
  }
}
