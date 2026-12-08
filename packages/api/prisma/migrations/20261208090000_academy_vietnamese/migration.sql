ALTER TYPE "AcademyFeature" ADD VALUE IF NOT EXISTS 'VIETNAMESE_LANGUAGE';

ALTER TABLE "ai_library_items" ADD COLUMN "text_vi" VARCHAR(400);
ALTER TABLE "ai_libraries" ADD COLUMN "vietnamese_next_attempt_at" TIMESTAMPTZ(6);
