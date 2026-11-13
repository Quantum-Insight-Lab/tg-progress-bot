-- Ожидание причины после «Добавить блокер». Та же строка, что у «Добавить задачу».

ALTER TABLE task_add_prompts
  ADD COLUMN purpose text NOT NULL DEFAULT 'task';

ALTER TABLE task_add_prompts
  ADD CONSTRAINT task_add_prompts_purpose CHECK (purpose IN ('task', 'blocker'));

ALTER TABLE task_add_prompts
  ADD COLUMN task_id uuid;

ALTER TABLE task_add_prompts
  ADD CONSTRAINT task_add_prompts_task_fkey
  FOREIGN KEY (task_id) REFERENCES tasks (id) ON DELETE SET NULL;
