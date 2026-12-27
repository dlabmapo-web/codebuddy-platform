import { AiAssistantModule } from "./ai-assistant/ai-assistant.module.js";
import { ExplanationsModule } from "./explanations/explanations.module.js";
import { DlabModule } from "./integrations/dlab/dlab.module.js";
import { TurtleTrialModule } from './turtle-trial/trial.module.js';
import { ManualModule } from "./manual/manual.module.js";
import { ExamModule } from "./exam/exam.module.js";
import { VideosModule } from "./videos/videos.module.js";
import { LessonImagesModule } from "./lesson-images/lesson-images.module.js";
import { LessonVideosModule } from "./videos/lesson-videos.module.js";
import { DocumentsModule } from "./documents/documents.module.js";
import { Module } from "@nestjs/common";
import { ConfigModule } from "@nestjs/config";

import { AppController } from "./app.controller.js";
import { AuthModule } from "./auth/auth.module.js";
import { AcademiesModule } from "./academies/academies.module.js";
import { AuthorizationModule } from "./authorization/authorization.module.js";
import { ClassesModule } from "./classes/classes.module.js";
import { validateEnvironment } from "./config/env.schema.js";
import { DatabaseModule } from "./database/database.module.js";
import { DraftsModule } from "./drafts/drafts.module.js";
import { ContentModule } from "./content/content.module.js";
import { LibrarySyncModule } from "./library-sync/library-sync.module.js";
import { LeadModule } from "./lead/lead.module.js";
import { LearnModule } from "./learn/learn.module.js";
import { LobbyModule } from "./lobby/lobby.module.js";
import { MonitoringModule } from "./monitoring/monitoring.module.js";
import { NotificationsModule } from "./notifications/notifications.module.js";
import { ProfileModule } from "./profile/profile.module.js";
import { ManageModule } from "./manage/manage.module.js";
import { PlatformModule } from "./platform/platform.module.js";
import { PointsModule } from "./points/points.module.js";
import { TeachModule } from "./teach/teach.module.js";

@Module({
  imports: [
    ConfigModule.forRoot({
      cache: true,
      envFilePath: [".env.local", ".env"],
      isGlobal: true,
      validate: validateEnvironment,
    }),
    DatabaseModule,
    DlabModule,
    DocumentsModule,
    ExplanationsModule,
    VideosModule,
    LessonImagesModule,
    LessonVideosModule,
    ManualModule,
    ExamModule,
    TurtleTrialModule,
    DraftsModule,
    AcademiesModule,
    AiAssistantModule,
    AuthModule,
    AuthorizationModule,
    ClassesModule,
    ContentModule,
    LibrarySyncModule,
    LeadModule,
    LearnModule,
    LobbyModule,
    MonitoringModule,
    NotificationsModule,
    ProfileModule,
    TeachModule,
    ManageModule,
    PlatformModule,
    PointsModule,
  ],
  controllers: [AppController],
})
export class AppModule {}
