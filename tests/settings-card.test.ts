import { describe, expect, it } from 'vitest';
import {
  renderSettingsCard,
  settingsCardAction,
  settingsCardFooter,
  type SettingsCardView,
} from '../src/projections/settings-card.ts';

const projectId = 'a70e4217-0000-4000-8000-000000000001';

function view(extra: Partial<SettingsCardView> = {}): SettingsCardView {
  return {
    reportsName: null,
    reportsNumber: null,
    dailyTime: null,
    groupOffset: 'UTC+7',
    projects: [],
    members: [],
    ...extra,
  };
}

function painted(card: SettingsCardView): string {
  return JSON.stringify(renderSettingsCard(card));
}

describe('карточка настроек группы', () => {
  it('R-1137 повторное нажатие правит карточку, первое отправляет', () => {
    expect(settingsCardAction(undefined)).toBe('send');
    expect(settingsCardAction(18)).toBe('edit');
  });

  it('R-1138 шапка «Настройки» · «Группа», меню хода и «Обзор» не показываются', () => {
    const text = painted(view());
    expect(text).toContain('Настройки');
    expect(text).toContain('Группа');
    expect(text).not.toContain('Обзор');
    expect(text).not.toContain('Топик исполнителя');
    expect(text).not.toContain('Командный топик');
    expect(text).not.toContain('Остальное');
    expect(text).not.toContain('PROGRESS');
  });

  it('R-1139 блок «Группа»: отчёты, время и таймзона, рядом «сменить» или «задать»', () => {
    const empty = painted(view());
    expect(empty).toContain('Отчёты не заданы');
    expect(empty).toContain('не задано');
    expect(empty).toContain('Таймзона группы: UTC+7');
    expect(empty).toContain('задать');
    const filled = painted(view({ reportsName: 'Отчёты', reportsNumber: 12, dailyTime: '18:00' }));
    expect(filled).toContain('Отчёты в топик «Отчёты»');
    expect(filled).toContain('Время отчёта: 18:00');
    expect(filled).toContain('сменить');
    const numbered = painted(view({ reportsNumber: 12 }));
    expect(numbered).toContain('Отчёты в топик 12');
  });

  it('R-1140 закрытый проект: ▸, имя, репозиторий и число людей', () => {
    const text = painted(
      view({
        projects: [
          { id: projectId, name: 'conveyor', open: false, hasRepo: true, people: 2, description: '', emoji: null, offset: 'UTC+7', repo: 'aeon' },
          { id: 'b70e4217-0000-4000-8000-000000000002', name: 'ритм', open: false, hasRepo: false, people: 1, description: '', emoji: null, offset: 'UTC+7', repo: null },
        ],
      }),
    );
    expect(text).toContain('▸ ');
    expect(text).toContain('conveyor');
    expect(text).toContain('репо ✓');
    expect(text).toContain('2 чел.');
    expect(text).toContain('без репо');
    expect(text).not.toContain('Имя:');
  });

  it('R-1141 открытый проект показывает имя, описание, таймзону и репозиторий', () => {
    const text = painted(
      view({
        projects: [
          { id: projectId, name: 'conveyor', open: true, hasRepo: false, people: 1, description: '', emoji: null, offset: 'UTC+7', repo: null },
        ],
      }),
    );
    expect(text).toContain('▾ ');
    expect(text).toContain('Имя: conveyor');
    expect(text).toContain('Описание: —');
    expect(text).toContain('Таймзона: UTC+7');
    expect(text).toContain('Репо: —');
    expect(text).toContain('Эмодзи: —');
    expect(text).toContain(`sc:e:${projectId}`);
    expect(text).toContain('изменить');
  });

  it('R-1258 открытый проект показывает эмодзи или «—», рядом «изменить»', () => {
    const empty = painted(
      view({
        projects: [
          { id: projectId, name: 'conveyor', open: true, hasRepo: false, people: 1, description: '', emoji: null, offset: 'UTC+7', repo: null },
        ],
      }),
    );
    expect(empty).toContain('Эмодзи: —');
    expect(empty).toContain(`sc:e:${projectId}`);
    expect(empty).not.toContain('⚙️');
    const set = painted(
      view({
        projects: [
          { id: projectId, name: 'conveyor', open: true, hasRepo: false, people: 1, description: '', emoji: '⚙️', offset: 'UTC+7', repo: null },
        ],
      }),
    );
    expect(set).toContain('Эмодзи: ⚙️');
    const shut = painted(
      view({
        projects: [
          { id: projectId, name: 'conveyor', open: false, hasRepo: false, people: 1, description: '', emoji: '⚙️', offset: 'UTC+7', repo: null },
        ],
      }),
    );
    expect(shut).not.toContain('Эмодзи:');
  });

  it('R-1236 участники внутри открытого проекта, закрытый показывает только число', () => {
    const other = 'b70e4217-0000-4000-8000-000000000002';
    const text = painted(
      view({
        projects: [
          { id: projectId, name: 'conveyor', open: true, hasRepo: true, people: 2, description: '', emoji: null, offset: 'UTC+7', repo: 'aeon' },
          { id: other, name: 'ЭКГ-патч', open: false, hasRepo: false, people: 1, description: '', emoji: null, offset: 'UTC+7', repo: null },
        ],
        members: [
          { projectId: other, telegramUserId: '7620103880', name: 'Andrew', role: 'member', topicName: null, topicNumber: 1553 },
          { projectId, telegramUserId: '457051957', name: 'Максим', role: 'lead', topicName: null, topicNumber: 58 },
        ],
      }),
    );
    expect(text).not.toContain('Участники');
    expect(text).toContain('Максим lead 58');
    expect(text).toContain('1 чел.');
    expect(text).not.toContain('1553');
    expect(text).not.toContain(`sc:role:${other}:`);
    const shut = painted(
      view({
        projects: [
          { id: projectId, name: 'conveyor', open: false, hasRepo: true, people: 2, description: '', emoji: null, offset: 'UTC+7', repo: 'aeon' },
        ],
        members: [{ projectId, telegramUserId: '457051957', name: 'Максим', role: 'lead', topicName: null, topicNumber: 58 }],
      }),
    );
    expect(shut).toContain('2 чел.');
    expect(shut).not.toContain('Максим');
    expect(shut).not.toContain('+ добавить участника');
  });

  it('R-1237 строка называет членство, кнопки только его, добавить — внизу открытого проекта', () => {
    const text = painted(
      view({
        projects: [
          { id: projectId, name: 'conveyor', open: true, hasRepo: false, people: 2, description: '', emoji: null, offset: 'UTC+7', repo: null },
        ],
        members: [
          { projectId, telegramUserId: '457051957', name: 'Максим', role: 'lead', topicName: 'Максим', topicNumber: 58 },
          { projectId, telegramUserId: '7620103880', name: 'Andrew', role: 'member', topicName: null, topicNumber: null },
        ],
      }),
    );
    const andrew = text.indexOf('Andrew member топика нет');
    const maxim = text.indexOf('Максим lead «Максим»');
    expect(maxim).toBeGreaterThan(-1);
    expect(andrew).toBeGreaterThan(maxim);
    expect(text).toContain(`sc:role:${projectId}:457051957`);
    expect(text).toContain(`sc:topic:${projectId}:7620103880`);
    expect(text).toContain(`sc:drop:${projectId}:457051957`);
    expect(text).toContain(`sc:add:${projectId}`);
    expect(text.indexOf('Репо:')).toBeLessThan(maxim);
    expect(text.indexOf(`sc:add:${projectId}`)).toBeGreaterThan(andrew);
    expect(text).toContain('GitHub: —');
    expect(text).toContain('Origin: —');
    expect(text).toContain(`sc:github:${projectId}:457051957`);
    expect(text).toContain(`sc:origin:${projectId}:7620103880`);
  });

  it('R-1143 R-1349 под карточкой «←», «🔄» и «+проект»', () => {
    expect(settingsCardFooter().map((item) => item.label)).toEqual(['←', '🔄', '+проект']);
    expect(settingsCardFooter().map((item) => item.callbackData)).toEqual(['sc:close', 'sc:refresh', 'canvas:settings:project']);
    expect(settingsCardFooter().map((item) => item.label)).not.toContain('Добавить задачу');
    expect(settingsCardFooter().map((item) => item.label)).not.toContain('Настройки');
    expect(settingsCardFooter().map((item) => item.label)).not.toContain('Назад');
    expect(settingsCardFooter().map((item) => item.label)).not.toContain('Добавить проект');
  });

  it('R-1144 действия — кнопки в тексте со стилем ссылки', () => {
    const raw = painted(view({ dailyTime: '18:00', reportsNumber: 4 }));
    expect(raw).toContain('"type":"button"');
    expect(raw).toContain('"style":"link"');
    expect(raw).not.toContain('reply_markup');
  });
});
