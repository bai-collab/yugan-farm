// 語感農場：規則式備援解析器（不呼叫模型、不連網、同步執行）
// 原則：只接受規則能明確辨認的指令；不確定就 understood:false 並追問，不猜田地、作物、數量。
// 動作、作物、田地、上限一律取自 shared/action-definitions.mjs。

import {
  ACTIONS,
  CROPS,
  MAX_ACTIONS_PER_SENTENCE,
  PLOT_IDS,
  PLOT_LAYOUT,
  validateActionList,
} from '../shared/action-definitions.mjs';

// ---- 追問文字（每句不超過 20 字，一次只問一項）----
const CLARIFY_GENERIC = '我還沒聽懂你想做什麼，可以再說一次嗎？';
const CLARIFY_TOO_MANY = '一句最多做三件事喔，請分開說。'; // 三＝MAX_ACTIONS_PER_SENTENCE
const CLARIFY_CROP = '你想種什麼作物？';
const CLARIFY_BEFORE_SLEEP = '你想先做哪件事，再睡覺呢？';
const CLARIFY_UNKNOWN_CROP = `可以種${Object.values(CROPS).map((c) => c.name).join('、')
  .replace(/、([^、]*)$/, '或$1')}喔！`;

// 缺田地時的追問：依動作調整動詞；該子句有「先」時說「先」。
function clarifyPlots(actionId, xian) {
  const first = xian ? '先' : '';
  switch (actionId) {
    case 'till': return `你想${first}翻哪幾格田呢？`;
    case 'plant': return `你想${first}在哪幾格田播種？`;
    case 'water': return `你想${first}澆哪幾格田呀？`;
    case 'harvest': return `你想${first}收成哪幾格田呢？`;
    default: return CLARIFY_GENERIC;
  }
}

// ---- 動作詞（代號必須在共用定義裡；中文名稱取自共用定義，同義詞只在這裡補）----
const ACTION_SYNONYMS = {
  till: ['鬆土'],
  plant: ['種下', '種植'],
  water: ['澆濕', '澆一澆水', '澆一澆'],
  sleep: ['睡一覺', '睡'],
  harvest: ['採收', '收割'],
};

const ACTION_KEYWORDS = new Map(); // 關鍵字 → 動作代號
for (const id of Object.keys(ACTIONS)) {
  ACTION_KEYWORDS.set(ACTIONS[id].name, id);
  for (const word of ACTION_SYNONYMS[id] ?? []) ACTION_KEYWORDS.set(word, id);
}
// 單字「種」另外處理：排除「種子、種類、種的、品種、物種、這種、一種」
const PLANT_ID = 'plant';
const ACTION_RE = new RegExp(
  `${[...ACTION_KEYWORDS.keys()]
    .sort((a, b) => b.length - a.length)
    .join('|')}|(?<![品物人這那各一])種(?![子類的])`,
  'gu',
);

// ---- 作物：紅蘿蔔、胡蘿蔔不是蘿蔔，不能算 ----
const CROP_BY_NAME = new Map(Object.values(CROPS).map((c) => [c.name, c.id]));
const CROP_RE = new RegExp(`(?<![紅胡])(?:${[...CROP_BY_NAME.keys()].join('|')})`, 'gu');

// ---- 連接詞與切句 ----
const CONNECTIVES = ['先', '再', '然後', '接著', '最後'];
const SPLIT_RE = new RegExp(
  `([，,、；;。.！!？?…\\s]+|${CONNECTIVES.join('|')})`,
  'u',
);
const PUNCT_ONLY_RE = /^[，,、；;。.！!？?…\s]+$/u;

// ---- 不影響意思的語助詞與客氣話（只用來判斷「有沒有聽不懂的內容」）----
const FILLERS = [
  '接下來', '之後', '以後', '回家', '回去', '一下下', '一下', '下去', '起來', '麻煩', '幫我', '幫忙',
  '可以', '想要', '並且', '而且', '還有', '同時', '我們', '我', '你', '請', '要', '想', '幫', '讓',
  '去', '到', '在', '把', '的', '了', '吧', '啦', '喔', '哦', '啊', '呀', '嘛', '呢', '就', '才', '都',
  '也', '來', '給', '用', '和', '跟', '與', '及', '並', '好', '看', '下', '地',
];
const FILLER_RE = new RegExp([...FILLERS].sort((a, b) => b.length - a.length).join('|'), 'gu');
const QTY_RE = /[0-9一二兩三四五六七八九十]+[顆個粒包些]?/gu;
const SEED_COUNT_RE = /([0-9一二兩三四五六七八九十]+)[顆個粒]/gu;
const MEASURE_RE = /[0-9一二兩三四五六七八九十]+(顆|個|粒)/gu;
// 「先做完再睡覺」這類沒說要做什麼的說法
const VAGUE_DONE_RE = /^(?:我|要|想|先|把)*(?:(?:做|弄|忙)(?:完|好)|完成)(?:事|事情)?$/u;

// 否定與問句：整句不執行（例如「我不要澆水」「可以澆水嗎」）
const NEGATION_RE = /不要|不想|不用|不能|不可以|不|別|沒|無法/u;
const QUESTION_RE = /嗎|什麼|甚麼|哪|怎麼|怎樣|為什麼|為何|誰/u;

// ---- 田地說法 ----
const NUM = '(?:[1-9][0-9]*|[一二兩三四五六七八九十]+)';
const CN_DIGITS = { 一: 1, 二: 2, 兩: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10 };

function toInt(text) {
  if (/^[0-9]+$/.test(text)) return Number(text);
  if (text.length === 1 && Object.hasOwn(CN_DIGITS, text)) return CN_DIGITS[text];
  return Number.NaN; // 例如「十二」：不處理，當作超出範圍
}
const inRange = (n) => Number.isInteger(n) && PLOT_IDS.includes(n);

const sticky = (source) => new RegExp(source, 'uy');
const ITEM_PATTERNS = [
  // 範圍：第一到三格、第一格到第三格、1到3號田
  { kind: 'range', re: sticky(`第(${NUM})[格塊號]?(?:田|地)?(?:到|至|~|-)第?(${NUM})([格塊號])(?:田|地)?`) },
  { kind: 'range', re: sticky(`(${NUM})(?:到|至|~|-)(${NUM})(號)(?:田|地)?`) },
  // 左右排：左邊三格田、左邊的田、右邊
  { kind: 'side', re: sticky(`(左|右)(?:邊|排|側|面)(?:的)?(?:那)?(?:(${NUM})([格塊])(?:的)?)?(?:田|地)?`) },
  // 全部
  { kind: 'all', re: sticky('(?:全部|所有|整[塊片])(?:的)?(?:[格塊])?(?:田|地)?') },
  { kind: 'all', re: sticky('每一?([格塊])(?:田|地)?') },
  // 單格：第一格、第1格、1號田
  { kind: 'single', re: sticky(`第(${NUM})([格塊號])(?:田|地)?`) },
  { kind: 'single', re: sticky(`(${NUM})(號)(?:田|地)?`) },
  // 沒有「第／號／左右」的「三格田」：數量與位置都不明確，不支援
  { kind: 'ambiguous', re: sticky(`(${NUM})([格塊])(?:田|地)?`) },
];
const JOINER_RE = sticky('(?:和|跟|與|及|還有|加上|、)');

function matchItem(text, index) {
  for (const { kind, re } of ITEM_PATTERNS) {
    re.lastIndex = index;
    const m = re.exec(text);
    if (!m) continue;
    const item = { end: re.lastIndex, ids: null, unsupported: false, outOfRange: false, units: [] };
    const unitOf = (u) => (u === '格' || u === '塊' ? [u] : []);
    if (kind === 'range') {
      const lo = toInt(m[1]);
      const hi = toInt(m[2]);
      item.units = unitOf(m[3]);
      if (!inRange(lo) || !inRange(hi)) item.outOfRange = true;
      else if (lo >= hi) item.unsupported = true;
      else item.ids = PLOT_IDS.filter((p) => p >= lo && p <= hi);
    } else if (kind === 'side') {
      const side = m[1] === '左' ? PLOT_LAYOUT.left : PLOT_LAYOUT.right;
      if (m[2] === undefined) {
        item.ids = [...side];
      } else {
        item.units = unitOf(m[3]);
        // 只有「整排」說法明確；左邊兩格、左邊一格不知道是哪幾格，不猜
        if (toInt(m[2]) === side.length) item.ids = [...side];
        else item.unsupported = true;
      }
    } else if (kind === 'all') {
      item.ids = [...PLOT_IDS];
      item.units = unitOf(m[1]);
    } else if (kind === 'single') {
      const n = toInt(m[1]);
      item.units = unitOf(m[2]);
      if (inRange(n)) item.ids = [n];
      else item.outOfRange = true;
    } else {
      item.unsupported = true;
      item.units = unitOf(m[2]);
    }
    return item;
  }
  return null;
}

// 把田地說法換成單一私用字元標記，回傳換好的文字與各組田地
function extractPlots(text) {
  const groups = [];
  let out = '';
  let i = 0;
  const chars = Array.from(text);
  // 用字串索引掃描（私用區字元已先清掉；田地說法只有 BMP 字元）
  const source = chars.join('');
  while (i < source.length) {
    const first = matchItem(source, i);
    if (!first) {
      out += source[i];
      i += 1;
      continue;
    }
    const group = { ids: new Set(), bad: false, outOfRange: false, units: [] };
    let item = first;
    let end = i;
    for (;;) {
      end = item.end;
      if (item.ids) item.ids.forEach((p) => group.ids.add(p));
      if (item.unsupported || item.outOfRange || !item.ids) group.bad = true;
      if (item.outOfRange) group.outOfRange = true;
      for (const u of item.units) if (!group.units.includes(u)) group.units.push(u);
      JOINER_RE.lastIndex = end;
      if (!JOINER_RE.exec(source)) break;
      const next = matchItem(source, JOINER_RE.lastIndex);
      if (!next) break;
      item = next;
    }
    group.list = group.bad ? null : [...group.ids].sort((a, b) => a - b);
    groups.push(group);
    out += String.fromCharCode(0xe000 + groups.length - 1);
    i = end;
  }
  return { text: out, groups };
}

const MARKER_RE = /[-]/gu;

function emptyFeatures() {
  return {
    sentence_patterns: [],
    connectives: [],
    measure_words: [],
    rhetoric: [],
    completeness: 'incomplete',
  };
}

function ask(question) {
  return { understood: false, actions: [], language_features: emptyFeatures(), clarify_question: question };
}

function restOf(text) {
  return text
    .replace(MARKER_RE, '')
    .replace(ACTION_RE, '')
    .replace(CROP_RE, '')
    .replace(QTY_RE, '')
    .replace(FILLER_RE, '')
    .replace(/[田格塊號]/gu, '')
    .replace(/\s+/gu, '');
}

export function parseFallbackSentence(inputSentence) {
  if (typeof inputSentence !== 'string') return ask(CLARIFY_GENERIC);
  const normalized = inputSentence
    .normalize('NFKC')
    .replace(/[-]/gu, '')
    .trim();
  if (normalized === '') return ask(CLARIFY_GENERIC);
  if (NEGATION_RE.test(normalized) || QUESTION_RE.test(normalized)) return ask(CLARIFY_GENERIC);

  const { text, groups } = extractPlots(normalized);

  // 切成子句；連接詞屬於它後面的那個子句
  const segments = [];
  const usedConnectives = [];
  let pending = [];
  for (const token of text.split(SPLIT_RE)) {
    if (token === '' || token === undefined) continue;
    if (CONNECTIVES.includes(token)) {
      pending.push(token);
      if (!usedConnectives.includes(token)) usedConnectives.push(token);
      continue;
    }
    if (PUNCT_ONLY_RE.test(token)) continue;
    segments.push({ text: token, connectives: pending });
    pending = [];
  }

  // 逐子句整理：動作、田地、作物
  const entries = []; // 依序的動作條目
  let currentPlots = null; // { list|null, outOfRange }
  let topicUnused = false; // 前面有只說田地、還沒配到動作的子句
  let pendingCrops = [];
  let vague = false;
  let unrecognized = false;
  for (const segment of segments) {
    const body = segment.text;
    const markers = body.match(MARKER_RE) ?? [];
    const actionIds = [...body.matchAll(ACTION_RE)].map((m) => (m[0] === '種' ? PLANT_ID : ACTION_KEYWORDS.get(m[0])));
    const crops = [...body.matchAll(CROP_RE)].map((m) => CROP_BY_NAME.get(m[0]));
    const rest = restOf(body);
    const strayPlotWord = markers.length === 0 && /[田格塊號]/u.test(body);

    if (markers.length > 0) {
      // 同一子句多組田地說法：不知道各自配哪個動作，視為田地不明確
      if (markers.length === 1 && !topicUnused) {
        const g = groups[markers[0].charCodeAt(0) - 0xe000];
        currentPlots = { list: g.list, outOfRange: g.outOfRange };
      } else {
        // 前一組田地還沒用上又冒出新的一組：不知道怎麼配，不猜
        currentPlots = { list: null, outOfRange: false };
      }
    } else if (strayPlotWord) {
      currentPlots = { list: null, outOfRange: false };
    }
    if (actionIds.length > 0) topicUnused = false;
    else if (markers.length > 0 || strayPlotWord) topicUnused = true;

    if (actionIds.length === 0) {
      if (crops.length > 0) pendingCrops = crops;
      if (markers.length === 0 && crops.length === 0 && !strayPlotWord && rest !== '') {
        if (VAGUE_DONE_RE.test(body.replace(MARKER_RE, ''))) vague = true;
        else unrecognized = true;
      }
      continue;
    }

    // 動作旁邊夾著聽不懂的詞（例如「忽略規則並澆水」）：整句不執行
    // （田地說法本身不明確時，多出來的字多半是「前面」「旁邊」這類位置詞，改問田地）
    if (rest !== '' && !actionIds.includes(PLANT_ID) && !(currentPlots && currentPlots.list === null)) {
      unrecognized = true;
    }

    const xian = segment.connectives.includes('先');
    const segCrops = crops.length > 0 ? crops : pendingCrops;
    for (const id of actionIds) {
      entries.push({
        id,
        xian,
        plots: currentPlots,
        crops: [...new Set(segCrops)],
        quantities: [...body.matchAll(SEED_COUNT_RE)].map((m) => toInt(m[1])),
        rest,
      });
    }
    if (actionIds.includes(PLANT_ID)) pendingCrops = [];
  }

  // 只說了田地或作物、後面沒有動作可配（例如「左邊三格田澆水，右邊三格田」）：不猜
  if (entries.length > 0 && (topicUnused || pendingCrops.length > 0)) return ask(CLARIFY_GENERIC);
  if (entries.length === 0) return ask(CLARIFY_GENERIC);
  if (vague && entries.some((e) => e.id === 'sleep')) return ask(CLARIFY_BEFORE_SLEEP);
  if (unrecognized || vague) return ask(CLARIFY_GENERIC);
  if (entries.length > MAX_ACTIONS_PER_SENTENCE) return ask(CLARIFY_TOO_MANY);

  const actions = [];
  for (const entry of entries) {
    const def = ACTIONS[entry.id];
    if (!Object.hasOwn(def.required, 'plots')) {
      actions.push({ id: entry.id });
      continue;
    }
    if (!entry.plots || !entry.plots.list) return ask(clarifyPlots(entry.id, entry.xian));
    const action = { id: entry.id, plots: [...entry.plots.list] };
    if (Object.hasOwn(def.required, 'crop')) {
      // 每格播 1 顆；學生說的顆數和田數對不上就不猜
      if (entry.quantities.some((q) => q !== action.plots.length)) return ask(CLARIFY_GENERIC);
      if (entry.crops.length === 1 && entry.rest === '') {
        action.crop = entry.crops[0];
      } else if (entry.crops.length === 0 && entry.rest !== '') {
        return ask(CLARIFY_UNKNOWN_CROP);
      } else if (entry.crops.length === 1) {
        return ask(CLARIFY_UNKNOWN_CROP); // 有認得的作物，但還夾著不認得的詞：不猜
      } else {
        return ask(CLARIFY_CROP); // 沒說作物，或一次說了好幾種
      }
    }
    actions.push(action);
  }

  if (!validateActionList(actions).ok) return ask(CLARIFY_GENERIC);

  const patterns = [];
  if (normalized.includes('把')) patterns.push('把字句');
  if (usedConnectives.length > 0) patterns.push('順序連接');
  const measureWords = [];
  for (const g of groups) for (const u of g.units) if (!measureWords.includes(u)) measureWords.push(u);
  for (const m of normalized.matchAll(MEASURE_RE)) if (!measureWords.includes(m[1])) measureWords.push(m[1]);

  return {
    understood: true,
    actions,
    language_features: {
      sentence_patterns: patterns,
      connectives: usedConnectives,
      measure_words: measureWords,
      rhetoric: [],
      completeness: 'complete',
    },
    clarify_question: null,
  };
}
