# Vietnamese in Cove Studio

Vietnamese is a per-academy option in Studio. In an enabled academy, select **Tiếng Việt** in the header or **My page → Preferences**. It does not change the Korean and English defaults or follow the reader into another academy. Shared login, the platform console, public Turtle, and marketing remain Korean and English. Course content, code, grading, and academy schedules are unchanged. Generated workbooks use English when the interface is Vietnamese.

## Preview and release

Deploy the matching API and Studio with the academy Vietnamese migration. The choice starts off everywhere, including local development. After the scope checks and an in-context language review, a platform operator enables **Vietnamese language** for `dlab-mapo` in **Admin → Features**. No rebuild is needed. Leave the other academy switches alone. [Academy rollout design](../superpowers/specs/2026-12-08-academy-vietnamese-and-ai-teacher-design.md)

If **AI Teacher** is also on, eligible AI Help requests use Vietnamese when the learner selected it. The existing AI library worker fills in Vietnamese versions of approved notes, including copied or already-ready problems. It uses the existing library budget and does not regrade. Turning off either campus switch stops new Vietnamese AI work. Turning off Vietnamese also removes it from the picker on a fresh load. Leave old preferences, replies, and approved notes intact. If rolling back to an older API image, the rollout script clears unsupported feature rows before it starts the image.

Run `pnpm --filter @cove/i18n test` for catalog coverage, interpolation, plural rules, payload limits, and formatting. Run `pnpm test:material-loading:local e2e/specs/vietnamese-studio.spec.ts` for the Studio browser checks, or `bash packages/api/scripts/test-ai-assistant.sh e2e/specs/academy-vietnamese-ai.spec.ts` for the feature board, AI replies, and notes. Both use disposable PostgreSQL and Redis. The AI browser test uses a local model stand-in. Set `COVE_AI_ASSISTANT_DOCKER_JUDGE=1` to use the Linux test judge if the host cannot measure runner memory reliably.

The Vietnamese catalog includes machine-assisted drafts from [M2M-100](https://huggingface.co/facebook/m2m100_418M) and the [Argos English-to-Vietnamese package](https://github.com/argosopentech/argospm-index), based on the CC BY 4.0 OPUS-MT model by Jörg Tiedemann and Santhosh Thottingal. Both ran locally and neither is a runtime dependency. Review role names, actions, error text, and guidance in the UI before rollout. Catalog tests do not check fluency.
