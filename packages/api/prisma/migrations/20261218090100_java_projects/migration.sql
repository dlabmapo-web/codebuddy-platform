ALTER TABLE programming_exercises
  DROP CONSTRAINT programming_exercises_source_project_language,
  ADD CONSTRAINT programming_exercises_source_project_language CHECK (
    CASE WHEN language = 'ARDUINO' THEN
      source_project IS NOT NULL AND jsonb_typeof(source_project) = 'object'
      AND (source_project->>'arduinoProfile' = 'avr-v1') IS TRUE
      AND quiz IS NULL AND submission_policy IN ('MANUAL_REVIEW', 'PRACTICE_ONLY')
    WHEN language = 'JAVA' THEN
      source_project IS NULL OR (quiz IS NULL AND jsonb_typeof(source_project) = 'object'
        AND NOT (source_project ? 'arduinoProfile'))
    ELSE source_project IS NULL OR language IN ('C', 'CPP') END
  );
