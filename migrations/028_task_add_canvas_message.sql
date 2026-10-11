-- Сообщение канваса, с которого нажали «Добавить задачу».
-- Задача дописывается в него и следующие сутки не выставляет.

ALTER TABLE task_add_prompts
  ADD COLUMN canvas_message_id bigint;

ALTER TABLE task_add_prompts
  ADD CONSTRAINT task_add_prompts_canvas_message_positive
  CHECK (canvas_message_id IS NULL OR canvas_message_id > 0);
