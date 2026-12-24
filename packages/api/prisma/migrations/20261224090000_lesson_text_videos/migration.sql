-- Uploaded videos shown inside a material's own text. The row keeps the file
-- from cleanup and answers each media request without loading the text.
CREATE TABLE "material_videos" (
    "material_id" UUID NOT NULL,
    "asset_id" UUID NOT NULL,
    "audience" TEXT NOT NULL,
    "is_current" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "material_videos_pkey" PRIMARY KEY ("material_id", "asset_id", "audience"),
    CONSTRAINT "material_videos_audience" CHECK ("audience" IN ('PUBLIC', 'PRIVATE'))
);

CREATE INDEX "material_videos_asset_id_idx" ON "material_videos"("asset_id");

ALTER TABLE "material_videos" ADD CONSTRAINT "material_videos_material_id_fkey" FOREIGN KEY ("material_id") REFERENCES "materials"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "material_videos" ADD CONSTRAINT "material_videos_asset_id_fkey" FOREIGN KEY ("asset_id") REFERENCES "video_assets"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Read only through scoped API endpoints, like the other private video tables.
ALTER TABLE "material_videos" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON "material_videos" FROM anon, authenticated;
