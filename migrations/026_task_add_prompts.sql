-- Ожидание формулировки после кнопки «Добавить задачу».
-- Одно ожидание на человека в топике: новое нажатие заменяет прежнее.

CREATE TABLE task_add_prompts (
  id uuid PRIMARY KEY,
  telegram_chat_id text NOT NULL,
  topic_id bigint NOT NULL,
  telegram_user_id text NOT NULL,
  project_id uuid NOT NULL,
  prompt_message_id bigint NOT NULL,
  CONSTRAINT task_add_prompts_topic_positive CHECK (topic_id > 0),
  CONSTRAINT task_add_prompts_message_positive CHECK (prompt_message_id > 0),
  CONSTRAINT task_add_prompts_chat_not_blank CHECK (length(btrim(telegram_chat_id)) > 0),
  CONSTRAINT task_add_prompts_user_not_blank CHECK (length(btrim(telegram_user_id)) > 0),
  CONSTRAINT task_add_prompts_project_fkey FOREIGN KEY (project_id) REFERENCES projects (id),
  CONSTRAINT task_add_prompts_one_per_person UNIQUE (telegram_chat_id, topic_id, telegram_user_id)
);

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE task_add_prompts TO journal_app;
