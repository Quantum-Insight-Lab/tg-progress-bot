import { renderCanvasMessage, type CanvasParagraph, type CanvasPiece, type CanvasRichMessage } from './canvas-message.ts';

/** Проект на карточке настроек. Поля открытого проекта уже подготовлены к печати. */
export interface SettingsCardProject {
  id: string;
  name: string;
  open: boolean;
  hasRepo: boolean;
  people: number;
  description: string;
  emoji: string | null;
  offset: string;
  repo: string | null;
}

/** Одно членство: человек в одном проекте. */
export interface SettingsCardMember {
  projectId: string;
  telegramUserId: string;
  name: string;
  role: string;
  topicName: string | null;
  topicNumber: number | null;
  githubLogin?: string | null;
  originLogin?: string | null;
}

/** Факты карточки. Имена топиков пустые, если бот их не знает. */
export interface SettingsCardView {
  reportsName: string | null;
  reportsNumber: number | null;
  dailyTime: string | null;
  groupOffset: string;
  projects: readonly SettingsCardProject[];
  members: readonly SettingsCardMember[];
}

export const SETTINGS_CARD_BACK = 'sc:close';
export const SETTINGS_CARD_REFRESH = 'sc:refresh';
export const SETTINGS_CARD_ADD = 'canvas:settings:project';

function text(value: string): CanvasPiece {
  return { kind: 'text', text: value };
}

function button(label: string, callbackData: string): CanvasPiece {
  return { kind: 'action', label, callbackData };
}

function named(name: string | null, number: number | null, empty: string): string {
  const title = name?.trim() ?? '';
  if (title.length > 0) return `«${title}»`;
  if (number !== null) return String(number);
  return empty;
}

function blank(value: string | null): string {
  const text = value?.trim() ?? '';
  return text.length === 0 ? '—' : text;
}

/** Повторное «Настройки» правит уже отправленную карточку. */
export function settingsCardAction(messageId: number | undefined): 'edit' | 'send' {
  return messageId === undefined ? 'send' : 'edit';
}

/** Под карточкой три кнопки. «←» стирает её. «Добавить задачу» сюда не входит. */
export function settingsCardFooter(): readonly { label: string; callbackData: string }[] {
  return [
    { label: '←', callbackData: SETTINGS_CARD_BACK },
    { label: '🔄', callbackData: SETTINGS_CARD_REFRESH },
    { label: '+проект', callbackData: SETTINGS_CARD_ADD },
  ];
}

function groupLines(view: SettingsCardView): CanvasParagraph[] {
  const reportsKnown = (view.reportsName?.trim().length ?? 0) > 0 || view.reportsNumber !== null;
  const reports = reportsKnown
    ? `Отчёты в топик ${named(view.reportsName, view.reportsNumber, '')}`
    : 'Отчёты не заданы';
  const clock = view.dailyTime?.trim() ?? '';
  const timeKnown = clock.length > 0;
  const time = timeKnown ? clock : 'не задано';
  return [
    {
      pieces: [text(reports), text(' '), button(reportsKnown ? 'сменить' : 'задать', 'sc:reports')],
    },
    {
      pieces: [text(`Время отчёта: ${time}`), text(' '), button(timeKnown ? 'сменить' : 'задать', 'sc:time')],
    },
    {
      pieces: [text(`Таймзона группы: ${view.groupOffset}`), text(' '), button('сменить', 'sc:gzone')],
    },
  ];
}

function projectLine(project: SettingsCardProject, members: readonly SettingsCardMember[]): CanvasParagraph[] {
  const mark = project.open ? '▾ ' : '▸ ';
  const tail = project.open ? '' : ` ${project.hasRepo ? 'репо ✓' : 'без репо'} · ${String(project.people)} чел.`;
  const head: CanvasParagraph = { pieces: [text(mark), button(project.name, `sc:o:${project.id}`), text(tail)] };
  if (!project.open) return [head];
  return [
    head,
    { pieces: [text(`Имя: ${project.name}`), text(' '), button('изменить', `sc:n:${project.id}`)] },
    { pieces: [text(`Описание: ${blank(project.description)}`), text(' '), button('изменить', `sc:d:${project.id}`)] },
    { pieces: [text(`Эмодзи: ${blank(project.emoji)}`), text(' '), button('изменить', `sc:e:${project.id}`)] },
    { pieces: [text(`Таймзона: ${project.offset}`), text(' '), button('сменить', `sc:z:${project.id}`)] },
    { pieces: [text(`Репо: ${blank(project.repo)}`), text(' '), button('сменить', `sc:r:${project.id}`)] },
    ...memberLines(project, members),
  ];
}

function memberLines(project: SettingsCardProject, members: readonly SettingsCardMember[]): CanvasParagraph[] {
  const rows = members
    .filter((member) => member.projectId === project.id)
    .slice()
    .sort((left, right) => left.name.localeCompare(right.name, 'ru') || left.telegramUserId.localeCompare(right.telegramUserId));
  const lines: CanvasParagraph[] = [];
  for (const member of rows) {
    lines.push({ pieces: [text(`${member.name} ${member.role} ${memberTopic(member)}`)] });
    const github = blank(member.githubLogin ?? null);
    const origin = blank(member.originLogin ?? null);
    lines.push({
      pieces: [
        text(`GitHub: ${github}`),
        text(' '),
        button(github === '—' ? 'задать' : 'сменить', `sc:github:${member.projectId}:${member.telegramUserId}`),
      ],
    });
    lines.push({
      pieces: [
        text(`Origin: ${origin}`),
        text(' '),
        button(origin === '—' ? 'задать' : 'сменить', `sc:origin:${member.projectId}:${member.telegramUserId}`),
      ],
    });
    lines.push({
      pieces: [
        button('роль', `sc:role:${member.projectId}:${member.telegramUserId}`),
        text(' · '),
        button('топик', `sc:topic:${member.projectId}:${member.telegramUserId}`),
        text(' · '),
        button('убрать', `sc:drop:${member.projectId}:${member.telegramUserId}`),
      ],
    });
  }
  lines.push({ pieces: [button('+ добавить участника', `sc:add:${project.id}`)] });
  return lines;
}

function memberTopic(member: SettingsCardMember): string {
  return named(member.topicName, member.topicNumber, 'топика нет');
}

/** Карточка настроек группы. Меню хода и «Обзор» в неё не входят. */
export function renderSettingsCard(view: SettingsCardView): CanvasRichMessage {
  const paragraphs: CanvasParagraph[] = [
    { pieces: [{ kind: 'bold', text: 'Настройки' }, text(' · '), { kind: 'bold', text: 'Группа' }] },
    ...groupLines(view),
    ...view.projects.flatMap((project) => projectLine(project, view.members)),
  ];
  return renderCanvasMessage(paragraphs);
}
