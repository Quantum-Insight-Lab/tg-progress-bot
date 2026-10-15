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
          { id: projectId, name: 'conveyor', open: false, hasRepo: true, people: 2, description: '', offset: 'UTC+7', repo: 'aeon' },
          { id: 'b70e4217-0000-4000-8000-000000000002', name: 'ритм', open: false, hasRepo: false, people: 1, description: '', offset: 'UTC+7', repo: null },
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
          { id: projectId, name: 'conveyor', open: true, hasRepo: false, people: 1, description: '', offset: 'UTC+7', repo: null },
        ],
      }),
    );
    expect(text).toContain('▾ ');
    expect(text).toContain('Имя: conveyor');
    expect(text).toContain('Описание: —');
    expect(text).toContain('Таймзона: UTC+7');
    expect(text).toContain('Репо: —');
    expect(text).toContain('изменить');
  });

  it('R-1142 участники: роль и топик, под человеком кнопки, внизу добавить', () => {
    const text = painted(
      view({
        members: [
          { projectId, telegramUserId: '457051957', name: 'Максим', role: 'lead', topicName: 'Максим', topicNumber: 58 },
          { projectId, telegramUserId: '7620103880', name: 'Andrew', role: 'member', topicName: null, topicNumber: null },
        ],
      }),
    );
    expect(text).toContain('Участники');
    expect(text).toContain('Максим lead «Максим»');
    expect(text).toContain('Andrew member топика нет');
    expect(text).toContain('роль');
    expect(text).toContain('топик');
    expect(text).toContain('убрать');
    expect(text).toContain('+ добавить участника');
  });

  it('R-1143 под карточкой «Назад» и «Добавить проект», не «Добавить задачу»', () => {
    expect(settingsCardFooter().map((item) => item.label)).toEqual(['Назад', 'Добавить проект']);
    expect(settingsCardFooter()[0]?.callbackData).toBe('sc:close');
    expect(settingsCardFooter().map((item) => item.label)).not.toContain('Добавить задачу');
    expect(settingsCardFooter().map((item) => item.label)).not.toContain('Настройки');
  });

  it('R-1144 действия — кнопки в тексте со стилем ссылки', () => {
    const raw = painted(view({ dailyTime: '18:00', reportsNumber: 4 }));
    expect(raw).toContain('"type":"button"');
    expect(raw).toContain('"style":"link"');
    expect(raw).not.toContain('reply_markup');
  });
});
