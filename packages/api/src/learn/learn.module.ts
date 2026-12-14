import { ArduinoService } from "../arduino/service.js";
import { ArduinoController } from "../arduino/controller.js";
import { ProgrammingReviewService } from "./programming-review.service.js";
import { MonitoringRevocationModule } from "../monitoring/monitoring-revocation.module.js";
import { PracticeSubmissionController } from "./practice-submission.controller.js";
import { StaffPracticeService } from "./staff-practice.service.js";
import { Module } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";

import { AcademiesModule } from "../academies/academies.module.js";
import { AuthModule } from "../auth/auth.module.js";
import { AuthorizationModule } from "../authorization/authorization.module.js";
import { JudgeQueue } from "../judge/judge.queue.js";
import { MediaModule } from "../profile/media.module.js";
import { AnswerRecordsService } from "./answer-records.service.js";
import { CurriculumOutlineService } from "./curriculum-outline.service.js";
import { LearnClassService } from "./learn-class.service.js";
import { LearnService } from "./learn.service.js";
import { ManualAssetsService } from "../manual/manual-assets.service.js";
import { LearningClassContextService } from "./learning-class-context.service.js";
import { StudentOverviewAccessService } from "./student-overview-access.service.js";
import { StudentOverviewRepository } from "./student-overview.repository.js";
import { StudentOverviewService } from "./student-overview.service.js";
import { SubmissionController } from "./submission.controller.js";
import { SampleCheckService } from "./sample-check.service.js";
import { SubmissionService } from "./submission.service.js";

/**
 * `JudgeQueue` is provided as a producer only — the API enqueues and never
 * constructs a `Worker`. It resolves to null without `REDIS_URL`, so the API
 * boots and every read keeps working when grading is unavailable.
 */
@Module({
  // `MediaModule` signs the assigned teacher's photo for the class pages.
  imports: [MonitoringRevocationModule, AcademiesModule, AuthModule, AuthorizationModule, MediaModule],
  controllers: [ArduinoController, SubmissionController, PracticeSubmissionController],
  providers: [
    ArduinoService,
    ProgrammingReviewService,
    AnswerRecordsService,
    CurriculumOutlineService,
    LearnClassService,
    LearnService,
    // Problem descriptions show private lesson pictures; only the store is shared.
    ManualAssetsService,
    StaffPracticeService,
    LearningClassContextService,
    StudentOverviewAccessService,
    StudentOverviewRepository,
    StudentOverviewService,
    SubmissionService,
    SampleCheckService,
    {
      provide: JudgeQueue,
      inject: [ConfigService],
      useFactory: (config: ConfigService) => {
        const url = config.get<string>("REDIS_URL");
        return url ? new JudgeQueue(url) : null;
      },
    },
  ],
  // The outline builder is exported because monitoring reads a student's
  // curriculum through it. Two implementations of "what a course looks like"
  // is exactly what the teacher's navigator must not introduce.
  exports: [
    ProgrammingReviewService,
    AnswerRecordsService,
    CurriculumOutlineService,
    LearnClassService,
    LearnService,
    StaffPracticeService,
    LearningClassContextService,
    StudentOverviewService,
    SubmissionService,
    JudgeQueue,
  ],
})
export class LearnModule {}
