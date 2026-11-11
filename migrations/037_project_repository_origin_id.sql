-- Ссылка проекта на репозиторий принимает id Origin, как и строка зеркала.

ALTER TABLE projects DROP CONSTRAINT projects_repository_id_github;
ALTER TABLE projects ADD CONSTRAINT projects_repository_id_github
  CHECK (
    repository_id IS NULL
    OR repository_id ~ '^[1-9][0-9]*$'
    OR repository_id ~ '^r_[A-Za-z0-9]+$'
    OR repository_id ~ '^repo_[A-Za-z0-9]+$'
  );
