/** Строка дашборда устойчивости (P-19). Проекция ничего не решает. */
export interface StabilityLine {
  metric: string;
  text: string;
}

/** Текст лички корня: фраза о случившемся, без кода метрики. */
export function stabilityDashboard(lines: readonly StabilityLine[]): string {
  return lines
    .map((line) => line.text.trim())
    .filter((text) => text.length > 0)
    .join('\n');
}

/** ДД.ММ из календарной даты `YYYY-MM-DD`. Чужой формат в текст не попадает. */
export function alertDayMonth(isoDate: string): string | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate.trim());
  if (match === null) return null;
  return `${match[3] ?? ''}.${match[2] ?? ''}`;
}

/** R-1179. Короткое имя репозитория. Тишина issues, PR и коммитов эту фразу не вызывает. */
export function reconcileSilencePhrase(repositoryName: string): string {
  const name = repositoryName.trim();
  if (name.length === 0) return 'Сверка молчит.';
  return `Сверка ${name} молчит.`;
}

/** R-1180. Имя проекта и пропущенные сутки. */
export function snapshotMissedPhrase(projectName: string, isoDate: string): string {
  const name = projectName.trim();
  const day = alertDayMonth(isoDate);
  if (name.length === 0 || day === null) return 'Снимок прогресса не записан.';
  return `Снимок прогресса «${name}» за ${day} не записан.`;
}

/** R-1180. Пропущенные сутки командного отчёта. */
export function reportMissedPhrase(isoDate: string): string {
  const day = alertDayMonth(isoDate);
  if (day === null) return 'Суточный отчёт в командный топик не ушёл.';
  return `Суточный отчёт за ${day} в командный топик не ушёл.`;
}

/** R-1181. */
export function deliveryFailedPhrase(target: string): string {
  if (target.trim() === 'private') return 'Личный отчёт не доставился.';
  return 'Отчёт в командный топик не доставился.';
}

/** R-1182. Номер и название задачи. */
export function taskViolationPhrase(kind: 'unconfirmed' | 'open_blocker', taskNumber: number, title: string): string {
  const head = `Задача ${String(taskNumber)} «${title.trim()}»`;
  if (kind === 'unconfirmed') return `${head} сделана без подтверждения.`;
  return `${head} сделана, а блокер ещё открыт.`;
}

/** R-1182. */
export const ROOT_NOT_ONE = 'В боте не один корень.';

/** R-1183. */
export function rateLowPhrase(remainingPercent: string): string {
  return `Запас запросов GitHub ниже порога: осталось ${remainingPercent.trim()}%.`;
}

/** R-1184. */
export function canvasesWithoutSharePhrase(count: number): string {
  return `Нет доли бэклога у ${String(count)} канвасов.`;
}
