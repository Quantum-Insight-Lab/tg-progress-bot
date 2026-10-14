import { describe, expect, it } from 'vitest';
import {
  ROOT_NOT_ONE,
  canvasesWithoutSharePhrase,
  deliveryFailedPhrase,
  reconcileSilencePhrase,
  rateLowPhrase,
  reportMissedPhrase,
  snapshotMissedPhrase,
  stabilityDashboard,
  taskViolationPhrase,
} from '../src/projections/stability.ts';

describe('оповещение корню', () => {
  it('R-1178 фраза без кода метрики и без «Устойчивость»', () => {
    const text = reconcileSilencePhrase('aeon');
    const body = stabilityDashboard([{ metric: 'M-8', text }]);
    expect(body).toBe(text);
    expect(body).not.toContain('Устойчивость');
    expect(body).not.toContain('M-8');
    expect(body).not.toContain('A-33');
  });

  it('R-1179 сверка называется коротким именем', () => {
    expect(reconcileSilencePhrase(' aeon ')).toBe('Сверка aeon молчит.');
  });

  it('R-1180 снимок называет проект и сутки, отчёт — дату', () => {
    expect(snapshotMissedPhrase('Rhythm layer', '2026-10-13')).toBe('Снимок прогресса «Rhythm layer» за 13.10 не записан.');
    expect(reportMissedPhrase('2026-10-13')).toBe('Суточный отчёт за 13.10 в командный топик не ушёл.');
    expect(snapshotMissedPhrase('09c071bc-92de-4d75-ad35-3910f5871b30', 'вчера')).toBe('Снимок прогресса не записан.');
  });

  it('R-1181 доставка различает личку и командный топик', () => {
    expect(deliveryFailedPhrase('private')).toBe('Личный отчёт не доставился.');
    expect(deliveryFailedPhrase('group')).toBe('Отчёт в командный топик не доставился.');
    expect(deliveryFailedPhrase('-1002757819468')).toBe('Отчёт в командный топик не доставился.');
  });

  it('R-1182 задача называется номером и названием, корень — фразой', () => {
    expect(taskViolationPhrase('unconfirmed', 4, 'починить отчёт')).toBe('Задача 4 «починить отчёт» сделана без подтверждения.');
    expect(taskViolationPhrase('open_blocker', 4, 'починить отчёт')).toBe('Задача 4 «починить отчёт» сделана, а блокер ещё открыт.');
    expect(ROOT_NOT_ONE).toBe('В боте не один корень.');
  });

  it('R-1183 запас GitHub — процент, R-1184 канвасы — число', () => {
    expect(rateLowPhrase('15')).toBe('Запас запросов GitHub ниже порога: осталось 15%.');
    expect(canvasesWithoutSharePhrase(2)).toBe('Нет доли бэклога у 2 канвасов.');
  });
});
