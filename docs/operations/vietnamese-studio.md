# Vietnamese in Cove Studio

Vietnamese is available in local Studio development. Open the language menu and select **Tiếng Việt**, or save it under **My page → Preferences**. The marketing site remains Korean and English. Studio keeps Korea Standard Time for academy schedules and does not translate course content, code, or program output. New AI replies and generated workbooks use English when the interface is Vietnamese.

## Preview and release

Deploy an API that accepts and returns `preferredLocale: "vi"` before turning on the Studio choice. No migration or additional page reads are needed. Studio production builds leave the choice off unless built with `NEXT_PUBLIC_COVE_VIETNAMESE=true`. Use that value for a preview build. Enable it in a production build only after Vietnamese speakers have checked the in-context copy and the role journeys in the [design spec](../superpowers/specs/2026-12-03-vietnamese-studio-language-design.md). For rollback, rebuild without that flag and leave saved preferences intact.

Run `pnpm --filter @cove/i18n test` for catalog coverage, interpolation, plural rules, payload limits, and formatting. Run `pnpm test:material-loading:local e2e/specs/vietnamese-studio.spec.ts` for the Studio browser checks against disposable PostgreSQL and Redis.

The Vietnamese catalog includes machine-assisted drafts from [M2M-100](https://huggingface.co/facebook/m2m100_418M) and the [Argos English-to-Vietnamese package](https://github.com/argosopentech/argospm-index), based on the CC BY 4.0 OPUS-MT model by Jörg Tiedemann and Santhosh Thottingal. Both ran locally and neither is a runtime dependency. Review role names, actions, error text, and guidance in the UI before rollout. Catalog tests do not check fluency.
