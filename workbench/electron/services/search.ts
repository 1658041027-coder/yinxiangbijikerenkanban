import { Client } from '@elastic/elasticsearch';
import { spawn, ChildProcess } from 'child_process';
import fs from 'fs';
import path from 'path';
import { getBundledEsDir, getEsDataDir } from './paths.js';
import { upsertFtsDocument, removeFtsDocument } from './ftsIndex.js';

const INDEX = 'workbench_search';

let client: Client | null = null;
let esProcess: ChildProcess | null = null;
let esReady = false;
let indexingQueue: Array<() => Promise<void>> = [];
let indexingTimer: ReturnType<typeof setTimeout> | null = null;
let indexingRunning = false;

export function getSearchClient(): Client | null {
  return client;
}

export function isEsReady(): boolean {
  return esReady;
}

let bundledEsStarted = false;

export async function initSearch(): Promise<{ ok: boolean; message: string }> {
  try {
    bundledEsStarted = await tryStartBundledEs();
    client = new Client({ node: 'http://127.0.0.1:9200', requestTimeout: 3000 });
    // 未配置便携 ES 时快速失败，避免每次启动空等数秒
    await waitForEs(bundledEsStarted ? 45 : 2);
    await ensureIndex();
    esReady = true;
    return { ok: true, message: 'Elasticsearch 已连接' };
  } catch (e) {
    esReady = false;
    const msg = e instanceof Error ? e.message : String(e);
    return {
      ok: false,
      message: `Elasticsearch 未就绪：${msg}。搜索已使用 U 盘内置 SQLite 全文索引（含 PDF 正文），无需 ES 也可检索。`,
    };
  }
}

async function tryStartBundledEs(): Promise<boolean> {
  const esDir = getBundledEsDir();
  const bin = path.join(esDir, 'bin', 'elasticsearch.bat');
  if (!fs.existsSync(bin)) return false;

  if (esProcess) return true;

  const dataPath = getEsDataDir();
  esProcess = spawn(
    bin,
    ['-E', `path.data=${dataPath}`, '-E', 'discovery.type=single-node', '-E', 'xpack.security.enabled=false'],
    {
      cwd: esDir,
      env: {
        ...process.env,
        ES_PATH_CONF: path.join(esDir, 'config'),
        ES_JAVA_OPTS: '-Xms512m -Xmx512m',
      },
      stdio: 'ignore',
      detached: false,
      shell: true,
    },
  );

  esProcess.on('exit', () => {
    esProcess = null;
    esReady = false;
  });
  return true;
}

async function waitForEs(maxSec: number) {
  const c = new Client({ node: 'http://127.0.0.1:9200', requestTimeout: 2000 });
  for (let i = 0; i < maxSec; i++) {
    try {
      await c.ping();
      return;
    } catch {
      await sleep(1000);
    }
  }
  throw new Error('连接超时');
}

async function ensureIndex() {
  if (!client) return;
  const exists = await client.indices.exists({ index: INDEX });
  if (!exists) {
    await client.indices.create({
      index: INDEX,
      body: {
        settings: {
          analysis: {
            analyzer: {
              default: { type: 'standard' },
            },
          },
        },
        mappings: {
          properties: {
            doc_id: { type: 'keyword' },
            doc_type: { type: 'keyword' },
            title: { type: 'text' },
            content: { type: 'text' },
            project_id: { type: 'keyword' },
            folder_id: { type: 'keyword' },
            updated_at: { type: 'date' },
          },
        },
      },
    });
  }
}

export async function indexDocument(doc: {
  doc_id: string;
  doc_type: string;
  title: string;
  content: string;
  project_id?: string;
  folder_id?: string;
  module_id?: string;
}) {
  upsertFtsDocument({
    id: `${doc.doc_type}:${doc.doc_id}`,
    doc_id: doc.doc_id,
    doc_type: doc.doc_type,
    title: doc.title,
    content: doc.content,
    project_id: doc.project_id,
    folder_id: doc.folder_id,
    module_id: doc.module_id,
  });

  if (!client || !esReady) return;
  enqueueIndexTask(async () => {
    if (!client || !esReady) return;
    await client.index({
      index: INDEX,
      id: `${doc.doc_type}:${doc.doc_id}`,
      document: { ...doc, updated_at: new Date().toISOString() },
      refresh: false,
    });
  });
}

export async function removeDocument(docType: string, docId: string) {
  removeFtsDocument(docType, docId);

  if (!client || !esReady) return;
  enqueueIndexTask(async () => {
    if (!client || !esReady) return;
    try {
      await client.delete({ index: INDEX, id: `${docType}:${docId}` });
    } catch {
      /* ignore missing */
    }
  });
}

export async function searchAll(q: string, limit = 50) {
  if (!client || !esReady) {
    return { hits: [], total: 0, esReady: false };
  }
  const trimmed = q.trim();
  if (!trimmed) return { hits: [], total: 0, esReady: true };

  const result = await client.search({
    index: INDEX,
    size: limit,
    query: {
      multi_match: {
        query: trimmed,
        fields: ['title^3', 'content'],
        fuzziness: 'AUTO',
      },
    },
    highlight: {
      fields: { title: {}, content: { fragment_size: 120, number_of_fragments: 2 } },
    },
  });

  const hits = result.hits.hits.map((h) => ({
    id: h._id,
    score: h._score,
    ...(h._source as Record<string, unknown>),
    highlight: h.highlight,
  }));

  const total = typeof result.hits.total === 'number'
    ? result.hits.total
    : result.hits.total?.value ?? 0;

  return { hits, total, esReady: true };
}

export function shutdownSearch() {
  indexingQueue = [];
  if (indexingTimer) {
    clearTimeout(indexingTimer);
    indexingTimer = null;
  }
  if (esProcess) {
    esProcess.kill();
    esProcess = null;
  }
  client = null;
  esReady = false;
}

function sleep(ms: number) {
  return new Promise((r) => setTimeout(r, ms));
}

function enqueueIndexTask(task: () => Promise<void>) {
  indexingQueue.push(task);
  scheduleIndexing();
}

function scheduleIndexing() {
  if (indexingTimer || indexingRunning) return;
  indexingTimer = setTimeout(() => {
    indexingTimer = null;
    void runIndexingQueue();
  }, 200);
}

async function runIndexingQueue() {
  if (indexingRunning) return;
  indexingRunning = true;
  try {
    while (indexingQueue.length && client && esReady) {
      const task = indexingQueue.shift();
      if (!task) continue;
      try {
        await task();
      } catch (err) {
        console.warn('[ES] background index failed', err);
      }
      await sleep(10);
    }
  } finally {
    indexingRunning = false;
    if (indexingQueue.length && client && esReady) scheduleIndexing();
  }
}
