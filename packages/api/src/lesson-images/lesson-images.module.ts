import { Module } from "@nestjs/common";
import { AcademiesModule } from "../academies/academies.module.js";
import { AuthModule } from "../auth/auth.module.js";
import { ExplanationsModule } from "../explanations/explanations.module.js";
import { LearnModule } from "../learn/learn.module.js";
import { ManualModule } from "../manual/manual.module.js";
import { LessonImageController } from "./lesson-image.controller.js";
import { LessonImageService } from "./lesson-image.service.js";

/** Private pictures inside lesson text, served as files a browser can cache. */
@Module({
  imports: [AcademiesModule, AuthModule, ExplanationsModule, LearnModule, ManualModule],
  controllers: [LessonImageController],
  providers: [LessonImageService],
})
export class LessonImagesModule {}
