import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createFarmServer, resolveMode } from '../server.mjs';

async function startFarm(options = {}) {
  const farm = createFarmServer(options);
  const port = await farm.start(0);
  return { farm, port, base: `http://127.0.0.1:${port}` };
}

function postCommand(base, body, headers = { 'Content-Type': 'application/json' }) {
  return fetch(`${base}/api/farm/command`, {
    method: 'POST',
    headers,
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
}

// 不經過 fetch 的網址正規化，原樣送出路徑。
function rawGet(port, rawPath) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path: rawPath, method: 'GET' }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, body: Buffer.concat(chunks).toString('utf8') }));
    });
    req.on('error', reject);
    req.end();
  });
}

const OK_RESULT = {
  understood: true,
  actions: [{ type: 'water', plots: [1, 2, 3] }],
  language_features: {
    sentence_patterns: ['動作句'],
    connectives: [],
    measure_words: ['格'],
    rhetoric: [],
    completeness: 'complete',
  },
  clarify_question: '',
};

test('伺服器只監聽 127.0.0.1，且可用隨機埠啟動', async () => {
  const { farm, port } = await startFarm();
  try {
    const addr = farm.server.address();
    assert.equal(addr.address, '127.0.0.1');
    assert.equal(addr.port, port);
    assert.ok(port > 0);
  } finally {
    await farm.close();
  }
});

test('GET /api/farm/status 回 ready 與 mock', async () => {
  const { farm, base } = await startFarm();
  try {
    const res = await fetch(`${base}/api/farm/status`);
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { ready: true, source: 'mock' });
  } finally {
    await farm.close();
  }
});

test('POST /api/farm/command 正常句回 200 與五個欄位', async () => {
  const { farm, base } = await startFarm();
  try {
    const res = await postCommand(base, { inputSentence: '左邊三格田澆水。' });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.deepEqual(
      Object.keys(body).sort(),
      ['actions', 'clarify_question', 'language_features', 'source', 'understood'],
    );
    assert.equal(body.source, 'mock');
    assert.equal(typeof body.understood, 'boolean');
    assert.ok(Array.isArray(body.actions));
  } finally {
    await farm.close();
  }
});

test('不合格的請求都回 400 與 error.code', async () => {
  const { farm, base } = await startFarm();
  try {
    const cases = [
      ['缺 inputSentence', () => postCommand(base, { studentCode: 'A01' })],
      ['空字串', () => postCommand(base, { inputSentence: '' })],
      ['只有空白', () => postCommand(base, { inputSentence: '   ' })],
      ['非字串', () => postCommand(base, { inputSentence: 123 })],
      ['41 字', () => postCommand(base, { inputSentence: '田'.repeat(41) })],
      ['非 JSON 本文', () => postCommand(base, 'this is not json')],
      ['JSON 但不是物件', () => postCommand(base, '[1,2]')],
      ['Content-Type 不是 JSON', () => postCommand(base, '{"inputSentence":"澆水"}', { 'Content-Type': 'text/plain' })],
      ['本文超過 8 KB', () => postCommand(base, { inputSentence: '澆水', pad: 'x'.repeat(9000) })],
    ];
    for (const [name, run] of cases) {
      const res = await run();
      assert.equal(res.status, 400, name);
      const body = await res.json();
      assert.equal(typeof body.error.code, 'string', name);
      assert.ok(body.error.message.length > 0, name);
    }
  } finally {
    await farm.close();
  }
});

test('40 字剛好可以，超過 40 字以字元計（含表情符號）', async () => {
  const { farm, base } = await startFarm();
  try {
    assert.equal((await postCommand(base, { inputSentence: '田'.repeat(40) })).status, 200);
    // 40 個表情符號 = 80 個 UTF-16 單位，但是只算 40 個字
    assert.equal((await postCommand(base, { inputSentence: '🌱'.repeat(40) })).status, 200);
    const res = await postCommand(base, { inputSentence: '田'.repeat(41) });
    assert.equal(res.status, 400);
    assert.equal((await res.json()).error.message, '句子太長了，請用 40 個字以內說說看。');
  } finally {
    await farm.close();
  }
});

test('管線：每句只存一次，record 有六個欄位，source 由後端填', async () => {
  const saved = [];
  const parsedWith = [];
  const { farm, base } = await startFarm({
    routeDeps: {
      parser: (s) => {
        parsedWith.push(s);
        return Promise.resolve(OK_RESULT);
      },
      recordStore: { save: (r) => saved.push(r) },
    },
  });
  try {
    const res = await postCommand(base, { inputSentence: '左邊三格田澆水', studentCode: 'S07' });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.source, 'mock');
    assert.equal(body.understood, true);
    assert.deepEqual(parsedWith, ['左邊三格田澆水']);
    assert.equal(saved.length, 1);
    assert.deepEqual(
      Object.keys(saved[0]).sort(),
      ['inputSentence', 'languageFeatures', 'needsClarification', 'parseResult', 'studentCode', 'timestamp'],
    );
    assert.equal(saved[0].studentCode, 'S07');
    assert.equal(saved[0].inputSentence, '左邊三格田澆水');
    assert.equal(saved[0].needsClarification, false);
    assert.deepEqual(saved[0].languageFeatures, OK_RESULT.language_features);
    assert.equal(new Date(saved[0].timestamp).toISOString(), saved[0].timestamp);

    // 沒給 studentCode 時是空字串；沒聽懂時 needsClarification 為真
    const res2 = await postCommand(base, { inputSentence: '今天天氣真好' });
    assert.equal(res2.status, 200);
    assert.equal(saved.length, 2);
    assert.equal(saved[1].studentCode, '');
  } finally {
    await farm.close();
  }
});

test('預設解析器沒聽懂時 needsClarification 為真並附追問句', async () => {
  const saved = [];
  const { farm, base } = await startFarm({ routeDeps: { recordStore: { save: (r) => saved.push(r) } } });
  try {
    const res = await postCommand(base, { inputSentence: '你好' });
    const body = await res.json();
    assert.equal(body.understood, false);
    assert.equal(body.clarify_question, '我還沒聽懂你想做什麼，可以再說一次嗎？');
    assert.equal(saved.length, 1);
    assert.equal(saved[0].needsClarification, true);
  } finally {
    await farm.close();
  }
});

test('輸入過濾擋下：不解析、不儲存', async () => {
  let parserCalls = 0;
  let saveCalls = 0;
  const { farm, base } = await startFarm({
    routeDeps: {
      inputFilter: () => ({ ok: false, code: 'BLOCKED', message: '這句話不能用喔。' }),
      parser: () => {
        parserCalls += 1;
        return OK_RESULT;
      },
      recordStore: { save: () => { saveCalls += 1; } },
    },
  });
  try {
    const res = await postCommand(base, { inputSentence: '澆水' });
    assert.equal(res.status, 400);
    assert.deepEqual(await res.json(), { error: { code: 'BLOCKED', message: '這句話不能用喔。' } });
    assert.equal(parserCalls, 0);
    assert.equal(saveCalls, 0);
  } finally {
    await farm.close();
  }
});

test('輸出檢查擋下：不儲存，回固定白話提示', async () => {
  let saveCalls = 0;
  const { farm, base } = await startFarm({
    routeDeps: {
      parser: () => OK_RESULT,
      outputCheck: () => ({ ok: false, code: 'BAD_OUTPUT', message: '內部細節不該外洩' }),
      recordStore: { save: () => { saveCalls += 1; } },
    },
  });
  try {
    const res = await postCommand(base, { inputSentence: '澆水' });
    assert.ok(res.status >= 400);
    const body = await res.json();
    assert.equal(typeof body.error.code, 'string');
    assert.equal(body.error.message, '這次我沒辦法好好回答，請換個說法再試一次。');
    assert.equal(saveCalls, 0);
  } finally {
    await farm.close();
  }
});

test('save 丟例外或回 {ok:false} 都不影響回應', async () => {
  for (const save of [
    () => { throw new Error('disk full'); },
    () => Promise.reject(new Error('disk full')),
    () => ({ ok: false }),
  ]) {
    const { farm, base } = await startFarm({
      routeDeps: { parser: () => OK_RESULT, recordStore: { save } },
    });
    try {
      const res = await postCommand(base, { inputSentence: '澆水' });
      assert.equal(res.status, 200);
      assert.equal((await res.json()).understood, true);
    } finally {
      await farm.close();
    }
  }
});

test('真模型模式沒有 liveParser 時回 MODEL_NOT_READY；有 liveParser 時 source 為 live', async () => {
  const noModel = await startFarm({ mode: 'live' });
  try {
    assert.deepEqual(await (await fetch(`${noModel.base}/api/farm/status`)).json(), { ready: true, source: 'live' });
    const res = await postCommand(noModel.base, { inputSentence: '澆水' });
    assert.equal(res.status, 503);
    assert.equal((await res.json()).error.code, 'MODEL_NOT_READY');
  } finally {
    await noModel.farm.close();
  }

  let parserCalls = 0;
  const withModel = await startFarm({
    mode: 'live',
    routeDeps: {
      parser: () => { parserCalls += 1; return OK_RESULT; },
      liveParser: async () => OK_RESULT,
    },
  });
  try {
    const res = await postCommand(withModel.base, { inputSentence: '澆水' });
    assert.equal(res.status, 200);
    assert.equal((await res.json()).source, 'live');
    assert.equal(parserCalls, 0);
  } finally {
    await withModel.farm.close();
  }
});

test('其他 /api/ 路徑回 404 JSON；方法不對回 405', async () => {
  const { farm, base } = await startFarm();
  try {
    const res = await fetch(`${base}/api/nothing`);
    assert.equal(res.status, 404);
    assert.match(res.headers.get('content-type'), /application\/json/);
    assert.equal(typeof (await res.json()).error.code, 'string');
    assert.equal((await fetch(`${base}/api/farm/command`)).status, 405);
    assert.equal((await fetch(`${base}/api/farm/status`, { method: 'POST' })).status, 405);
  } finally {
    await farm.close();
  }
});

test('resolveMode：--mock、無金鑰、有金鑰', () => {
  assert.equal(resolveMode({ argv: ['--mock'], hasKey: true }), 'mock');
  assert.equal(resolveMode({ argv: [], hasKey: false }), 'mock');
  assert.equal(resolveMode({ argv: ['--mock'], hasKey: false }), 'mock');
  assert.equal(resolveMode({ argv: [], hasKey: true }), 'live');
});

test('public/ 與 shared/ 不存在時回 404 不崩潰', async () => {
  const { farm, base } = await startFarm({
    publicDir: path.join(os.tmpdir(), 'yugan-farm-no-such-dir-a'),
    sharedDir: path.join(os.tmpdir(), 'yugan-farm-no-such-dir-b'),
  });
  try {
    assert.equal((await fetch(`${base}/`)).status, 404);
    assert.equal((await fetch(`${base}/app.js`)).status, 404);
    assert.equal((await fetch(`${base}/shared/action-definitions.mjs`)).status, 404);
    // 伺服器仍活著
    assert.equal((await fetch(`${base}/api/farm/status`)).status, 200);
  } finally {
    await farm.close();
  }
});

test('靜態檔：Content-Type、/shared/ 對應 shared 目錄，路徑穿越讀不到外面的檔', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'yugan-farm-test-'));
  const pub = path.join(tmp, 'pub');
  const shared = path.join(tmp, 'shared');
  fs.mkdirSync(pub);
  fs.mkdirSync(shared);
  fs.writeFileSync(path.join(pub, 'index.html'), '<h1>農場</h1>');
  fs.writeFileSync(path.join(pub, 'app.js'), 'export {};');
  fs.writeFileSync(path.join(shared, 'action-definitions.mjs'), 'export const A = 1;');
  fs.writeFileSync(path.join(tmp, 'secret.txt'), 'TOP-SECRET');
  fs.writeFileSync(path.join(tmp, 'shared-secret.txt'), 'SHARED-SECRET');

  const { farm, port, base } = await startFarm({ publicDir: pub, sharedDir: shared });
  try {
    const home = await fetch(`${base}/`);
    assert.equal(home.status, 200);
    assert.match(home.headers.get('content-type'), /text\/html/);
    assert.equal(await home.text(), '<h1>農場</h1>');

    const js = await fetch(`${base}/app.js`);
    assert.match(js.headers.get('content-type'), /text\/javascript/);

    const sh = await fetch(`${base}/shared/action-definitions.mjs`);
    assert.equal(sh.status, 200);
    assert.match(sh.headers.get('content-type'), /text\/javascript/);
    assert.equal(await sh.text(), 'export const A = 1;');

    const attacks = [
      '/../secret.txt',
      '/%2e%2e/secret.txt',
      '/%2E%2E%2Fsecret.txt',
      '/..%2fsecret.txt',
      '/..%5csecret.txt',
      '/..\\secret.txt',
      '/../pub/../secret.txt',
      '/shared/../shared-secret.txt',
      '/shared/%2e%2e/shared-secret.txt',
      '/shared/../secret.txt',
      '/shared/..%2f..%2fsecret.txt',
      '/index.html%00.png',
      '/%zz',
    ];
    for (const attack of attacks) {
      const res = await rawGet(port, attack);
      assert.equal(res.status, 404, attack);
      assert.ok(!res.body.includes('SECRET'), attack);
    }

    // 沒有穿越的專案根目錄檔案（package.json）也讀不到
    const pkg = await rawGet(port, '/../package.json');
    assert.equal(pkg.status, 404);
    assert.ok(!pkg.body.includes('yugan-farm'));
  } finally {
    await farm.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
