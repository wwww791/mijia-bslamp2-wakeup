'use strict';
// 光唤醒 Web 前端：手机 / 电脑共用。纯静态，无依赖。
const KEY = new URLSearchParams(location.search).get('k') || localStorage.getItem('wake.key') || '';
if (new URLSearchParams(location.search).get('k')) localStorage.setItem('wake.key', KEY);

const $ = (id) => document.getElementById(id);
const DAYCHAR = ['', '一', '二', '三', '四', '五', '六', '日'];
let S = null, CFG = null;
let addSel = new Set(), addLast = null, delSel = new Set();
let loginTimer = null, loginVer = -1;
let refreshing = false;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
const pad2 = (n) => String(n).padStart(2, '0');

function hdrs(extra) {
  const h = Object.assign({}, extra || {});
  if (KEY) h['X-Key'] = KEY;
  return h;
}
async function apiGet(url) {
  const r = await fetch(url, { headers: hdrs(), cache: 'no-store' });
  if (r.status === 401) throw new Error('口令不正确（检查地址里的 ?k=）');
  return await r.json();
}
async function apiPost(url, body) {
  const r = await fetch(url, {
    method: 'POST',
    headers: hdrs({ 'Content-Type': 'application/json' }),
    body: JSON.stringify(body || {})
  });
  if (r.status === 401) throw new Error('口令不正确（检查地址里的 ?k=）');
  return await r.json();
}

function log(line) {
  const el = $('log');
  const t = new Date().toLocaleTimeString('zh-CN', { hour12: false });
  el.textContent += `[${t}] ${line}\n`;
  if (el.textContent.length > 24000) el.textContent = el.textContent.slice(-18000);
  el.scrollTop = el.scrollHeight;
}

async function runJob(cmd, input, onLog) {
  const j = await apiPost('/api/job', { cmd, input });
  if (!j.ok) throw new Error(j.error || '无法启动任务');
  const id = j.id;
  let seen = 0;
  const t0 = Date.now();
  for (;;) {
    const r = await apiGet('/api/job?id=' + encodeURIComponent(id));
    if (!r.ok) throw new Error(r.error || '任务查询失败');
    const job = r.job;
    if (job.logs && job.logs.length > seen) {
      for (let i = seen; i < job.logs.length; i++) if (onLog) onLog(job.logs[i]);
      seen = job.logs.length;
    }
    if (job.done) return job;
    if (Date.now() - t0 > 20 * 60 * 1000) throw new Error('任务超时（20 分钟）');
    await sleep(700);
  }
}

function showSheet(id) { $(id).hidden = false; }
function closeSheet(id) { $(id).hidden = true; }

// ---------------- 状态与渲染 ----------------
async function refreshState() {
  if (refreshing) return;
  refreshing = true;
  try {
    const j = await apiGet('/api/state');
    const res = j.result || {};
    if (res.ok) {
      S = res;
      CFG = res.config || CFG;
      render();
      hideLogin();
      log(`已刷新：${S.days.length} 天有唤醒 · ${S.groups.length} 组 · ${S.total} 条自动化（启用 ${S.enabled} 条）。`);
    } else if (/登录/.test(String(res.error || ''))) {
      showLogin();
    } else {
      log('刷新失败：' + (res.error || '未知错误'));
    }
  } catch (e) {
    log('刷新失败：' + e.message);
  } finally {
    refreshing = false;
  }
}

function paramsText(cfg) {
  if (!cfg) return '';
  const day = cfg.dayCt > 0 ? `+${cfg.dayCtAfter} 分钟 ${cfg.dayCt}K` : '不切色温';
  const off = cfg.offAfter > 0 ? `+${cfg.offAfter} 分钟关灯` : '不关灯';
  return `渐亮 ${cfg.steps} 档 · 每 ${cfg.interval} 分钟 · ${cfg.start}% → ${cfg.end}% · 渐亮色温 ${cfg.warm}K · 起床后 ${day} · ${off}`;
}

function nextWakeText() {
  if (!S) return '';
  if (!S.groups.length) return '还没有设置唤醒';
  const n = S.next;
  if (n) {
    const wd = '周' + DAYCHAR[n.weekday === 0 ? 7 : n.weekday];
    const prefix = n.dayOffset === 0 ? '今天' : n.dayOffset === 1 ? '明天' : `${Number(n.date.slice(5, 7))}月${Number(n.date.slice(8, 10))}日`;
    const tag = n.holidayFilter === 'cn_workday' ? ' · 节假日跳过' : n.holidayFilter === 'cn_freeday' ? ' · 仅节假日' : '';
    return `下次唤醒：${prefix} ${n.wake}（${wd}${tag}）`;
  }
  // 旧版后端没有 next 字段时退回按周几计算
  const now = new Date();
  const today = now.getDay() === 0 ? 7 : now.getDay();
  let best = null;
  for (const g of S.groups) {
    const [h, m] = g.wake.split(':').map(Number);
    for (const d of g.days || []) {
      let diff = (d - today + 7) % 7;
      const t = new Date(now.getFullYear(), now.getMonth(), now.getDate() + diff, h, m, 0, 0);
      if (t <= now) t.setDate(t.getDate() + 7);
      if (!best || t < best.t) best = { t, g };
    }
  }
  if (!best) return '';
  const t = best.t;
  const dayDiff = Math.round(
    (new Date(t.getFullYear(), t.getMonth(), t.getDate()) - new Date(now.getFullYear(), now.getMonth(), now.getDate())) / 86400000
  );
  const wd = '周' + DAYCHAR[t.getDay() === 0 ? 7 : t.getDay()];
  const hhmm = `${pad2(t.getHours())}:${pad2(t.getMinutes())}`;
  if (dayDiff === 0) return `下次唤醒：今天 ${hhmm}（${wd}）`;
  if (dayDiff === 1) return `下次唤醒：明天 ${hhmm}（${wd}）`;
  return `下次唤醒：${wd} ${hhmm}`;
}

function render() {
  if (!S) return;
  $('summary').textContent = `${S.days.length} 天有唤醒 · ${S.groups.length} 组 · ${S.total} 条`;
  $('devstate').textContent = S.device?.name ? `${S.device.name} ${S.device.online ? '在线' : '离线'}` : '未找到设备';
  $('dot').className = 'dot ' + (S.device?.online ? 'on' : 'off');
  $('nextwake').textContent = nextWakeText();

  const today = new Date().getDay() === 0 ? 7 : new Date().getDay();
  const box = $('days');
  box.innerHTML = '';
  for (let d = 1; d <= 7; d++) {
    const gs = S.groups.filter((g) => (g.days || []).includes(d));
    const el = document.createElement('button');
    el.className = 'day' + (d === today ? ' today' : '');
    el.type = 'button';
    el.onclick = () => openAdd(d);
    const chips = gs.length
      ? gs.map((g) => `<span class="chip">${esc(g.wake)}</span>`).join('')
      : '<span class="chip none">—</span>';
    const foot = gs.length ? `${gs.length} 组 · ${gs.reduce((n, g) => n + g.count, 0)} 条` : '未设置';
    el.innerHTML = `<div class="dname">周${DAYCHAR[d]}${d === today ? '<em>今天</em>' : ''}</div><div class="chips">${chips}</div><div class="dfoot">${foot}</div>`;
    box.appendChild(el);
  }
  $('paramsline').textContent = paramsText(CFG);
}

// ---------------- 周几 pills ----------------
function renderPills(elId, set) {
  const el = $(elId);
  el.innerHTML = '';
  for (let d = 1; d <= 7; d++) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'pill' + (set.has(d) ? ' on' : '');
    b.textContent = '周' + DAYCHAR[d];
    b.onclick = () => {
      if (set.has(d)) set.delete(d); else set.add(d);
      renderPills(elId, set);
    };
    el.appendChild(b);
  }
}

// ---------------- 添加 / 修改 ----------------
function openAdd(presetDay) {
  addSel = new Set(presetDay ? [presetDay] : []);
  addLast = null;
  $('add-time').value = '';
  $('add-preview').hidden = true;
  $('add-preview').textContent = '';
  $('add-msg').textContent = '';
  $('add-write').disabled = true;
  renderPills('add-days', addSel);
  showSheet('ov-add');
  setTimeout(() => $('add-time').focus(), 80);
}

async function doAddPreview() {
  const days = [...addSel].sort((a, b) => a - b);
  const times = $('add-time').value.trim();
  if (!days.length) { $('add-msg').textContent = '请至少勾选一天'; return; }
  if (!times) { $('add-msg').textContent = '请填写时间，例如：早上7点, 下午2点'; return; }
  $('add-msg').textContent = '正在计算预览…';
  $('add-write').disabled = true;
  try {
    const job = await runJob('preview', { days, times }, (ln) => log(ln));
    const r = job.result || {};
    if (!r.ok) { $('add-msg').textContent = '预览失败：' + (r.error || '未知错误'); return; }
    let txt = `将创建 ${r.createCount} 条自动化（${r.label}；时间：${r.times.join('、')}）\n\n`;
    for (const p of r.plans) {
      txt += `【${p.wake} ${p.label}】共 ${p.steps.length} 条\n`;
      for (const s of p.steps) txt += `${s.time}  ${s.row}\n`;
      txt += '\n';
    }
    if (r.deleteGroups && r.deleteGroups.length) {
      txt += '将先删除同周几旧组：\n' + r.deleteGroups.map((g) => `  ${g.wake} ${g.label}（${g.count} 条）`).join('\n') + '\n';
    }
    $('add-preview').textContent = txt;
    $('add-preview').hidden = false;
    $('add-msg').textContent = '';
    $('add-write').disabled = false;
    addLast = { days, times };
  } catch (e) {
    $('add-msg').textContent = '预览失败：' + e.message;
  }
}

async function doAddWrite() {
  if (!addLast) return;
  if (!confirm('确认写入云端？\n同周几的旧组会被删除并重建。')) return;
  $('add-write').disabled = true;
  $('add-msg').textContent = '正在写入云端…';
  try {
    const job = await runJob('apply', addLast, (ln) => { log(ln); $('add-msg').textContent = ln; });
    const r = job.result || {};
    if (!r.ok) {
      $('add-msg').textContent = '写入失败：' + (r.error || '未知错误');
      $('add-write').disabled = false;
      return;
    }
    log(`写入完成：创建 ${r.created}/${r.total} 条，回读校验 ${r.verified} 条（启用 ${r.verifiedEnabled}）。`);
    closeSheet('ov-add');
    await refreshState();
  } catch (e) {
    $('add-msg').textContent = '写入失败：' + e.message;
    $('add-write').disabled = false;
  }
}

// ---------------- 删除 ----------------
function openDelete() {
  delSel = new Set();
  $('del-time').value = '';
  $('del-msg').textContent = '';
  const r = document.querySelector('#del-modes input[value="days"]');
  if (r) r.checked = true;
  renderPills('del-days', delSel);
  syncDelModes();
  showSheet('ov-del');
}

function syncDelModes() {
  const checked = document.querySelector('#del-modes input:checked');
  const mode = checked ? checked.value : 'days';
  $('del-days-wrap').hidden = !(mode === 'days' || mode === 'exact');
  $('del-time-wrap').hidden = !(mode === 'time' || mode === 'exact');
}

function delMode() {
  const checked = document.querySelector('#del-modes input:checked');
  return checked ? checked.value : 'days';
}

async function doDelete() {
  const mode = delMode();
  const inp = { mode };
  if (mode === 'days' || mode === 'exact') {
    const days = [...delSel].sort((a, b) => a - b);
    if (!days.length) { $('del-msg').textContent = '请勾选周几'; return; }
    inp.days = days;
  }
  if (mode === 'time' || mode === 'exact') {
    const t = $('del-time').value.trim();
    if (!t) { $('del-msg').textContent = '请填写时间'; return; }
    inp.time = t;
  }
  const desc = mode === 'all'
    ? '全部光唤醒自动化'
    : mode === 'days'
      ? `周几=${inp.days.map((d) => '周' + DAYCHAR[d]).join('、')} 的所有组`
      : mode === 'time'
        ? `时间=${inp.time} 的所有组`
        : `周几=${inp.days.map((d) => '周' + DAYCHAR[d]).join('、')} 且时间=${inp.time} 的组`;
  if (!confirm('确认删除：' + desc + '？')) return;
  $('del-msg').textContent = '正在删除…';
  try {
    const job = await runJob('delete', inp, (ln) => { log(ln); $('del-msg').textContent = ln; });
    const r = job.result || {};
    if (!r.ok) { $('del-msg').textContent = '删除失败：' + (r.error || '未知错误'); return; }
    if (!r.count) {
      $('del-msg').textContent = '没有找到匹配的光唤醒自动化。';
    } else {
      log(`已删除 ${r.count} 组：` + r.deleted.map((g) => `${g.wake} ${g.label}（${g.count} 条）`).join('、'));
      closeSheet('ov-del');
    }
    await refreshState();
  } catch (e) {
    $('del-msg').textContent = '删除失败：' + e.message;
  }
}

// ---------------- 参数 ----------------
const PARAMS = [
  ['steps', '亮度档数', '1–60 的整数'],
  ['interval', '每档间隔 (分钟)', '> 0'],
  ['start', '起始亮度 (%)', '1–100'],
  ['end', '结束亮度 (%)', '1–100，≥ 起始'],
  ['warm', '渐亮色温 (K)', '1700–6500'],
  ['dayCt', '起床后色温 (K)', '1700–6500；0 = 不切换'],
  ['dayCtAfter', '起床后切色温延时 (分钟)', '≥ 0'],
  ['offAfter', '起床后关灯延时 (分钟)', '0 = 不关灯'],
];

function openParams() {
  const g = $('params-grid');
  g.innerHTML = '';
  for (const [k, label, hint] of PARAMS) {
    const wrap = document.createElement('label');
    wrap.className = 'field';
    const span = document.createElement('span');
    span.textContent = label;
    const em = document.createElement('em');
    em.textContent = hint;
    const inp = document.createElement('input');
    inp.className = 'inp';
    inp.type = 'number';
    inp.id = 'cfg-' + k;
    inp.value = CFG ? CFG[k] : '';
    wrap.appendChild(span); wrap.appendChild(em); wrap.appendChild(inp);
    g.appendChild(wrap);
  }
  $('params-msg').textContent = '';
  showSheet('ov-params');
}

function fillDefaults() {
  runJob('defaults', {})
    .then((job) => {
      const r = job.result || {};
      if (!r.ok || !r.config) return;
      for (const [k] of PARAMS) $('cfg-' + k).value = r.config[k];
      $('params-msg').textContent = '已填入默认值（点「保存」才会生效）';
    })
    .catch((e) => { $('params-msg').textContent = '读取默认值失败：' + e.message; });
}

async function doSaveParams() {
  const cfg = {};
  for (const [k] of PARAMS) cfg[k] = Number($('cfg-' + k).value);
  try {
    const job = await runJob('saveconfig', { config: cfg }, (ln) => log(ln));
    const r = job.result || {};
    if (!r.ok) { $('params-msg').textContent = '保存失败：' + (r.error || '未知错误'); return; }
    CFG = r.config;
    log('参数已保存：' + paramsText(CFG) + '（已存在的自动化不会自动重算）');
    closeSheet('ov-params');
    await refreshState();
  } catch (e) {
    $('params-msg').textContent = '保存失败：' + e.message;
  }
}

// ---------------- 一键改色温 ----------------
function openRetune() {
  $('rt-warm').value = CFG ? CFG.warm : 1700;
  $('rt-day').value = CFG ? CFG.dayCt : 5000;
  $('rt-preview').hidden = true;
  $('rt-preview').textContent = '';
  $('rt-msg').textContent = '';
  $('rt-apply').disabled = true;
  const r = document.querySelector('#rt-scope input[value="all"]');
  if (r) r.checked = true;
  showSheet('ov-retune');
}

function rtScope() {
  const checked = document.querySelector('#rt-scope input:checked');
  return checked ? checked.value : 'all';
}

function rtInput() {
  const scope = rtScope();
  const inp = { scope };
  if (scope !== 'day') inp.warm = Number($('rt-warm').value);
  if (scope !== 'warm') inp.dayCt = Number($('rt-day').value);
  return inp;
}

async function doRetunePreview() {
  const inp = Object.assign({}, rtInput(), { dryRun: true });
  $('rt-msg').textContent = '正在对比现有自动化…';
  $('rt-apply').disabled = true;
  try {
    const job = await runJob('retune', inp, (ln) => log(ln));
    const r = job.result || {};
    if (!r.ok) { $('rt-msg').textContent = '预览失败：' + (r.error || '未知错误'); return; }
    const ch = r.changes || [];
    let txt = `共检查 ${r.total} 条相关场景：需更新 ${r.changeCount} 条，已是目标值 ${r.total - r.changeCount} 条。\n`;
    for (const c of ch.slice(0, 24)) {
      txt += `${c.update ? '改' : '同'}  ${c.name.trim()}：${c.from}K → ${c.to}K\n`;
    }
    if (ch.length > 24) txt += `… 其余 ${ch.length - 24} 条省略\n`;
    $('rt-preview').textContent = txt;
    $('rt-preview').hidden = false;
    $('rt-msg').textContent = r.changeCount ? '' : '无需更新（全部已是目标值）';
    $('rt-apply').disabled = !r.changeCount;
  } catch (e) {
    $('rt-msg').textContent = '预览失败：' + e.message;
  }
}

async function doRetuneApply() {
  const inp = rtInput();
  if (!confirm('确认修改已有自动化的色温？')) return;
  $('rt-apply').disabled = true;
  $('rt-msg').textContent = '正在更新…';
  try {
    const job = await runJob('retune', inp, (ln) => { log(ln); $('rt-msg').textContent = ln; });
    const r = job.result || {};
    if (!r.ok) {
      const why = r.error || (r.failed && r.failed[0] && r.failed[0].error) || '未知错误';
      $('rt-msg').textContent = '更新失败：' + why;
      $('rt-apply').disabled = false;
      return;
    }
    log(`色温已更新：${r.updated} 条（跳过 ${r.skipped} 条已是目标值），配置已保存：渐亮 ${r.config.warm}K、起床后 ${r.config.dayCt}K`);
    if (r.config) CFG = r.config;
    closeSheet('ov-retune');
    await refreshState();
  } catch (e) {
    $('rt-msg').textContent = '更新失败：' + e.message;
    $('rt-apply').disabled = false;
  }
}

// ---------------- 扫码登录 ----------------
function showLogin() {
  $('ov-login').hidden = false;
  loginVer = -1;
  $('login-qr').style.display = 'none';
  $('login-msg').textContent = '正在准备二维码…';
  apiPost('/api/login', {}).catch(() => {});
  if (loginTimer) clearInterval(loginTimer);
  loginTimer = setInterval(loginPoll, 1300);
  loginPoll();
}

async function loginPoll() {
  if ($('ov-login').hidden) return;
  try {
    const s = await apiGet('/api/login');
    if (s.status === 'authenticated') {
      $('login-msg').textContent = '✅ 登录成功';
      hideLogin();
      await refreshState();
      return;
    }
    if (s.status === 'pending') {
      $('login-msg').textContent = '请用米家 App 扫码并确认';
      if (s.qrVersion !== loginVer) {
        loginVer = s.qrVersion;
        $('login-qr').src = '/api/qr.png?v=' + s.qrVersion + '&t=' + Date.now();
      }
      $('login-qr').style.display = '';
    } else if (s.status === 'error') {
      $('login-msg').textContent = '出错了：' + (s.error || '未知错误');
    } else {
      $('login-msg').textContent = '正在生成二维码…';
      $('login-qr').style.display = 'none';
    }
  } catch (e) {
    /* 忽略瞬时错误 */
  }
}

function hideLogin() {
  $('ov-login').hidden = true;
  if (loginTimer) { clearInterval(loginTimer); loginTimer = null; }
}

// ---------------- 初始化 ----------------
document.addEventListener('DOMContentLoaded', () => {
  document.querySelectorAll('#ov-add .quick .chipbtn').forEach((b) => {
    b.addEventListener('click', () => {
      const q = b.dataset.q;
      addSel = q === 'all' ? new Set([1, 2, 3, 4, 5, 6, 7])
        : q === 'work' ? new Set([1, 2, 3, 4, 5])
        : q === 'weekend' ? new Set([6, 7])
        : new Set();
      renderPills('add-days', addSel);
    });
  });
  document.querySelectorAll('#del-modes input').forEach((r) => r.addEventListener('change', syncDelModes));
  const rl = $('relogin');
  if (rl) rl.addEventListener('click', (e) => { e.preventDefault(); showLogin(); });
  document.querySelectorAll('.overlay').forEach((ov) => {
    ov.addEventListener('click', (e) => {
      if (e.target === ov && ov.id !== 'ov-login') closeSheet(ov.id);
    });
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      document.querySelectorAll('.overlay').forEach((ov) => { if (ov.id !== 'ov-login') ov.hidden = true; });
    }
  });
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
  refreshState();
});
