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
  SETTINGS_ORIGIN_LOGIN_QUESTION,
  SETTINGS_TIME_QUESTION,
  TOPIC_NUMBER_QUESTION,
  SETTINGS_BACK_LABEL,
  canvasSettingsDecision,
  settingsCommandOpensCard,
  settingsCardUnchanged,
  settingsCardClosed,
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
  REPORT_HOUR_OTHER,
  SETTINGS_BACK_TO_CARD,
  repositoryChangeReturnsToCard,
  reportHourRows,
  reportHourTime,
  hourReplyToDailyTime,
  reportTimeStep,
  settingsEmojiPrompt,
  settingsNamePrompt,
  settingsReplyPrompt,
  settingsReplyCounts,
  CREATE_TOPIC_LABEL,
  HAS_TOPIC_LABEL,
} from '../src/telegram/canvas-settings.ts';
import { removeConfirmText } from '../src/telegram/members.ts';

describe('настройки с канваса', () => {
  it('R-1243 «Назад» со смены репозитория возвращает на карточку, без списка проектов', () => {
    expect(repositoryChangeReturnsToCard('repos')).toBe(true);
    expect(repositoryChangeReturnsToCard('repo-login')).toBe(true);
    expect(repositoryChangeReturnsToCard('pick-member')).toBe(false);
    expect(repositoryChangeReturnsToCard('field-menu')).toBe(false);
    expect(SETTINGS_BACK_TO_CARD).toBe('← к настройкам');
  });

  it('R-1143 «Назад» стирает нажатую карточку и не трогает другую', () => {
    expect(settingsCardClosed(12, 12)).toEqual({ drop: [12], forget: true });
    expect(settingsCardClosed(12, 40)).toEqual({ drop: [12], forget: false });
    expect(settingsCardClosed(undefined, 40)).toEqual({ drop: [], forget: false });
  });

  it('R-1137 тот же текст карточки не считается пропавшим сообщением', () => {
    expect(
      settingsCardUnchanged(
        Object.assign(new Error('editMessageText (400: Bad Request: message is not modified)'), {
          error_code: 400,
          description: 'Bad Request: message is not modified',
        }),
      ),
    ).toBe(true);
    expect(settingsCardUnchanged(Object.assign(new Error('message to delete not found'), { error_code: 400, description: 'Bad Request: message to delete not found' }))).toBe(false);
    expect(settingsCardUnchanged(new Error('network'))).toBe(false);
  });

  it('R-1125 чужое нажатие молчит, корень открывает меню', () => {
    expect(canvasSettingsDecision(false)).toBe('silent');
    expect(canvasSettingsDecision(true)).toBe('menu');
  });

  it('R-1323 /settings в топике открывает карточку корню, чужому молчит', () => {
    expect(settingsCommandOpensCard({ isRoot: false, chatType: 'supergroup', topicId: 7 })).toBe('silent');
    expect(settingsCommandOpensCard({ isRoot: true, chatType: 'supergroup', topicId: 7 })).toBe('card');
    expect(settingsCommandOpensCard({ isRoot: true, chatType: 'private', topicId: undefined })).toBe('hint');
    expect(settingsCommandOpensCard({ isRoot: true, chatType: 'supergroup', topicId: undefined })).toBe('hint');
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

  it('R-1369 вопрос настроек говорит, что ответ — на это сообщение', () => {
    for (const question of [
      NEW_PROJECT_NAME_QUESTION,
      NEW_PROJECT_DESCRIPTION_QUESTION,
      NEW_PROJECT_HOUR_QUESTION,
      TOPIC_NUMBER_QUESTION,
      REPORTS_NUMBER_QUESTION,
      SETTINGS_NAME_QUESTION,
      SETTINGS_LOGIN_QUESTION,
      SETTINGS_ORIGIN_LOGIN_QUESTION,
      SETTINGS_CHAT_QUESTION,
      settingsEmojiPrompt(),
    ]) {
      expect(question).toContain('— ответом на это сообщение.');
    }
    expect(SETTINGS_TIME_QUESTION).not.toContain('ответом на это сообщение');
    expect(settingsReplyCounts(15, undefined)).toBe(false);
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
    expect(SETTINGS_ORIGIN_LOGIN_QUESTION).toContain('Почта аккаунта Cursor');
    expect(SETTINGS_ORIGIN_LOGIN_QUESTION).toContain('jane@acme.dev');
  });

  it('R-1136 остальные поля спрашивают, чего ждут, и дают пример', () => {
    expect(SETTINGS_NAME_QUESTION).toContain('Новое имя проекта');
    expect(SETTINGS_CHAT_QUESTION).toContain('-1002757819468');
    expect(SETTINGS_TIME_QUESTION).toContain('19:00');
    expect(reportTimeText(null)).toBe(`Сейчас нет\nОдно на все проекты этого топика\n${SETTINGS_TIME_QUESTION}`);
    expect(reportTimeText('18:00')).toContain('Сейчас 18:00');
    expect(reportTimeText('18:00')).toContain('Одно на все проекты этого топика');
  });

  it('R-1145 сетка 07–23 и 00 по шесть, другой час и возврат, без «Выключить»', () => {
    const rows = reportHourRows();
    expect(rows).toHaveLength(3);
    expect(rows.every((row) => row.length === 6)).toBe(true);
    expect(rows[0]).toEqual(['07', '08', '09', '10', '11', '12']);
    expect(rows[2]).toContain('00');
    expect(rows.flat()).not.toContain('Выключить');
    expect(REPORT_HOUR_OTHER).toBe('другой час');
    expect(SETTINGS_BACK_TO_CARD).toBe('← к настройкам');
    expect(reportTimeStep('18:00', 'UTC+7', '108')).toBe('Время отчёта · Группа\n18:00 по UTC+7, топик 108');
    expect(reportTimeStep(null, 'UTC+7', 'не задан')).toContain('не задано');
  });

  it('R-1146 час сетки и ответ «другой час» становятся ЧЧ:00', () => {
    expect(reportHourTime('07')).toBe('07:00');
    expect(reportHourTime('00')).toBe('00:00');
    expect(hourReplyToDailyTime('7')).toBe('07:00');
    expect(hourReplyToDailyTime('23')).toBe('23:00');
    expect(hourReplyToDailyTime('24')).toBeNull();
    expect(hourReplyToDailyTime('утром')).toBeNull();
  });

  it('R-1147 к настройкам считает только свой шаг', () => {
    expect(settingsReplyCounts(15, 15)).toBe(true);
    expect(settingsReplyCounts(15, 16)).toBe(false);
    expect(settingsReplyCounts(undefined, 15)).toBe(false);
  });

  it('R-1258 эмодзи спрашивает ответом на сообщение и показывает пример', () => {
    expect(settingsEmojiPrompt()).toBe('Эмодзи проекта\nНапример: ⚙️\n— ответом на это сообщение.');
  });

  it('R-1148 имя просит ответ на сообщение бота', () => {
    expect(settingsNamePrompt('conveyor')).toBe('Новое имя для conveyor\n— ответом на это сообщение.');
    expect(settingsReplyCounts(4, 9)).toBe(false);
  });

  it('R-1149 описание и таймзона просят ответ; чужой текст часом не становится', () => {
    expect(settingsReplyPrompt('Новое описание')).toBe('Новое описание\n— ответом на это сообщение.');
    expect(settingsReplyPrompt('Сколько сейчас часов у проекта, от 0 до 23?')).toContain('ответом на это сообщение');
    expect(settingsReplyPrompt('Сколько сейчас часов у группы, от 0 до 23?')).toContain('0 до 23');
    expect(hourReplyToDailyTime('завтра')).toBeNull();
    expect(NO_DESCRIPTION_LABEL).toBe('Без описания');
  });

  it('R-1150 репозиторий спрашивает логин только если его нет', () => {
    expect(githubLoginNeeded(null)).toBe(true);
    expect(githubLoginNeeded('drost-dev')).toBe(false);
  });

  it('R-1151 отчёты предлагают создать или назвать номер', () => {
    expect(CREATE_REPORTS_LABEL).toBe('Создать „Отчёты“');
    expect(HAS_TOPIC_LABEL).toBe('Есть');
    expect(reportsChoiceText('conveyor', 108)).toContain('108');
    expect(reportsChoiceText('conveyor', null)).toBe('conveyor');
  });

  it('R-1152 роль, топик и удаление остаются прежними актами; новый проект — те же три вопроса', () => {
    expect(roleData('member')).toBe('csrole:member');
    expect(roleData('lead')).toBe('csrole:lead');
    expect(CREATE_TOPIC_LABEL).toBe('Создать');
    expect(removeConfirmText('Яков')).toContain('Удалить из проекта: Яков');
    expect(NEW_PROJECT_NAME_QUESTION).toContain('Как назвать проект?');
    expect(NEW_PROJECT_HOUR_QUESTION).toContain('от 0 до 23');
  });
});
