# Vietnamese interface for Cove Studio

Date — 2026-12-03

Status — implemented for local development and opt-in previews. The [rollout notes](../../operations/vietnamese-studio.md) cover production enablement and the remaining language review.

## Goal

Add **Tiếng Việt** as Cove Studio's third interface language alongside **한국어** and **English**. A Vietnamese-speaking learner should be able to sign in, open a course, read the controls, run and submit code, and understand Cove's feedback and errors without switching languages. The same choice applies to teachers and administrators. Changing the interface language does not translate course content, change programming languages, or move a class to another time zone.

## What the repository shows

- The Studio already renders the selected locale on the server, using the `i18next` cookie, then the browser's `Accept-Language`, then Korean. Missing translation keys fall back to English. The header switcher saves a browser choice and reloads the current URL. **My Page → Preferences** separately stores an account preference and applies it on that browser after a successful save. The server's locale resolver does not fetch the account preference. Vietnamese can follow these paths without adding a database read to every page. [Existing v2 localization design](../../design/2026-07-24-cove-v2-internationalization-design.md)
- There are 69 catalog namespaces per existing locale, including the two marketing namespaces. The browser and profile allowlists are both two-language lists. Several editor, monitoring, grading, explanation, and video components import only English and Korean resources directly, outside the normal page loader. The new YouTube compatibility page also chooses between two hardcoded languages. Adding one dropdown item would leave parts of Studio in English or Korean.
- The root catalog test caps its 11 layout namespaces at 60 KiB per locale and any individual namespace at 16 KiB. At this branch, the English layout files total 54,658 bytes and Korean totals 60,374 bytes. That leaves little space to solve this by loading more namespaces everywhere. The public marketing app has separate pages and assets but currently imports the same locale list as Studio.

## Scope and approach

| Approach | Decision |
| --- | --- |
| Add Vietnamese to the existing Studio localization system and enable it when the Studio catalog is complete | Recommended. Keeps navigation, settings, errors, and workspaces consistent without replacing how Cove loads translations. |
| Translate only the menu and a few learner screens | Useful for a private preview, but not a release. It would make routine sign-in, submission, and teacher flows switch back to English unexpectedly. |
| Turn on browser translation or translate authored course content automatically | Out of scope. Browser translation can interfere with the editor, and authored content requires its own model and workflow. |

**In scope.** All Cove-owned interface text served by Studio, including sign-in and recovery, onboarding and invitations, learner and teacher views, course authoring, class management, admin pages, in-app notification controls and event labels, editors, grading explanations, empty and error states, accessibility labels, PDFs and videos' Cove controls, and the public Turtle experience hosted by Studio. Stored notification messages that cannot be reconstructed from a structured event stay as written.

**Out of scope.** The public `coveedu.com` marketing site, outbound email translations, external sign-in and provider UI, lesson bodies and titles, problem statements, user-entered names and comments, source code, program output, uploaded media and captions, and changing grading rules. Cove's localized explanation of a compiler error may be translated. The compiler error itself stays exact. Generated AI replies and downloadable workbook templates keep their current English/Korean support for this release.

## Language selection and persistence

1. Use `vi` for the Studio locale, cookie value, profile value, `<html lang>` and the language name **Tiếng Việt**. Use `vi-VN` for Vietnamese date and number formatting. The switcher keeps its `KOR` and `ENG` choices and adds `VIE` in the same fixed-width style, with a decorative inline Vietnam flag SVG. Show each option's own name with its language tag for screen readers. Retain keyboard operation, localized labels, and the selected state. Do not use a flag as the only label. [Unicode Vietnamese locale data](https://unicode.org/cldr/charts/49/summary/vi.html), [W3C language tag guidance](https://www.w3.org/International/questions/qa-choosing-language-tags)
2. Keep Studio's current selection precedence. Explicit Studio cookie wins. With no valid cookie, the browser negotiates the first supported language by its preferences, including `vi` and `vi-VN` mapping to `vi`. With no supported match or a malformed header, use `ko`. Keep `en` as the translation fallback. The first server-rendered page and hydrated UI use the same locale, without a flash in another language. No language prefixes or route changes.
3. The header changes the browser language on the current route, without signing out or switching the active academy or class. My Page accepts `vi` in the existing preferences API and writes the browser cookie only after a successful save. Saving or changing locale does not change timezone or other settings. Keep current browser-versus-account behavior. Automatically applying a saved account preference on a new device is a separate change. Respect existing draft and unsaved-change protections instead of adding reloads in editing flows.
4. Keep marketing detection, i18next support, language options, and `<html lang>` scoped to marketing's `en` and `ko`. A Vietnamese browser or a `vi` cookie received there must resolve to a supported marketing language. Do not label untranslated marketing pages as Vietnamese or add duplicate English catalogs under `vi`.

## Implementation design

- **Catalog and loading.** Add Vietnamese JSON for the Studio namespaces. Keep English as the typed key reference. Make namespace and key checks aware that `marketing` and `product` are not Studio namespaces. Cover plural forms, interpolation placeholders, and `<Trans>` tags. Vietnamese uses the `_other` cardinal form, unlike English's `_one` and `_other`. Preserve names, variables, links, and case-sensitive code tokens. Use the existing layout and route-specific loaders, and update the local resource maps for fullscreen or embedded views that do not use the normal page provider. Do not ship all three catalogs in every root payload. Keep the current 60 KiB and 16 KiB limits. Move feature-owned copy to its existing route provider if a budget is exceeded. [Unicode plural rules](https://unicode.org/cldr/charts/49/supplemental/language_plural_rules.html)
- **Discrete language contracts.** Update the browser registry and `packages/shared/src/profile/profile.ts` validation together, with a parity test. `User.preferredLocale` is already stored as text. No schema change, backfill, or migration of existing preferences is required. Leave the Korean database default and current profile-read fallback intact. Do not pass the global `vi` setting into interfaces that currently accept only `en` or `ko`, such as generated AI Help replies and workbook templates. Map Vietnamese requests to English at those boundaries, preserve Korean requests, and make an English reply or download clear in its Vietnamese Studio UI. Leave workbook columns, imported data, and AI content contracts unchanged.
- **Formatting.** Extend the shared formatters and replace two-language formatting branches on in-scope screens. Use Vietnamese conventions such as `1.234,50` with two decimal places, day-first dates, and a 24-hour clock. Keep existing academy schedule semantics in `Asia/Seoul` and preserve surfaces that already honor a stored user timezone. For an academy timestamp of `2026-12-03T16:05:00.000Z`, the Vietnamese UI must show 01:05 on 4 December, not a date or time calculated for Vietnam. Format only presentation. Do not localize a grader input, decimal parser, date serialization, CSV identifiers, or a stored timestamp. [Unicode Vietnamese locale data](https://unicode.org/cldr/charts/49/summary/vi.html)
- **Video and other isolated surfaces.** Use `vi` for Cove's YouTube authoring, lesson, failure messages, and text in the separate Cove video tab, through the same server locale resolver. Pass `hl=vi` where the YouTube embed accepts a language hint. YouTube's native controls and caption availability remain provider-owned. Keep the existing security headers, media behavior, authorization, and watch rules. Also check small self-contained surfaces such as Turtle and the submission summary, where server-provided pages alone do not update the local translation bundle.
- **Queries and deployment.** This feature adds no SQL reads to login, course, or lesson rendering. Reuse existing signed-in preferences reads and writes. Parent/child route loaders continue to load only the namespaces a route needs. Make sure the deployed API accepts and returns `vi` before exposing the Studio choice. If rollback is needed, keep stored `vi` values intact. An older Studio can fall back to a supported browser language, and an older API already returns Korean for an unrecognized profile locale. Do not bulk-rewrite accounts on rollback.

## Vietnamese copy and typography

Use neutral, natural Vietnamese with full diacritics. Prefer short action labels and omit pronouns where they are not needed. Use **bạn** when the UI needs direct address. Keep **Cove Studio**, **YouTube**, **Python**, and code terms that must stay literal. Preserve interpolation tokens and split text only where Vietnamese can reorder it naturally. A fluent Vietnamese reviewer should read the highest-risk flows in the actual UI before rollout, especially login, submission, scoring, destructive actions, and access errors. [Microsoft Vietnamese localization style guide](https://aka.ms/vietnamese-styleguide)

| Cove term | Proposed Vietnamese |
| --- | --- |
| Course / Lecture / Material | Khóa học / Bài học / Tài liệu học tập |
| Class / Learner / Teacher | Lớp học / Học viên / Giáo viên |
| Programming exercise / Problem statement | Bài tập lập trình / Đề bài |
| Run code / Submit / Grading result | Chạy mã / Nộp bài / Kết quả chấm bài |
| Score / Reward points | Điểm / Điểm thưởng |
| Sign in / Save changes / YouTube video | Đăng nhập / Lưu thay đổi / Video YouTube |

Check the actual Studio font with `ă â ê ô ơ ư đ` and stacked forms in phrases such as `Kết quả chấm bài` and `Tài liệu học tập`. Test regular, bold, and narrow text on Windows and mobile, including native input via a Vietnamese keyboard. Fix clipping and uneven fallback where observed. Use an existing or locally hosted font fallback if needed, without adding a font request to unrelated locales.

## Acceptance and rollout

- **Catalog quality.** Tests reject missing Studio namespaces or keys, missing required plural forms, broken interpolation or tags, and oversized catalogs. No placeholder catalogs. Review visible hardcoded text, including screen reader labels, metadata, notifications, keyboard hints, and validation in both light and dark themes.
- **Selection and persistence.** On desktop Chromium and mobile WebKit, test a fresh browser advertising `vi-VN`, manual changes among all three options, an explicit English cookie with a Vietnamese browser, unsupported headers, refresh, a sign-out/sign-in cycle, and a saved Vietnamese preference. Verify `lang="vi"`, no locale-prefixed URL, no authentication regressions, and no Vietnamese option on the marketing site.
- **Role journeys.** Exercise learner sign-in, course outline, editor Run and Submit, localized failure and results, YouTube preview and playback, and the Turtle controls. Exercise teacher/class management, staff content authoring, admin views, and My Page. Check 0, 1, and 2 counts, Vietnamese decimal and time formatting, accent rendering, mobile overflow, and that a course title and a snippet of code remain byte-for-byte unchanged when switching language.
- **Release checks.** Compare English and Korean screenshots and existing browser tests. Build both Studio and marketing so the shared locale registry cannot introduce a missing catalog on either deployment. Test the preference round trip and request scope through the existing disposable PostgreSQL setup if those paths change. Confirm no additional SQL on Studio page rendering. Enable the choice only after Studio's catalog, role journeys, and in-context language review pass.
