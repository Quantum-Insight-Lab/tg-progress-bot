import { randomUUID } from 'node:crypto';
import { sql, type Kysely } from 'kysely';
import type { Database } from './database.ts';

/** Ожидание формулировки в одном топике. `blocker` ждёт задачу и затем причину. */
export interface TaskAddPrompt {
  projectId: string;
  promptMessageId: number;
  canvasMessageId: number | null;
  title: string | null;
  pickerMessageId: number | null;
  purpose: 'task' | 'blocker';
  taskId: string | null;
}

/**
 * Канвас кнопки: проект и telegram исполнителя.
 * Чужой чат и чужое сообщение сюда не попадают.
 */
export async function canvasAddTarget(
  db: Kysely<Database>,
  telegramChatId: string,
  topicId: number,
  messageId: number,
): Promise<{ projectId: string; assigneeTelegramUserId: string } | null> {
  const found = await sql<{ project_id: string; telegram_user_id: string }>`
    SELECT canvases.project_id::text AS project_id,
           users.telegram_user_id::text AS telegram_user_id
    FROM canvases
    JOIN users ON users.id = canvases.assignee_id
    JOIN projects ON projects.id = canvases.project_id
    JOIN chats ON chats.id = projects.chat_id
    WHERE chats.telegram_chat_id = ${telegramChatId}::bigint
      AND canvases.topic_id = ${topicId}
      AND canvases.message_id = ${messageId}
  `.execute(db);
  const row = found.rows[0];
  if (row === undefined) return null;
  return { projectId: row.project_id, assigneeTelegramUserId: row.telegram_user_id };
}

/** Руководитель этого проекта в той же группе. */
export async function isProjectLead(db: Kysely<Database>, projectId: string, telegramUserId: string): Promise<boolean> {
  const found = await sql<{ id: string }>`
    SELECT project_members.id::text AS id
    FROM project_members
    JOIN users ON users.id = project_members.user_id
    WHERE project_members.project_id = ${projectId}::uuid
      AND users.telegram_user_id = ${telegramUserId}::bigint
      AND project_members.role = 'lead'
    LIMIT 1
  `.execute(db);
  return found.rows.length > 0;
}

/** Запомнить запрос. Прежний запрос этого человека в топике заменяется. */
export async function rememberTaskAddPrompt(
  db: Kysely<Database>,
  input: {
    telegramChatId: string;
    topicId: number;
    telegramUserId: string;
    projectId: string;
    promptMessageId: number;
    canvasMessageId: number;
  },
): Promise<number | null> {
  const previous = await findTaskAddPrompt(db, input.telegramChatId, input.topicId, input.telegramUserId);
  await sql`
    INSERT INTO task_add_prompts (
      id, telegram_chat_id, topic_id, telegram_user_id, project_id, prompt_message_id, canvas_message_id
    )
    VALUES (
      ${randomUUID()}::uuid,
      ${input.telegramChatId},
      ${input.topicId},
      ${input.telegramUserId},
      ${input.projectId}::uuid,
      ${input.promptMessageId},
      ${input.canvasMessageId}
    )
    ON CONFLICT (telegram_chat_id, topic_id, telegram_user_id)
    DO UPDATE SET
      project_id = EXCLUDED.project_id,
      prompt_message_id = EXCLUDED.prompt_message_id,
      canvas_message_id = EXCLUDED.canvas_message_id,
      purpose = 'task',
      task_id = NULL
  `.execute(db);
  return previous?.promptMessageId ?? null;
}

/** Запомнить ход «Добавить блокер». Прежний запрос этого человека в топике заменяется. */
export async function rememberBlockerPrompt(
  db: Kysely<Database>,
  input: {
    telegramChatId: string;
    topicId: number;
    telegramUserId: string;
    projectId: string;
    messageId: number;
    canvasMessageId: number;
    /** `project` — список проектов, `tasks` — список задач. */
    step: 'project' | 'tasks';
  },
): Promise<void> {
  await sql`
    INSERT INTO task_add_prompts (
      id, telegram_chat_id, topic_id, telegram_user_id, project_id,
      prompt_message_id, canvas_message_id, purpose, task_id, title, picker_message_id
    )
    VALUES (
      ${randomUUID()}::uuid,
      ${input.telegramChatId},
      ${input.topicId},
      ${input.telegramUserId},
      ${input.projectId}::uuid,
      ${input.messageId},
      ${input.canvasMessageId},
      'blocker',
      NULL,
      ${input.step},
      ${input.messageId}
    )
    ON CONFLICT (telegram_chat_id, topic_id, telegram_user_id)
    DO UPDATE SET
      project_id = EXCLUDED.project_id,
      prompt_message_id = EXCLUDED.prompt_message_id,
      canvas_message_id = EXCLUDED.canvas_message_id,
      purpose = 'blocker',
      task_id = NULL,
      title = EXCLUDED.title,
      picker_message_id = EXCLUDED.picker_message_id
  `.execute(db);
}

/** Человек выбрал проект: список задач остаётся в том же сообщении. */
export async function rememberBlockerProject(
  db: Kysely<Database>,
  input: { telegramChatId: string; topicId: number; telegramUserId: string; projectId: string },
): Promise<void> {
  await sql`
    UPDATE task_add_prompts
    SET project_id = ${input.projectId}::uuid, task_id = NULL, title = 'tasks'
    WHERE telegram_chat_id = ${input.telegramChatId}
      AND topic_id = ${input.topicId}
      AND telegram_user_id = ${input.telegramUserId}
      AND purpose = 'blocker'
  `.execute(db);
}

/** «Назад» возвращает ход на список проектов или задач. Выбранная задача сбрасывается. */
export async function rememberBlockerStep(
  db: Kysely<Database>,
  input: { telegramChatId: string; topicId: number; telegramUserId: string; step: 'project' | 'tasks' },
): Promise<void> {
  await sql`
    UPDATE task_add_prompts
    SET title = ${input.step}, task_id = NULL
    WHERE telegram_chat_id = ${input.telegramChatId}
      AND topic_id = ${input.topicId}
      AND telegram_user_id = ${input.telegramUserId}
      AND purpose = 'blocker'
  `.execute(db);
}

/** Человек выбрал задачу: следующее сообщение — причина. */
export async function rememberBlockerTask(
  db: Kysely<Database>,
  input: { telegramChatId: string; topicId: number; telegramUserId: string; taskId: string },
): Promise<void> {
  await sql`
    UPDATE task_add_prompts
    SET task_id = ${input.taskId}::uuid
    WHERE telegram_chat_id = ${input.telegramChatId}
      AND topic_id = ${input.topicId}
      AND telegram_user_id = ${input.telegramUserId}
      AND purpose = 'blocker'
  `.execute(db);
}

export async function findTaskAddPrompt(
  db: Kysely<Database>,
  telegramChatId: string,
  topicId: number,
  telegramUserId: string,
): Promise<TaskAddPrompt | null> {
  const found = await sql<{
    project_id: string;
    prompt_message_id: string;
    canvas_message_id: string | null;
    title: string | null;
    picker_message_id: string | null;
    purpose: string;
    task_id: string | null;
  }>`
    SELECT project_id::text AS project_id,
           prompt_message_id::text AS prompt_message_id,
           canvas_message_id::text AS canvas_message_id,
           title,
           picker_message_id::text AS picker_message_id,
           purpose,
           task_id::text AS task_id
    FROM task_add_prompts
    WHERE telegram_chat_id = ${telegramChatId}
      AND topic_id = ${topicId}
      AND telegram_user_id = ${telegramUserId}
  `.execute(db);
  const row = found.rows[0];
  if (row === undefined) return null;
  const canvasMessageId = row.canvas_message_id === null ? null : Number(row.canvas_message_id);
  const pickerMessageId = row.picker_message_id === null ? null : Number(row.picker_message_id);
  return {
    projectId: row.project_id,
    promptMessageId: Number(row.prompt_message_id),
    canvasMessageId,
    title: row.title,
    pickerMessageId,
    purpose: row.purpose === 'blocker' ? 'blocker' : 'task',
    taskId: row.task_id,
  };
}

/** Формулировка уже есть: кнопки проекта ещё в топике. */
export async function rememberTaskAddChoice(
  db: Kysely<Database>,
  input: {
    telegramChatId: string;
    topicId: number;
    telegramUserId: string;
    title: string;
    pickerMessageId: number;
  },
): Promise<void> {
  await sql`
    UPDATE task_add_prompts
    SET title = ${input.title}, picker_message_id = ${input.pickerMessageId}
    WHERE telegram_chat_id = ${input.telegramChatId}
      AND topic_id = ${input.topicId}
      AND telegram_user_id = ${input.telegramUserId}
  `.execute(db);
}

/** Запрос исполнен: строка уходит, чтобы следующее сообщение задачей не стало. */
export async function forgetTaskAddPrompt(
  db: Kysely<Database>,
  telegramChatId: string,
  topicId: number,
  telegramUserId: string,
): Promise<void> {
  await sql`
    DELETE FROM task_add_prompts
    WHERE telegram_chat_id = ${telegramChatId}
      AND topic_id = ${topicId}
      AND telegram_user_id = ${telegramUserId}
  `.execute(db);
}
