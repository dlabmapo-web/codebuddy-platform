-- Existing dispatched runs are ready. A pending plan without a saved revision
-- must be confirmed through a fresh preview.
ALTER TABLE "platform_operation_runs"
  ADD COLUMN "planned_revision" INTEGER,
  ADD COLUMN "preparing_until" TIMESTAMPTZ(6);

-- The recovery sweep only needs to visit the few runs still being prepared.
CREATE INDEX "platform_operation_runs_preparing"
  ON "platform_operation_runs" ("preparing_until")
  WHERE "preparing_until" IS NOT NULL;
