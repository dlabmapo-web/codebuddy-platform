-- A compile is private practice and never a grade or a progress event.
CREATE TABLE arduino_builds (
  id UUID PRIMARY KEY,
  academy_id UUID NOT NULL REFERENCES academies(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  material_id UUID NOT NULL REFERENCES materials(id) ON DELETE CASCADE,
  class_id UUID REFERENCES classes(id) ON DELETE CASCADE,
  practice BOOLEAN NOT NULL, preview BOOLEAN NOT NULL,
  request_id UUID NOT NULL, request_hash TEXT NOT NULL, source_hash TEXT NOT NULL,
  fingerprint TEXT NOT NULL, profile TEXT NOT NULL, code TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'queued', lease UUID, targets JSONB NOT NULL DEFAULT '[]',
  error TEXT, created_at TIMESTAMPTZ NOT NULL DEFAULT now(), finished_at TIMESTAMPTZ, expires_at TIMESTAMPTZ,
  CHECK (practice = (class_id IS NULL) AND (practice OR NOT preview)),
  CHECK (status IN ('queued','building','succeeded','failed','canceled','timed_out')),
  CONSTRAINT arduino_builds_user_request UNIQUE(user_id,request_id)
);
CREATE UNIQUE INDEX arduino_one_active ON arduino_builds(user_id) WHERE status IN ('queued','building');
CREATE INDEX arduino_scope ON arduino_builds(academy_id, user_id, material_id, created_at DESC);
CREATE INDEX arduino_lifecycle ON arduino_builds(status,created_at);
CREATE INDEX arduino_retention ON arduino_builds(created_at);
ALTER TABLE arduino_builds ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON arduino_builds FROM anon, authenticated;
