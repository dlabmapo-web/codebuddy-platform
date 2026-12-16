ALTER TABLE public.arduino_builds ADD COLUMN attempt_id uuid
  REFERENCES public.test_attempts(id) ON DELETE CASCADE ON UPDATE NO ACTION;
CREATE INDEX arduino_attempt ON public.arduino_builds(attempt_id);

-- Reuse the ordinary admission locks and limits. Hold the attempt until the
-- receipt and run counter commit together, including concurrent teacher ends.
CREATE FUNCTION public.admit_arduino_exam_build(
  p_id uuid, p_academy uuid, p_user uuid, p_material uuid, p_class uuid,
  p_practice boolean, p_preview boolean, p_request uuid, p_request_hash text,
  p_profile text, p_fingerprint text, p_code text, p_source_hash text,
  p_starter boolean, p_online boolean, p_attempt uuid
) RETURNS TABLE (
  outcome text, id uuid, status text, source_hash text, targets jsonb, error text,
  created_at timestamptz, finished_at timestamptz, expires_at timestamptz
) LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path = pg_catalog AS $$
DECLARE
  deadline timestamptz;
BEGIN
  SELECT a.deadline_at INTO deadline FROM public.test_attempts a
    JOIN public.materials m ON m.lecture_id = a.lecture_id
    WHERE a.id = p_attempt AND a.class_id = p_class AND a.user_id = p_user
      AND a.ended_at IS NULL AND m.id = p_material AND NOT p_practice AND NOT p_preview
      AND a.items_snapshot @> jsonb_build_array(jsonb_build_object('materialId', p_material))
    FOR UPDATE OF a;
  IF NOT FOUND OR deadline <= clock_timestamp() THEN RETURN; END IF;
  SELECT * INTO outcome, id, status, source_hash, targets, error, created_at, finished_at, expires_at FROM public.admit_arduino_build(
    p_id, p_academy, p_user, p_material, p_class, false, false, p_request, p_request_hash,
    p_profile, p_fingerprint, p_code, p_source_hash, p_starter, p_online);
  IF outcome = 'created' THEN
    UPDATE public.arduino_builds b SET attempt_id = p_attempt WHERE b.id = p_id;
    UPDATE public.test_attempts a SET run_counts = jsonb_set(a.run_counts, ARRAY[p_material::text],
      to_jsonb(COALESCE((a.run_counts->>p_material::text)::int, 0) + 1)) WHERE a.id = p_attempt;
  END IF;
  RETURN NEXT;
END;
$$;
REVOKE ALL ON FUNCTION public.admit_arduino_exam_build FROM PUBLIC, anon, authenticated;
