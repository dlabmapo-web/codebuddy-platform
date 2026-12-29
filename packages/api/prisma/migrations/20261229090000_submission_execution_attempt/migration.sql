-- One retry after a grader fault. Additive: older workers ignore both columns.
ALTER TABLE "submissions"
  ADD COLUMN "execution_attempt" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "execution_id" UUID;
