// 遊戲規則單元測試（public/game-rules.js，純邏輯）
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  HINT_SENTENCES,
  MESSAGE_KIND,
  PLOT_STATUS,
  applyActions,
  createGame,
  describePlot,
  pickDemoSentence,
  shouldShowDemo,
} from '../public/game-rules.js';
import { CROPS, CROP_IDS, MAX_CONSECUTIVE_CLARIFY } from '../shared/action-definitions.mjs';
import { parseFallbackSentence } from '../src/fallback-parser.mjs';

const till = (...plots) => ({ id: 'till', plots });
const plant = (crop, ...plots) => ({ id: 'plant', plots, crop });
const water = (...plots) => ({ id: 'water', plots });
const harvest = (...plots) => ({ id: 'harvest', plots });
const sleep = () => ({ id: 'sleep' });

const run = (state, ...actions) => applyActions(state, actions);
const statusOf = (state, id) => state.plots.find((p) => p.id === id).status;
const kinds = (result) => result.messages.map((m) => m.kind);

test('開局：6 格空地、第 1 天、每種作物 6 顆種子、籃子是空的', () => {
  const g = createGame();
  assert.equal(g.day, 1);
  assert.equal(g.plots.length, 6);
  assert.deepEqual(g.plots.map((p) => p.id), [1, 2, 3, 4, 5, 6]);
  assert.ok(g.plots.every((p) => p.status === PLOT_STATUS.EMPTY && p.crop === null));
  for (const id of CROP_IDS) {
    assert.equal(g.seeds[id], 6);
    assert.equal(g.basket[id], 0);
  }
});

test('完整一輪：翻土→播種→澆水→睡覺×2→收成，蘿蔔成功、種子回到 6、籃子 1', () => {
  let g = createGame();
  let r = run(g, till(1));
  g = r.state;
  assert.equal(statusOf(g, 1), 'tilled');
  r = run(g, plant('radish', 1));
  g = r.state;
  assert.equal(statusOf(g, 1), 'planted');
  assert.equal(g.seeds.radish, 5);
  r = run(g, water(1));
  g = r.state;
  assert.equal(statusOf(g, 1), 'growing');
  r = run(g, sleep());
  g = r.state;
  assert.equal(g.day, 2);
  assert.equal(statusOf(g, 1), 'growing', '睡 1 覺還沒熟');
  r = run(g, sleep());
  g = r.state;
  assert.equal(g.day, 3);
  assert.equal(statusOf(g, 1), 'ripe');
  assert.ok(r.messages.some((m) => m.text.includes('成熟')));
  r = run(g, harvest(1));
  g = r.state;
  assert.equal(statusOf(g, 1), 'empty');
  assert.equal(g.seeds.radish, 6);
  assert.equal(g.basket.radish, 1);
  assert.equal(g.plots[0].crop, null);
});

test('同一句多個動作也能完成：翻土、播種、澆水', () => {
  const r = applyActions(createGame(), [till(1, 2, 3), plant('radish', 1, 2, 3), water(1, 2, 3)]);
  assert.equal(r.stopped, false);
  assert.equal(r.doneCount, 3);
  assert.deepEqual([1, 2, 3].map((id) => statusOf(r.state, id)), ['growing', 'growing', 'growing']);
  assert.equal(r.state.seeds.radish, 3);
});

test('不修改傳進來的狀態', () => {
  const g = createGame();
  const before = JSON.stringify(g);
  run(g, till(1, 2));
  assert.equal(JSON.stringify(g), before);
});

test('翻土：已翻土再翻只提示，狀態不變，不算失敗', () => {
  let g = run(createGame(), till(1)).state;
  const r = run(g, till(1));
  assert.equal(r.stopped, false);
  assert.equal(statusOf(r.state, 1), 'tilled');
  assert.deepEqual(kinds(r), [MESSAGE_KIND.HINT]);
  assert.match(r.messages[0].text, /已經翻過土/);
});

test('翻土：空地與已翻土混在一起，空地照翻、已翻土只提示', () => {
  const g = run(createGame(), till(1)).state;
  const r = run(g, till(1, 2));
  assert.equal(r.stopped, false);
  assert.equal(statusOf(r.state, 2), 'tilled');
  assert.ok(kinds(r).includes(MESSAGE_KIND.OK));
  assert.ok(kinds(r).includes(MESSAGE_KIND.HINT));
});

test('已有作物的田不准翻土（已播種、生長中、成熟都一樣），提示種著什麼', () => {
  let g = createGame();
  g = applyActions(g, [till(1, 2, 3), plant('radish', 1), plant('cabbage', 2)]).state;
  // 1：已播種（蘿蔔）
  let r = run(g, till(1));
  assert.equal(r.stopped, true);
  assert.equal(statusOf(r.state, 1), 'planted');
  assert.match(r.messages[0].text, /第 1 格種著蘿蔔，等收成再翻土吧/);
  // 生長中
  g = run(g, water(1, 2)).state;
  r = run(g, till(2));
  assert.equal(r.stopped, true);
  assert.equal(statusOf(r.state, 2), 'growing');
  assert.match(r.messages[0].text, /第 2 格種著高麗菜/);
  // 成熟
  g = run(g, sleep()).state;
  g = run(g, sleep()).state;
  assert.equal(statusOf(g, 1), 'ripe');
  r = run(g, till(1));
  assert.equal(r.stopped, true);
  assert.equal(statusOf(r.state, 1), 'ripe');
  assert.match(r.messages[0].text, /種著蘿蔔/);
});

test('播種：只限已翻土；空地不准播種', () => {
  const r = run(createGame(), plant('radish', 1));
  assert.equal(r.stopped, true);
  assert.equal(statusOf(r.state, 1), 'empty');
  assert.equal(r.state.seeds.radish, 6);
  assert.match(r.messages[0].text, /還沒翻土/);
});

test('播種：已有作物的田不能再播', () => {
  let g = applyActions(createGame(), [till(1), plant('radish', 1)]).state;
  const r = run(g, plant('corn', 1));
  assert.equal(r.stopped, true);
  assert.equal(r.state.seeds.corn, 6);
  assert.match(r.messages[0].text, /已經種著蘿蔔/);
});

test('種子不夠時整個播種不做', () => {
  const shortage = createGame();
  shortage.seeds.radish = 2;
  const prepared = run(shortage, till(1, 2, 3)).state;
  const result = run(prepared, plant('radish', 1, 2, 3));
  assert.equal(result.stopped, true);
  assert.equal(result.doneCount, 0);
  assert.deepEqual([1, 2, 3].map((id) => statusOf(result.state, id)), ['tilled', 'tilled', 'tilled']);
  assert.equal(result.state.seeds.radish, 2, '種子一顆都沒扣');
  assert.match(result.messages[0].text, /種子只剩 2 顆/);
  // 種子剛好夠就能種
  const exact = run(prepared, plant('radish', 1, 2));
  assert.equal(exact.stopped, false);
  assert.equal(exact.state.seeds.radish, 0);
});

test('播種：一格一顆，成功後種子減少；種子用完之後不能再種', () => {
  let g = applyActions(createGame(), [till(1, 2, 3, 4, 5, 6), plant('radish', 1, 2, 3, 4, 5, 6)]).state;
  assert.equal(g.seeds.radish, 0);
  assert.equal(g.seeds.cabbage, 6, '別種作物不受影響');
});

test('澆水：已播種→生長中；生長中再澆只提示「已經澆過了」', () => {
  let g = applyActions(createGame(), [till(1), plant('radish', 1)]).state;
  let r = run(g, water(1));
  assert.equal(statusOf(r.state, 1), 'growing');
  assert.deepEqual(kinds(r), [MESSAGE_KIND.OK]);
  r = run(r.state, water(1));
  assert.equal(r.stopped, false);
  assert.equal(statusOf(r.state, 1), 'growing');
  assert.deepEqual(kinds(r), [MESSAGE_KIND.HINT]);
  assert.match(r.messages[0].text, /已經澆過了/);
});

test('澆水：空地、已翻土、成熟的田只提示，狀態不變，不算失敗', () => {
  let g = run(createGame(), till(2)).state; // 1 空地、2 已翻土
  let r = run(g, water(1, 2));
  assert.equal(r.stopped, false);
  assert.equal(statusOf(r.state, 1), 'empty');
  assert.equal(statusOf(r.state, 2), 'tilled');
  assert.ok(kinds(r).every((k) => k === MESSAGE_KIND.HINT));

  g = applyActions(createGame(), [till(1), plant('radish', 1), water(1)]).state;
  g = run(run(g, sleep()).state, sleep()).state;
  assert.equal(statusOf(g, 1), 'ripe');
  r = run(g, water(1));
  assert.equal(r.stopped, false);
  assert.equal(statusOf(r.state, 1), 'ripe');
  assert.deepEqual(kinds(r), [MESSAGE_KIND.HINT]);
});

test('睡覺：天數加 1；已播種但沒澆水的田不長', () => {
  const g = applyActions(createGame(), [till(1, 2), plant('radish', 1, 2)]).state;
  let s = run(g, water(1)).state; // 只澆第 1 格
  s = run(s, sleep()).state;
  s = run(s, sleep()).state;
  assert.equal(s.day, 3);
  assert.equal(statusOf(s, 1), 'ripe');
  assert.equal(statusOf(s, 2), 'planted', '沒澆水不長');
  assert.equal(s.plots[1].grown, 0);
  assert.equal(s.plots[0].grown, 2);
});

test('睡覺：隨時可做，空田也行，並標示 slept', () => {
  const r = run(createGame(), sleep());
  assert.equal(r.state.day, 2);
  assert.equal(r.slept, true);
  assert.equal(r.stopped, false);
});

test('成熟天數：蘿蔔 2、高麗菜 3、玉米 4', () => {
  assert.deepEqual([CROPS.radish.days, CROPS.cabbage.days, CROPS.corn.days], [2, 3, 4]);
  let g = applyActions(createGame(), [till(1, 2, 3), plant('radish', 1), plant('cabbage', 2)]).state;
  g = applyActions(g, [plant('corn', 3), water(1, 2, 3)]).state;
  const ripe = [];
  for (let day = 1; day <= 4; day += 1) {
    g = run(g, sleep()).state;
    ripe.push([1, 2, 3].map((id) => statusOf(g, id) === 'ripe'));
  }
  assert.deepEqual(ripe, [
    [false, false, false],
    [true, false, false],
    [true, true, false],
    [true, true, true],
  ]);
});

test('收成：只限成熟；其他狀態不准，且不改任何東西', () => {
  let g = applyActions(createGame(), [till(1), plant('radish', 1), water(1)]).state;
  let r = run(g, harvest(1));
  assert.equal(r.stopped, true);
  assert.equal(statusOf(r.state, 1), 'growing');
  assert.equal(r.state.basket.radish, 0);
  assert.match(r.messages[0].text, /還沒成熟/);
  r = run(createGame(), harvest(2));
  assert.equal(r.stopped, true);
  assert.match(r.messages[0].text, /沒有作物/);
});

test('收成：多格成熟一起收，籃子與種子各加對應數量', () => {
  let g = applyActions(createGame(), [till(1, 2, 3), plant('corn', 1, 2, 3), water(1, 2, 3)]).state;
  for (let i = 0; i < 4; i += 1) g = run(g, sleep()).state;
  assert.equal(g.seeds.corn, 3);
  const r = run(g, harvest(1, 2, 3));
  assert.equal(r.stopped, false);
  assert.equal(r.state.basket.corn, 3);
  assert.equal(r.state.seeds.corn, 6);
  assert.ok(r.state.plots.slice(0, 3).every((p) => p.status === 'empty'));
});

test('多格中一格不合法，整個動作不做', () => {
  // 1、2 成熟，3 還在長：收成 1、2、3 → 一格都不收
  let g = applyActions(createGame(), [till(1, 2), plant('radish', 1, 2), water(1, 2)]).state;
  g = applyActions(g, [till(3), plant('cabbage', 3), water(3)]).state;
  g = run(g, sleep()).state;
  g = run(g, sleep()).state;
  assert.deepEqual([1, 2, 3].map((id) => statusOf(g, id)), ['ripe', 'ripe', 'growing']);
  const r = run(g, harvest(1, 2, 3));
  assert.equal(r.stopped, true);
  assert.equal(r.doneCount, 0);
  assert.deepEqual([1, 2, 3].map((id) => statusOf(r.state, id)), ['ripe', 'ripe', 'growing']);
  assert.equal(r.state.basket.radish, 0);

  // 翻土：2 種著東西，1 是空地 → 1 也不翻
  let h = applyActions(createGame(), [till(2), plant('radish', 2)]).state;
  const t = run(h, till(1, 2));
  assert.equal(t.stopped, true);
  assert.equal(statusOf(t.state, 1), 'empty', '合法的第 1 格也不翻');

  // 播種：2 是空地、1 已翻土 → 1 也不種、種子不扣
  const p = run(run(createGame(), till(1)).state, plant('radish', 1, 2));
  assert.equal(p.stopped, true);
  assert.equal(statusOf(p.state, 1), 'tilled');
  assert.equal(p.state.seeds.radish, 6);
});

test('一句中第二個動作不合法：第一個保留、第三個不做', () => {
  const r = applyActions(createGame(), [till(1), harvest(1), sleep()]);
  assert.equal(r.stopped, true);
  assert.equal(r.blockedIndex, 1);
  assert.equal(r.doneCount, 1);
  assert.equal(statusOf(r.state, 1), 'tilled', '第一步翻土保留');
  assert.equal(r.state.day, 1, '第三步睡覺沒做');
  assert.equal(r.slept, false);
  const text = r.messages.map((m) => m.text).join('\n');
  assert.match(text, /第 2 個動作「收成」做不到/);
  assert.match(text, /後面的 1 個動作先不做/);
});

test('第一個動作就不合法：後面全部不做，狀態完全不變', () => {
  const g = createGame();
  const r = applyActions(g, [plant('radish', 1), till(1)]);
  assert.equal(r.blockedIndex, 0);
  assert.equal(r.doneCount, 0);
  assert.deepEqual(r.state, g);
});

test('重複澆水只提示，後面的動作繼續做', () => {
  const g = applyActions(createGame(), [till(1), plant('radish', 1), water(1)]).state;
  const r = applyActions(g, [water(1), sleep()]);
  assert.equal(r.stopped, false);
  assert.equal(r.blockedIndex, -1);
  assert.equal(r.state.day, 2, '睡覺有做');
  assert.equal(r.state.plots[0].grown, 1);
  assert.ok(r.messages.some((m) => m.kind === MESSAGE_KIND.HINT && /已經澆過了/.test(m.text)));
});

test('重翻已翻土只提示，後面的播種繼續做', () => {
  const g = run(createGame(), till(1)).state;
  const r = applyActions(g, [till(1), plant('radish', 1)]);
  assert.equal(r.stopped, false);
  assert.equal(statusOf(r.state, 1), 'planted');
});

test('validateActionList 不通過：全部不做、狀態原樣', () => {
  const g = createGame();
  const bad = [
    [], // 空
    'till', // 不是陣列
    [till(1), till(2), till(3), till(4)], // 超過 3 個
    [{ id: 'fly', plots: [1] }], // 不在白名單
    [till(7)], // 田不存在
    [{ id: 'till' }], // 缺欄位
    [till(1), { id: 'plant', plots: [1], crop: 'banana' }], // 作物不在清單：第一個合法也不做
    [till(1, 1)], // 重複編號
  ];
  for (const actions of bad) {
    const r = applyActions(g, actions);
    assert.equal(r.rejected, true, JSON.stringify(actions));
    assert.equal(r.doneCount, 0);
    assert.equal(r.state, g, '同一個狀態物件，沒做任何事');
    assert.equal(r.messages.length, 1);
    assert.equal(r.messages[0].kind, MESSAGE_KIND.BLOCKED);
  }
});

test('describePlot：給狀態面板的文字', () => {
  const g = applyActions(createGame(), [till(1, 2), plant('cabbage', 1), water(1)]).state;
  assert.equal(describePlot(g.plots[0]), '高麗菜・生長中（0/3 天）');
  assert.equal(describePlot(g.plots[1]), '已翻土');
  assert.equal(describePlot(g.plots[2]), '空地');
});

test('連續追問：前兩次溫和追問，第 3 次起改給示範句', () => {
  assert.equal(MAX_CONSECUTIVE_CLARIFY, 2);
  assert.equal(shouldShowDemo(1), false);
  assert.equal(shouldShowDemo(2), false);
  assert.equal(shouldShowDemo(3), true);
  assert.equal(shouldShowDemo(4), true);
});

test('示範句與常駐提示句，備援解析器都聽得懂且動作合法', () => {
  const states = [createGame()];
  let g = createGame();
  g = run(g, till(1, 2, 3)).state;
  states.push(g);
  g = applyActions(g, [plant('radish', 1, 2, 3)]).state;
  states.push(g);
  g = run(g, water(1, 2, 3)).state;
  states.push(g);
  g = run(run(g, sleep()).state, sleep()).state;
  states.push(g);
  states.push(run(createGame(), till(4, 5, 6)).state);
  const sentences = new Set(HINT_SENTENCES);
  for (const s of states) sentences.add(pickDemoSentence(s));
  assert.ok(sentences.size >= 6);
  for (const text of sentences) {
    const parsed = parseFallbackSentence(text);
    assert.equal(parsed.understood, true, `備援解析器要聽得懂：${text}`);
  }
  assert.equal(pickDemoSentence(states[4]), '收成左邊三格田。');
  assert.equal(pickDemoSentence(states[3]), '右邊三格田先翻土，再澆水。');
});

test('瀏覽器網址：前端檔案的相對 import 都能在 server 上解析到 200', async () => {
  const { createFarmServer } = await import('../server.mjs');
  const farm = createFarmServer({ mode: 'mock' });
  const port = await farm.start(0);
  try {
    const base = `http://127.0.0.1:${port}`;
    const files = ['/index.html', '/app.js', '/game-rules.js', '/farm-scene.js', '/style.css'];
    for (const f of files) {
      const res = await fetch(base + f);
      assert.equal(res.status, 200, f);
      if (!f.endsWith('.js')) continue;
      const text = await res.text();
      for (const m of text.matchAll(/from\s+'(\.[^']+)'/g)) {
        const target = new URL(m[1], base + f);
        const dep = await fetch(target);
        assert.equal(dep.status, 200, `${f} 匯入 ${m[1]} → ${target.pathname}`);
      }
    }
  } finally {
    await farm.close();
  }
});
