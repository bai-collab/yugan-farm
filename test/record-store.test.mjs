import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRecordStore } from '../src/record-store.mjs';

const RECORD_STORE_SOURCE = new URL('../src/record-store.mjs', import.meta.url);

function sampleRecord(studentCode) {
  return {
    studentCode,
    inputSentence: '澆水。',
    parseResult: {
      understood: false,
      actions: [],
      language_features: {
        sentence_patterns: [],
        connectives: [],
        measure_words: [],
        rhetoric: [],
        completeness: 'incomplete',
      },
      clarify_question: '你想澆哪幾格田呀？',
    },
    languageFeatures: { completeness: 'incomplete' },
    needsClarification: true,
    timestamp: new Date().toISOString(),
  };
}

test('save、status、sync 都是非同步函式，回傳 { ok, error } 外形', async () => {
  const store = createRecordStore();
  const saving = store.save(sampleRecord('S07'));
  const checking = store.status();
  const syncing = store.sync();
  assert.ok(saving instanceof Promise);
  assert.ok(checking instanceof Promise);
  assert.ok(syncing instanceof Promise);
  assert.deepEqual(await saving, { ok: true, error: null });
  assert.deepEqual(await checking, { ok: false, error: 'STORAGE_DISABLED', enabled: false });
  assert.deepEqual(await syncing, { ok: false, error: 'STORAGE_DISABLED' });
});

test('save 缺 studentCode 或缺整筆紀錄時仍回 { ok: true, error: null }', async () => {
  const store = createRecordStore();
  assert.deepEqual(await store.save({ inputSentence: '澆水' }), { ok: true, error: null });
  assert.deepEqual(await store.save(undefined), { ok: true, error: null });
});

test('save 不保留紀錄：連續 save 後仍未啟用，物件與模組都沒有已存資料', async () => {
  const store = createRecordStore();
  const marker = 'MARK-紀錄-7531';
  for (let i = 0; i < 3; i += 1) {
    assert.deepEqual(await store.save(sampleRecord(marker)), { ok: true, error: null });
  }
  assert.deepEqual(await store.status(), { ok: false, error: 'STORAGE_DISABLED', enabled: false });
  assert.deepEqual(Object.getOwnPropertyNames(store).sort(), ['save', 'status', 'sync']);
  assert.ok(Object.values(store).every((value) => typeof value === 'function'));
  assert.ok(!JSON.stringify(store).includes(marker));

  const mod = await import('../src/record-store.mjs');
  assert.deepEqual(Object.keys(mod).sort(), ['createRecordStore']);
});

test('record-store.mjs 原始碼：不引入 Node 模組、不使用 fetch', () => {
  const src = fs.readFileSync(RECORD_STORE_SOURCE, 'utf8');
  assert.match(src, /createRecordStore/); // 確認真的讀到檔案內容，避免空字串讓檢查形同虛設
  assert.doesNotMatch(src, /^\s*import\b/m);
  assert.doesNotMatch(src, /\bimport\s*\(/);
  assert.doesNotMatch(src, /\brequire\s*\(/);
  assert.doesNotMatch(src, /node:/);
  assert.doesNotMatch(src, /['"](fs|path|http|https|net|os|child_process|crypto|url|stream|zlib|dns|tls)['"]/);
  assert.doesNotMatch(src, /\bfetch\s*\(/);
});
