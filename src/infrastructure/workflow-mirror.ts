import { sql, type Transaction } from 'kysely';
import { saveWorkflowMirror, type WorkflowMirrorStore } from '../domain/github/workflow-mirror.ts';
import { githubRepositoryId } from '../domain/github/repository.ts';
import type { PayloadByType } from '../events/index.ts';
import type { Database } from './database.ts';

function storeOf(trx: Transaction<Database>): WorkflowMirrorStore {
  return {
    async setDefaultBranchCi(repositoryId, status) {
      await trx
        .updateTable('repositories')
        .set({ default_branch_ci: status })
        .where('id', '=', repositoryId)
        .execute();
    },
    async setDefaultBranch(repositoryId, branch) {
      await trx
        .updateTable('repositories')
        .set({ default_branch: branch })
        .where('id', '=', repositoryId)
        .execute();
    },
    async setPullRequestCi(repositoryId, pullRequestNumber, status) {
      await trx
        .updateTable('pull_requests')
        .set({ ci_status: status })
        .where('repository_id', '=', repositoryId)
        .where('pull_request_number', '=', pullRequestNumber)
        .execute();
    },
  };
}

/** SHA верхушки, если push пришёл в уже известную ветку по умолчанию. Чужую ветку не пишет. */
export async function rememberDefaultBranchTip(
  trx: Transaction<Database>,
  repositoryId: string,
  branch: string,
  sha: string,
): Promise<void> {
  const name = branch.trim();
  const commit = sha.trim().toLowerCase();
  if (name.length === 0 || commit.length === 0) return;
  await sql`
    UPDATE repositories
    SET default_branch_sha = ${commit}
    WHERE id = ${githubRepositoryId(repositoryId)}
      AND default_branch = ${name}
  `.execute(trx);
}

/** Имя основной ветки, если этот SHA — её верхушка. Иначе пусто. */
export async function defaultBranchOfTip(
  trx: Transaction<Database>,
  repositoryId: string,
  sha: string,
): Promise<string | null> {
  const commit = sha.trim().toLowerCase();
  if (commit.length === 0) return null;
  const found = await sql<{ default_branch: string | null }>`
    SELECT default_branch
    FROM repositories
    WHERE id = ${githubRepositoryId(repositoryId)}
      AND default_branch_sha = ${commit}
      AND default_branch IS NOT NULL
  `.execute(trx);
  const branch = found.rows[0]?.default_branch?.trim() ?? '';
  return branch.length === 0 ? null : branch;
}

/** Имя ветки по умолчанию из тела доставки. Строку репозитория не создаёт. */
export async function rememberRepositoryDefaultBranch(
  trx: Transaction<Database>,
  repositoryId: string,
  branch: string,
): Promise<void> {
  const name = branch.trim();
  if (name.length === 0) return;
  await storeOf(trx).setDefaultBranch(githubRepositoryId(repositoryId), name);
}

/** Имя из pull request, только пока своего нет. Уже записанное поле репозитория не затирает. */
export async function rememberRepositoryDefaultBranchIfEmpty(
  trx: Transaction<Database>,
  repositoryId: string,
  branch: string,
): Promise<void> {
  const name = branch.trim();
  if (name.length === 0) return;
  await trx
    .updateTable('repositories')
    .set({ default_branch: name })
    .where('id', '=', githubRepositoryId(repositoryId))
    .where('default_branch', 'is', null)
    .execute();
}

/** Кладёт факт `github.workflow_completed` в зеркало репозитория. Новых строк не создаёт. */
export async function mirrorGithubWorkflow(
  trx: Transaction<Database>,
  payload: PayloadByType['github.workflow_completed'],
): Promise<void> {
  await saveWorkflowMirror(storeOf(trx), {
    repositoryId: payload.repository_id,
    isDefaultBranch: payload.is_default_branch,
    branch: payload.branch,
    conclusion: payload.conclusion,
    pullRequestNumbers: payload.pull_request_numbers,
  });
}
