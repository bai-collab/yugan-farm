// 語感農場：學生頁主程式
// 遊戲狀態只留在瀏覽器記憶體，重新整理就重來（不用 localStorage）。
import { CROPS, CROP_IDS, MAX_INPUT_CHARS } from '../shared/action-definitions.mjs';
import {
  HINT_SENTENCES,
  MESSAGE_KIND,
  applyActions,
  createGame,
  describePlot,
  pickDemoSentence,
  shouldShowDemo,
} from './game-rules.js';

const $ = (id) => document.getElementById(id);
const els = {
  host: $('scene-host'),
  fail: $('scene-fail'),
  badge: $('mode-badge'),
  day: $('day-num'),
  seeds: $('seeds-text'),
  basket: $('basket-text'),
  plots: $('plots'),
  log: $('log'),
  hints: $('hints'),
  bubble: $('bubble'),
  input: $('sentence'),
  counter: $('counter'),
  send: $('send'),
};

let game = createGame();
let scene = null; // Three.js 場景；載入失敗時維持 null，只用文字面板
let consecutiveClarify = 0; // 連續「沒聽懂」的次數；成功聽懂就歸零（由前端計算）
let busy = false;
let composing = false; // 注音等輸入法組字中

const charCount = (text) => Array.from(text).length;

// ---- 畫面更新 ----
function itemsText(map, cls) {
  return CROP_IDS.map((id) => `<span class="item">${CROPS[id].name} <span class="${cls}">${map[id]}</span></span>`).join('');
}

function renderPanel() {
  els.day.textContent = String(game.day);
  els.seeds.innerHTML = itemsText(game.seeds, 'num');
  els.basket.innerHTML = itemsText(game.basket, 'num');
  for (const plot of game.plots) {
    const card = els.plots.querySelector(`[data-plot="${plot.id}"]`);
    card.dataset.status = plot.status;
    card.querySelector('.plot-text').textContent = describePlot(plot);
  }
  if (scene) scene.update(game);
}

function buildStaticParts() {
  // 六格卡片：左排 1、2、3，右排 4、5、6（CSS 用 grid-auto-flow: column 排列）
  for (const plot of game.plots) {
    const card = document.createElement('div');
    card.className = 'plot-card';
    card.dataset.plot = String(plot.id);
    card.innerHTML = `<span class="plot-no">${plot.id}</span><span class="plot-text"></span>`;
    els.plots.appendChild(card);
  }
  for (const sentence of HINT_SENTENCES) {
    const span = document.createElement('span');
    span.className = 'hint';
    span.textContent = sentence;
    els.hints.appendChild(span);
  }
}

function addLog(kind, text) {
  const li = document.createElement('li');
  li.className = kind;
  li.textContent = text;
  els.log.appendChild(li);
  while (els.log.children.length > 60) els.log.removeChild(els.log.firstChild);
  els.log.scrollTop = els.log.scrollHeight;
}

function setBubble(text, kind = '') {
  els.bubble.textContent = text;
  els.bubble.className = kind;
}

function updateCounter() {
  const left = MAX_INPUT_CHARS - charCount(els.input.value.trim());
  els.counter.textContent = left >= 0 ? `剩 ${left} 字` : `多了 ${-left} 字`;
  els.counter.classList.toggle('over', left < 0);
}

function setBusy(value) {
  busy = value;
  els.send.disabled = value;
}

function showMode(source) {
  els.badge.hidden = source !== 'mock';
}

// ---- 送出 ----
async function submit() {
  if (busy) return;
  const sentence = els.input.value.trim();
  if (sentence === '') {
    setBubble('請先打一句話再送出喔。', 'ask');
    return;
  }
  if (charCount(sentence) > MAX_INPUT_CHARS) {
    setBubble(`句子太長了，請用 ${MAX_INPUT_CHARS} 個字以內說說看。`, 'ask');
    return;
  }

  setBusy(true);
  setBubble('小幫手想一想……');
  addLog('you', `你說：${sentence}`);

  let data;
  try {
    const res = await fetch('/api/farm/command', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ inputSentence: sentence }),
    });
    data = await res.json();
    if (!res.ok || data.error) {
      const text = data?.error?.message ?? '這次沒有成功，請再說一次。';
      setBubble(text, 'blocked');
      addLog('blocked', text);
      setBusy(false);
      return;
    }
  } catch {
    const text = '連不上遊戲小幫手，請請老師幫忙看看。';
    setBubble(text, 'blocked');
    addLog('blocked', text);
    setBusy(false);
    return;
  }

  showMode(data.source);
  els.input.value = '';
  updateCounter();

  if (data.understood === true) {
    consecutiveClarify = 0;
    const result = applyActions(game, data.actions);
    game = result.state;
    renderPanel();
    if (result.slept && scene) scene.playSleep();
    for (const m of result.messages) addLog(m.kind, m.text);
    const blocked = result.messages.filter((m) => m.kind === MESSAGE_KIND.BLOCKED);
    const shown = blocked.length > 0 ? blocked : result.messages;
    setBubble(
      shown.map((m) => m.text).join(' ') || '好的！',
      blocked.length > 0 ? 'blocked' : '',
    );
  } else {
    // 判斷是否追問只看 understood，不看 clarify_question 是否為空
    consecutiveClarify += 1;
    let text;
    if (shouldShowDemo(consecutiveClarify)) {
      text = `我還是沒聽懂。可以這樣說：${pickDemoSentence(game)}`;
    } else {
      text = data.clarify_question || '我還沒聽懂，可以再說一次嗎？';
    }
    setBubble(text, 'ask');
    addLog('ask', text);
  }

  setBusy(false);
  els.input.focus();
}

// ---- 注音（輸入法）組字：組字或選字期間按 Enter 不送出 ----
els.input.addEventListener('compositionstart', () => { composing = true; });
els.input.addEventListener('compositionend', () => { composing = false; updateCounter(); });
els.input.addEventListener('keydown', (event) => {
  if (event.key !== 'Enter') return;
  // isComposing：組字中；keyCode 229：部分瀏覽器（如 Safari）在 compositionend 之後才送出的那個 Enter
  if (event.isComposing || composing || event.keyCode === 229) return;
  event.preventDefault();
  submit();
});
els.input.addEventListener('input', updateCounter);
els.send.addEventListener('click', submit);

// ---- 3D 場景（失敗不影響遊戲）----
const SCENE_TIMEOUT_MS = 10000;

function showSceneFailure() {
  els.fail.hidden = false;
}

async function initScene() {
  const timer = setTimeout(showSceneFailure, SCENE_TIMEOUT_MS);
  try {
    const mod = await import('./farm-scene.js');
    const created = mod.createFarmScene(els.host);
    clearTimeout(timer);
    scene = created;
    els.fail.hidden = true; // 慢但最後成功
    scene.update(game);
  } catch (err) {
    clearTimeout(timer);
    console.warn('3D 畫面載入失敗：', err);
    showSceneFailure();
  }
}

async function initStatus() {
  try {
    const res = await fetch('/api/farm/status');
    if (res.ok) showMode((await res.json()).source);
  } catch {
    // 狀態查不到不影響遊戲
  }
}

buildStaticParts();
renderPanel();
updateCounter();
addLog('ask', '歡迎來到語感農場！田有 6 格，左邊是 1、2、3，右邊是 4、5、6。');
initScene();
initStatus();
els.input.focus();
