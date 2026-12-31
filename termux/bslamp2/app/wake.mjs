#!/usr/bin/env node
// 米家床头灯 2（yeelink.light.bslamp2）光唤醒调度器
// 数据/登录：环境变量 WAKE_DATA_DIR（默认 ./data）
// 云端客户端：环境变量 MIJIA_CLOUD_LIB（默认 ./mijia-cloud/scripts，来自 chenbong/mijia-cloud-skill，GPL-3.0-or-later）
//
// 用法：
//   node wake.mjs plan   --wake 07:00 --days 1-5 [参数]
//   node wake.mjs apply  --wake 07:00 --days 1-5 [参数] [--replace-overlap]
//   node wake.mjs list
//   node wake.mjs cancel --wake 07:00 [--days 1-5]
//   node wake.mjs cancel --all
//   node wake.mjs holiday [--commit]   给现有 周一到周五 组补上法定节假日过滤（原地更新）
//
// 参数：
//   --wake HH:MM        起床时刻（支持 7 / 7:00 / 7点 / 7点半 / 早上7点 / 下午2点 / 晚上10点）
//   --days ...          周几：1-5 / 工作日 / 周末 / 每天 / 周一,三,五 / mon-fri（默认每天）
//   --steps N           亮度档数（默认 10）
//   --interval MIN      每档间隔分钟（默认 3）
//   --start PCT         起始亮度（默认 10）
//   --end PCT           结束亮度（默认 100）
//   --warm K            渐亮段色温（默认 1700）
//   --day-ct K          起床后色温（默认 4000；0 = 不切换）
//   --day-ct-after MIN  起床后多少分钟切色温（默认 10）
//   --off-after MIN     起床后多少分钟关灯（默认 45；0 = 不关灯）
//   --replace-overlap   重建时一并删除周几有重叠的其他组
//   --holiday-filter    auto（默认：周一至周五组自动用 cn_workday）/ cn_workday / cn_freeday / none
//   --home ID           家庭 ID（默认：账号下唯一的家庭）
//   --did ID            设备 DID（默认：型号 yeelink.light.bslamp2 的设备）

import path from 'node:path';
import process from 'node:process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = process.env.WAKE_DATA_DIR || path.join(ROOT, 'data');
const LIB_DIR = process.env.MIJIA_CLOUD_LIB || path.join(ROOT, 'mijia-cloud', 'scripts');
const { Cloud } = await import(pathToFileURL(`${LIB_DIR}/cloud.mjs`).href);
const { Client } = await import(pathToFileURL(`${LIB_DIR}/client.mjs`).href);

const TZ = 'Asia/Shanghai';
const MODEL = 'yeelink.light.bslamp2';
const PREFIX = '光唤醒';
const DAY_CHAR = ['', '一', '二', '三', '四', '五', '六', '日'];

const USAGE = `米家床头灯 2 光唤醒调度器

  node wake.mjs plan   --wake 07:00 --days 1-5            只看将生成哪些时刻/亮度（不联网、不写入）
  node wake.mjs apply  --wake 07:00 --days 1-5            自动创建云端自动化（周几+起床时间 → 反推时刻与亮度）
  node wake.mjs list                                      查看现有的光唤醒组
  node wake.mjs cancel --wake 07:00 [--days 1-5]          取消某个起床时间的全部光唤醒任务
  node wake.mjs cancel --all                              取消所有光唤醒任务
  node wake.mjs holiday [--commit]                        给现有周一到周五组补上法定节假日过滤（原地更新）

周几写法：1-5 / 工作日 / 周末 / 每天 / 周一,三,五 / mon-fri；默认 每天。
节假日：周一至周五组默认加 cn_workday（法定工作日执行，法定节假日跳过）；可用 --holiday-filter 调整。
其余参数见脚本头部注释。`;

// 解析/参数类错误一律抛异常：CLI 顶层统一打印，菜单程序可捕获后继续循环。
function die(msg) {
  const e = new Error(msg);
  e.code = 'INPUT';
  throw e;
}

function parseArgs(argv) {
  const [cmd, ...rest] = argv;
  const opt = {};
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i];
    if (a === '-h' || a === '--help') { opt.help = true; continue; }
    if (!a.startsWith('-')) die(`无法识别的参数：${a}`);
    const key = a.replace(/^--?/, '');
    const next = rest[i + 1];
    if (next !== undefined && !next.startsWith('-')) { opt[key] = next; i++; }
    else opt[key] = true;
  }
  return { cmd: cmd ?? 'help', opt };
}

function dayNumber(tok) {
  const t = String(tok).trim().replace(/^周/, '');
  const map = {
    '一': 1, '二': 2, '三': 3, '四': 4, '五': 5, '六': 6, '日': 7, '天': 7,
    mon: 1, monday: 1, tue: 2, tues: 2, tuesday: 2, wed: 3, wednesday: 3,
    thu: 4, thur: 4, thurs: 4, thursday: 4, fri: 5, friday: 5,
    sat: 6, saturday: 6, sun: 7, sunday: 7
  };
  if (map[t] !== undefined) return map[t];
  if (/^[1-7]$/.test(t)) return Number(t);
  return null;
}

function parseDays(input) {
  const raw = String(input ?? '').trim();
  if (!raw) return [1, 2, 3, 4, 5, 6, 7];
  const s = raw.toLowerCase()
    .replace(/[\uFF0C\u3001\uFF1B;\s]+/g, ',')
    .replace(/[~～—–]|到|至/g, '-')
    .replace(/星期|礼拜/g, '周');
  if (['*', 'all', '每天', '每日', '全部', 'daily', 'everyday'].includes(s)) return [1, 2, 3, 4, 5, 6, 7];
  if (['工作日', 'weekday', 'weekdays', 'workday', 'workdays'].includes(s)) return [1, 2, 3, 4, 5];
  if (['周末', 'weekend', 'weekends'].includes(s)) return [6, 7];
  const days = new Set();
  for (const tok of s.split(',').filter(Boolean)) {
    const t = tok.trim();
    if (t.includes('-')) {
      const parts = t.split('-');
      if (parts.length !== 2) die(`无法解析周几范围：${tok}`);
      const a = dayNumber(parts[0]), b = dayNumber(parts[1]);
      if (a === null || b === null || a > b) die(`无法解析周几范围：${tok}`);
      for (let d = a; d <= b; d++) days.add(d);
    } else {
      const d = dayNumber(t);
      if (d === null) die(`无法解析周几：${tok}`);
      days.add(d);
    }
  }
  if (!days.size) die(`无法解析周几：${raw}`);
  return [...days].sort((a, b) => a - b);
}

function daysLabel(days) {
  const set = new Set(days);
  if (set.size === 7) return '每天';
  if (set.size === 5 && [1, 2, 3, 4, 5].every(d => set.has(d))) return '工作日';
  if (set.size === 2 && set.has(6) && set.has(7)) return '周末';
  return '周' + days.map(d => DAY_CHAR[d]).join('、');
}

// 支持：7:00 / 7点 / 7点半 / 7点15分 / 早上7点 / 上午9点半 / 中午12点 / 下午2点 / 傍晚6点 / 晚上10点 / 晚上12点(=00:00)
function parseTime(input) {
  let s = String(input ?? '').trim().toLowerCase().replace(/[：]/g, ':').replace(/\s+/g, '');
  if (!s) die('需要填写时间（如 7:00、早上7点）');
  let period = null;
  const pm = /^(凌晨|早上|早晨|上午|中午|下午|傍晚|晚上|夜里|夜间)/.exec(s);
  if (pm) { period = pm[1]; s = s.slice(pm[0].length); }
  s = s.replace(/点半/, ':30').replace(/点(\d{1,2})/, ':$1').replace(/点/, ':').replace(/分/g, '');
  if (s.endsWith(':')) s = s.slice(0, -1);
  const m = /^(\d{1,2})(?::(\d{1,2}))?$/.exec(s);
  if (!m) die(`无法解析时间：${input}（可写 7:00、7点、7点半、早上7点、下午2点）`);
  let h = Number(m[1]);
  const min = m[2] === undefined ? 0 : Number(m[2]);
  if (period) {
    if (h > 12) die(`带「${period}」的小时应在 1–12：${input}`);
    if (period === '凌晨') { if (h === 12) h = 0; }
    else if (period === '早上' || period === '早晨' || period === '上午') { /* 1–12 原样 */ }
    else if (period === '中午') { if (h < 11) h += 12; }
    else if (period === '下午' || period === '傍晚') { if (h < 12) h += 12; }
    else if (period === '晚上' || period === '夜里' || period === '夜间') {
      if (h === 12) h = 0;
      else if (h >= 5 && h < 12) h += 12;
    }
  }
  if (h > 23 || min > 59) die(`时间超出范围：${input}`);
  return { h, m: min, mins: h * 60 + min, str: `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}` };
}

function timeOf(mins) {
  const t = ((Math.round(mins) % 1440) + 1440) % 1440;
  return { h: Math.floor(t / 60), m: t % 60, str: `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}` };
}

function sameDays(a, b) {
  return a.length === b.length && a.every((d, i) => d === b[i]);
}
function safeDays(label) {
  try { return parseDays(label); } catch { return null; }
}

function numOpt(opt, key, def) {
  const v = opt[key];
  if (v === undefined) return def;
  const n = Number(v);
  if (!Number.isFinite(n)) die(`--${key} 需要数字`);
  return n;
}

function parseHolidayFilter(input, days) {
  const raw = String(input ?? '').trim().toLowerCase();
  const onlyWeekdays = days.length > 0 && days.every(d => d >= 1 && d <= 5);
  if (!raw || raw === 'auto') return onlyWeekdays ? 'cn_workday' : '';
  if (['none', 'off', 'no', 'false', '0'].includes(raw)) return '';
  if (['cn_workday', 'workday', 'workdays'].includes(raw)) return 'cn_workday';
  if (['cn_freeday', 'freeday', 'holiday', 'holidays'].includes(raw)) return 'cn_freeday';
  die(`--holiday-filter 只支持 auto / cn_workday / cn_freeday / none：${input}`);
}

function buildPlan(opt) {
  const wake = parseTime(opt.wake);
  const days = parseDays(opt.days);
  const stepsN = Math.round(numOpt(opt, 'steps', 10));
  const interval = numOpt(opt, 'interval', 3);
  const start = numOpt(opt, 'start', 10);
  const end = numOpt(opt, 'end', 100);
  const warm = Math.round(numOpt(opt, 'warm', 1700));
  const dayCt = Math.round(numOpt(opt, 'day-ct', 4000));
  const dayCtAfter = numOpt(opt, 'day-ct-after', 10);
  const offAfter = numOpt(opt, 'off-after', 45);
  if (stepsN < 1 || stepsN > 60) die('--steps 需在 1..60');
  if (interval <= 0) die('--interval 需 > 0');
  if (!(start >= 1 && start <= 100 && end >= 1 && end <= 100 && start <= end)) die('亮度需在 1..100 且 start <= end');
  if (dayCt > 0 && dayCtAfter < 0) die('--day-ct-after 不能为负');
  if (offAfter < 0) die('--off-after 不能为负');
  const label = daysLabel(days);
  const dow = days.length === 7 ? '*' : days.join(',');
  const holidayFilter = parseHolidayFilter(opt['holiday-filter'], days);
  const W = wake.mins;
  const prefix = `${PREFIX} ${wake.str} ${label}`;
  const steps = [];
  for (let k = 0; k < stepsN; k++) {
    const t = timeOf(W - (stepsN - 1 - k) * interval);
    const lv = Math.round(start + (end - start) * (stepsN > 1 ? k / (stepsN - 1) : 1));
    const suffix = String(k + 1).padStart(2, '0');
    const actions = k === 0
      ? [{ type: 'power', value: true }, { type: 'ct', value: warm }, { type: 'bright', value: lv }]
      : [{ type: 'bright', value: lv }];
    steps.push({
      name: `${prefix} ${suffix}`, time: t, brightness: lv, actions,
      row: k === 0 ? `${t.str}  开灯，亮度 ${lv}%，色温 ${warm}K` : `${t.str}  亮度 ${lv}%`
    });
  }
  if (dayCt > 0) {
    const t = timeOf(W + dayCtAfter);
    steps.push({
      name: `${prefix} 起床后转亮`, time: t, actions: [{ type: 'ct', value: dayCt }],
      row: `${t.str}  色温 ${dayCt}K`
    });
  }
  if (offAfter > 0) {
    const t = timeOf(W + offAfter);
    steps.push({
      name: `${prefix} 关灯`, time: t, actions: [{ type: 'power', value: false }],
      row: `${t.str}  关灯`
    });
  }
  return { wake, days, label, dow, prefix, steps, holidayFilter };
}

function printPlan(plan) {
  console.log(`\n${PREFIX}计划：起床 ${plan.wake.str} · ${plan.label}`);
  const holidayText = plan.holidayFilter === 'cn_workday'
    ? '法定节假日自动跳过（仅法定工作日执行）'
    : plan.holidayFilter === 'cn_freeday'
      ? '仅在法定节假日执行'
      : '不做节假日过滤';
  console.log(`将创建 ${plan.steps.length} 条米家自动化（自动启用）；节假日：${holidayText}\n`);
  for (const st of plan.steps) console.log(`  ${st.row}`);
  console.log('');
}

function sceneBase(name, trigger, actions, holidayFilter = '') {
  const now = String(Math.floor(Date.now() / 1000));
  return {
    scene_id: '0', uid: '', home_id: '', name, template_id: '0', type: 0, local_dev: '', enable: true,
    enable_push: false, common_use: false, timespan: null,
    scene_trigger: { express: 1, triggers: [trigger] },
    scene_condition: { express: 0, conditions: [] },
    scene_action: { mode: 1, actions },
    value_format: 1,
    timewindow: { from: '0 0 0 * * * *', to: '0 0 0 * * * *', filter: holidayFilter || '', extra: '', time_zone: TZ },
    create_time: now, update_time: now,
    sub_usIds: [], no_record_log: false, parent_usId: '0', scene_id_v1: '0', room_id: '0',
    common_used_roomIds: [], tags: {}, extra: null, icon_url: '', enable_consist: false,
    scene_version: 0, temporary: false, data_type: 0, hm_extra_info: null, scene_else_action: null
  };
}

function toInputs(plan, ctx) {
  let sa = 400000 + Math.floor(Math.random() * 1000);
  return plan.steps.map(st => {
    const actions = st.actions.map((a, i) => {
      const siid = 2, piid = a.type === 'power' ? 1 : a.type === 'bright' ? 2 : 3;
      const label = a.type === 'power' ? (a.value ? '开' : '关') : a.type === 'bright' ? `亮度 ${a.value}%` : `色温 ${a.value}K`;
      return {
        group_id: 0, id: i + 1, order: i + 1, type: 0, name: label, payload: '',
        payload_json: { command: 'set_properties', delay_time: 0, device_name: ctx.name, did: ctx.did, model: ctx.model, uid: ctx.uid, value: [{ did: ctx.did, siid, piid, value: a.value }] },
        protocol_type: 2, sa_id: ++sa, from: 1, device_group_id: 0, nested_scene_info: null, std_sa_id: '', option_ids: [], data_ver: 0
      };
    });
    const t = st.time;
    const extraJson = { time_zone: TZ };
    if (plan.holidayFilter) extraJson.filter = plan.holidayFilter;
    const trigger = {
      id: 1, order: 1, src: 'timer', key: 'timer.crontab', extra: '', name: '', value: '', value_type: 5,
      extra_json: extraJson, value_json: `0 ${t.m} ${t.h} * * ${plan.dow} *`,
      protocol_type: 2, sc_id: 12, from: 0, value_operation: 0, std_sc_id: '', duration: 0, option_ids: [], data_ver: 0
    };
    return sceneBase(st.name, trigger, actions, plan.holidayFilter);
  });
}

async function connect(opt = {}) {
  const cloud = new Cloud({ dataDir: DATA_DIR });
  const status = await cloud.status();
  if (!status.authenticated) {
    throw new Error(`小米账号登录已失效，请重新扫码：node "${LIB_DIR}/mijia.mjs" auth login --data-dir "${DATA_DIR}"`);
  }
  const client = new Client(cloud);
  const home = await client.home(opt.home ? String(opt.home) : undefined);
  const devices = await client.devices(home);
  const device = opt.did ? devices.find(d => d.did === String(opt.did)) : devices.find(d => d.model === MODEL);
  if (!device) throw new Error(`家庭里找不到${opt.did ? ` DID ${opt.did}` : `米家床头灯 2（${MODEL}）`}`);
  return { cloud, client, home, device };
}

function parseSceneName(name) {
  const m = /^光唤醒 (\d{2}:\d{2}) (\S+) (.+)$/.exec(name || '');
  return m ? { wake: m[1], label: m[2], part: m[3] } : null;
}

function groupOurScenes(list) {
  const groups = new Map();
  for (const s of list) {
    if (s.kind !== 'automation') continue;
    const p = parseSceneName(s.name);
    if (!p) continue;
    const key = `${p.wake} ${p.label}`;
    if (!groups.has(key)) groups.set(key, { key, wake: p.wake, label: p.label, scenes: [] });
    groups.get(key).scenes.push(s);
  }
  return [...groups.values()];
}

function triggerHM(scene) {
  const v = scene.definition?.scene_trigger?.triggers?.[0]?.value_json;
  if (typeof v !== 'string') return null;
  const parts = v.trim().split(/\s+/);
  if (parts.length < 7) return null;
  return `${String(parts[2]).padStart(2, '0')}:${String(parts[1]).padStart(2, '0')}`;
}

async function deleteGroup(client, home, group) {
  for (const s of group.scenes) {
    const res = await client.deleteScene(home, s, true);
    if (!res?.confirmed) throw new Error(`删除「${s.name}」未确认`);
  }
}

async function cmdApply(opt) {
  const plan = buildPlan(opt);
  const { client, home, device } = await connect(opt);
  if (!device.online) console.log(`⚠ 灯「${device.name}」当前离线；场景仍会保存，但离线时不会生效。`);
  let list = await client.scenes(home);
  let groups = groupOurScenes(list);

  const same = [], overlap = [];
  for (const g of groups) {
    const gd = safeDays(g.label);
    if (!gd) continue;
    if (!gd.some(d => plan.days.includes(d))) continue;
    if (sameDays(gd, plan.days)) same.push(g);
    else overlap.push(g);
  }
  if (overlap.length && !opt['replace-overlap']) {
    die(`周几有重叠的其他光唤醒组：${overlap.map(g => `${g.wake} ${g.label}`).join('、')}\n  先取消它们（node wake.mjs cancel --wake 00:00），或加 --replace-overlap 一并删除后重建。`);
  }
  const toDelete = [...same, ...(opt['replace-overlap'] ? overlap : [])];

  printPlan(plan);
  for (const g of toDelete) {
    console.log(`删除旧组：${g.wake} ${g.label}（${g.scenes.length} 条）…`);
    await deleteGroup(client, home, g);
  }
  if (toDelete.length) console.log('旧组已删除。\n');

  const ctx = { name: device.name, did: device.did, model: device.model, uid: String(home.uid) };
  const inputs = toInputs(plan, ctx);
  let created = 0;
  try {
    for (const input of inputs) {
      const res = await client.saveScene(home, null, input, true);
      if (!res?.confirmed) throw new Error(`创建「${input.name}」未确认`);
      created++;
      console.log(`✓ 已创建并启用：${input.name}`);
    }
  } catch (e) {
    console.error(`\n✗ 创建中断（已成功 ${created}/${inputs.length}）：${e.message}${e.details ? ' ' + JSON.stringify(e.details) : ''}`);
    console.error('  重跑同一条 apply 命令会自动清掉这个未完成的组并重建。');
    process.exitCode = 1;
    return;
  }

  // 回读校验
  list = await client.scenes(home);
  const names = new Set(plan.steps.map(s => s.name));
  const mine = list.filter(s => names.has(s.name));
  const enabled = mine.filter(s => s.enable).length;
  console.log(`\n✓ 完成：${mine.length}/${plan.steps.length} 条已在云端（启用 ${enabled}/${mine.length}）。`);
  const holidayNote = plan.holidayFilter === 'cn_workday' ? '；法定节假日跳过' : plan.holidayFilter === 'cn_freeday' ? '；仅法定节假日执行' : '';
  console.log(`  起床 ${plan.wake.str} · ${plan.label} · 从现在起按此时间自动执行${holidayNote}（灯需保持通电联网）。`);
}

async function cmdCancel(opt) {
  if (!opt.all && !opt.wake && !opt.days) die('cancel 需要 --wake HH:MM（可加 --days）、或 --days、或 --all');
  const { client, home } = await connect(opt);
  const list = await client.scenes(home);
  const groups = groupOurScenes(list);
  const wake = opt.wake ? parseTime(opt.wake).str : null;
  const days = opt.days ? parseDays(opt.days) : null;
  const label = days ? daysLabel(days) : null;
  const targets = groups.filter(g => {
    if (opt.all) return true;
    if (wake && g.wake !== wake) return false;
    if (days) {
      const gd = safeDays(g.label);
      return g.label === label || (gd && sameDays(gd, days));
    }
    return true;
  });
  if (!targets.length) {
    console.log('没有找到匹配的光唤醒自动化。');
    console.log('现有：' + (groups.length ? groups.map(g => `${g.wake} ${g.label}（${g.scenes.length} 条）`).join('；') : '（无）'));
    return;
  }
  for (const g of targets) {
    console.log(`删除：${g.wake} ${g.label}（${g.scenes.length} 条）…`);
    await deleteGroup(client, home, g);
    console.log(`✓ 已删除 ${g.wake} ${g.label}`);
  }
  const after = groupOurScenes(await client.scenes(home));
  console.log(`\n✓ 取消完成。剩余光唤醒组：${after.length ? after.map(g => `${g.wake} ${g.label}`).join('、') : '无'}`);
}

async function cmdList(opt) {
  const { client, home } = await connect(opt);
  const list = await client.scenes(home);
  const groups = groupOurScenes(list);
  if (!groups.length) { console.log('当前没有任何光唤醒自动化。'); return; }
  console.log(`共 ${groups.length} 组：`);
  for (const g of groups) {
    const times = g.scenes.map(triggerHM).filter(Boolean).sort();
    const en = g.scenes.filter(s => s.enable).length;
    const hf = holidayFilterOf(g.scenes[0]);
    const hnote = hf === 'cn_workday' ? '  节假日跳过' : hf === 'cn_freeday' ? '  仅法定节假日' : '  节假日正常';
    console.log(`  ${g.wake}  ${g.label}  ${g.scenes.length} 条  ${times[0] ?? '?'}–${times[times.length - 1] ?? '?'}  启用 ${en}/${g.scenes.length}${hnote}`);
  }
}

function holidayFilterOf(scene) {
  const d = scene.definition;
  const tw = d?.timewindow?.filter || '';
  const tr = d?.scene_trigger?.triggers?.[0]?.extra_json?.filter || '';
  return tw || tr || '';
}

function makeHolidayPatch(scene, filter) {
  const d = scene.definition;
  const triggers = (d.scene_trigger?.triggers || []).map(t => {
    const extra = { ...(t.extra_json || {}) };
    if (filter) extra.filter = filter; else delete extra.filter;
    return { ...t, extra_json: extra };
  });
  return {
    timewindow: { ...(d.timewindow || {}), filter: filter || '' },
    scene_trigger: { ...(d.scene_trigger || {}), triggers }
  };
}

function groupHolidayFilter(days) {
  return days.length > 0 && days.every(d => d >= 1 && d <= 5) ? 'cn_workday' : '';
}

async function cmdHoliday(opt) {
  const { client, home } = await connect(opt);
  const list = await client.scenes(home);
  const groups = groupOurScenes(list);
  if (!groups.length) { console.log('当前没有任何光唤醒自动化。'); return; }
  const targets = [];
  for (const g of groups) {
    const days = safeDays(g.label);
    if (!days) die(`无法识别周几标签：${g.label}`);
    const filter = groupHolidayFilter(days);
    for (const s of g.scenes) {
      if (!s.fullDefinition) continue;
      const tw = s.definition?.timewindow?.filter || '';
      const tf = (s.definition?.scene_trigger?.triggers || []).map(t => t.extra_json?.filter || '');
      if (tw === filter && tf.every(x => x === (filter || ''))) continue;
      targets.push({ scene: s, filter });
    }
  }
  if (!targets.length) {
    console.log('所有光唤醒自动化已有正确的节假日过滤：周一到周五组 = cn_workday，其他 = 不过滤。');
    return;
  }
  console.log(`将更新 ${targets.length} 条场景：周一到周五组写入 filter=cn_workday（法定节假日跳过）。`);
  if (!opt.commit) {
    console.log('当前为预览，未写入云端；确认后加 --commit。');
    return;
  }
  let done = 0;
  for (const { scene, filter } of targets) {
    const res = await client.saveScene(home, scene, makeHolidayPatch(scene, filter), true);
    if (!res.confirmed) throw new Error(`更新「${scene.name}」未确认`);
    done++;
    console.log(`✓ ${scene.name}`);
  }
  const after = await client.scenes(home);
  const ours = after.filter(s => parseSceneName(s.name));
  const bad = ours.filter(s => {
    const days = safeDays(parseSceneName(s.name).label) || [];
    const want = groupHolidayFilter(days);
    const tw = s.definition?.timewindow?.filter || '';
    const tf = (s.definition?.scene_trigger?.triggers || []).map(t => t.extra_json?.filter || '');
    return !(tw === want && tf.every(x => x === (want || '')));
  });
  console.log(`
✓ 完成：已更新 ${done} 条；回读校验 ${bad.length === 0 ? '通过' : `失败（${bad.length} 条）`}；共 ${ours.length} 条光唤醒。`);
  if (bad.length) process.exitCode = 1;
}

async function main() {
  const { cmd, opt } = parseArgs(process.argv.slice(2));
  if (opt.help || cmd === 'help' || cmd === '') { console.log(USAGE); return; }
  if (Number(process.versions.node.split('.')[0]) < 22) die('需要 Node.js 22 或更新版本');
  if (cmd === 'plan') {
    if (opt.wake === undefined) die('需要 --wake HH:MM');
    const plan = buildPlan(opt);
    printPlan(plan);
  } else if (cmd === 'apply') {
    if (opt.wake === undefined) die('需要 --wake HH:MM');
    await cmdApply(opt);
  } else if (cmd === 'cancel') {
    await cmdCancel(opt);
  } else if (cmd === 'list') {
    await cmdList(opt);
  } else if (cmd === 'holiday') {
    await cmdHoliday(opt);
  } else die(`未知命令：${cmd}\n\n${USAGE}`);
}

// 供菜单程序（wake-menu.mjs）复用；直接运行本文件时仍走 CLI。
export {
  PREFIX, MODEL, parseTime, parseDays, daysLabel, sameDays, safeDays,
  buildPlan, toInputs, connect, parseSceneName, groupOurScenes, triggerHM, deleteGroup, sceneBase, parseHolidayFilter, holidayFilterOf, makeHolidayPatch
};

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(e => {
    if (e && e.code && e.code !== 'INPUT') console.error(`✗ ${e.code}: ${e.message} ${e.details ? JSON.stringify(e.details) : ''}`);
    else console.error(`✗ ${e?.message ?? e}`);
    process.exitCode = 1;
  });
}
