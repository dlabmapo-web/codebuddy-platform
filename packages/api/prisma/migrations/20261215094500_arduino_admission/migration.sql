-- Old API writers and recovered jobs default to private reuse.
ALTER TABLE public.arduino_builds ADD COLUMN is_starter BOOLEAN NOT NULL DEFAULT false;
CREATE INDEX arduino_user_recent ON public.arduino_builds(user_id, created_at DESC);
CREATE INDEX arduino_academy_active ON public.arduino_builds(academy_id) WHERE status IN ('queued','building');

-- One network round trip. At READ COMMITTED the queries inside this VOLATILE
-- function see admissions committed while we waited for a lock. A single CTE
-- containing both lock and count would incorrectly use a pre-lock snapshot.
CREATE FUNCTION public.admit_arduino_build(
  p_id uuid, p_academy uuid, p_user uuid, p_material uuid, p_class uuid,
  p_practice boolean, p_preview boolean, p_request uuid, p_request_hash text,
  p_profile text, p_fingerprint text, p_code text, p_source_hash text,
  p_starter boolean, p_online boolean
) RETURNS TABLE (
  outcome text, id uuid, status text, source_hash text, targets jsonb, error text,
  created_at timestamptz, finished_at timestamptz, expires_at timestamptz
) LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path = pg_catalog AS $$
DECLARE
  previous_hash text;
BEGIN
  -- A user may belong to multiple academies. All callers lock in this order.
  PERFORM pg_advisory_xact_lock(hashtextextended('arduino-user:' || p_user::text, 0));
  SELECT b.request_hash, b.id, b.status, b.source_hash, b.targets, b.error,
         b.created_at, b.finished_at, b.expires_at
    INTO previous_hash, id, status, source_hash, targets, error, created_at, finished_at, expires_at
    FROM public.arduino_builds b WHERE b.user_id = p_user AND b.request_id = p_request;
  IF FOUND THEN
    outcome := CASE WHEN previous_hash = p_request_hash THEN 'replay' ELSE 'conflict' END;
  ELSIF p_code IS NULL THEN
    outcome := 'invalid';
  ELSIF NOT p_online THEN
    outcome := 'offline';
  ELSIF EXISTS (SELECT FROM public.arduino_builds b
                WHERE b.user_id = p_user AND b.status IN ('queued','building'))
     OR (SELECT count(*) FROM public.arduino_builds b
         WHERE b.user_id = p_user AND b.created_at > now() - interval '1 minute') >= 12 THEN
    outcome := 'busy';
  ELSE
    PERFORM pg_advisory_xact_lock(hashtextextended('arduino:' || p_academy::text, 0));
    IF (SELECT count(*) FROM public.arduino_builds b
        WHERE b.academy_id = p_academy AND b.status IN ('queued','building')) >= 50 THEN
      outcome := 'busy';
    ELSE
      INSERT INTO public.arduino_builds AS b
        (id, academy_id, user_id, material_id, class_id, practice, preview, request_id,
         request_hash, profile, fingerprint, code, source_hash, is_starter)
        VALUES (p_id, p_academy, p_user, p_material, p_class, p_practice, p_preview, p_request,
                p_request_hash, p_profile, p_fingerprint, p_code, p_source_hash, p_starter)
        RETURNING b.id, b.status, b.source_hash, b.targets, b.created_at
        INTO id, status, source_hash, targets, created_at;
      outcome := 'created';
    END IF;
  END IF;
  RETURN NEXT;
END;
$$;
REVOKE ALL ON FUNCTION public.admit_arduino_build FROM PUBLIC, anon, authenticated;
