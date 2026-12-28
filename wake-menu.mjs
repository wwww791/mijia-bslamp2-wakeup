#!/usr/bin/env node
// 米家床头灯 2 光唤醒 · 交互菜单（双击「光唤醒菜单.bat」运行）
//
// 菜单：1 添加/修改  2 删除  3 查看（共几天）  4 生成参数  5 退出
// 输入格式：周几, 时间1[, 时间2, ...]   例：工作日, 7:00, 13:30
// 时间支持：7:00 / 7点 / 7点半 / 早上7点 / 下午2点 / 晚上10点
// 生成参数保存在同目录 config.json（默认：10 档 × 3 分钟、10→100%、1700K、+10 分钟转 4000K、+45 分钟关灯）
import { createInterface } from 'node:readline/promises';
import { stdin as input, stdout as output } from 'node:process';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import {
  parseTime, parseDays, daysLabel, sameDays, safeDays,
  buildPlan, toInputs, connect, groupOurScenes, deleteGroup
} from './wake.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const CONFIG_PATH = join(HERE, 'config.json');
const DEFAULTS = { steps: 10, interval: 3, start: 10, end: 100, warm: 1700, dayCt: 4000, dayCtAfter: 10, offAfter: 45 };
const DAY_FULL = ['', '周一', '周二', '周三', '周四', '周五', '周六', '周日'];

// 自己排队读输入行：管道/粘贴输入时，行可能在网络请求期间就已到达，readline 的 question() 会漏掉。
const rl = createInterface({ input, output });
const pendingLines = [];
const lineWaiters = [];
let inputClosed = false;
rl.on('line', (line) => {
  if (lineWaiters.length) lineWaiters.shift().resolve(line);
  else pendingLines.push(line);
});
rl.on('close', () => {
  inputClosed = true;
  while (lineWaiters.length) {
    const e = new Error('输入已关闭'); e.name = 'AbortError';
    lineWaiters.shift().reject(e);
  }
});
function ask(q) {
  output.write(q);
  if (pendingLines.length) return Promise.resolve(pendingLines.shift().trim());
  if (inputClosed) { const e = new Error('输入已关闭'); e.name = 'AbortError'; return Promise.reject(e); }
  return new Promise((resolve, reject) => lineWaiters.push({ resolve: (line) => resolve(line.trim()), reject }));
}

// ---------- 配置 ----------
function loadConfig() {
  try {
    if (existsSync(CONFIG_PATH)) {
      const raw = JSON.parse(readFileSync(CONFIG_PATH, 'utf8'));
      const cfg = { ...DEFAULTS };
      for (const k of Object.keys(DEFAULTS)) if (Number.isFinite(Number(raw[k]))) cfg[k] = Number(raw[k]);
      return cfg;
    }
  } catch (e) { console.log(`⚠ 读取 config.json 失败，使用默认值：${e.message}`); }
  return { ...DEFAULTS };
}
function saveConfig(cfg) {
  try { writeFileSync(CONFIG_PATH, JSON.stringify(cfg, null, 2) + '\n'); }
  catch (e) { console.log(`⚠ 保存 config.json 失败：${e.message}`); }
}
function cfgToOpt(cfg) {
  return {
    steps: cfg.steps, interval: cfg.interval, start: cfg.start, end: cfg.end, warm: cfg.warm,
    'day-ct': cfg.dayCt, 'day-ct-after': cfg.dayCtAfter, 'off-after': cfg.offAfter
  };
}
function paramsSummary(cfg) {
  return `${cfg.steps} 档 × ${cfg.interval} 分钟，亮度 ${cfg.start}→${cfg.end}%，渐亮 ${cfg.warm}K` +
    (cfg.dayCt > 0 ? `，起床后 +${cfg.dayCtAfter} 分钟转 ${cfg.dayCt}K` : '，不切色温') +
    (cfg.offAfter > 0 ? `，+${cfg.offAfter} 分钟关灯` : '，不自动关灯');
}

// ---------- 输入解析 ----------
function isTimeToken(tok) {
  return /[点:：]/.test(tok) || /^(凌晨|早上|早晨|上午|中午|下午|傍晚|晚上|夜里|夜间)/.test(tok);
}

// 解析 "周几, 时间1, 时间2..." → { days: [..], times: ['07:00', ...] }
// 规则：第一个带「点/:/时段词」的片段及其后都算时间；前面都算周几。
// 若都没有时间标记，则最后一段当时间，前面的当周几（如 "1,3,5,7" → 周一三五 7:00）。
function parseEntry(raw) {
  const s = String(raw).replace(/[\uFF0C\u3001\uFF1B;，]/g, ',');
  const tokens = s.split(',').map(t => t.trim().replace(/\s+/g, '')).filter(Boolean);
  if (!tokens.length) throw new Error('输入为空');
  let split = tokens.findIndex(isTimeToken);
  if (split === -1) {
    if (tokens.length < 2) throw new Error('至少要有「周几」和「时间」，用逗号隔开');
    split = tokens.length - 1;
  }
  const dayTokens = tokens.slice(0, split);
  const timeTokens = tokens.slice(split);
  if (!timeTokens.length) throw new Error('至少填一个时间');
  const days = dayTokens.length ? parseDays(dayTokens.join(',')) : [1, 2, 3, 4, 5, 6, 7];
  const times = [...new Set(timeTokens.map(t => parseTime(t).str))].sort();
  return { days, times };
}

async function confirm(text, defYes) {
  const a = (await ask(`${text} `)).toLowerCase();
  if (!a) return defYes;
  return ['y', 'yes', '是', '好', '确认', '1'].includes(a);
}

// ---------- 云端状态 ----------
async function loadState() {
  const conn = await connect({});
  const list = await conn.client.scenes(conn.home);
  return { ...conn, groups: groupOurScenes(list) };
}

function daysOf(g) { return safeDays(g.label) || []; }
function groupText(g) { return `${g.wake} ${g.label}（${g.scenes.length} 条）`; }
function dayTimesMap(groups) {
  const m = new Map(Array.from({ length: 7 }, (_, i) => [i + 1, new Set()]));
  for (const g of groups) for (const d of daysOf(g)) m.get(d).add(g.wake);
  return m;
}
function summaryLine(groups) {
  const m = dayTimesMap(groups);
  const nDays = [...m.values()].filter(set => set.size).length;
  const nScenes = groups.reduce((a, g) => a + g.scenes.length, 0);
  return `当前：${nDays} 天有唤醒 · ${groups.length} 组 · ${nScenes} 条自动化`;
}

let state = null; // { client, home, device, groups } | null

async function refreshState(showError = true) {
  try { state = await loadState(); }
  catch (e) { state = null; if (showError) console.log(`⚠ 读取云端失败：${e.message}`); }
  return state;
}

// ---------- 显示 ----------
function showHeader() {
  console.log('\n==============================================');
  console.log('  米家床头灯 2 · 光唤醒');
  console.log('==============================================');
  console.log(state ? summaryLine(state.groups) : '（云端状态未读取）');
}

function printView() {
  const groups = state?.groups ?? [];
  console.log('');
  if (!groups.length) { console.log('当前没有任何光唤醒：共 0 天。'); return; }
  const m = dayTimesMap(groups);
  const covered = [...m.entries()].filter(([, set]) => set.size).map(([d]) => d);
  console.log(`当前共 ${covered.length} 天有唤醒：${covered.map(d => DAY_FULL[d]).join('、')}`);
  for (let d = 1; d <= 7; d++) {
    const ts = [...m.get(d)].sort();
    console.log(`  ${DAY_FULL[d]}  ${ts.length ? ts.join('、') : '—'}`);
  }
  console.log('\n定时组：');
  for (const g of groups) {
    const en = g.scenes.filter(s => s.enable).length;
    console.log(`  ${g.wake}  ${g.label}  ${g.scenes.length} 条（启用 ${en}/${g.scenes.length}）`);
  }
  const total = groups.reduce((a, g) => a + g.scenes.length, 0);
  console.log(`\n合计 ${total} 条自动化，覆盖 ${covered.length} 天。`);
}

// ---------- 删除 ----------
async function deleteGroups(targets) {
  if (!targets.length) { console.log('没有匹配的光唤醒。'); return; }
  console.log('将要删除：' + targets.map(groupText).join('、'));
  if (!(await confirm(`确认删除这 ${targets.length} 组？[y/N]`, false))) { console.log('已取消。'); return; }
  for (const g of targets) {
    try {
      await deleteGroup(state.client, state.home, g);
      console.log(`✓ 已删除 ${g.wake} ${g.label}（${g.scenes.length} 条）`);
    } catch (e) {
      console.log(`✗ 删除 ${g.wake} ${g.label} 失败：${e.message}`);
    }
  }
  await refreshState();
  console.log('删除完成。');
}

// ---------- 1. 添加 / 修改 ----------
function printFormatHint() {
  console.log('\n输入格式：周几, 时间1[, 时间2, ...]');
  console.log('  例：工作日, 7:00              周一到周五 每天早上 7:00');
  console.log('      工作日, 7:00, 13:30     周一到周五 7:00 和 13:30 各一组');
  console.log('      周一,三,五, 7:00, 22:30');
  console.log('      周末, 早上8点');
  console.log('  周几：1-7 / 周一…周日 / 工作日 / 周末 / 每天 / 周一,三,五');
  console.log('  时间：7:00 / 7点 / 7点半 / 早上7点 / 下午2点 / 晚上10点');
  console.log('  说明：同一个周几再次输入＝覆盖旧设置；这次没写的时间会被移除。\n');
}

async function addFlow() {
  if (!state) { await refreshState(); if (!state) { console.log('云端读取失败，请稍后重试。'); return; } }
  printFormatHint();
  let entry;
  while (true) {
    const line = await ask('请输入（直接回车返回）> ');
    if (!line) return;
    try { entry = parseEntry(line); break; }
    catch (e) { console.log(`✗ ${e.message}`); console.log('请按上面的格式重新输入。\n'); }
  }
  const cfg = loadConfig();
  const label = daysLabel(entry.days);
  const plans = entry.times.map(w => buildPlan({ wake: w, days: label, ...cfgToOpt(cfg) }));
  const total = plans.reduce((a, p) => a + p.steps.length, 0);

  await refreshState(false);
  if (!state) { console.log('云端读取失败，请稍后重试。'); return; }
  const overlap = state.groups.filter(g => daysOf(g).some(d => entry.days.includes(d)));

  console.log(`\n将设置：${entry.days.map(d => DAY_FULL[d]).join('、')} · 时间 ${entry.times.join('、')}`);
  console.log(`生成参数：${paramsSummary(cfg)}`);
  for (const p of plans) {
    console.log(`\n  —— ${p.wake.str} 起床 ——`);
    for (const st of p.steps) console.log(`    ${st.row}`);
  }
  if (overlap.length) console.log(`\n将先删除周几重叠的现有组：${overlap.map(groupText).join('、')}`);
  console.log(`\n共新建 ${total} 条自动化（自动启用）。`);
  if (!(await confirm('确认写入米家云端？[Y/n]', true))) { console.log('已取消。'); return; }

  console.log('\n写入中，请稍候…');
  for (const g of overlap) {
    try {
      await deleteGroup(state.client, state.home, g);
      console.log(`✓ 已删除旧组：${g.wake} ${g.label}（${g.scenes.length} 条）`);
    } catch (e) {
      console.log(`✗ 删除旧组 ${g.wake} ${g.label} 失败：${e.message}`);
      await refreshState();
      return;
    }
  }
  const ctx = { name: state.device.name, did: state.device.did, model: state.device.model, uid: String(state.home.uid) };
  let created = 0;
  try {
    for (const plan of plans) {
      for (const input2 of toInputs(plan, ctx)) {
        const res = await state.client.saveScene(state.home, null, input2, true);
        if (!res?.confirmed) throw new Error(`创建「${input2.name}」未确认`);
        created++;
        console.log(`✓ 已创建并启用：${input2.name}`);
      }
    }
  } catch (e) {
    console.log(`\n✗ 创建中断（已成功 ${created}/${total}）：${e.message}${e.details ? ' ' + JSON.stringify(e.details) : ''}`);
    console.log('  把同样的内容重新输入一次，会自动清掉未完成的组再重建。');
    await refreshState();
    return;
  }
  await refreshState();
  console.log(`\n✓ 完成：新建 ${created} 条，已启用。`);
  printView();
}

// ---------- 2. 删除 ----------
async function deleteFlow() {
  if (!state) { await refreshState(); if (!state) { console.log('云端读取失败，请稍后重试。'); return; } }
  console.log('\n删除方式：');
  console.log('  1. 按周几删除（该周几的所有唤醒）');
  console.log('  2. 按时间删除（所有周几的这个时间）');
  console.log('  3. 按 周几 + 时间 精确删除');
  console.log('  4. 删除全部光唤醒');
  console.log('  0. 返回');
  const c = await ask('请选择 [0-4]: ');
  if (!['1', '2', '3', '4'].includes(c)) return;
  await refreshState(false);
  if (!state) { console.log('云端读取失败，请稍后重试。'); return; }
  const groups = state.groups;
  let targets = [];
  if (c === '1') {
    const a = await ask('输入周几（如 工作日 / 1-5 / 周一,三,五 / 每天）: ');
    if (!a) return;
    let days; try { days = parseDays(a); } catch (e) { console.log(`✗ ${e.message}`); return; }
    targets = groups.filter(g => sameDays(daysOf(g), days));
  } else if (c === '2') {
    const a = await ask('输入时间（如 7:00 / 早上7点）: ');
    if (!a) return;
    let t; try { t = parseTime(a).str; } catch (e) { console.log(`✗ ${e.message}`); return; }
    targets = groups.filter(g => g.wake === t);
  } else if (c === '3') {
    const a = await ask('输入「周几, 时间」（如 工作日, 7:00）: ');
    if (!a) return;
    let e; try { e = parseEntry(a); } catch (err) { console.log(`✗ ${err.message}`); return; }
    targets = groups.filter(g => sameDays(daysOf(g), e.days) && e.times.includes(g.wake));
  } else {
    targets = groups;
  }
  await deleteGroups(targets);
}

// ---------- 4. 生成参数 ----------
const PARAMS = [
  { key: 'steps', label: '亮度档数', hint: '1–60 的整数', check: v => Number.isInteger(v) && v >= 1 && v <= 60 },
  { key: 'interval', label: '每档间隔（分钟）', hint: '> 0，可小数', check: v => v > 0 },
  { key: 'start', label: '起始亮度 %', hint: '1–100', check: v => v >= 1 && v <= 100 },
  { key: 'end', label: '结束亮度 %', hint: '1–100', check: v => v >= 1 && v <= 100 },
  { key: 'warm', label: '渐亮段色温 K', hint: '1700–6500', check: v => v >= 1700 && v <= 6500 },
  { key: 'dayCt', label: '起床后色温 K（0=不切）', hint: '0 或 1700–6500', check: v => v === 0 || (v >= 1700 && v <= 6500) },
  { key: 'dayCtAfter', label: '起床后切色温延时（分钟）', hint: '≥ 0', check: v => v >= 0 },
  { key: 'offAfter', label: '起床后关灯延时（分钟，0=不关）', hint: '≥ 0', check: v => v >= 0 }
];

async function paramsFlow() {
  let cfg = loadConfig();
  while (true) {
    console.log('\n当前生成参数：');
    PARAMS.forEach((p, i) => console.log(`  ${i + 1}. ${p.label} = ${cfg[p.key]}`));
    console.log('  0. 返回（已保存的立即生效）');
    const c = await ask('选择要修改的项 [0-8]: ');
    if (!c || c === '0') return;
    const idx = Number(c) - 1;
    if (!(idx >= 0 && idx < PARAMS.length)) { console.log('无效选择。'); continue; }
    const p = PARAMS[idx];
    const a = await ask(`新的「${p.label}」（${p.hint}，回车不改）: `);
    if (!a) continue;
    const v = Number(a);
    if (!Number.isFinite(v) || !p.check(v)) { console.log(`✗ 数值不对（要求 ${p.hint}）。`); continue; }
    const next = { ...cfg, [p.key]: v };
    if (next.start > next.end) { console.log('✗ 起始亮度不能大于结束亮度。'); continue; }
    cfg = next;
    saveConfig(cfg);
    console.log(`✓ 已保存：${p.label} = ${v}（之后新添加/修改的唤醒生效）`);
  }
}

// ---------- 主循环 ----------
async function main() {
  console.log('米家床头灯 2 · 光唤醒菜单');
  const st = await refreshState();
  if (!st) console.log('  提示：读取云端失败，请检查网络或登录态；菜单操作时会再试。');
  while (true) {
    showHeader();
    console.log('\n--- 菜单 ---');
    console.log(' 1. 添加 / 修改光唤醒（周几 + 时间，可多个时间）');
    console.log(' 2. 删除光唤醒');
    console.log(' 3. 查看当前光唤醒（共几天 / 哪些天 / 哪些时间）');
    console.log(' 4. 修改生成参数（当前：' + paramsSummary(loadConfig()) + '）');
    console.log(' 5. 退出');
    let c;
    try { c = await ask('请选择 [1-5]: '); }
    catch (e) { break; } // stdin 关闭
    if (c === '5' || c === '0' || c.toLowerCase() === 'q') break;
    if (c === '') continue;
    try {
      if (c === '1') await addFlow();
      else if (c === '2') await deleteFlow();
      else if (c === '3') { await refreshState(); if (state) printView(); }
      else if (c === '4') await paramsFlow();
      else console.log('无效选择，请输入 1–5。');
    } catch (e) {
      console.log(`✗ 出错了：${e.message}${e.details ? ' ' + JSON.stringify(e.details) : ''}`);
    }
  }
  console.log('\n已退出。');
  rl.close();
}

main().catch(e => {
  if (e?.name === 'AbortError' || e?.code === 'ABORT_ERR') console.log('\n已退出。');
  else console.error(`✗ ${e?.message ?? e}`);
  try { rl.close(); } catch {}
  process.exitCode = 1;
});
