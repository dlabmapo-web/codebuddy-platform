import { BadRequestException, Controller, Get, Headers, Query, Res, UnauthorizedException } from "@nestjs/common";
import { lessonImageQuerySchema } from "@cove/shared";
import type { Response } from "express";
import { z } from "zod";

import { RateLimitService } from "../academies/rate-limit.service.js";
import { SupabaseAuthService } from "../auth/supabase-auth.service.js";
import { LessonImageService } from "./lesson-image.service.js";

const querySchema = lessonImageQuerySchema.extend({ assetId: z.uuid().toLowerCase() });

@Controller("lesson-images")
export class LessonImageController {
  constructor(
    private readonly images: LessonImageService,
    private readonly auth: SupabaseAuthService,
    private readonly limits: RateLimitService,
  ) {}

  @Get("shown")
  async shown(@Query() input: unknown, @Headers("authorization") header: string | undefined) {
    const identity = await this.identify(header);
    const query = lessonImageQuerySchema.pick({ kind: true, academyId: true, materialId: true, classId: true }).safeParse(input);
    if (!query.success) throw new BadRequestException("Invalid picture request");
    return { ids: await this.images.shown(identity, query.data) };
  }

  @Get()
  async read(
    @Query() input: unknown,
    @Headers("authorization") header: string | undefined,
    @Headers("if-none-match") known: string | undefined,
    @Res() res: Response,
  ) {
    const identity = await this.identify(header);
    const query = querySchema.safeParse(input);
    if (!query.success) throw new BadRequestException("Invalid picture request");
    const { assetId, ...scope } = query.data;
    const file = await this.images.file(identity, scope, assetId);
    const etag = `"${file.etag}"`;
    // Access was checked above; an unchanged picture needs no storage read.
    if (known === etag) {
      res.status(304).setHeader("ETag", etag);
      res.end();
      return;
    }
    // Headers follow the read, so a failed download never looks like a picture.
    const { bytes, mimeType } = await file.read();
    res.setHeader("ETag", etag);
    res.setHeader("Content-Type", mimeType);
    res.setHeader("Content-Length", bytes.length);
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.end(bytes);
  }

  private async identify(header: string | undefined) {
    if (!header?.startsWith("Bearer ")) throw new UnauthorizedException();
    const identity = await this.auth.verifyAccessToken(header.slice(7));
    this.limits.assert(`lesson-image:${identity.authUserId}`, 600, 60_000);
    return identity;
  }
}
