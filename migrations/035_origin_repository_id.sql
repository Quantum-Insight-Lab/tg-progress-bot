-- Ключ зеркала принимает идентификатор Origin рядом с числовым id GitHub (B-21).

ALTER TABLE repositories DROP CONSTRAINT repositories_id_github;
ALTER TABLE repositories
  ADD CONSTRAINT repositories_id_mirror CHECK (id ~ '^[1-9][0-9]*$' OR id ~ '^repo_[A-Za-z0-9]+$');
