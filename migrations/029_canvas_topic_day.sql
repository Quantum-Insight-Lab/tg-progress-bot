-- Одно сообщение канваса на топик исполнителя и дату.
-- Прежние дубли в одном топике схлопываются: остаётся сообщение с большим message_id.

DO $$
BEGIN
  IF to_regclass('public.canvas_items') IS NULL THEN
    RETURN;
  END IF;
  DELETE FROM canvas_items
  WHERE canvas_id IN (
    SELECT old.id
    FROM canvases AS old
    JOIN canvases AS keep
      ON old.topic_id = keep.topic_id
     AND old.assignee_id = keep.assignee_id
     AND old.canvas_date = keep.canvas_date
     AND old.message_id < keep.message_id
  )
  OR carried_from_canvas_id IN (
    SELECT old.id
    FROM canvases AS old
    JOIN canvases AS keep
      ON old.topic_id = keep.topic_id
     AND old.assignee_id = keep.assignee_id
     AND old.canvas_date = keep.canvas_date
     AND old.message_id < keep.message_id
  );
END $$;

DELETE FROM canvases AS old
USING canvases AS keep
WHERE old.topic_id = keep.topic_id
  AND old.assignee_id = keep.assignee_id
  AND old.canvas_date = keep.canvas_date
  AND old.message_id < keep.message_id;

ALTER TABLE canvases DROP CONSTRAINT canvases_project_assignee_date_unique;
ALTER TABLE canvases ADD CONSTRAINT canvases_topic_assignee_date_unique UNIQUE (topic_id, assignee_id, canvas_date);
