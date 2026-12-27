-- The first WebP remains usable while existing assets are backfilled.
ALTER TABLE "pdf_first_pages" ADD COLUMN "layout" JSONB;
