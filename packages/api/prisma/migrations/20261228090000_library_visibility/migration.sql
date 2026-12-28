-- Null on old links keeps the campus's current setting until explicit opt-in.
ALTER TABLE course_modules ADD COLUMN library_default_visible boolean;
ALTER TABLE lectures ADD COLUMN library_default_visible boolean;
ALTER TABLE materials ADD COLUMN library_default_visible boolean;
ALTER TABLE library_release_nodes ADD COLUMN default_visible boolean;
ALTER TABLE library_sync_links ADD COLUMN visibility_mode text
  CHECK (visibility_mode IN ('FOLLOW_LIBRARY', 'ALWAYS_VISIBLE', 'ALWAYS_HIDDEN'));
