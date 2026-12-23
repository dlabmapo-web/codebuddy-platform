import type { AcademyRole, PlatformViewRole } from '@cove/shared';
import { isPlatformViewRole } from '@cove/shared';
import { cookies } from 'next/headers';

import { HeaderControls } from '@/components/studio/header-controls';
import { NotificationsMount } from '@/components/studio/notifications/notifications-mount';
import {
  SidebarInset,
  SidebarProvider,
  SidebarTrigger,
} from '@/components/studio/sidebar';
import {
  canLearn,
  canManageAcademy,
  canReadAcademyMembers,
  canManageClasses,
  canMonitorClasses,
  canReviewApplications,
  canRegrade,
  canReviewContent,
  isStudent,
} from '@/lib/academy-access-state';
import { SupportBanner } from '@/components/studio/support-banner';
import { PageTranslationsProvider } from '@/i18n';
import { initTranslations } from '@/i18n/init-translations';
import { ResumePrompt } from '@/lib/session/resume-prompt';
import { sessionNamespaces, supportNamespaces } from '@/i18n/namespaces';
import { getLocale } from '@/i18n/server/get-locale';
import { getServerTranslation } from '@/i18n/server/get-server-translation';
import { activeSupportGrant, inspectAcademyRoute } from '@/lib/academy-route';
import { heldRoles } from '@/lib/academy-view-role';
import { getAcademyFeatures, getAccount } from '@/lib/orpc-server';
import { refuse } from '@/lib/route-read';
import { StudioSidebar, type StudioAcademy } from './studio-sidebar';

const contentId = 'studio-content';

/** The first stop on every page, so a keyboard user can pass the whole rail. */
async function SkipToContent() {
  const { t } = await getServerTranslation(['nav']);
  return (
    <a
      className="sr-only rounded-lg bg-brand px-4 py-2 text-body font-semibold text-on-brand focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-50"
      href={`#${contentId}`}
    >
      {t('skip_to_content')}
    </a>
  );
}

/**
 * The frame every academy page is read inside: the sidebar, the sticky bar,
 * and the account controls.
 *
 * A layout rather than something each page renders. Next does not re-render a
 * shared layout on navigations beneath it, so the sidebar and the header stay
 * on screen — and stay interactive — while the next page loads. That is what
 * makes a page-level `loading.tsx` worth having: it replaces only the content
 * column, instead of blanking the whole viewport including the nav the reader
 * just clicked. It also means the sidebar keeps its scroll position, its open
 * groups, and the focus ring, none of which survived being rebuilt per page.
 *
 * The second reason is cost. This awaits the account, and as a page-level
 * component it did so on every navigation, in addition to the two other reads
 * the route already made. Here it happens once per entry, through the
 * memoised `getAccount`.
 *
 * See docs/superpowers/specs/2026-08-28-loading-states-and-navigation-feedback-design.md §6.1.
 */
export async function StudioChrome({
  academyId,
  academySlug,
  routeRole,
  children,
}: {
  academyId: string;
  academySlug: string;
  /**
   * The role the route resolved, from a membership or a support grant.
   *
   * Passed in rather than re-read here: an operator inside an academy on a
   * grant has no membership to look up, and a sidebar built from memberships
   * offered them nothing but the overview — on a page the API was perfectly
   * willing to serve.
   */
  routeRole: AcademyRole;
  children: React.ReactNode;
}) {
  let academies: StudioAcademy[] = [];
  let academyName = '';
  let selectedMembershipFound = false;
  let role: AcademyRole | null = null;
  let held: readonly AcademyRole[] = [];
  let primaryRole: AcademyRole | null = null;
  let hasPoints = false;
  let hasAi = false;
  let viewer: {
    academyImageUrl: string | null;
    imageUrl: string | null;
    avatarUrl: string | null;
    name: string | null;
  } | null = null;
  try {
    const account = await getAccount();
    const active = account.user.memberships.filter(
      (membership) => membership.status === 'ACTIVE',
    );
    academies = active.map((membership) => ({
      id: membership.academy.id,
      name: membership.academy.name,
      slug: membership.academy.slug,
      role: membership.role,
    }));
    const selectedMembership = active.find(
      (membership) => membership.academy.id === academyId,
    );
    selectedMembershipFound = Boolean(selectedMembership);
    academyName = selectedMembership?.academy.name ?? '';
    role = selectedMembership?.role ?? routeRole;
    held = heldRoles(account, academyId);
    primaryRole = selectedMembership?.role ?? null;
    if (!selectedMembership) {
      // Visiting on a grant. The switcher still lists the operator's own
      // academies — none, usually — and this one is added so the header names
      // where they are rather than showing an empty selector.
      academies = [
        ...academies,
        { id: academyId, name: academyName, slug: academySlug, role: routeRole },
      ];
    }
    hasPoints = (selectedMembership?.features ?? []).includes('STUDENT_POINTS');
    hasAi = (selectedMembership?.features ?? []).includes('AI_ASSISTANT');
    // Feeds My Page in the header's avatar menu, the only entry since QA-04.
    // The name is only for the initials fallback, so the global one is right
    // even inside an academy.
    viewer = {
      academyImageUrl: selectedMembership?.imageUrl ?? null,
      imageUrl: account.user.imageUrl,
      avatarUrl: account.user.avatarUrl,
      name: account.user.displayName ?? account.user.username,
    };
  } catch (error) {
    // Session ended: sign in and come back. An outage is not a sign-out.
    await refuse(error);
  }

  // Memoised per request: the route guard already asked, so this is a map
  // lookup rather than a second round trip. A member's page does not depend on
  // the banner, so for them a failed lookup only hides it; for anyone else the
  // guard has already answered the same failure.
  const support = await activeSupportGrant(academySlug).catch((error: unknown) => {
    if (selectedMembershipFound) return null;
    throw error;
  });
  if (!selectedMembershipFound) {
    // Feature flags belong to the *academy*, not to a membership — an operator
    // has none, so reading them from one left every flagged surface hidden.
    // Class ranking was the visible casualty: a Team Lead view with the Team
    // Lead's own board missing.
    ({ hasPoints, hasAi } = await academyFeaturesOn(academyId));
    // No membership: the name has to come from the operator's own seam, since
    // `auth.me` only knows the academies this account belongs to. Memoised per
    // request, and the route guard has already asked, so this is a map lookup.
    academyName =
      support?.academyName ??
      (await inspectAcademyRoute(academySlug))?.academyName ??
      academySlug;
  }

  // True for every member, and for a support session that took write access.
  // False for an operator reading on their standing permission, who has no
  // session at all.
  // A member acts as their role. A session is bounded by the access it took.
  // A platform operator standing in a role holds that role's own set — several
  // manager surfaces gate a read behind a write-named permission, so anything
  // narrower produced a Manager sidebar with most of the Manager missing.
  const writable = support ? !support.readOnly : true;
  // Here without a membership and without a session: the standing read.
  const visiting = !selectedMembershipFound && !support;

  const cookieStore = await cookies();
  const sidebarState = cookieStore.get('cove_sidebar_state')?.value;

  // Primary identity stays visible; all held grants contribute navigation.
  const viewRole = primaryRole;
  /*
   * A visiting operator holds no membership, so there is no view role to
   * resolve and `held` is empty. What they are standing in is the role the
   * route resolved — a support grant's assumed role, or the platform view — so
   * the shell is built from that instead. Building it from an empty set would
   * hand them a sidebar with nothing in it, which is the fault `routeRole`
   * exists to prevent.
   */
  const shown: readonly AcademyRole[] = viewRole
    ? held
    : role
      ? [role]
      : [];
  return (
    <SidebarProvider defaultOpen={sidebarState !== 'false'}>
      <SkipToContent />
      <StudioSidebar
        academies={academies}
        viewRole={viewRole}
        academyId={academyId}
        canLearn={canLearn(shown)}
        /*
         * A read-only support session narrows the nav to what it can open.
         * Without this the sidebar offered a visiting operator Applications
         * and Classes, whose landing pages need write permissions the grant
         * withholds — so the badge fetch answered 403 and the links led to a
         * refusal. Membership access is unaffected: `writable` is true for
         * everyone who is actually a member.
         */
        canManageAcademy={canManageAcademy(shown) && writable}
        canManageClasses={canManageClasses(shown) && writable}
        canManageContent={canReviewContent(shown)}
        canRunMaintenance={canRegrade(shown)}
        /*
         * No `writable` conjunction, unlike the links above. Both roster pages
         * are reads and ask only for `academy.members.read`, so a read-only
         * support grant can open them — and is answered with the same narrowed
         * row a Team Lead gets, because it may not manage members either.
         */
        canReadAcademyMembers={canReadAcademyMembers(shown)}
        canReviewApplications={canReviewApplications(shown) && writable}
        /*
         * This gates the *classes* link, not the live watch. A platform
         * operator standing as Teacher covers the academy's classes, so the
         * link belongs there; the watch itself is refused deeper down by
         * `MonitoringAccessService`, which needs a real membership.
         */
        canMonitor={
          canMonitorClasses(shown) && (support ? support.allowMonitoring : true)
        }
        hasAi={hasAi}
        hasPoints={hasPoints}
        isStudent={isStudent(shown)}
      />
      <SidebarInset>
        <SessionResumeNotice />
        {/* Above the sticky header and inside the content column: as a sibling
            of the shell it rendered behind a full-height fixed layout, which
            is the one place a warning must never be. */}
        {support || visiting ? (
          <SupportGrantNotice
            academyName={academyName}
            grant={support}
            viewRole={isPlatformViewRole(role) ? role : 'MANAGER'}
          />
        ) : null}
        <header className="sticky top-0 z-10 flex h-14 shrink-0 items-center gap-2 border-b border-border bg-canvas/85 px-4 backdrop-blur-sm">
          <SidebarTrigger className="-ml-1" />
          {/*
           * The academy, not the page. The bar used to carry the page title
           * and the heading directly beneath it carried the same words, which
           * said nothing twice. Naming the academy here answers the question
           * the bar is actually in a position to answer — which of your
           * academies am I looking at — and it is something the layout knows,
           * so no page has to hand it up.
           */}
          {viewRole !== 'STUDENT' ? (
            <span className="truncate text-[14px] font-semibold text-sub">{academyName}</span>
          ) : null}
          {/* Theme and language sit at the far right of every studio page, in
              the one place a reader already looks for account-level controls. */}
          <HeaderControls
            identityLabel={viewRole === 'STUDENT' ? (
              // Only where there is room: on a phone it pushed the account menu
              // off the screen. The academy gives way before the name does.
              <span className="mx-2 hidden min-w-0 max-w-56 text-[12px] font-semibold text-sub md:flex lg:max-w-96" title={`${academyName} · ${viewer?.name ?? ''}`}>
                <span className="min-w-0 truncate">{academyName}</span>
                <span className="max-w-32 shrink-0 truncate whitespace-pre"> · {viewer?.name}</span>
              </span>
            ) : undefined}
            account={
              viewer
                ? {
                    ...viewer,
                    academyId,
                    academySlug: academySlug || undefined,
                    role: viewRole,
                    roles: held,
                  }
                : undefined
            }
            className="ml-auto"
            /* The same bell in the same place a member had it while they were
               an applicant, so it does not appear to have been part of the
               waiting experience. */
            notifications={<NotificationsMount />}
          />
        </header>
        <div className="flex min-w-0 flex-1 flex-col outline-none" id={contentId} tabIndex={-1}>
          {children}
        </div>
      </SidebarInset>
    </SidebarProvider>
  );
}

/**
 * The banner, with its own copy loaded for it.
 *
 * Its own provider rather than an addition to the shell's namespaces: that list
 * is mounted for every student on every academy page, and a student's payload
 * must not carry the vocabulary of Cove staff being inside their academy. This
 * renders only while a grant is live.
 */
/**
 * Whether this academy runs the point economy, and has the AI teacher on
 * (whose manager then gets the AI teacher page under Settings).
 *
 * Read from the academy rather than from a membership, for a viewer who has
 * none. Gated on `academy.read`, which every role a platform operator may
 * stand in holds, and answers false on any failure — a nav link that leads to
 * an empty board is worse than one that is absent.
 */
async function academyFeaturesOn(academyId: string): Promise<{ hasPoints: boolean; hasAi: boolean }> {
  try {
    const { features } = await getAcademyFeatures(academyId);
    const on = (name: string) => features.some((feature) => feature.feature === name && feature.isEnabled);
    return { hasPoints: on('STUDENT_POINTS'), hasAi: on('AI_ASSISTANT') };
  } catch {
    return { hasPoints: false, hasAi: false };
  }
}

async function SupportGrantNotice({
  academyName,
  grant,
  viewRole,
}: {
  academyName: string;
  grant: Awaited<ReturnType<typeof activeSupportGrant>>;
  viewRole: PlatformViewRole;
}) {
  const locale = await getLocale();
  const { resources } = await initTranslations(locale, supportNamespaces);
  return (
    <PageTranslationsProvider
      locale={locale}
      namespaces={supportNamespaces}
      resources={resources}
    >
      <SupportBanner
        academyName={academyName}
        grant={grant}
        viewRole={viewRole}
      />
    </PageTranslationsProvider>
  );
}

/** Render inside the sidebar inset so fixed navigation cannot cover the offer. */
async function SessionResumeNotice() {
  const locale = await getLocale();
  const { resources } = await initTranslations(locale, sessionNamespaces);
  return (
    <PageTranslationsProvider locale={locale} namespaces={sessionNamespaces} resources={resources}>
      <ResumePrompt />
    </PageTranslationsProvider>
  );
}
