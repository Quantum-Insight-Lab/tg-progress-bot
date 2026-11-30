const HEADS_PREFIX = 'refs/heads/';

/** Имя ветки из `refs/heads/…`. Тег и пустой ref сюда не входят. */
export function headsBranch(ref: string): string | null {
  const name = ref.trim();
  if (!name.startsWith(HEADS_PREFIX)) return null;
  const branch = name.slice(HEADS_PREFIX.length).trim();
  if (branch.length === 0) return null;
  return branch;
}
