import { Module } from "@nestjs/common";
import { AcademiesModule } from "../academies/academies.module.js";
import { AuthModule } from "../auth/auth.module.js";
import { AuthorizationModule } from "../authorization/authorization.module.js";
import { ExamModule } from "../exam/exam.module.js";
import { ManualModule } from "../manual/manual.module.js";
import { LessonVideoController } from "./lesson-video.controller.js";
import { LessonVideoService } from "./lesson-video.service.js";
import { VideosModule } from "./videos.module.js";

/** Videos inside lesson text. Apart from VideosModule, which manual materials must not depend on. */
@Module({
  imports: [AcademiesModule, AuthModule, AuthorizationModule, ExamModule, ManualModule, VideosModule],
  controllers: [LessonVideoController],
  providers: [LessonVideoService],
})
export class LessonVideosModule {}
