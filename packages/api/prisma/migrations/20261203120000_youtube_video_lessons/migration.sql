ALTER TABLE "video_lessons"
  ALTER COLUMN "asset_id" DROP NOT NULL,
  ADD COLUMN "youtube_video_id" VARCHAR(11),
  ADD CONSTRAINT "video_lessons_single_source_check" CHECK (
    ("asset_id" IS NOT NULL AND "youtube_video_id" IS NULL) OR
    ("asset_id" IS NULL AND "youtube_video_id" IS NOT NULL
      AND "youtube_video_id" ~ '^[A-Za-z0-9_-]{11}$' AND NOT "include_in_score")
  );
