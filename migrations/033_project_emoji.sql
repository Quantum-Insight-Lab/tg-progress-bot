-- Проект (E-3): эмодзи ставит корень. Пусто — эмодзи нет, запасной знак не пишется.

ALTER TABLE projects ADD COLUMN emoji text;

ALTER TABLE projects ADD CONSTRAINT projects_emoji_blank
  CHECK (emoji IS NULL OR length(btrim(emoji)) > 0);
