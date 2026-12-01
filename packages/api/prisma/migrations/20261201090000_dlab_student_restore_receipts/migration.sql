BEGIN;

CREATE TABLE dlab_student_restore_receipts (
  restore_request_id UUID PRIMARY KEY,
  external_user_id VARCHAR(64) NOT NULL,
  external_campus_id VARCHAR(64) NOT NULL,
  user_id UUID NOT NULL,
  membership_id UUID NOT NULL,
  outcome TEXT NOT NULL CHECK (outcome IN ('restored', 'already_active')),
  completed_at TIMESTAMPTZ(6) NOT NULL DEFAULT now()
);

ALTER TABLE dlab_student_restore_receipts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON dlab_student_restore_receipts FROM anon, authenticated;

COMMIT;
