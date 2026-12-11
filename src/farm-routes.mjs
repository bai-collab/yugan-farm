// 語感農場：學生句子與服務狀態路由（P3 骨架）
// 管線順序固定（P5、P7 只往掛載點填東西，不改順序）：
//   輸入過濾 → 解析（模擬用 parser；真模型用 liveParser）→ 輸出檢查
//   → 判定是否追問 → 呼叫一次 recordStore.save → 回應

import { MAX_INPUT_CHARS } from '../shared/action-definitions.mjs';
import { parseFallbackSentence } from './fallback-parser.mjs';
import { createRecordStore } from './record-store.mjs';

const MAX_BODY_BYTES = 8 * 1024;

// P7 已接上 parseFallbackSentence（src/fallback-parser.mjs，由 P4 撰寫）：模擬模式的預設解析器
const defaultParser = (inputSentence) => parseFallbackSentence(inputSentence);

// P5 填入輸入過濾
const defaultInputFilter = (sentence) => ({ ok: true, sentence });

// P5 填入輸出檢查
const defaultOutputCheck = (result) => ({ ok: true, result });

// P7 已接上儲存介面（src/record-store.mjs，第一期空實作）
const defaultRecordStore = createRecordStore();

const OUTPUT_REJECTED_MESSAGE = '這次我沒辦法好好回答，請換個說法再試一次。';

function sendJson(res, status, body) {
  const text = JSON.stringify(body);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(text),
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(text);
}

function sendError(res, status, code, message) {
  sendJson(res, status, { error: { code, message } });
}

// 讀取本文；超過上限回 { tooLarge: true }，不再累積。
function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    const declared = Number(req.headers['content-length']);
    if (Number.isFinite(declared) && declared > limit) {
      resolve({ tooLarge: true });
      return;
    }
    const chunks = [];
    let size = 0;
    let tooLarge = false;
    req.on('data', (chunk) => {
      if (tooLarge) return;
      size += chunk.length;
      if (size > limit) {
        tooLarge = true;
        chunks.length = 0;
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (tooLarge) resolve({ tooLarge: true });
      else resolve({ text: Buffer.concat(chunks).toString('utf8') });
    });
    req.on('error', reject);
  });
}

function respondTooLarge(req, res) {
  sendError(res, 400, 'BODY_TOO_LARGE', '送出的內容太多了，請只寫一句短短的話。');
  // 回應送完後切斷連線，避免繼續收下過大的本文。
  res.once('finish', () => req.destroy());
}

export function createFarmRoutes(deps = {}) {
  const mode = deps.mode === 'live' ? 'live' : 'mock';
  const inputFilter = deps.inputFilter ?? defaultInputFilter;
  const parser = deps.parser ?? defaultParser;
  const outputCheck = deps.outputCheck ?? defaultOutputCheck;
  const recordStore = deps.recordStore ?? defaultRecordStore;
  // P5 接上：模型呼叫（真模型解析）
  const liveParser = deps.liveParser;
  // P5 接上：教師路由（非學生路由）。P3 只留掛載點，不使用。
  const teacherRoutes = deps.teacherRoutes; // eslint-disable-line no-unused-vars

  async function handleCommand(req, res) {
    const contentType = String(req.headers['content-type'] ?? '').toLowerCase();
    if (!/^application\/json\s*(;|$)/.test(contentType)) {
      sendError(res, 400, 'BAD_CONTENT_TYPE', '送出的格式不對，請重新整理頁面再試一次。');
      return;
    }

    const body = await readBody(req, MAX_BODY_BYTES);
    if (body.tooLarge) {
      respondTooLarge(req, res);
      return;
    }

    let payload;
    try {
      payload = JSON.parse(body.text);
    } catch {
      sendError(res, 400, 'BAD_JSON', '送出的內容我看不懂，請重新整理頁面再試一次。');
      return;
    }
    if (payload === null || typeof payload !== 'object' || Array.isArray(payload)) {
      sendError(res, 400, 'BAD_JSON', '送出的內容我看不懂，請重新整理頁面再試一次。');
      return;
    }

    if (typeof payload.inputSentence !== 'string') {
      sendError(res, 400, 'MISSING_SENTENCE', '請先打一句話再送出喔。');
      return;
    }
    const sentence = payload.inputSentence.trim();
    if (sentence === '') {
      sendError(res, 400, 'EMPTY_SENTENCE', '請先打一句話再送出喔。');
      return;
    }
    if (Array.from(sentence).length > MAX_INPUT_CHARS) {
      sendError(res, 400, 'SENTENCE_TOO_LONG', `句子太長了，請用 ${MAX_INPUT_CHARS} 個字以內說說看。`);
      return;
    }
    const studentCode = typeof payload.studentCode === 'string' ? payload.studentCode : '';

    // 1. 輸入過濾（不通過：直接回白話訊息，不解析、不儲存）
    let filtered;
    try {
      filtered = await inputFilter(sentence);
    } catch {
      sendError(res, 500, 'FILTER_FAILED', '我這邊出了一點問題，請等一下再試一次。');
      return;
    }
    if (!filtered || filtered.ok !== true) {
      sendError(
        res,
        400,
        filtered?.code ?? 'INPUT_REJECTED',
        filtered?.message ?? '這句話我沒辦法處理，請換個說法再試一次。',
      );
      return;
    }
    const cleanSentence = typeof filtered.sentence === 'string' ? filtered.sentence : sentence;

    // 2. 解析（模擬模式用 parser；真模型模式用 liveParser）
    let parsed;
    try {
      if (mode === 'live') {
        if (typeof liveParser !== 'function') {
          sendError(res, 503, 'MODEL_NOT_READY', '小幫手還沒準備好，請請老師幫忙看看。');
          return;
        }
        parsed = await liveParser(cleanSentence);
      } else {
        parsed = await parser(cleanSentence);
      }
    } catch {
      sendError(res, 500, 'PARSE_FAILED', '我剛剛沒有處理成功，請再說一次。');
      return;
    }

    // 3. 輸出檢查（不通過：不儲存該結果，回固定白話提示）
    let checked;
    try {
      checked = await outputCheck(parsed);
    } catch {
      checked = { ok: false };
    }
    if (!checked || checked.ok !== true) {
      sendError(res, 422, checked?.code ?? 'OUTPUT_REJECTED', OUTPUT_REJECTED_MESSAGE);
      return;
    }
    const result = checked.result ?? parsed;

    // 4. 判定是否追問
    const needsClarification = !result.understood;

    // 5. 儲存一次；失敗不影響回應
    const record = {
      studentCode,
      inputSentence: cleanSentence,
      parseResult: result,
      languageFeatures: result.language_features,
      needsClarification,
      timestamp: new Date().toISOString(),
    };
    try {
      await recordStore.save(record);
    } catch {
      // 儲存失敗不影響學生玩遊戲
    }

    // 6. 回應（source 由後端填）
    sendJson(res, 200, {
      source: mode,
      understood: Boolean(result.understood),
      actions: result.actions ?? [],
      language_features: result.language_features ?? {},
      clarify_question: result.clarify_question ?? null,
    });
  }

  return async function farmRoutes(req, res) {
    const pathname = String(req.url ?? '/').split(/[?#]/)[0];
    if (!pathname.startsWith('/api/')) return false;

    if (pathname === '/api/farm/status') {
      if (req.method !== 'GET') {
        sendError(res, 405, 'METHOD_NOT_ALLOWED', '這個網址不能這樣使用。');
        return true;
      }
      sendJson(res, 200, { ready: true, source: mode });
      return true;
    }

    if (pathname === '/api/farm/command') {
      if (req.method !== 'POST') {
        sendError(res, 405, 'METHOD_NOT_ALLOWED', '這個網址不能這樣使用。');
        return true;
      }
      await handleCommand(req, res);
      return true;
    }

    sendError(res, 404, 'NOT_FOUND', '找不到這個網址。');
    return true;
  };
}
