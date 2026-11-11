-- Остаток открытых issues рядом с долей снимка.
-- Пустая доля — NULL, не ноль. Уже записанная строка не переписывается.

ALTER TABLE progress_snapshots ADD COLUMN remaining integer;

ALTER TABLE progress_snapshots ADD CONSTRAINT progress_snapshots_remaining_nonneg
  CHECK (remaining IS NULL OR remaining >= 0);
