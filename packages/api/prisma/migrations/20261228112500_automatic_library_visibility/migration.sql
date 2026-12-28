-- Start automatic updates on existing adoptions without changing any student
-- access. Preserve differences, explicit local decisions (even if the values
-- now agree) and links that have no reliable applied snapshot.
WITH candidates AS (
  SELECT k.copy_course_id, k.node_key, k.local_id, k.created_at,
    COALESCE(m.is_visible, l.is_visible, t.is_visible) AS local_visible,
    COALESCE(n.default_visible, CASE
      WHEN n.material_type IN ('VIDEO_LESSON', 'MULTIPLE_CHOICE') THEN false
      WHEN n.material_type = 'WRITTEN_RESPONSE' THEN NOT COALESCE((v.value->>'present')::boolean, false)
      ELSE true
    END) AS published_visible
  FROM library_sync_links k
  JOIN course_sync_states s ON s.course_id = k.copy_course_id
  JOIN library_release_nodes n ON n.release_id = s.base_release_id AND n.node_key = k.node_key AND n.kind = k.kind
  LEFT JOIN library_sync_values v ON v.hash = n.unit_hashes->>'sa.rule'
  LEFT JOIN course_modules m ON k.kind = 'MODULE' AND m.id = k.local_id
  LEFT JOIN lectures l ON k.kind = 'LECTURE' AND l.id = k.local_id
  LEFT JOIN materials t ON k.kind = 'MATERIAL' AND t.id = k.local_id
  WHERE k.visibility_mode IS NULL AND k.state = 'LINKED' AND k.evidence = 'ADOPTED'
    AND k.kind <> 'COURSE' AND NOT EXISTS (SELECT 1 FROM material_trash WHERE material_id = t.id)
), decisions AS (
  SELECT target_id, max(created_at) AS changed_at FROM audit_logs
  WHERE action IN ('content.course_module.visibility_changed', 'content.lecture.visibility_changed',
    'content.programming_exercise.visibility_changed', 'content.explanation.visibility',
    'content.video.visibility', 'content.pdf.visibility', 'content.manual.visibility',
    'content.course.content_visibility_changed')
  GROUP BY target_id
)
UPDATE library_sync_links k SET visibility_mode = 'FOLLOW_LIBRARY'
FROM candidates c
LEFT JOIN decisions item ON item.target_id = c.local_id::text
LEFT JOIN decisions bulk ON bulk.target_id = c.copy_course_id::text
WHERE k.copy_course_id = c.copy_course_id AND k.node_key = c.node_key AND k.visibility_mode IS NULL
  AND c.local_visible = c.published_visible
  AND (item.changed_at IS NULL OR item.changed_at < c.created_at)
  AND (bulk.changed_at IS NULL OR bulk.changed_at < c.created_at);
