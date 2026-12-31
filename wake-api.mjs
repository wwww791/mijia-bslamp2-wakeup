#!/usr/bin/env node
// 光唤醒后端（JSON in / JSON out），由 wake-gui.py / wake-web.mjs 调用。
// 用法：node wake-api.mjs <state|preview|apply|delete|saveconfig|retune> '<json>'
//  - 进度信息写到 stderr；最终结果（一行 JSON）写到 stdout。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  parseTime, parseDays, daysLabel, sameDays, safeDays, buildPlan, toInputs,
  connect, groupOurScenes, triggerHM, deleteGroup, parseSceneName, holidayFilterOf
} from './wake.mjs';
import { nextWake } from './holiday-cn.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const CFG_PATH = path.join(HERE, 'config.json');
const DEFAULTS = { steps: 10, interval: 3, start: 10, end: 100, warm: 1700, dayCt: 4000, dayCtAfter: 10, offAfter: 45 };

// ---------------- 配置 ----------------
function loadConfig() {
  try {
    const raw = JSON.parse(fs.readFileSync(CFG_PATH, 'utf8'));
    const cfg = { ...DEFAULTS };
    for (const k of Object.keys(DEFAULTS)) if (Number.isFinite(Number(raw[k]))) cfg[k] = Number(raw[k]);
    return cfg;
  } catch {
    return { ...DEFAULTS };
  }
}

function validateConfig(raw) {
  const cfg = { ...DEFAULTS };
  for (const k of Object.keys(DEFAULTS)) {
    const v = raw?.[k];
    if (v === undefined || v === null || v === '') throw new Error(`缺少参数：${k}`);
    if (!Number.isFinite(Number(v))) throw new Error(`参数 ${k} 需要是数字`);
    cfg[k] = Number(v);
  }
  if (!Number.isInteger(cfg.steps) || cfg.steps < 1 || cfg.steps > 60) throw new Error('亮度档数需为 1–60 的整数');
  if (!(cfg.interval > 0)) throw new Error('每档间隔需大于 0');
  if (!(cfg.start >= 1 && cfg.start <= 100 && cfg.end >= 1 && cfg.end <= 100 && cfg.start <= cfg.end)) throw new Error('亮度需在 1–100，且起始亮度不能大于结束亮度');
  cfg.warm = Math.round(cfg.warm);
  cfg.dayCt = Math.round(cfg.dayCt);
  if (!(cfg.warm >= 1700 && cfg.warm <= 6500)) throw new Error('渐亮段色温需在 1700–6500K');
  if (!(cfg.dayCt === 0 || (cfg.dayCt >= 1700 && cfg.dayCt <= 6500))) throw new Error('起床后色温需为 0（不切）或 1700–6500K');
  if (!Number.isFinite(cfg.dayCtAfter) || cfg.dayCtAfter < 0) throw new Error('起床后切色温延时需 ≥ 0');
  if (!Number.isFinite(cfg.offAfter) || cfg.offAfter < 0) throw new Error('起床后关灯延时需 ≥ 0');
  return cfg;
}

// ---------------- 输入归一化 ----------------
function normDays(v) {
  let days;
  if (Array.isArray(v)) days = v.map(Number);
  else days = parseDays(String(v ?? ''));
  days = [...new Set(days)].filter(d => Number.isInteger(d) && d >= 1 && d <= 7).sort((a, b) => a - b);
  if (!days.length) throw new Error('至少选一个周几');
  return days;
}

function parseTimeList(v) {
  const raw = Array.isArray(v) ? v : String(v ?? '').replace(/[\uFF0C\u3001\uFF1B;，]/g, ',').split(',');
  const tokens = raw.map(s => String(s).trim()).filter(Boolean);
  if (!tokens.length) throw new Error('至少填一个时间');
  return [...new Set(tokens.map(t => parseTime(t).str))].sort();
}

function baseOpt(cfg) {
  return {
    steps: cfg.steps, interval: cfg.interval, start: cfg.start, end: cfg.end, warm: cfg.warm,
    'day-ct': cfg.dayCt, 'day-ct-after': cfg.dayCtAfter, 'off-after': cfg.offAfter
  };
}

function makePlans(cfg, days, times) {
  return times.map(t => buildPlan({ wake: t, days: days.join(','), ...baseOpt(cfg) }));
}

function groupInfo(g) {
  const days = safeDays(g.label) || [];
  const times = g.scenes.map(triggerHM).filter(Boolean).sort();
  const enabled = g.scenes.filter(s => s.enable).length;
  return {
    key: g.key, wake: g.wake, label: g.label, days,
    count: g.scenes.length, enabled,
    holidayFilter: holidayFilterOf(g.scenes[0]),
    start: times[0] ?? null, end: times[times.length - 1] ?? null
  };
}

function sortGroups(gs) {
  return gs.sort((a, b) => (a.days[0] ?? 9) - (b.days[0] ?? 9) || a.wake.localeCompare(b.wake));
}

// ---------------- 命令 ----------------
async function cmdState() {
  const { client, home, device } = await connect({});
  const list = await client.scenes(home);
  const groups = sortGroups(groupOurScenes(list).map(groupInfo));
  const days = [...new Set(groups.flatMap(g => g.days))].sort((a, b) => a - b);
  const next = nextWake(groups);
  return {
    ok: true,
    home: { id: home.id, name: home.name },
    device: { name: device.name, model: device.model, online: Boolean(device.online) },
    groups, days, next,
    total: groups.reduce((n, g) => n + g.count, 0),
    enabled: groups.reduce((n, g) => n + g.enabled, 0),
    config: loadConfig()
  };
}

async function cmdPreview(inp) {
  const cfg = inp.config ? validateConfig(inp.config) : loadConfig();
  const days = normDays(inp.days);
  const times = parseTimeList(inp.times);
  const plans = makePlans(cfg, days, times);
  const { client, home, device } = await connect({});
  const list = await client.scenes(home);
  const overlap = groupOurScenes(list).filter(g => (safeDays(g.label) || []).some(d => days.includes(d)));
  return {
    ok: true, days, label: daysLabel(days), times,
    plans: plans.map(p => ({
      wake: p.wake.str, label: p.label, holidayFilter: p.holidayFilter,
      steps: p.steps.map(s => ({ time: s.time.str, row: s.row, name: s.name }))
    })),
    deleteGroups: overlap.map(g => ({ wake: g.wake, label: g.label, count: g.scenes.length })),
    createCount: plans.reduce((n, p) => n + p.steps.length, 0),
    config: cfg,
    device: { name: device.name, online: Boolean(device.online) }
  };
}

async function cmdApply(inp) {
  const cfg = inp.config ? validateConfig(inp.config) : loadConfig();
  const days = normDays(inp.days);
  const times = parseTimeList(inp.times);
  const plans = makePlans(cfg, days, times);
  const { client, home, device } = await connect({});
  const rawGroups = groupOurScenes(await client.scenes(home));
  const overlap = rawGroups.filter(g => (safeDays(g.label) || []).some(d => days.includes(d)));

  const deleted = [];
  for (const g of overlap) {
    await deleteGroup(client, home, g);
    deleted.push({ wake: g.wake, label: g.label, count: g.scenes.length });
    process.stderr.write(`已删除旧组：${g.wake} ${g.label}（${g.scenes.length} 条）\n`);
  }

  const ctx = { name: device.name, did: device.did, model: device.model, uid: String(home.uid) };
  const inputs = plans.flatMap(p => toInputs(p, ctx));
  let created = 0;
  try {
    for (const input of inputs) {
      const res = await client.saveScene(home, null, input, true);
      if (!res?.confirmed) throw new Error(`创建「${input.name}」未确认`);
      created++;
      process.stderr.write(`已创建 ${created}/${inputs.length}：${input.name}\n`);
    }
  } catch (e) {
    return {
      ok: false, partial: true, created, total: inputs.length, deleted,
      error: `创建中断（已成功 ${created}/${inputs.length}）：${e.message}`,
      details: e.details ?? null
    };
  }

  // 回读校验
  const after = groupOurScenes(await client.scenes(home));
  const names = new Set(inputs.map(i => i.name));
  let verified = 0, verifiedEnabled = 0;
  for (const g of after) for (const s of g.scenes) if (names.has(s.name)) { verified++; if (s.enable) verifiedEnabled++; }
  return {
    ok: true, created, total: inputs.length, deleted, times, days, label: daysLabel(days),
    verified, verifiedEnabled
  };
}

async function cmdDelete(inp) {
  const { client, home } = await connect({});
  const groups = groupOurScenes(await client.scenes(home));
  const mode = inp.mode;
  const days = mode === 'days' || mode === 'exact' ? normDays(inp.days) : null;
  const time = mode === 'time' || mode === 'exact' ? parseTime(inp.time).str : null;
  const targets = groups.filter(g => {
    const gd = safeDays(g.label) || [];
    if (mode === 'all') return true;
    if (mode === 'days') return sameDays(gd, days);
    if (mode === 'time') return g.wake === time;
    if (mode === 'exact') return sameDays(gd, days) && g.wake === time;
    return false;
  });
  const deleted = [];
  for (const g of targets) {
    await deleteGroup(client, home, g);
    deleted.push({ wake: g.wake, label: g.label, count: g.scenes.length });
    process.stderr.write(`已删除：${g.wake} ${g.label}（${g.scenes.length} 条）\n`);
  }
  return { ok: true, deleted, count: deleted.length };
}

function cmdSaveConfig(inp) {
  const cfg = validateConfig(inp.config);
  fs.writeFileSync(CFG_PATH, JSON.stringify(cfg, null, 2) + '\n', 'utf8');
  return { ok: true, config: cfg };
}

// ---------------- 色温原地改（retune） ----------------
// 场景名后缀 → 类型：01 = 渐亮段（含渐亮档）；起床后转亮 = 起床后色温档。
function ctKindOfPart(part) {
  if (part === '01') return 'warm';
  if (part === '起床后转亮') return 'day';
  return null;
}

function retuneTargets(groups, scope) {
  const out = [];
  for (const g of groups) {
    for (const s of g.scenes) {
      if (!s.fullDefinition) continue;
      const p = parseSceneName(s.name);
      if (!p) continue;
      const kind = ctKindOfPart(p.part);
      if (!kind) continue;
      if (scope !== 'all' && scope !== kind) continue;
      const actions = s.definition?.scene_action?.actions;
      if (!Array.isArray(actions)) continue;
      const idxs = [];
      let from = null;
      actions.forEach((a, i) => {
        const v = a?.payload_json?.value;
        const items = Array.isArray(v) ? v.filter(it => it && Number(it.siid) === 2 && Number(it.piid) === 3) : [];
        if (items.length) { idxs.push(i); from = items[items.length - 1].value; }
      });
      if (!idxs.length) continue;
      out.push({ group: g, scene: s, kind, idxs, from });
    }
  }
  return out;
}

function patchCtActions(actions, idxs, newVal) {
  const set = new Set(idxs);
  return actions.map((a, i) => {
    if (!set.has(i)) return a;
    const b = structuredClone(a);
    b.name = `色温 ${newVal}K`;
    b.payload_json.value = b.payload_json.value.map(it =>
      it && Number(it.siid) === 2 && Number(it.piid) === 3 ? { ...it, value: newVal } : it);
    return b;
  });
}

async function cmdRetune(inp) {
  const cfg = loadConfig();
  const scope = inp.scope ?? 'all';
  if (!['warm', 'day', 'all'].includes(scope)) throw new Error('scope 只能是 warm / day / all');
  const hasWarm = inp.warm !== undefined && inp.warm !== null && inp.warm !== '';
  const hasDay = inp.dayCt !== undefined && inp.dayCt !== null && inp.dayCt !== '';
  const warm = hasWarm ? Math.round(Number(inp.warm)) : cfg.warm;
  const dayCt = hasDay ? Math.round(Number(inp.dayCt)) : cfg.dayCt;
  if (scope !== 'day' && !(Number.isFinite(warm) && warm >= 1700 && warm <= 6500)) throw new Error('渐亮段色温需在 1700–6500K');
  if (scope !== 'warm' && !(Number.isFinite(dayCt) && dayCt >= 1700 && dayCt <= 6500)) throw new Error('起床后色温需在 1700–6500K（retune 不负责取消切换；要取消请重新添加该周几）');

  const { client, home } = await connect({});
  const groups = groupOurScenes(await client.scenes(home));
  const targets = retuneTargets(groups, scope);
  const changes = targets.map(t => {
    const to = t.kind === 'warm' ? warm : dayCt;
    return { ...t, to, update: Number(t.from) !== to };
  });
  const toUpdate = changes.filter(c => c.update);

  if (inp.dryRun) {
    return {
      ok: true, dryRun: true, scope, warm, dayCt, total: changes.length, changeCount: toUpdate.length,
      changes: changes.map(c => ({ sceneId: c.scene.scene_id, name: c.scene.name, from: c.from, to: c.to, update: c.update }))
    };
  }

  let done = 0;
  const failed = [];
  for (const c of toUpdate) {
    try {
      const actions = patchCtActions(c.scene.definition.scene_action.actions, c.idxs, c.to);
      const res = await client.saveScene(home, c.scene, { scene_action: { mode: 1, actions } }, true);
      if (!res?.confirmed) throw new Error('回读未确认');
      done++;
      process.stderr.write(`已改色温 ${done}/${toUpdate.length}：${c.scene.name} ${c.from}K → ${c.to}K\n`);
    } catch (e) {
      failed.push({ sceneId: c.scene.scene_id, name: c.scene.name, error: e?.message ?? String(e) });
      process.stderr.write(`色温修改中断：${c.scene.name}（${e?.message ?? e}）\n`);
      break;
    }
  }

  if (failed.length) {
    return {
      ok: false, partial: true, updated: done, needUpdate: toUpdate.length, total: changes.length,
      skipped: changes.length - toUpdate.length, failed, config: cfg,
      error: `色温修改中断（已成功 ${done}/${toUpdate.length}）：${failed[0].error}`
    };
  }
  const nextCfg = { ...cfg };
  if (scope !== 'day') nextCfg.warm = warm;
  if (scope !== 'warm') nextCfg.dayCt = dayCt;
  fs.writeFileSync(CFG_PATH, JSON.stringify(nextCfg, null, 2) + '\n', 'utf8');
  return {
    ok: true, updated: done, needUpdate: toUpdate.length, total: changes.length,
    skipped: changes.length - toUpdate.length, warm: nextCfg.warm, dayCt: nextCfg.dayCt, config: nextCfg
  };
}

async function main() {
  const [cmd, raw] = process.argv.slice(2);
  let inp = {};
  if (raw) {
    try { inp = JSON.parse(raw); }
    catch (e) { throw new Error('参数 JSON 无法解析：' + e.message); }
  }
  if (cmd === 'state') return await cmdState();
  if (cmd === 'preview') return await cmdPreview(inp);
  if (cmd === 'apply') return await cmdApply(inp);
  if (cmd === 'delete') return await cmdDelete(inp);
  if (cmd === 'saveconfig') return cmdSaveConfig(inp);
  if (cmd === 'retune') return await cmdRetune(inp);
  if (cmd === 'defaults') return { ok: true, config: { ...DEFAULTS } };
  throw new Error(`未知命令：${cmd}`);
}

main()
  .then(res => { process.stdout.write(JSON.stringify(res) + '\n'); })
  .catch(e => {
    process.stdout.write(JSON.stringify({ ok: false, error: e?.message ?? String(e), details: e?.details ?? null }) + '\n');
  });
