import { AiHelpService } from "../ai-assistant/ai-help.service.js";
import { AiUsageService } from "../ai-assistant/ai-usage.service.js";
import { createAiAssistantRouter } from "../ai-assistant/ai-assistant.router.js";
import { AiLibraryService } from "../ai-assistant/library/library.service.js";
import { LegacyLibraryLinkService } from "../library-sync/legacy-link.service.js";
import { ClassroomService } from "../classes/classroom.service.js";
import { ProgrammingReviewService } from "../learn/programming-review.service.js";
import { StudentWorkHistoryService } from "../teach/student-work-history.service.js";
import { createStudentWorkHistoryRouter } from "../teach/student-work-history.router.js";
import { StaffPracticeService } from "../learn/staff-practice.service.js";
import { HelpRequestService } from "../monitoring/help-request.service.js";
import { Logger } from "@nestjs/common";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { implement } from "@orpc/server";
import { RPCHandler } from "@orpc/server/node";
import type { NextFunction, Request, Response } from "express";
import { appContract, isAppErrorCode } from "@cove/shared";

import { AcademyDiscoveryService } from "../academies/academy-discovery.service.js";
import { AcademyInvitationService } from "../academies/academy-invitation.service.js";
import { AcademyJoinRequestService } from "../academies/academy-join-request.service.js";
import { AcademyMembershipService } from "../academies/academy-membership.service.js";
import { AcademyOnboardingService } from "../academies/academy-onboarding.service.js";
import { createAcademiesRouters } from "../academies/academies.router.js";
import { RateLimitService } from "../academies/rate-limit.service.js";
import { AcademyAccessService } from "../authorization/academy-access.service.js";
import { AuthService } from "../auth/auth.service.js";
import { OAuthOnboardingIntentService } from "../auth/oauth-onboarding-intent.service.js";
import { PasswordRecoveryService } from "../auth/password-recovery.service.js";
import { TurnstileService } from "../auth/turnstile.service.js";
import { StudentCredentialService } from "../academies/student-credential.service.js";
import { SupabaseAuthService } from "../auth/supabase-auth.service.js";
import { createStudentSessionRouter } from "../auth/student-session.router.js";
import { createAuthRouter } from "../auth/auth.router.js";
import { ClassesService } from "../classes/classes.service.js";
import { createClassesRouters } from "../classes/classes.router.js";
import { CourseService } from "../content/course.service.js";
import { createContentRouters } from "../content/content.router.js";
import { ContentImportService } from "../content/import/content-import.service.js";
import { AnswerRecordsService } from "../learn/answer-records.service.js";
import { LearnClassService } from "../learn/learn-class.service.js";
import { LearnService } from "../learn/learn.service.js";
import { StudentOverviewService } from "../learn/student-overview.service.js";
import { SampleCheckService } from "../learn/sample-check.service.js";
import { SubmissionService } from "../learn/submission.service.js";
import { createLearnRouter } from "../learn/learn.router.js";
import { LobbyService } from "../lobby/lobby.service.js";
import { createLobbyRouter } from "../lobby/lobby.router.js";
import { NotificationsService } from "../notifications/notifications.service.js";
import { createNotificationsRouter } from "../notifications/notifications.router.js";
import { AcademyFeaturesService } from "../manage/academy-features.service.js";
import { AcademyTurtleService } from '../manage/academy-turtle.service.js';
import { PointPolicyService } from "../manage/point-policy.service.js";
import { createAcademyFeaturesRouter } from "../manage/academy-features.router.js";
import { AcademyOperationsProfileService } from "../manage/academy-profile.service.js";
import { InvitationDeliveryService } from "../manage/invitation-delivery.service.js";
import { PeopleBulkService } from "../manage/people-bulk.service.js";
import { PeopleImportService } from "../manage/people-import.service.js";
import { ManagerOverviewService } from "../manage/manager-overview.service.js";
import { PeopleDirectoryService } from "../manage/people-directory.service.js";
import { MemberDetailService } from "../manage/member-detail.service.js";
import { PeopleRosterService } from "../manage/people-roster.service.js";
import { createManageRouters } from "../manage/manage.router.js";
import { MonitoringService } from "../monitoring/monitoring.service.js";
import { createMonitoringRouter } from "../monitoring/monitoring.router.js";
import { PlatformAcademyService } from "../platform/platform-academy.service.js";
import { PlatformLifecycleService } from "../platform/platform-lifecycle.service.js";
import { PlatformUsersService } from "../platform/platform-users.service.js";
import { PlatformAuditService } from "../platform/platform-audit.service.js";
import { createPlatformAuditRouters } from "../platform/platform-audit.router.js";
import { PlatformApplicationsService } from "../platform/platform-applications.service.js";
import { PlatformContentService } from "../platform/platform-content.service.js";
import { PlatformLibraryService } from "../platform/platform-library.service.js";
import { AcademyLibraryService } from "../content/library/academy-library.service.js";
import { LibraryReleaseService } from "../library-sync/library-release.service.js";
import { AcademyLibrarySyncService } from "../library-sync/academy-sync.service.js";
import { createLibrarySyncRouters } from "../library-sync/library-sync.router.js";
import { createPlatformApplicationsRouters } from "../platform/platform-applications.router.js";
import { createPlatformContentRouters } from "../platform/platform-content.router.js";
import { createPlatformOperationsRouters } from "../platform/platform-operations.router.js";
import { PlatformInvitationsService } from "../platform/platform-invitations.service.js";
import { PlatformTurtleService } from "../platform/platform-turtle.service.js";
import { createPlatformTurtleRouters } from "../platform/platform-turtle.router.js";
import { PlatformRankingService } from "../platform/platform-ranking.service.js";
import { PlatformSettingsService } from "../platform/platform-settings.service.js";
import { RegradeService } from "../platform/regrade.service.js";
import { JudgeQueue } from "../judge/judge.queue.js";
import { createPlatformInvitationsRouters } from "../platform/platform-invitations.router.js";
import { createPlatformRankingRouters } from "../platform/platform-ranking.router.js";
import { createPlatformSettingsRouters } from "../platform/platform-settings.router.js";
import { createPlatformUsersRouters } from "../platform/platform-users.router.js";
import { PlatformSupportService } from "../platform/platform-support.service.js";
import { createPlatformSupportRouters } from "../platform/platform-support.router.js";
import { createPlatformRouters } from "../platform/platform.router.js";
import { createPlatformLibraryRouters } from "../platform/platform-library.router.js";
import { createAcademyLibraryRouters } from "../content/library/academy-library.router.js";
import { PointsService } from "../points/points.service.js";
import { createPointsRouter } from "../points/points.router.js";
import { AcademyProfileService } from "../profile/academy-profile.service.js";
import { ProfileService } from "../profile/profile.service.js";
import { createProfileRouters } from "../profile/profile.router.js";
import { TeamLeadOverviewService } from "../lead/team-lead-overview.service.js";
import { createAcademyCurriculumOverviewRouter } from "../lead/lead.router.js";
import { TeacherOverviewService } from "../teach/teacher-overview.service.js";
import { createAcademyTeacherOverviewRouter } from "../teach/teacher-overview.router.js";
import { TeacherRosterService } from "../teach/teacher-roster.service.js";
import { TeacherStudentsService } from "../teach/teacher-students.service.js";
import { createAcademyTeacherStudentsRouter } from "../teach/teacher-students.router.js";
import { TeacherProgressService } from "../teach/teacher-progress.service.js";
import { createTeacherProgressRouter } from "../teach/teacher-progress.router.js";
import { ExamService } from "../exam/exam.service.js";
import { ExamStaffService } from "../exam/exam-staff.service.js";
import { createExamRouter } from "../exam/exam.router.js";
import type { ORPCContext, ORPCDeps } from "./context.js";
import { toORPCError } from "./error-mapping.js";

export function registerORPCRoutes(app: NestExpressApplication): void {
  const router = createORPCRouter({
    academyTurtleService: app.get(AcademyTurtleService, { strict: false }),
    academyAccessService: app.get(AcademyAccessService, { strict: false }),
    authService: app.get(AuthService, { strict: false }),
    oauthOnboardingIntentService: app.get(OAuthOnboardingIntentService, {
      strict: false,
    }),
    passwordRecoveryService: app.get(PasswordRecoveryService, {
      strict: false,
    }),
    supabaseAuthService: app.get(SupabaseAuthService, { strict: false }),
    turnstileService: app.get(TurnstileService, { strict: false }),
    academyDiscoveryService: app.get(AcademyDiscoveryService, { strict: false }),
    academyInvitationService: app.get(AcademyInvitationService, {
      strict: false,
    }),
    academyJoinRequestService: app.get(AcademyJoinRequestService, {
      strict: false,
    }),
    academyMembershipService: app.get(AcademyMembershipService, {
      strict: false,
    }),
    studentCredentialService: app.get(StudentCredentialService, {
      strict: false,
    }),
    academyOnboardingService: app.get(AcademyOnboardingService, {
      strict: false,
    }),
    rateLimitService: app.get(RateLimitService, { strict: false }),
    courseService: app.get(CourseService, { strict: false }),
    contentImportService: app.get(ContentImportService, { strict: false }),
    classesService: app.get(ClassesService, { strict: false }),
    classroomService: app.get(ClassroomService, { strict: false }),
    answerRecordsService: app.get(AnswerRecordsService, { strict: false }),
    learnClassService: app.get(LearnClassService, { strict: false }),
    learnService: app.get(LearnService, { strict: false }),
    staffPracticeService: app.get(StaffPracticeService, { strict: false }),
    studentOverviewService: app.get(StudentOverviewService, { strict: false }),
    submissionService: app.get(SubmissionService, { strict: false }),
    sampleCheckService: app.get(SampleCheckService, { strict: false }),
    lobbyService: app.get(LobbyService, { strict: false }),
    notificationsService: app.get(NotificationsService, { strict: false }),
    helpRequestService: app.get(HelpRequestService, { strict: false }),
    monitoringService: app.get(MonitoringService, { strict: false }),
    profileService: app.get(ProfileService, { strict: false }),
    academyProfileService: app.get(AcademyProfileService, { strict: false }),
    studentWorkHistoryService: app.get(StudentWorkHistoryService, { strict: false }),
    programmingReviewService: app.get(ProgrammingReviewService, { strict: false }),
    teacherProgressService: app.get(TeacherProgressService, { strict: false }),
    teacherOverviewService: app.get(TeacherOverviewService, { strict: false }),
    teamLeadOverviewService: app.get(TeamLeadOverviewService, { strict: false }),
    teacherRosterService: app.get(TeacherRosterService, { strict: false }),
    teacherStudentsService: app.get(TeacherStudentsService, { strict: false }),
    managerOverviewService: app.get(ManagerOverviewService, { strict: false }),
    academyFeaturesService: app.get(AcademyFeaturesService, { strict: false }),
    pointPolicyService: app.get(PointPolicyService, { strict: false }),
    academyOperationsProfileService: app.get(AcademyOperationsProfileService, {
      strict: false,
    }),
    peopleDirectoryService: app.get(PeopleDirectoryService, { strict: false }),
    peopleRosterService: app.get(PeopleRosterService, { strict: false }),
    memberDetailService: app.get(MemberDetailService, { strict: false }),
    peopleImportService: app.get(PeopleImportService, { strict: false }),
    peopleBulkService: app.get(PeopleBulkService, { strict: false }),
    invitationDeliveryService: app.get(InvitationDeliveryService, {
      strict: false,
    }),
    platformAcademyService: app.get(PlatformAcademyService, { strict: false }),
    platformAuditService: app.get(PlatformAuditService, { strict: false }),
    platformApplicationsService: app.get(PlatformApplicationsService, {
      strict: false,
    }),
    platformLibraryService: app.get(PlatformLibraryService, { strict: false }),
    academyLibraryService: app.get(AcademyLibraryService, { strict: false }),
    legacyLibraryLinkService: app.get(LegacyLibraryLinkService, { strict: false }),
    libraryReleaseService: app.get(LibraryReleaseService, { strict: false }),
    academyLibrarySyncService: app.get(AcademyLibrarySyncService, { strict: false }),
    platformContentService: app.get(PlatformContentService, {
      strict: false,
    }),
    platformInvitationsService: app.get(PlatformInvitationsService, {
      strict: false,
    }),
    platformTurtleService: app.get(PlatformTurtleService, { strict: false }),
    platformRankingService: app.get(PlatformRankingService, {
      strict: false,
    }),
    platformSettingsService: app.get(PlatformSettingsService, {
      strict: false,
    }),
    regradeService: app.get(RegradeService, { strict: false }),
    judgeQueue: app.get(JudgeQueue, { strict: false }),
    platformUsersService: app.get(PlatformUsersService, { strict: false }),
    platformSupportService: app.get(PlatformSupportService, {
      strict: false,
    }),
    pointsService: app.get(PointsService, { strict: false }),
    platformLifecycleService: app.get(PlatformLifecycleService, {
      strict: false,
    }),
    aiHelpService: app.get(AiHelpService, { strict: false }),
    aiLibraryService: app.get(AiLibraryService, { strict: false }),
    aiUsageService: app.get(AiUsageService, { strict: false }),
    examService: app.get(ExamService, { strict: false }),
    examStaffService: app.get(ExamStaffService, { strict: false }),
  });
  const logger = new Logger("RPC");
  const handler = new RPCHandler(router, {
    clientInterceptors: [
      async ({ path, next }) => {
        try {
          return await next();
        } catch (error) {
          // Only the matched procedure and safe error codes belong in the log.
          // Request URLs, arguments and exception messages can contain student work.
          const { status, code } = toORPCError(error);
          if (status >= 500 || status === 429) {
            const reason = isAppErrorCode(code) ? code : "UNEXPECTED";
            const detail = `procedure=${path.join(".")} status=${status} reason=${reason}`;
            if (status === 429) logger.warn(detail);
            else logger.error(detail);
          }
          throw error;
        }
      },
    ],
    interceptors: [
      async (options) => {
        try {
          return await options.next();
        } catch (error) {
          throw toORPCError(error);
        }
      },
    ],
  });

  app.use(
    "/api/rpc{/*path}",
    async (req: Request, res: Response, next: NextFunction) => {
      const { matched } = await handler.handle(req, res, {
        prefix: "/api/rpc",
        context: { req },
      });
      if (!matched) next();
    },
  );
}

function createORPCRouter(deps: ORPCDeps) {
  const os = implement<typeof appContract, ORPCContext>(appContract);
  const academyRouters = createAcademiesRouters(os, deps);
  const contentRouters = createContentRouters(os, deps);
  const classesRouters = createClassesRouters(os, deps);
  const profileRouters = createProfileRouters(os, deps);
  const manageRouters = createManageRouters(os, deps);
  const platformRouters = createPlatformRouters(os, deps);
  const platformUsersRouters = createPlatformUsersRouters(os, deps);
  const platformAuditRouters = createPlatformAuditRouters(os, deps);
  const platformApplicationsRouters = createPlatformApplicationsRouters(os, deps);
  const platformContentRouters = createPlatformContentRouters(os, deps);
  const platformLibraryRouters = createPlatformLibraryRouters(os, deps);
  const academyLibraryRouters = createAcademyLibraryRouters(os, deps);
  const librarySyncRouters = createLibrarySyncRouters(os, deps);
  const platformInvitationsRouters = createPlatformInvitationsRouters(os, deps);
  const platformRankingRouters = createPlatformRankingRouters(os, deps);
  const platformSettingsRouters = createPlatformSettingsRouters(os, deps);
  const platformOperationsRouters = createPlatformOperationsRouters(os, deps);
  const platformSupportRouters = createPlatformSupportRouters(os, deps);
  return os.router({
    auth: createAuthRouter(os, deps),
    studentSession: createStudentSessionRouter(os, deps),
    academyFeatures: createAcademyFeaturesRouter(os, deps),
    lobby: createLobbyRouter(os, deps),
    notifications: createNotificationsRouter(os, deps),
    ...academyRouters,
    ...contentRouters,
    ...classesRouters,
    ...profileRouters,
    ...manageRouters,
    ...platformRouters,
    ...platformUsersRouters,
    ...platformAuditRouters,
    ...platformApplicationsRouters,
    ...platformContentRouters,
    ...platformLibraryRouters,
    ...academyLibraryRouters,
    ...librarySyncRouters,
    ...platformInvitationsRouters,
    ...platformRankingRouters,
    ...createPlatformTurtleRouters(os, deps),
    ...platformSettingsRouters,
    ...platformOperationsRouters,
    ...platformSupportRouters,
    learn: createLearnRouter(os, deps),
    aiAssistant: createAiAssistantRouter(os, deps),
    exam: createExamRouter(os, deps),
    points: createPointsRouter(os, deps),
    monitoring: createMonitoringRouter(os, deps),
    teacherProgress: createTeacherProgressRouter(os, deps),
    studentWorkHistory: createStudentWorkHistoryRouter(os, deps),
    academyCurriculumOverview: createAcademyCurriculumOverviewRouter(os, deps),
    academyTeacherOverview: createAcademyTeacherOverviewRouter(os, deps),
    academyTeacherStudents: createAcademyTeacherStudentsRouter(os, deps),
  });
}
