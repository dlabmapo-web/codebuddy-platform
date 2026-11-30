import { Module } from "@nestjs/common";

import { AcademiesModule } from "../academies/academies.module.js";
import { MediaModule } from "../profile/media.module.js";
import { AuthService } from "./auth.service.js";
import { OAuthOnboardingIntentService } from "./oauth-onboarding-intent.service.js";
import { PasswordRecoveryService } from "./password-recovery.service.js";
import { SupabaseAuthModule } from "./supabase-auth.module.js";
import { TurnstileService } from "./turnstile.service.js";

@Module({
  imports: [
    AcademiesModule,
    MediaModule,
    SupabaseAuthModule,
  ],
  providers: [
    AuthService,
    OAuthOnboardingIntentService,
    PasswordRecoveryService,
    TurnstileService,
  ],
  exports: [
    AuthService,
    OAuthOnboardingIntentService,
    PasswordRecoveryService,
    SupabaseAuthModule,
    TurnstileService,
  ],
})
export class AuthModule {}
