// 語感農場：本機服務（只用 Node 內建模組，只監聽 127.0.0.1）
import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createFarmRoutes } from './src/farm-routes.mjs';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const HOST = '127.0.0.1'; // 區網監聽由 P5 之後處理，這裡不得改成 0.0.0.0
const DEFAULT_PORT = 4317;

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
};

// 沒金鑰、或有 --mock 旗標 → 模擬模式；其餘 → 真模型模式。
export function resolveMode({ argv = [], hasKey = false } = {}) {
  if (argv.includes('--mock') || !hasKey) return 'mock';
  return 'live';
}

function sendNotFound(res) {
  const text = '找不到這個網頁。';
  res.writeHead(404, {
    'Content-Type': 'text/plain; charset=utf-8',
    'Content-Length': Buffer.byteLength(text),
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(text);
}

// 把網址路徑對應到 rootDir 內的檔案；解析後不在 rootDir 內就回 null。
function resolveInside(rootDir, urlPath) {
  let decoded;
  try {
    decoded = decodeURIComponent(urlPath);
  } catch {
    return null;
  }
  if (decoded.includes('\0')) return null;
  const root = path.resolve(rootDir);
  const target = path.resolve(root, '.' + (decoded.startsWith('/') ? decoded : '/' + decoded));
  if (target !== root && !target.startsWith(root + path.sep)) return null;
  return target;
}

async function serveFile(rootDir, urlPath, req, res) {
  const target = resolveInside(rootDir, urlPath);
  if (!target) return sendNotFound(res);
  let data;
  try {
    const stat = await fs.stat(target);
    if (!stat.isFile()) return sendNotFound(res);
    data = await fs.readFile(target);
  } catch {
    return sendNotFound(res);
  }
  const type = MIME_TYPES[path.extname(target).toLowerCase()] ?? 'application/octet-stream';
  res.writeHead(200, {
    'Content-Type': type,
    'Content-Length': data.length,
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(req.method === 'HEAD' ? undefined : data);
}

// options: { mode, argv, publicDir, sharedDir, routeDeps }
// 回傳 { server, start(port), close(), mode }；start 回傳實際埠號（port 0 = 隨機埠）。
export function createFarmServer(options = {}) {
  // P5 接上教師設定的金鑰判斷（目前一律視為沒有金鑰）
  const mode = options.mode ?? resolveMode({ argv: options.argv ?? [], hasKey: false });
  const publicDir = options.publicDir ?? path.join(ROOT, 'public');
  const sharedDir = options.sharedDir ?? path.join(ROOT, 'shared');
  const farmRoutes = createFarmRoutes({ ...(options.routeDeps ?? {}), mode });

  const server = http.createServer(async (req, res) => {
    try {
      if (await farmRoutes(req, res)) return;

      if (req.method !== 'GET' && req.method !== 'HEAD') {
        res.writeHead(405, { Allow: 'GET, HEAD' });
        res.end();
        return;
      }
      const urlPath = String(req.url ?? '/').split(/[?#]/)[0];
      if (urlPath.startsWith('/shared/')) {
        await serveFile(sharedDir, urlPath.slice('/shared'.length), req, res);
      } else {
        await serveFile(publicDir, urlPath === '/' ? '/index.html' : urlPath, req, res);
      }
    } catch {
      if (!res.headersSent) {
        res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
      }
      res.end('伺服器出了一點問題。');
    }
  });

  return {
    server,
    mode,
    start(port = DEFAULT_PORT) {
      return new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(port, HOST, () => {
          server.off('error', reject);
          resolve(server.address().port);
        });
      });
    },
    close() {
      return new Promise((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections?.();
      });
    },
  };
}

function parsePort(value) {
  if (value === undefined || value === '') return DEFAULT_PORT;
  const port = Number(value);
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    throw new Error(`PORT 不是有效的埠號：${value}`);
  }
  return port;
}

async function main() {
  const farm = createFarmServer({ argv: process.argv.slice(2) });
  try {
    const port = await farm.start(parsePort(process.env.PORT));
    console.log(`語感農場已啟動（${farm.mode === 'mock' ? '模擬模式' : '真模型模式'}）：http://${HOST}:${port}/`);
  } catch (err) {
    console.error(
      err.code === 'EADDRINUSE'
        ? '埠號已被佔用，請關閉另一個語感農場，或用 PORT 環境變數換一個埠號。'
        : `啟動失敗：${err.message}`,
    );
    process.exit(1);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
