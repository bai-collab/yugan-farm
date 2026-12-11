// 語感農場：學生紀錄儲存介面（第一期空實作）
//
// 介面固定三個非同步函式，回傳值都是 { ok, error } 外形：
//   save(record)：整理成六個欄位後丟棄；不寫檔、不排隊、不連網。
//   status()：回報紀錄儲存是否啟用（第一期未啟用）。
//   sync()：預留給日後教師端觸發同步（第一期沒有同步按鈕，回報未啟用）。
//
// 第一期本檔不引入任何模組，也不保存任何資料。
// 日後在此介面後方接 Google 試算表或 Cloudflare 轉接器（各自實作相同的 save／status／sync）；
// 遊戲流程只呼叫 save，不直接碰本機檔案、試算表或雲端服務。

const STORAGE_DISABLED = 'STORAGE_DISABLED';

// 把一筆紀錄整理成六個欄位；沒有 studentCode 時為空字串。
function toStoredFields(record) {
  const source = record !== null && typeof record === 'object' ? record : {};
  return {
    studentCode: typeof source.studentCode === 'string' ? source.studentCode : '',
    inputSentence: source.inputSentence,
    parseResult: source.parseResult,
    languageFeatures: source.languageFeatures,
    needsClarification: source.needsClarification,
    timestamp: source.timestamp,
  };
}

export function createRecordStore() {
  return {
    async save(record) {
      // 整理成六個欄位後丟棄：結果不指派給任何變數，也不留在物件或模組裡。
      toStoredFields(record);
      return { ok: true, error: null };
    },
    async status() {
      return { ok: false, error: STORAGE_DISABLED, enabled: false };
    },
    async sync() {
      return { ok: false, error: STORAGE_DISABLED };
    },
  };
}
