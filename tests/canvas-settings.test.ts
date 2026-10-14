import { describe, expect, it } from 'vitest';
import { inSettingsPlace } from '../src/domain/projects/create-project.ts';
import {
  CREATE_REPORTS_LABEL,
  NEW_PROJECT_DESCRIPTION_QUESTION,
  NEW_PROJECT_HOUR_QUESTION,
  NEW_PROJECT_NAME_QUESTION,
  NO_DESCRIPTION_LABEL,
  REPORTS_NUMBER_QUESTION,
  SETTINGS_CHAT_QUESTION,
  SETTINGS_EXAMPLE,
  SETTINGS_LOGIN_QUESTION,
  githubLoginNeeded,
  SETTINGS_NAME_QUESTION,
  SETTINGS_TIME_QUESTION,
  TOPIC_NUMBER_QUESTION,
  SETTINGS_BACK_LABEL,
  canvasSettingsDecision,
  projectsInTopic,
  chatPickData,
  memberPickData,
  projectPickData,
  roleData,
  settingsQuestion,
  executorChoiceText,
  reportsChoiceText,
  renderSettingsOverview,
  settingsAck,
  reportTimeText,
} from '../src/telegram/canvas-settings.ts';

describe('настройки с канваса', () => {
  it('R-1125 чужое нажатие молчит, корень открывает меню', () => {
    expect(canvasSettingsDecision(false)).toBe('silent');
    expect(canvasSettingsDecision(true)).toBe('menu');
  });

  it('R-1123 ход настроек — личка или топик супергруппы, не обычная группа', () => {
    expect(inSettingsPlace('private')).toBe(true);
    expect(inSettingsPlace('supergroup')).toBe(true);
    expect(inSettingsPlace('group')).toBe(false);
  });

  it('R-1131 текст спрашивается двумя строками: чего ждут и пример', () => {
    expect(settingsQuestion('Как назвать проект?', 'conveyor')).toBe('Как назвать проект?\nНапример: conveyor');
    expect(NEW_PROJECT_NAME_QUESTION).toContain(SETTINGS_EXAMPLE);
  });

  it('кнопки проектов — только проекты этого топика', () => {
    const rows = [
      { name: 'conveyor', topicId: 58 },
      { name: 'fast-money-med', topicId: 58 },
      { name: 'progress-bot', topicId: 58 },
      { name: 'Archecode layer', topicId: null },
      { name: 'Rhythm layer', topicId: 1553 },
    ];
    expect(projectsInTopic(rows, 58).map((row) => row.name)).toEqual(['conveyor', 'fast-money-med', 'progress-bot']);
  });

  it('R-1130 известный выбор — короткая кнопка, на каждом шаге есть «Назад»', () => {
    expect(SETTINGS_BACK_LABEL).toBe('Назад');
    expect(projectPickData('a70e4217-0000-4000-8000-000000000001')).toMatch(/^csp:/);
    expect(memberPickData('457051957')).toMatch(/^csm:/);
    expect(roleData('lead')).toBe('csrole:lead');
    expect(chatPickData('-1002757819468')).toMatch(/^cscg:/);
    expect(NEW_PROJECT_NAME_QUESTION).not.toContain('Новый проект');
  });

  it('R-1132 новый проект — три вопроса и кнопка без описания', () => {
    expect(NEW_PROJECT_NAME_QUESTION).toContain('Как назвать проект?');
    expect(NEW_PROJECT_DESCRIPTION_QUESTION).toContain('Опишите проект одной строкой');
    expect(NEW_PROJECT_DESCRIPTION_QUESTION).toContain('лента задач');
    expect(NO_DESCRIPTION_LABEL).toBe('Без описания');
    expect(NEW_PROJECT_HOUR_QUESTION).toContain('от 0 до 23');
    expect(NEW_PROJECT_HOUR_QUESTION).toContain('16');
  });

  it('R-1133 топик исполнителя: номер — целое больше нуля, пример 58', () => {
    expect(TOPIC_NUMBER_QUESTION).toContain('целое число больше нуля');
    expect(TOPIC_NUMBER_QUESTION).toContain('58');
    expect(executorChoiceText('Максим', null)).toBe('Максим');
    expect(executorChoiceText('Максим', 58)).toBe('Максим\nСейчас топик 58');
    expect(settingsAck('58')).toBe('ОК: 58');
  });

  it('R-1134 командный топик: создать «Отчёты» или номер, пример 12', () => {
    expect(CREATE_REPORTS_LABEL).toBe('Создать „Отчёты“');
    expect(REPORTS_NUMBER_QUESTION).toContain('12');
    expect(reportsChoiceText('conveyor', null)).toBe('conveyor');
    expect(reportsChoiceText('conveyor', 108)).toBe('conveyor\nСейчас топик 108');
    expect(settingsAck('108')).toBe('ОК: 108');
  });

  it('R-1130 обзор пишет, что записано, пустое поле — нет', () => {
    expect(
      renderSettingsOverview([
        {
          name: 'conveyor',
          executorTopicId: 58,
          reportsTopicId: 108,
          repository: null,
          timezone: '+420',
          dailyTime: null,
          telegramChatId: '-1002757819468',
        },
      ]),
    ).toBe(
      [
        'conveyor',
        'Топик исполнителя: 58',
        'Командный топик: 108',
        'Репозиторий: нет',
        'Таймзона: +420',
        'Время отчёта: нет',
        'Супергруппа: -1002757819468',
      ].join('\n'),
    );
  });

  it('R-1135 логин GitHub спрашивается при репозитории, только если его ещё нет', () => {
    expect(githubLoginNeeded(null)).toBe(true);
    expect(githubLoginNeeded('')).toBe(true);
    expect(githubLoginNeeded('plyuschevmax')).toBe(false);
    expect(SETTINGS_LOGIN_QUESTION).toContain('Ваш логин GitHub');
    expect(SETTINGS_LOGIN_QUESTION).toContain('drost-dev');
  });

  it('R-1136 остальные поля спрашивают, чего ждут, и дают пример', () => {
    expect(SETTINGS_NAME_QUESTION).toContain('Новое имя проекта');
    expect(SETTINGS_CHAT_QUESTION).toContain('-1002757819468');
    expect(SETTINGS_TIME_QUESTION).toContain('19:00');
    expect(reportTimeText(null)).toBe(`Сейчас нет\nОдно на все проекты этого топика\n${SETTINGS_TIME_QUESTION}`);
    expect(reportTimeText('18:00')).toContain('Сейчас 18:00');
    expect(reportTimeText('18:00')).toContain('Одно на все проекты этого топика');
  });
});
