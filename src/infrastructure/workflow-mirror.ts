import type { Transaction } from 'kysely';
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
