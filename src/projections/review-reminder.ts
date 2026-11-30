/** Напоминание руководителю в личку: чью задачу подтвердить. */
export function reviewReminderText(taskNumber: number, title: string, assigneeName: string): string {
  const taskTitle = title.trim();
  const name = assigneeName.trim();
  const head = taskTitle.length === 0 ? String(taskNumber) : `${String(taskNumber)} «${taskTitle}»`;
  if (name.length === 0) return `Нужно подтвердить задачу ${head}.`;
  return `Нужно подтвердить задачу ${head} — ${name}.`;
}
