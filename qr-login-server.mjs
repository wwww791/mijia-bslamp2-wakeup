// 米家扫码登录 自动刷新二维码页面（本地 127.0.0.1 服务，无第三方依赖）
import http from 'node:http';
import fs from 'node:fs';
import { readFile } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const DATA = process.env.WAKE_DATA_DIR || path.join(ROOT, 'data');
const LIB_DIR = process.env.MIJIA_CLOUD_LIB || path.join(ROOT, 'mijia-cloud', 'scripts');
const CLI = path.join(LIB_DIR, 'mijia.mjs');
const QR = path.join(DATA, 'qr.png');
const PORT = Number(process.env.WAKE_QR_PORT || 27391);
fs.mkdirSync(DATA, { recursive: true });

let state = { status: 'starting', qrVersion: 0, expiresAt: null, error: null, ts: Date.now() };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function run(args, timeoutMs = 45000) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [CLI, ...args], { cwd: path.dirname(CLI), stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '', err = '';
    child.stdout.on('data', (d) => (out += d));
    child.stderr.on('data', (d) => (err += d));
    const t = setTimeout(() => { try { child.kill(); } catch {} }, timeoutMs);
    child.on('close', (code) => { clearTimeout(t); resolve({ code, out, err }); });
    child.on('error', (e) => { clearTimeout(t); resolve({ code: -1, out, err: String(e) }); });
  });
}

function parse(out) {
  const s = (out || '').trim();
  if (!s) return null;
  try { return JSON.parse(s); } catch {}
  const i = s.lastIndexOf('\n{');
  if (i >= 0) { try { return JSON.parse(s.slice(i + 1)); } catch {} }
  return null;
}

function setStatus(patch) { state = { ...state, ...patch, ts: Date.now() }; }

async function startLogin() {
  const r = await run(['auth', 'login', '--data-dir', DATA, '--out', QR, '--restart']);
  const j = parse(r.out);
  if (!j || !j.ok) {
    setStatus({ status: 'error', error: String(j?.error?.message || r.err || r.out || 'login failed').trim().slice(0, 300), expiresAt: null });
    return false;
  }
  if (j.result && j.result.authenticated) { setStatus({ status: 'authenticated', error: null, expiresAt: null }); return true; }
  setStatus({ status: 'pending', qrVersion: state.qrVersion + 1, expiresAt: j.result.expiresAt, error: null });
  console.log(`[${new Date().toLocaleTimeString('zh-CN')}] 新二维码 v${state.qrVersion}，过期 ${j.result.expiresAt}`);
  return true;
}

async function loop() {
  for (;;) {
    try {
      if (state.status === 'authenticated') { console.log(`[${new Date().toLocaleTimeString('zh-CN')}] LOGIN_OK`); await sleep(1500); process.exit(0); }
      const exp = state.expiresAt ? Date.parse(state.expiresAt) : 0;
      if (state.status !== 'pending' || exp - Date.now() < 12000) {
        await startLogin();
        if (state.status !== 'pending') { await sleep(2000); continue; }
      }
      const exp2 = DecodeExp(state.expiresAt);
      const wait = Math.min(10000, Math.max(2000, exp2 - Date.now() - 1500));
      const r = await run(['auth', 'poll', '--data-dir', DATA, '--wait', String(wait)], wait + 30000);
      const j = parse(r.out);
      if (j?.ok && j.result?.authenticated) { setStatus({ status: 'authenticated', error: null }); console.log(`[${new Date().toLocaleTimeString('zh-CN')}] 登录成功`); continue; }
      if (j?.ok && j.result?.status === 'pending') continue;
      // 过期或出错：下一轮重新发起登录
      setStatus({ status: 'pending', expiresAt: null });
      await sleep(300);
    } catch (e) {
      setStatus({ error: String(e?.message || e).slice(0, 300) });
      await sleep(2000);
    }
  }
}
function DecodeExp(iso) { const v = Date.parse(iso); return Number.isFinite(v) ? v : 0; }

const html = `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>米家扫码登录</title>
<style>
  body{margin:0;background:#0f1115;color:#e8eaed;font-family:system-ui,"Microsoft YaHei",sans-serif;display:flex;flex-direction:column;align-items:center;padding:14px}
  h1{font-size:18px;margin:4px 0 4px}
  .sub{color:#9aa0a6;font-size:12px;margin:0 0 10px;text-align:center;line-height:1.6}
  .qr{background:#fff;padding:10px;border-radius:12px}
  .qr img{display:block;width:300px;height:300px;image-rendering:pixelated}
  #status{margin-top:10px;font-size:14px;padding:6px 12px;border-radius:8px;background:#1c2128}
  .ok{background:#12341f!important;color:#7ee2a8}
  .err{background:#3a1c1c!important;color:#ff9a9a}
  #timer{color:#9aa0a6;font-size:12px;margin-top:6px;height:16px}
</style></head><body>
<h1>米家 App 扫码登录</h1>
<div class="sub">打开米家 App → 首页右上角「+」→「扫一扫」扫描下方二维码并确认。<br>二维码会自动刷新，一直扫到的都是最新有效的码。</div>
<div class="qr" id="qrbox"><img id="qr" alt="二维码加载中"></div>
<div id="status">等待二维码…</div>
<div id="timer"></div>
<script>
let ver = -1, exp = 0;
const img = document.getElementById('qr'), st = document.getElementById('status'), tm = document.getElementById('timer');
async function tick(){
  try {
    const r = await fetch('/status', {cache:'no-store'}); const s = await r.json();
    if (s.status === 'authenticated') {
      st.textContent = '✅ 登录成功，可以关闭本页'; st.className = 'ok';
      document.getElementById('qrbox').style.display = 'none'; tm.textContent = ''; return;
    }
    if (s.status === 'pending' && s.qrVersion !== ver) { ver = s.qrVersion; img.src = '/qr.png?v=' + ver + '&t=' + Date.now(); }
    if (s.status === 'pending') { st.textContent = '请用米家 App 扫码并确认登录'; st.className = ''; exp = Date.parse(s.expiresAt) || 0; }
    else if (s.status === 'error') { st.textContent = '出错了：' + (s.error || '未知'); st.className = 'err'; }
    else { st.textContent = '正在生成二维码…'; st.className = ''; }
    const left = exp ? Math.max(0, Math.round((exp - Date.now()) / 1000)) : 0;
    tm.textContent = exp ? ('本码剩余 ' + left + ' 秒' + (left < 20 ? '，马上自动刷新' : '')) : '';
  } catch (e) { st.textContent = '服务连接中断，稍后重试…'; st.className = 'err'; }
  setTimeout(tick, 1500);
}
img.onerror = () => { setTimeout(() => { img.src = '/qr.png?v=' + ver + '&t=' + Date.now(); }, 800); };
tick();
</script></body></html>`;

http.createServer(async (req, res) => {
  try {
    const u = new URL(req.url, 'http://127.0.0.1');
    if (u.pathname === '/status') {
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
      res.end(JSON.stringify(state)); return;
    }
    if (u.pathname === '/qr.png') {
      let buf = null;
      for (let i = 0; i < 6 && !buf; i++) { try { const b = await readFile(QR); if (b.length) buf = b; } catch {} if (!buf) await sleep(120); }
      if (!buf) { res.writeHead(404); res.end('no qr'); return; }
      res.writeHead(200, { 'content-type': 'image/png', 'cache-control': 'no-store' });
      res.end(buf); return;
    }
    if (u.pathname === '/') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
      res.end(html); return;
    }
    res.writeHead(404); res.end('not found');
  } catch (e) { res.writeHead(500); res.end('err'); }
}).listen(PORT, '127.0.0.1', () => {
  console.log('QR login server: http://127.0.0.1:' + PORT + '/');
  loop();
});
