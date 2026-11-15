-- Ветка, в которую вливается pull request, и имя ветки по умолчанию репозитория.
-- Пусто, пока доставка или сверка их не назвали. Пустая ветка в движение не входит.

ALTER TABLE pull_requests
  ADD COLUMN base_branch text,
  ADD CONSTRAINT pull_requests_base_branch_not_blank CHECK (base_branch IS NULL OR length(btrim(base_branch)) > 0);

ALTER TABLE repositories
  ADD COLUMN default_branch text,
  ADD CONSTRAINT repositories_default_branch_not_blank CHECK (default_branch IS NULL OR length(btrim(default_branch)) > 0);
