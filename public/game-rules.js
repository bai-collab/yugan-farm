// 語感農場：遊戲規則（純邏輯，不碰 DOM、不用 three；瀏覽器與 Node 都能 import）
// 動作、作物、田地、上限一律取自共用定義；狀態每次都回傳新物件，不修改傳進來的。
// 瀏覽器網址：/game-rules.js 往上一層就是 /shared/（server 在 /shared/ 提供共用檔）。
import {
  ACTIONS,
  CROPS,
  CROP_IDS,
  INITIAL_SEEDS_PER_CROP,
  MAX_CONSECUTIVE_CLARIFY,
  PLOT_IDS,
  validateActionList,
} from '../shared/action-definitions.mjs';

// ---- 地塊狀態 ----
export const PLOT_STATUS = Object.freeze({
  EMPTY: 'empty', // 空地
  TILLED: 'tilled', // 已翻土
  PLANTED: 'planted', // 已播種（還沒澆水）
  GROWING: 'growing', // 生長中
  RIPE: 'ripe', // 成熟
});

export const STATUS_LABELS = Object.freeze({
  empty: '空地',
  tilled: '已翻土',
  planted: '已播種',
  growing: '生長中',
  ripe: '成熟',
});

// 給學生看的訊息種類：ok 做成功、hint 只是提醒（不算失敗）、blocked 做不到（會停下後面的動作）
export const MESSAGE_KIND = Object.freeze({ OK: 'ok', HINT: 'hint', BLOCKED: 'blocked' });

// ---- 建立遊戲 ----
export function createGame() {
  const seeds = {};
  const basket = {};
  for (const id of CROP_IDS) {
    seeds[id] = INITIAL_SEEDS_PER_CROP;
    basket[id] = 0;
  }
  return {
    day: 1,
    seeds,
    basket,
    plots: PLOT_IDS.map((id) => ({ id, status: PLOT_STATUS.EMPTY, crop: null, grown: 0 })),
  };
}

function cloneState(state) {
  return {
    day: state.day,
    seeds: { ...state.seeds },
    basket: { ...state.basket },
    plots: state.plots.map((p) => ({ ...p })),
  };
}

const cropName = (id) => CROPS[id].name;
const plotName = (id) => `第 ${id} 格`;
const joinPlots = (ids) => `第 ${ids.join('、')} 格`;
const msg = (kind, text) => ({ kind, text });
const getPlot = (state, id) => state.plots.find((p) => p.id === id);

// 給狀態面板：這格的文字說明
export function describePlot(plot) {
  const label = STATUS_LABELS[plot.status];
  if (plot.crop === null) return label;
  const crop = CROPS[plot.crop];
  if (plot.status === PLOT_STATUS.GROWING) return `${crop.name}・${label}（${plot.grown}/${crop.days} 天）`;
  return `${crop.name}・${label}`;
}

// 一個動作一次處理：回傳 { blocked: 字串|null, hints: [], oks: [], apply(state) }。
// 先檢查所有格子；blocked 非 null 就整個動作不做。
function planAction(state, action) {
  const name = ACTIONS[action.id].name;
  const plots = action.plots ? action.plots.map((id) => getPlot(state, id)) : [];
  const oks = [];
  const hints = [];

  switch (action.id) {
    case 'till': {
      const busy = plots.filter((p) => p.crop !== null);
      if (busy.length > 0) {
        const parts = busy.map((p) => `${plotName(p.id)}種著${cropName(p.crop)}`);
        return { blocked: `${parts.join('、')}，等收成再翻土吧。` };
      }
      const empty = plots.filter((p) => p.status === PLOT_STATUS.EMPTY);
      const already = plots.filter((p) => p.status === PLOT_STATUS.TILLED);
      if (already.length > 0) hints.push(`${joinPlots(already.map((p) => p.id))}已經翻過土了。`);
      if (empty.length > 0) oks.push(`${joinPlots(empty.map((p) => p.id))}翻好土了。`);
      return {
        hints,
        oks,
        apply(s) {
          for (const p of empty) getPlot(s, p.id).status = PLOT_STATUS.TILLED;
        },
      };
    }

    case 'plant': {
      const cropId = action.crop;
      const cn = cropName(cropId);
      const notReady = plots.filter((p) => p.status !== PLOT_STATUS.TILLED);
      if (notReady.length > 0) {
        const parts = notReady.map((p) => (p.crop !== null
          ? `${plotName(p.id)}已經種著${cropName(p.crop)}`
          : `${plotName(p.id)}還沒翻土`));
        return { blocked: `${parts.join('、')}，只有翻好土的田才能播種。` };
      }
      if (state.seeds[cropId] < plots.length) {
        return { blocked: `${cn}種子只剩 ${state.seeds[cropId]} 顆，不夠種 ${plots.length} 格田。` };
      }
      oks.push(`${joinPlots(plots.map((p) => p.id))}種下${cn}種子了。`);
      return {
        hints,
        oks,
        apply(s) {
          for (const p of plots) {
            const target = getPlot(s, p.id);
            target.status = PLOT_STATUS.PLANTED;
            target.crop = cropId;
            target.grown = 0;
          }
          s.seeds[cropId] -= plots.length;
        },
      };
    }

    case 'water': {
      const planted = plots.filter((p) => p.status === PLOT_STATUS.PLANTED);
      const growing = plots.filter((p) => p.status === PLOT_STATUS.GROWING);
      const empty = plots.filter((p) => p.status === PLOT_STATUS.EMPTY);
      const tilled = plots.filter((p) => p.status === PLOT_STATUS.TILLED);
      const ripe = plots.filter((p) => p.status === PLOT_STATUS.RIPE);
      if (growing.length > 0) hints.push(`${joinPlots(growing.map((p) => p.id))}已經澆過了。`);
      if (empty.length > 0) hints.push(`${joinPlots(empty.map((p) => p.id))}是空地，先翻土、播種再澆水喔。`);
      if (tilled.length > 0) hints.push(`${joinPlots(tilled.map((p) => p.id))}還沒播種，先播種再澆水喔。`);
      if (ripe.length > 0) hints.push(`${joinPlots(ripe.map((p) => p.id))}已經成熟了，不用澆水，可以收成。`);
      if (planted.length > 0) oks.push(`${joinPlots(planted.map((p) => p.id))}澆好水了，開始長大。`);
      return {
        hints,
        oks,
        apply(s) {
          for (const p of planted) getPlot(s, p.id).status = PLOT_STATUS.GROWING;
        },
      };
    }

    case 'harvest': {
      const notRipe = plots.filter((p) => p.status !== PLOT_STATUS.RIPE);
      if (notRipe.length > 0) {
        const parts = notRipe.map((p) => (p.crop !== null
          ? `${plotName(p.id)}的${cropName(p.crop)}還沒成熟`
          : `${plotName(p.id)}沒有作物可以收成`));
        return { blocked: `${parts.join('、')}。` };
      }
      const counts = {};
      for (const p of plots) counts[p.crop] = (counts[p.crop] ?? 0) + 1;
      const summary = Object.entries(counts).map(([c, n]) => `${n} 個${cropName(c)}`).join('、');
      oks.push(`${joinPlots(plots.map((p) => p.id))}收成了，籃子裡多了 ${summary}。`);
      return {
        hints,
        oks,
        apply(s) {
          for (const p of plots) {
            const target = getPlot(s, p.id);
            s.basket[target.crop] += 1;
            s.seeds[target.crop] += 1;
            target.status = PLOT_STATUS.EMPTY;
            target.crop = null;
            target.grown = 0;
          }
        },
      };
    }

    case 'sleep': {
      return { hints, oks: [], sleep: true, apply() {} }; // 睡覺的訊息要等睡完才知道，由外面處理
    }

    default:
      return { blocked: '這個動作我還不會做。' };
  }
}

// 睡覺：天數加 1；生長中的田累積天數加 1，達到作物天數就成熟；已播種未澆水的田不長。
function sleepOnce(state) {
  state.day += 1;
  const grownPlots = [];
  for (const p of state.plots) {
    if (p.status !== PLOT_STATUS.GROWING) continue;
    p.grown += 1;
    if (p.grown >= CROPS[p.crop].days) {
      p.status = PLOT_STATUS.RIPE;
      grownPlots.push(p);
    }
  }
  return grownPlots;
}

function stepLabel(index) {
  return `第 ${index + 1} 個動作`;
}

// 主要入口：依序執行動作清單。
// 回傳 { state, messages, slept, stopped, blockedIndex, doneCount }
//   state：新狀態（輸入的 state 不會被改）
//   messages：給學生看的白話訊息 [{ kind, text }]
//   slept：這一句有沒有睡覺（場景用來播天黑再天亮）
//   stopped：是否因為某個動作做不到而中途停下；blockedIndex 是那個動作的位置（0 起算），沒有就是 -1
//   doneCount：真的做成功（改了狀態）的動作數
export function applyActions(state, actions) {
  const check = validateActionList(actions);
  if (!check.ok) {
    return {
      state,
      messages: [msg(MESSAGE_KIND.BLOCKED, '這句話的動作我沒辦法安全地做，請換個說法再試一次。')],
      slept: false,
      stopped: true,
      blockedIndex: -1,
      doneCount: 0,
      rejected: true,
      rejectReason: check.reason,
    };
  }

  const next = cloneState(state);
  const messages = [];
  let slept = false;
  let doneCount = 0;
  let blockedIndex = -1;

  for (let i = 0; i < actions.length; i += 1) {
    const action = actions[i];
    const plan = planAction(next, action);
    if (plan.blocked) {
      blockedIndex = i;
      const rest = actions.length - i - 1;
      messages.push(msg(
        MESSAGE_KIND.BLOCKED,
        `${stepLabel(i)}「${ACTIONS[action.id].name}」做不到：${plan.blocked}`,
      ));
      if (rest > 0) messages.push(msg(MESSAGE_KIND.BLOCKED, `後面的 ${rest} 個動作先不做，請調整後再說一次。`));
      break;
    }
    if (plan.sleep) {
      const ripened = sleepOnce(next);
      slept = true;
      doneCount += 1;
      messages.push(msg(MESSAGE_KIND.OK, `睡了一覺，現在是第 ${next.day} 天。`));
      for (const p of ripened) {
        messages.push(msg(MESSAGE_KIND.OK, `${plotName(p.id)}的${cropName(p.crop)}成熟了，可以收成！`));
      }
      continue;
    }
    plan.apply(next);
    for (const text of plan.oks) messages.push(msg(MESSAGE_KIND.OK, text));
    for (const text of plan.hints) messages.push(msg(MESSAGE_KIND.HINT, text));
    if (plan.oks.length > 0) doneCount += 1;
  }

  return {
    state: next,
    messages,
    slept,
    stopped: blockedIndex >= 0,
    blockedIndex,
    doneCount,
  };
}

// ---- 追問與示範句 ----
// 連續追問第 n 次（n 從 1 起算）：前 MAX_CONSECUTIVE_CLARIFY 次溫和追問，之後改給固定示範句。
export function shouldShowDemo(consecutiveClarifyCount) {
  return consecutiveClarifyCount > MAX_CONSECUTIVE_CLARIFY;
}

const sideOf = (plotId) => (plotId <= 3 ? '左邊' : '右邊');

// 依目前最可能需要的動作挑一句示範句（句子都是備援解析器聽得懂的）
export function pickDemoSentence(state) {
  const find = (status) => state.plots.find((p) => p.status === status);
  const ripe = find(PLOT_STATUS.RIPE);
  if (ripe) return `收成${sideOf(ripe.id)}三格田。`;
  const planted = find(PLOT_STATUS.PLANTED);
  if (planted) return `${sideOf(planted.id)}三格田澆水。`;
  const tilled = find(PLOT_STATUS.TILLED);
  if (tilled) return `把蘿蔔種在${sideOf(tilled.id)}三格田。`;
  const empty = find(PLOT_STATUS.EMPTY);
  if (empty) return `${sideOf(empty.id)}三格田先翻土，再澆水。`;
  return '睡覺。';
}

// 輸入框旁常駐的示範句
export const HINT_SENTENCES = Object.freeze([
  '左邊三格田先翻土，再澆水。',
  '把蘿蔔種在右邊三格田。',
  '睡覺。',
  '收成左邊三格田。',
]);
