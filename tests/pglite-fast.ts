/**
 * Пустой кластер PGlite, снятый после initdb.
 * Обычный `new PGlite()` каждый раз заново инициализирует Postgres (~2 с).
 * Снимок читается за доли секунды, миграции теста поверх него те же.
 * Файл сборки: globalSetup. Тесты получают этот класс через alias пакета.
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PGlite as RealPGlite, type PGliteOptions } from '../node_modules/@electric-sql/pglite/dist/index.js';

const pkg = JSON.parse(readFileSync(new URL('../node_modules/@electric-sql/pglite/package.json', import.meta.url), 'utf8')) as { version: string };

const cacheFile = join(tmpdir(), 'tg-progress-bot', `pglite-${pkg.version}-empty.tar`);

let cluster: Uint8Array | undefined;

function emptyCluster(): Blob {
  cluster ??= new Uint8Array(readFileSync(cacheFile));
  return new Blob([cluster]);
}

export class PGlite extends RealPGlite {
  constructor(dataDirOrOptions?: string | PGliteOptions, options?: PGliteOptions) {
    if (typeof dataDirOrOptions === 'string') {
      super(dataDirOrOptions, options);
      return;
    }
    if (dataDirOrOptions?.loadDataDir !== undefined || dataDirOrOptions?.dataDir !== undefined) {
      super(dataDirOrOptions);
      return;
    }
    const loadDataDir = emptyCluster();
    super(dataDirOrOptions === undefined ? { loadDataDir } : { ...dataDirOrOptions, loadDataDir });
  }
}

export default async function prepareEmptyCluster(): Promise<void> {
  if (existsSync(cacheFile)) return;
  mkdirSync(join(tmpdir(), 'tg-progress-bot'), { recursive: true });
  const db = new RealPGlite();
  await db.waitReady;
  const blob = await db.dumpDataDir('none');
  const tmp = `${cacheFile}.tmp`;
  writeFileSync(tmp, Buffer.from(await blob.arrayBuffer()));
  renameSync(tmp, cacheFile);
  await db.close();
}
