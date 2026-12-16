import { TeachModule } from "../teach/teach.module.js";
import { ReviewExecutionService } from "./review-execution.service.js";
import { ManualPracticeService } from "./manual-practice.service.js";
import { MultipleChoiceService } from "./multiple-choice.service.js";
import { ShortAnswerService } from "./short-answer.service.js";
import { PointsModule } from "../points/points.module.js";
import { ManualAssetsService } from "./manual-assets.service.js";
import { Module } from "@nestjs/common";
import { AcademiesModule } from "../academies/academies.module.js";
import { AuthModule } from "../auth/auth.module.js";
import { AuthorizationModule } from "../authorization/authorization.module.js";
import { ManualController } from "./manual.controller.js";
import { ManualService } from "./manual.service.js";
import { GuiClientService } from "./gui-client.service.js";
@Module({
  imports: [TeachModule, PointsModule, AcademiesModule, AuthModule, AuthorizationModule],
  controllers: [ManualController],
  providers: [
    ShortAnswerService,
    MultipleChoiceService,
    ManualService,
    ReviewExecutionService,
    ManualPracticeService,
    GuiClientService,
    ManualAssetsService,
  ],
  exports: [ManualService, ManualAssetsService],
})
export class ManualModule {}
