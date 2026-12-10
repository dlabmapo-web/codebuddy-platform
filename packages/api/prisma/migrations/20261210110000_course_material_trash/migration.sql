CREATE TABLE "material_trash" (
    "material_id" UUID NOT NULL,
    "course_id" UUID NOT NULL,
    "deleted_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_by_user_id" UUID,
    "previous_visibility" BOOLEAN NOT NULL,
    "previous_position" INTEGER NOT NULL,
    "previous_material_id" UUID,
    "next_material_id" UUID,

    CONSTRAINT "material_trash_pkey" PRIMARY KEY ("material_id"),
    CONSTRAINT "material_trash_material_id_fkey" FOREIGN KEY ("material_id") REFERENCES "materials"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "material_trash_course_id_fkey" FOREIGN KEY ("course_id") REFERENCES "courses"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "material_trash_deleted_by_user_id_fkey" FOREIGN KEY ("deleted_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE INDEX "material_trash_course_id_deleted_at_material_id_idx"
  ON "material_trash"("course_id", "deleted_at" DESC, "material_id" DESC);

ALTER TABLE "material_trash" ENABLE ROW LEVEL SECURITY;
