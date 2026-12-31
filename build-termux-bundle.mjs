#!/usr/bin/env node
// 重新生成 termux/bslamp2 应用目录 + bslamp2-termux.tar.gz（打包前请确认 data/ 下没有 auth.json）
// 用法：node build-termux-bundle.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const TERMUX = path.join(ROOT, 'termux');
const B = path.join(TERMUX, 'bslamp2');
const APP = path.join(B, 'app');
const LIB = path.join(B, 'mijia-cloud', 'scripts');

fs.mkdirSync(path.join(APP, 'web'), { recursive: true });
fs.mkdirSync(LIB, { recursive: true });
fs.mkdirSync(path.join(B, 'data'), { recursive: true });

for (const f of ['wake.mjs', 'wake-api.mjs', 'wake-web.mjs', 'holiday-cn.mjs']) fs.copyFileSync(path.join(ROOT, f), path.join(APP, f));
if (fs.existsSync(path.join(ROOT, 'config.json'))) fs.copyFileSync(path.join(ROOT, 'config.json'), path.join(APP, 'config.json'));
fs.cpSync(path.join(ROOT, 'web'), path.join(APP, 'web'), { recursive: true });
for (const f of ['client.mjs', 'cloud.mjs', 'inspect.mjs', 'mijia.mjs']) {
  fs.copyFileSync(path.join(ROOT, 'mijia-cloud', 'scripts', f), path.join(LIB, f));
}
if (!fs.existsSync(path.join(B, 'data', '.keep'))) fs.writeFileSync(path.join(B, 'data', '.keep'), '');
if (fs.existsSync(path.join(B, 'data', 'auth.json'))) {
  console.error('✗ termux/bslamp2/data/auth.json 存在：打包前请先移除登录会话文件！');
  process.exit(1);
}
// 用相对路径跑 tar，避免 Windows 下 D:\ 被 tar 当成远程主机名
execFileSync('tar', ['-czf', 'bslamp2-termux.tar.gz', '-C', 'termux', 'bslamp2'], { cwd: ROOT, stdio: 'inherit' });
console.log('✓ 已生成', path.join(ROOT, 'bslamp2-termux.tar.gz'));
