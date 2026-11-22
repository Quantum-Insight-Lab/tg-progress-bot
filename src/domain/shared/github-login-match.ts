/** Пустая строка — не логин: сопоставления нет. */
export function normalizeGithubLogin(login: string | null): string | null {
  if (login === null) return null;
  const trimmed = login.trim();
  if (trimmed.length === 0) return null;
  return trimmed;
}

/** GitHub не различает регистр: это один логин. */
export function sameGithubLogin(left: string, right: string): boolean {
  return left.toLowerCase() === right.toLowerCase();
}

/**
 * Факт сопоставляется только с текущим логином.
 * Пустое поле и прежний ник после смены не совпадают.
 */
export function matchesCurrentGithubLogin(githubLogin: string | null, factLogin: string): boolean {
  const current = normalizeGithubLogin(githubLogin);
  const fact = normalizeGithubLogin(factLogin);
  if (current === null || fact === null) return false;
  return sameGithubLogin(current, fact);
}

/**
 * Участник проекта, у которого логин совпал, и он такой один.
 * Двое с тем же логином — ни один: факт к человеку не клеится.
 */
export function soleProjectMember<
  T extends { projectId: string; userId?: string; githubLogin: string | null; originLogin?: string | null },
>(members: readonly T[], projectId: string, factLogin: string): T | null {
  const id = projectId.trim();
  const seenUsers = new Set<string>();
  let found: T | null = null;
  for (const member of members) {
    if (member.projectId.trim() !== id) continue;
    if (!matchesMemberLogin(member, factLogin)) continue;
    const userId = member.userId?.trim() ?? '';
    if (userId.length > 0) {
      if (seenUsers.has(userId)) continue;
      seenUsers.add(userId);
    }
    if (found !== null) return null;
    found = member;
  }
  return found;
}

/** Почта автора — факт Origin. Логин без почты — факт GitHub. Чужое поле его не узнаёт. */
export function matchesMemberLogin(
  member: { githubLogin: string | null; originLogin?: string | null },
  factLogin: string,
): boolean {
  const fact = normalizeGithubLogin(factLogin);
  if (fact === null) return false;
  if (fact.includes('@')) return matchesCurrentGithubLogin(member.originLogin ?? null, fact);
  return matchesCurrentGithubLogin(member.githubLogin, fact);
}
