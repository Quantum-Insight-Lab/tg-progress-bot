-- Формулировка и сообщение с кнопками проекта, пока человек выбирает, куда записать задачу.

ALTER TABLE task_add_prompts
  ADD COLUMN title text;

ALTER TABLE task_add_prompts
  ADD COLUMN picker_message_id bigint;

ALTER TABLE task_add_prompts
  ADD CONSTRAINT task_add_prompts_picker_message_positive
  CHECK (picker_message_id IS NULL OR picker_message_id > 0);
