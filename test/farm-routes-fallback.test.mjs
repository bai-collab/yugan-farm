import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createFarmServer } from '../server.mjs';
import { createFarmRoutes } from '../src/farm-routes.mjs';
import { parseFallbackSentence } from '../src/fallback-parser.mjs';

const SENTENCES = ['把左邊三格田澆濕，再睡覺。', '澆水。', '我喜歡吃冰'];
const RECORD_KEYS = ['inputSentence', 'languageFeatures', 'needsClarification', 'parseResult', 'studentCode', 'timestamp'];

async function startFarm() {
  const farm = createFarmServer({ mode: 'mock' });
  const port = await farm.start(0);
  return { farm, base: `http://127.0.0.1:${port}` };
}

function postCommand(base, body) {
  return fetch(`${base}/api/farm/command`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

// 直接用 createFarmRoutes 包一個本機 http.Server，注入假的 recordStore。
async function startRoutesWith(recordStore) {
  const farmRoutes = createFarmRoutes({ mode: 'mock', recordStore });
  const server = http.createServer(async (req, res) => {
    try {
      if (await farmRoutes(req, res)) return;
      res.writeHead(404);
      res.end();
    } catch {
      if (!res.headersSent) res.writeHead(500);
      res.end();
    }
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  return {
    base: `http://127.0.0.1:${port}`,
    close: () => new Promise((resolve) => {
      server.close(() => resolve());
      server.closeAllConnections?.();
    }),
  };
}

test('模擬路由使用規則式備援解析器：回應欄位與直接呼叫 parseFallbackSentence 相同', async () => {
  const { farm, base } = await startFarm();
  try {
    for (const sentence of SENTENCES) {
      const expected = parseFallbackSentence(sentence);
      const res = await postCommand(base, { inputSentence: sentence });
      assert.equal(res.status, 200, sentence);
      const body = await res.json();
      assert.equal(body.source, 'mock', sentence);
      assert.equal(body.understood, expected.understood, sentence);
      assert.deepEqual(body.actions, expected.actions, sentence);
      assert.deepEqual(body.language_features, expected.language_features, sentence);
      assert.equal(body.clarify_question, expected.clarify_question, sentence);
    }
  } finally {
    await farm.close();
  }
});

test('追問：「澆水。」問哪幾格田；「把左邊三格田澆濕，再睡覺。」的 clarify_question 為 null', async () => {
  const { farm, base } = await startFarm();
  try {
    const water = await (await postCommand(base, { inputSentence: '澆水。' })).json();
    assert.equal(water.understood, false);
    assert.equal(water.clarify_question, '你想澆哪幾格田呀？');

    const full = await (await postCommand(base, { inputSentence: '把左邊三格田澆濕，再睡覺。' })).json();
    assert.equal(full.understood, true);
    assert.equal(full.clarify_question, null);
  } finally {
    await farm.close();
  }
});

test('每句只 save 一次；record 正好六個欄位，parseResult 等於解析結果', async () => {
  const saved = [];
  const recordStore = {
    save: (record) => {
      saved.push(record);
      return { ok: true, error: null };
    },
  };
  const { base, close } = await startRoutesWith(recordStore);
  try {
    for (const sentence of SENTENCES) {
      const before = saved.length;
      const res = await postCommand(base, { inputSentence: sentence, studentCode: 'S07' });
      assert.equal(res.status, 200, sentence);
      assert.equal(saved.length, before + 1, sentence);

      const record = saved[before];
      const expected = parseFallbackSentence(sentence);
      assert.deepEqual(Object.keys(record).sort(), RECORD_KEYS, sentence);
      assert.equal(record.studentCode, 'S07', sentence);
      assert.equal(record.inputSentence, sentence, sentence);
      assert.deepEqual(record.parseResult, expected, sentence);
      assert.deepEqual(record.languageFeatures, expected.language_features, sentence);
      assert.equal(record.needsClarification, !expected.understood, sentence);
      assert.equal(new Date(record.timestamp).toISOString(), record.timestamp, sentence);
    }
    assert.equal(saved.length, SENTENCES.length);
  } finally {
    await close();
  }
});

test('save 丟例外（同步丟出或非同步拒絕）時回應仍是 200', async () => {
  const failingStores = [
    { save: () => { throw new Error('disk full'); } },
    { save: () => Promise.reject(new Error('disk full')) },
  ];
  for (const recordStore of failingStores) {
    const { base, close } = await startRoutesWith(recordStore);
    try {
      const res = await postCommand(base, { inputSentence: '澆水。' });
      assert.equal(res.status, 200);
      const body = await res.json();
      assert.equal(body.source, 'mock');
      assert.equal(body.understood, false);
      assert.equal(body.clarify_question, '你想澆哪幾格田呀？');
    } finally {
      await close();
    }
  }
});
