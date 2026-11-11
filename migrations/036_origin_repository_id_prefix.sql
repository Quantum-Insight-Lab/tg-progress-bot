-- Живой идентификатор репозитория Origin начинается с r_, не с repo_.

ALTER TABLE repositories DROP CONSTRAINT repositories_id_mirror;
ALTER TABLE repositories
  ADD CONSTRAINT repositories_id_mirror CHECK (
    id ~ '^[1-9][0-9]*$' OR id ~ '^r_[A-Za-z0-9]+$' OR id ~ '^repo_[A-Za-z0-9]+$'
  );
