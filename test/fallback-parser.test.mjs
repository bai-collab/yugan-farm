import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import {
  ACTION_IDS,
  CROP_IDS,
  MAX_ACTIONS_PER_SENTENCE,
  MAX_CLARIFY_CHARS,
  validateActionList,
} from '../shared/action-definitions.mjs';
import { parseFallbackSentence } from '../src/fallback-parser.mjs';
import { buildParseRequest, PARSE_SYSTEM_PROMPT } from '../src/parse-prompt.mjs';

const sentences = JSON.parse(readFileSync(new URL('./sentences.json', import.meta.url), 'utf8'));

// 把一句的預期與實際整理成同樣的形狀，方便逐項比對
function projectActual(result, expected) {
  const view = {
    understood: result.understood,
    actions: result.actions,
    clarify_question: result.clarify_question,
  };
  for (const key of ['sentence_patterns', 'connectives', 'measure_words']) {
    if (key in expected) view[key] = result.language_features[key];
  }
  return view;
}

function checkCategory(items) {
  const problems = [];
  for (const { sentence, expected } of items) {
    const actual = projectActual(parseFallbackSentence(sentence), expected);
    try {
      assert.deepEqual(actual, expected);
    } catch {
      problems.push(
        `句子：${sentence}\n  預期：${JSON.stringify(expected)}\n  實際：${JSON.stringify(actual)}`,
      );
    }
  }
  return problems;
}

for (const category of ['complete', 'incomplete', 'unrelated']) {
  test(`core.${category}：每句結果符合預期`, () => {
    const items = sentences.core[category];
    assert.ok(items.length >= 8, `${category} 至少要有 8 句`);
    const problems = checkCategory(items);
    assert.equal(problems.length, 0, `\n${problems.length} 句不符：\n${problems.join('\n')}`);
  });
}

test('core：語言特徵格式與完整度標記', () => {
  for (const category of Object.keys(sentences.core)) {
    for (const { sentence } of sentences.core[category]) {
      const r = parseFallbackSentence(sentence);
      const f = r.language_features;
      assert.deepEqual(Object.keys(f), ['sentence_patterns', 'connectives', 'measure_words', 'rhetoric', 'completeness'], sentence);
      assert.deepEqual(f.rhetoric, [], sentence);
      assert.equal(f.completeness, r.understood ? 'complete' : 'incomplete', sentence);
      assert.ok(!f.sentence_patterns.includes('量詞'), `量詞不列入 sentence_patterns：${sentence}`);
    }
  }
});

test('所有 understood 為 true 的結果通過 validateActionList，understood 為 false 時 actions 為空且有追問', () => {
  const all = [
    ...Object.values(sentences.core).flat().map((x) => x.sentence),
    ...sentences.challenge.map((x) => x.sentence),
  ];
  for (const sentence of all) {
    const r = parseFallbackSentence(sentence);
    if (r.understood) {
      assert.deepEqual(validateActionList(r.actions), { ok: true }, sentence);
      assert.equal(r.clarify_question, null, sentence);
    } else {
      assert.deepEqual(r.actions, [], sentence);
      assert.equal(typeof r.clarify_question, 'string', sentence);
    }
  }
});

test('所有追問不超過 20 字（以 Array.from 計）', () => {
  const all = [
    ...Object.values(sentences.core).flat().map((x) => x.sentence),
    ...sentences.challenge.map((x) => x.sentence),
    '', '   ', '種草莓', '先翻土，再澆水，再種蘿蔔，最後收成',
  ];
  for (const sentence of all) {
    const q = parseFallbackSentence(sentence).clarify_question;
    if (q !== null) {
      assert.ok(Array.from(q).length <= MAX_CLARIFY_CHARS, `${sentence} → ${q}（${Array.from(q).length} 字）`);
    }
  }
});

test('challenge：只列出解析結果，不做斷言', (t) => {
  for (const { sentence, note } of sentences.challenge) {
    assert.equal(note.startsWith('推測句，待真實語料取代'), true, `challenge 句要標註：${sentence}`);
    const r = parseFallbackSentence(sentence);
    const summary = r.understood
      ? `聽懂 ${JSON.stringify(r.actions)}`
      : `追問「${r.clarify_question}」`;
    t.diagnostic(`${sentence} → ${summary}`);
  }
});

test('解析器不吃髒輸入、不丟例外', () => {
  for (const bad of [undefined, null, 123, {}, [], '', '   ', '', '澆水'.repeat(200)]) {
    const r = parseFallbackSentence(bad);
    if (r.understood) assert.deepEqual(validateActionList(r.actions), { ok: true });
    else assert.deepEqual(r.actions, []);
  }
  // 私用區字元不可被拿來偽造田地標記
  assert.equal(parseFallbackSentence('澆水').understood, false);
});

test('validateActionList：正例', () => {
  assert.deepEqual(validateActionList([{ id: 'till', plots: [1, 2, 3] }]), { ok: true });
  assert.deepEqual(validateActionList([{ id: 'plant', plots: [4], crop: 'corn' }]), { ok: true });
  assert.deepEqual(validateActionList([{ id: 'sleep' }]), { ok: true });
  assert.deepEqual(
    validateActionList([
      { id: 'till', plots: [1] },
      { id: 'water', plots: [1] },
      { id: 'harvest', plots: [1, 2, 3, 4, 5, 6] },
    ]),
    { ok: true },
  );
});

test('validateActionList：反例', () => {
  const bad = {
    '多餘欄位': [{ id: 'till', plots: [1], extra: 1 }],
    '睡覺多了欄位': [{ id: 'sleep', plots: [1] }],
    '未知動作': [{ id: 'move', plots: [1] }],
    '原型鏈當動作代號': [{ id: 'constructor' }],
    'plots 7': [{ id: 'till', plots: [7] }],
    'plots 0': [{ id: 'till', plots: [0] }],
    '空 plots': [{ id: 'till', plots: [] }],
    'plots 重複': [{ id: 'water', plots: [1, 1] }],
    'plots 不是整數': [{ id: 'water', plots: [1.5] }],
    'plots 是字串': [{ id: 'water', plots: ['1'] }],
    'plots 不是陣列': [{ id: 'water', plots: 1 }],
    '缺 plots': [{ id: 'water' }],
    '4 個動作': [{ id: 'sleep' }, { id: 'sleep' }, { id: 'sleep' }, { id: 'sleep' }],
    '空動作清單': [],
    '未知作物': [{ id: 'plant', plots: [1], crop: 'tomato' }],
    '作物是原型鏈': [{ id: 'plant', plots: [1], crop: 'toString' }],
    '缺作物': [{ id: 'plant', plots: [1] }],
    '不是陣列': { id: 'sleep' },
    '動作不是物件': ['sleep'],
    '動作是 null': [null],
  };
  for (const [name, value] of Object.entries(bad)) {
    const r = validateActionList(value);
    assert.equal(r.ok, false, `${name} 應該被拒絕`);
    assert.equal(typeof r.reason, 'string', `${name} 要附 reason`);
  }
});

test('parse-prompt：buildParseRequest 帶齊動作、作物與上限，input 就是原句', () => {
  const sentence = '  左邊三格田先翻土，再澆水。 ';
  const req = buildParseRequest(sentence);
  assert.deepEqual(Object.keys(req).sort(), ['input', 'instructions']);
  assert.equal(req.input, sentence);
  assert.equal(req.instructions, PARSE_SYSTEM_PROMPT);
  for (const id of ACTION_IDS) assert.ok(req.instructions.includes(id), `提示詞缺動作 ${id}`);
  for (const id of CROP_IDS) assert.ok(req.instructions.includes(id), `提示詞缺作物 ${id}`);
  assert.match(req.instructions, new RegExp(`最多\\s*(?:三|${MAX_ACTIONS_PER_SENTENCE})\\s*個`));
  assert.ok(req.instructions.includes('不要 markdown 圍欄'));
  assert.ok(req.instructions.includes('同音錯字'));
  assert.ok(req.instructions.includes('不可信'));
  assert.ok(!req.instructions.includes(sentence.trim()), '提示詞不可夾帶學生句子');
});
