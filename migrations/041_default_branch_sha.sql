-- Верхушка основной ветки: SHA последнего push в refs/heads/<default_branch>.
-- Пусто, пока такого push не было. Пустая строка не sha.

ALTER TABLE repositories
  ADD COLUMN default_branch_sha text,
  ADD CONSTRAINT repositories_default_branch_sha_not_blank CHECK (
    default_branch_sha IS NULL OR length(btrim(default_branch_sha)) > 0
  );
