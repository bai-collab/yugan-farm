// 語感農場：前後端共用的唯一動作定義（純 ESM，不 import 任何模組，瀏覽器與 Node 都能用）
// 只描述「動作長什麼樣子」與「農田／作物的固定事實」，不含遊戲狀態判斷。

function deepFreeze(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const key of Object.keys(value)) deepFreeze(value[key]);
  }
  return value;
}

// ---- 限制 ----
export const MAX_ACTIONS_PER_SENTENCE = 3;
export const MAX_INPUT_CHARS = 40;
export const MAX_CLARIFY_CHARS = 20;
export const MAX_CONSECUTIVE_CLARIFY = 2;

// ---- 農田：2×3 共 6 格；左排 1、2、3，右排 4、5、6 ----
export const PLOT_IDS = deepFreeze([1, 2, 3, 4, 5, 6]);
export const PLOT_LAYOUT = deepFreeze({ left: [1, 2, 3], right: [4, 5, 6] });

// ---- 作物（成熟天數：播種後澆水進入生長中，每睡一覺算一天）----
export const CROPS = deepFreeze({
  radish: { id: 'radish', name: '蘿蔔', days: 2 },
  cabbage: { id: 'cabbage', name: '高麗菜', days: 3 },
  corn: { id: 'corn', name: '玉米', days: 4 },
});
export const CROP_IDS = deepFreeze(Object.keys(CROPS));
export const INITIAL_SEEDS_PER_CROP = 6;

// ---- 動作：欄位型態 plotList＝1～6 不重複整數的非空陣列；cropId＝CROPS 的代號 ----
export const ACTIONS = deepFreeze({
  till: { id: 'till', name: '翻土', required: { plots: 'plotList' } },
  plant: { id: 'plant', name: '播種', required: { plots: 'plotList', crop: 'cropId' } },
  water: { id: 'water', name: '澆水', required: { plots: 'plotList' } },
  sleep: { id: 'sleep', name: '睡覺', required: {} },
  harvest: { id: 'harvest', name: '收成', required: { plots: 'plotList' } },
});
export const ACTION_IDS = deepFreeze(Object.keys(ACTIONS));

function fail(reason) {
  return { ok: false, reason };
}

function checkPlotList(value, label) {
  if (!Array.isArray(value)) return `${label} 必須是陣列`;
  if (value.length < 1) return `${label} 不能是空陣列`;
  if (value.length > PLOT_IDS.length) return `${label} 最多只能有 ${PLOT_IDS.length} 格`;
  const seen = new Set();
  for (const plot of value) {
    if (typeof plot !== 'number' || !Number.isInteger(plot)) return `${label} 只能放整數`;
    if (!PLOT_IDS.includes(plot)) return `${label} 的編號 ${plot} 不在 1～${PLOT_IDS.length}`;
    if (seen.has(plot)) return `${label} 有重複的編號 ${plot}`;
    seen.add(plot);
  }
  return null;
}

// 只檢查結構，不檢查遊戲狀態。回傳 { ok: true } 或 { ok: false, reason }。
export function validateActionList(actions) {
  if (!Array.isArray(actions)) return fail('actions 必須是陣列');
  if (actions.length < 1) return fail('actions 至少要有 1 個動作');
  if (actions.length > MAX_ACTIONS_PER_SENTENCE) {
    return fail(`一句最多 ${MAX_ACTIONS_PER_SENTENCE} 個動作，收到 ${actions.length} 個`);
  }
  for (let i = 0; i < actions.length; i += 1) {
    const action = actions[i];
    const label = `第 ${i + 1} 個動作`;
    if (action === null || typeof action !== 'object' || Array.isArray(action)) {
      return fail(`${label}必須是物件`);
    }
    const id = action.id;
    if (typeof id !== 'string' || !Object.hasOwn(ACTIONS, id)) {
      return fail(`${label}的代號不在白名單`);
    }
    const required = ACTIONS[id].required;
    const allowed = new Set(['id', ...Object.keys(required)]);
    for (const key of Object.keys(action)) {
      if (!allowed.has(key)) return fail(`${label}（${id}）有多餘欄位 ${key}`);
    }
    for (const [field, type] of Object.entries(required)) {
      if (!Object.hasOwn(action, field)) return fail(`${label}（${id}）缺少欄位 ${field}`);
      const value = action[field];
      if (type === 'plotList') {
        const problem = checkPlotList(value, `${label}（${id}）的 ${field}`);
        if (problem) return fail(problem);
      } else if (type === 'cropId') {
        if (typeof value !== 'string' || !Object.hasOwn(CROPS, value)) {
          return fail(`${label}（${id}）的 ${field} 不在作物清單`);
        }
      }
    }
  }
  return { ok: true };
}
