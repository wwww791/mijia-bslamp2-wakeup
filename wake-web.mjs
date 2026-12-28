#!/usr/bin/env node
// 光唤醒 Web 服务（手机 / 电脑共用）：静态页面 + JSON API + 内置扫码登录。
// 用法：node wake-web.mjs [--port 8787] [--host 127.0.0.1] [--key 口令]
// 说明：后端 wake-api.mjs 的每个请求单独起一个子进程（Node 22+，无安装依赖）。
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const APP_DIR = path.dirname(fileURLToPath(import.meta.url));
const WEB_DIR = path.join(APP_DIR, 'web');
const API = path.join(APP_DIR, 'wake-api.mjs');

function arg(name, def) {
  const i = process.argv.indexOf('--' + name);
  return i >= 0 && process.argv[i + 1] !== undefined ? process.argv[i + 1] : def;
}

const PORT = Number(arg('port', process.env.WAKE_WEB_PORT || 8787));
const HOST = arg('host', process.env.WAKE_WEB_HOST || '127.0.0.1');
const KEY = arg('key', process.env.WAKE_WEB_KEY || '');

const DATA_DIR = process.env.WAKE_DATA_DIR || path.join(APP_DIR, 'data');
const LIB_DIR = process.env.MIJIA_CLOUD_LIB || path.join(APP_DIR, 'mijia-cloud', 'scripts');
const CLI = path.join(LIB_DIR, 'mijia.mjs');
const QR_FILE = path.join(DATA_DIR, 'web-qr.png');

function childEnv() {
  return { ...process.env, WAKE_DATA_DIR: DATA_DIR, MIJIA_CLOUD_LIB: LIB_DIR };
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------------- 通用工具 ----------------
function sendJson(res, code, obj) {
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(obj));
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let b = '';
    req.on('data', (d) => {
      b += d;
      if (b.length > 2_000_000) { reject(new Error('请求体过大')); req.destroy(); }
    });
    req.on('end', () => { try { resolve(b ? JSON.parse(b) : {}); } catch { reject(new Error('请求 JSON 无法解析')); } });
    req.on('error', reject);
  });
}

function parseLastJson(text) {
  const t = String(text ?? '').trim();
  if (!t) return null;
  try { return JSON.parse(t); } catch {}
  const lines = t.split(/\r?\n/);
  for (let i = lines.length - 1; i >= 0; i--) {
    const s = lines[i].trim();
    if (!s.startsWith('{')) continue;
    try { return JSON.parse(s); } catch {}
  }
  return null;
}

function checkKey(req, u) {
  if (!KEY) return true;
  return req.headers['x-key'] === KEY || u.searchParams.get('k') === KEY;
}

// ---------------- 静态文件 ----------------
const STATIC = {
  '/app.js': ['app.js', 'text/javascript; charset=utf-8'],
  '/style.css': ['style.css', 'text/css; charset=utf-8'],
  '/manifest.webmanifest': ['manifest.webmanifest', 'application/manifest+json; charset=utf-8'],
  '/sw.js': ['sw.js', 'text/javascript; charset=utf-8'],
  '/icons/icon-192.png': ['icons/icon-192.png', 'image/png'],
  '/icons/icon-512.png': ['icons/icon-512.png', 'image/png'],
  '/favicon.ico': ['icons/icon-192.png', 'image/png'],
};

function serveFile(res, rel, type) {
  fs.readFile(path.join(WEB_DIR, rel), (e, buf) => {
    if (e) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); return res.end('404 ' + rel); }
    res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-cache' });
    res.end(buf);
  });
}

// ---------------- 直接等结果的后端调用（用于 /api/state） ----------------
function runApi(cmd, input = {}, timeoutMs = 120000) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [API, cmd, JSON.stringify(input)], { cwd: APP_DIR, env: childEnv(), windowsHide: true });
    let out = '', err = '', finished = false;
    const timer = setTimeout(() => { try { child.kill(); } catch {} }, timeoutMs);
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { err += d; });
    child.on('error', (e) => {
      clearTimeout(timer);
      if (finished) return;
      finished = true;
      resolve({ ok: false, exit: -1, logs: [], result: { ok: false, error: '无法启动后端：' + e.message } });
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (finished) return;
      finished = true;
      const logs = err.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
      const result = parseLastJson(out) || { ok: false, error: '后端没有返回结果：' + (out.slice(0, 200) || err.slice(-200) || ('退出码 ' + code)) };
      resolve({ ok: true, exit: code, logs, result });
    });
  });
}

// ---------------- 任务（异步执行 + 轮询日志） ----------------
const JOBS = new Map();
const JOB_CMD = new Set(['preview', 'apply', 'delete', 'saveconfig', 'retune', 'defaults']);
let jobSeq = 0;

async function handleJobStart(req, res) {
  const body = await readBody(req);
  const cmd = body?.cmd;
  const input = body?.input ?? {};
  if (!JOB_CMD.has(cmd)) return sendJson(res, 400, { ok: false, error: '不允许的命令：' + cmd });
  const id = 'j' + (++jobSeq) + '-' + Date.now().toString(36);
  const job = { id, cmd, logs: [], result: null, exit: null, done: false, ts: Date.now() };
  JOBS.set(id, job);

  const child = spawn(process.execPath, [API, cmd, JSON.stringify(input)], { cwd: APP_DIR, env: childEnv(), windowsHide: true });
  let out = '', errBuf = '';
  child.stdout.on('data', (d) => { out += d; });
  child.stderr.on('data', (d) => {
    errBuf += d;
    let i;
    while ((i = errBuf.indexOf('\n')) >= 0) {
      const line = errBuf.slice(0, i).replace(/\r$/, '');
      errBuf = errBuf.slice(i + 1);
      if (line.trim()) job.logs.push(line);
    }
  });
  child.on('error', (e) => {
    job.logs.push('无法启动后端：' + e.message);
    job.result = { ok: false, error: '无法启动后端：' + e.message };
    job.exit = -1;
    job.done = true;
  });
  child.on('close', (code) => {
    if (errBuf.trim()) job.logs.push(errBuf.trim());
    job.result = parseLastJson(out) || { ok: false, error: '后端没有返回结果' };
    job.exit = code;
    job.done = true;
  });

  for (const [k, j] of JOBS) if (j.done && Date.now() - j.ts > 3600_000) JOBS.delete(k);
  sendJson(res, 200, { ok: true, id });
}

function handleJobGet(res, u) {
  const id = u.searchParams.get('id');
  const job = JOBS.get(id);
  if (!job) return sendJson(res, 404, { ok: false, error: '任务不存在（可能已过期）' });
  sendJson(res, 200, { ok: true, job: { id: job.id, done: job.done, exit: job.exit, logs: job.logs, result: job.result } });
}

// ---------------- 扫码登录（内置循环，自动换码） ----------------
let login = { status: 'idle', qrVersion: 0, expiresAt: null, error: null };
let loginRunning = false;

function runCli(args, timeoutMs = 60000) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [CLI, ...args], { cwd: LIB_DIR, env: childEnv(), windowsHide: true });
    let out = '', err = '', timedOut = false;
    const timer = setTimeout(() => { timedOut = true; try { child.kill(); } catch {} }, timeoutMs);
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { err += d; });
    child.on('error', (e) => { clearTimeout(timer); resolve({ ok: false, error: '无法启动命令：' + e.message }); });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (timedOut) return resolve({ ok: false, error: '命令超时' });
      const r = parseLastJson(out);
      if (r) resolve(r);
      else resolve({ ok: false, error: (err.trim() || out.trim() || ('退出码 ' + code)).slice(0, 500) });
    });
  });
}

async function loginLoop() {
  loginRunning = true;
  let expiresAt = 0;
  try {
    for (;;) {
      if (login.status === 'authenticated') break;
      if (login.status !== 'pending' || !expiresAt || expiresAt - Date.now() < 12000) {
        const j = await runCli(['auth', 'login', '--data-dir', DATA_DIR, '--out', QR_FILE, '--restart']);
        const jr = j?.result || j;
        if (j?.ok && jr?.authenticated) {
          login = { status: 'authenticated', qrVersion: login.qrVersion, expiresAt: null, error: null };
          break;
        }
        if (!j?.ok) {
          login = { status: 'error', qrVersion: login.qrVersion, expiresAt: null, error: String(j?.error || jr?.error || '生成二维码失败') };
          await sleep(3000);
          continue;
        }
        expiresAt = Date.parse(jr?.expiresAt || '') || (Date.now() + 120000);
        login = { status: 'pending', qrVersion: login.qrVersion + 1, expiresAt: new Date(expiresAt).toISOString(), error: null };
      }
      const wait = Math.min(10000, Math.max(2000, expiresAt - Date.now() - 1500));
      const p = await runCli(['auth', 'poll', '--data-dir', DATA_DIR, '--wait', String(wait)], wait + 30000);
      const pr = p?.result || p;
      if (p?.ok && pr?.authenticated) {
        login = { status: 'authenticated', qrVersion: login.qrVersion, expiresAt: null, error: null };
        break;
      }
      if (p?.ok && pr?.status === 'pending') continue;
      // 过期 / 出错 → 下一轮重新生成二维码
      expiresAt = 0;
      login = { ...login, status: 'pending', expiresAt: null };
      await sleep(400);
    }
  } catch (e) {
    login = { status: 'error', qrVersion: login.qrVersion, expiresAt: null, error: e?.message || String(e) };
  } finally {
    loginRunning = false;
  }
}

function startLogin() {
  if (!loginRunning) {
    login = { status: 'idle', qrVersion: login.qrVersion, expiresAt: null, error: null };
    loginLoop();
  }
  return login;
}

async function serveQr(res) {
  for (let i = 0; i < 10; i++) {
    try {
      const b = await fs.promises.readFile(QR_FILE);
      res.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'no-store' });
      return res.end(b);
    } catch { await sleep(150); }
  }
  res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
  res.end('qr not ready');
}

// ---------------- 路由 ----------------
const server = http.createServer(async (req, res) => {
  try {
    const u = new URL(req.url, 'http://localhost');
    const p = u.pathname;
    if (req.method === 'GET' && (p === '/' || p === '/index.html')) return serveFile(res, 'index.html', 'text/html; charset=utf-8');
    if (req.method === 'GET' && STATIC[p]) return serveFile(res, STATIC[p][0], STATIC[p][1]);
    if (p.startsWith('/api/')) {
      if (!checkKey(req, u)) return sendJson(res, 401, { ok: false, error: '口令不正确' });
      if (p === '/api/state' && req.method === 'GET') {
        const r = await runApi('state', {});
        return sendJson(res, 200, r);
      }
      if (p === '/api/job' && req.method === 'POST') return await handleJobStart(req, res);
      if (p === '/api/job' && req.method === 'GET') return handleJobGet(res, u);
      if (p === '/api/login' && req.method === 'POST') return sendJson(res, 200, { ok: true, ...startLogin() });
      if (p === '/api/login' && req.method === 'GET') return sendJson(res, 200, { ok: true, ...login });
      if (p === '/api/qr.png' && req.method === 'GET') return await serveQr(res);
    }
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('404');
  } catch (e) {
    try { sendJson(res, 500, { ok: false, error: e?.message || String(e) }); } catch {}
  }
});

server.on('error', (e) => {
  console.error('启动失败：' + e.message);
  process.exit(1);
});

server.listen(PORT, HOST, () => {
  const suffix = KEY ? '?k=' + encodeURIComponent(KEY) : '';
  console.log('光唤醒 Web 已启动：');
  console.log(`  本机：http://127.0.0.1:${PORT}/${suffix}`);
  if (HOST === '0.0.0.0') {
    for (const [name, list] of Object.entries(os.networkInterfaces())) {
      for (const a of list || []) {
        if (a.family === 'IPv4' && !a.internal) console.log(`  局域网（${name}）：http://${a.address}:${PORT}/${suffix}`);
      }
    }
    console.log('  提示：局域网访问时建议加 --key 口令，或改用 --host 127.0.0.1 只让本机访问。');
  }
  console.log(`  数据目录：${DATA_DIR}`);
  console.log('  Ctrl+C 停止');
});
