-- Пользователь (E-1): почта аккаунта Origin.
-- NULL — сопоставления нет; пустая строка запрещена, несколько NULL уникальность не нарушают.
-- Непустая почта одна на бота без учёта регистра. Смена заменяет значение, история не хранится.
-- В github_login эта почта не пишется.

ALTER TABLE users ADD COLUMN origin_login text;

ALTER TABLE users ADD CONSTRAINT users_origin_login_not_blank
  CHECK (origin_login IS NULL OR btrim(origin_login) <> '');

CREATE UNIQUE INDEX users_origin_login_unique
  ON users (lower(origin_login))
  WHERE origin_login IS NOT NULL;
