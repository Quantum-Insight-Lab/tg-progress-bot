const GITHUB_REPOSITORY_ID = /^[1-9][0-9]*$/;
const ORIGIN_REPOSITORY_ID = /^r(?:epo)?_[A-Za-z0-9]+$/;

/** Ключ зеркала: числовой id GitHub или идентификатор репозитория Origin. */
export function acceptedMirrorRepositoryId(id: string): boolean {
  return GITHUB_REPOSITORY_ID.test(id) || ORIGIN_REPOSITORY_ID.test(id);
}

/** Сверка GitHub читает только числовой id. Идентификатор Origin сюда не входит. */
export function isGithubRepositoryId(id: string): boolean {
  return GITHUB_REPOSITORY_ID.test(id.trim());
}
