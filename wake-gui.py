# -*- coding: utf-8 -*-
"""光唤醒 · 米家床头灯 2 设置面板（tkinter 桌面窗口）

用法：双击 桌面\\光唤醒.bat（或本目录 光唤醒面板.bat / 光唤醒菜单.bat 控制台版）。
所有云端读写通过 wake-api.mjs（Node）完成，本文件只负责界面与交互。
"""
import ctypes
import json
import os
import queue
import shutil
import subprocess
import threading
import time
import urllib.request
import webbrowser
from datetime import datetime, timedelta

import tkinter as tk
from tkinter import messagebox

HERE = os.path.dirname(os.path.abspath(__file__))
API = os.path.join(HERE, 'wake-api.mjs')
DATA_DIR = os.environ.get('WAKE_DATA_DIR') or os.path.join(HERE, 'data')
QR_SERVER = os.path.join(HERE, 'qr-login-server.mjs')
QR_LOG = os.path.join(DATA_DIR, 'qr-server.log')
QR_PORT = 27391
QR_URL = 'http://127.0.0.1:%d/' % QR_PORT
CREATE_NO_WINDOW = 0x08000000 if os.name == 'nt' else 0
DEFAULTS = {'steps': 10, 'interval': 3, 'start': 10, 'end': 100, 'warm': 1700, 'dayCt': 4000, 'dayCtAfter': 10, 'offAfter': 45}


def find_node():
    for p in (os.environ.get('WAKE_NODE'), shutil.which('node')):
        if p and os.path.exists(p):
            return p
    return None


NODE = find_node()

# ---------- 配色（日出：深蓝底 + 琥珀色点缀）----------
BG = '#0f1320'
PANEL = '#171d2e'
PANEL2 = '#1f2740'
FG = '#eef2fb'
MUTED = '#8b96b3'
ACCENT = '#ffb454'
ACCENT_DK = '#ff9a3c'
SUCCESS = '#4ade80'
WARN = '#fbbf24'
DANGER = '#f87171'
BTN_BG = '#26304b'
BTN_HOVER = '#344166'
LOG_BG = '#0b1018'
CHIP_BG = '#2b3654'
CHIP_FG = '#ffd9a0'
BORDER = '#2a3350'
ENTRY_BG = '#10162a'
FONT = 'Microsoft YaHei UI'
WEEK = ['周一', '周二', '周三', '周四', '周五', '周六', '周日']


def ui(size, bold=False):
    return (FONT, size, 'bold' if bold else 'normal')


def fmt_num(v):
    try:
        f = float(v)
        return str(int(f)) if f.is_integer() else ('%g' % f)
    except Exception:
        return str(v)


def params_text(c):
    parts = ['渐亮 %s 档' % fmt_num(c['steps']), '每 %s 分钟 +1 档' % fmt_num(c['interval']),
             '%s%% → %s%%' % (fmt_num(c['start']), fmt_num(c['end'])), '渐亮色温 %sK' % fmt_num(c['warm'])]
    parts.append('起床后 +%s 分钟 %s' % (fmt_num(c['dayCtAfter']), (fmt_num(c['dayCt']) + 'K') if c['dayCt'] else '不切色温'))
    parts.append(('+%s 分钟关灯' % fmt_num(c['offAfter'])) if c['offAfter'] else '不自动关灯')
    return ' · '.join(parts)


def days_label(days):
    ds = sorted(set(days))
    if len(ds) == 7:
        return '每天'
    if ds == [1, 2, 3, 4, 5]:
        return '工作日'
    if ds == [6, 7]:
        return '周末'
    return '、'.join(WEEK[d - 1] for d in ds if 1 <= d <= 7)


def make_button(parent, text, command, size=10, bold=True, primary=False, danger=False, padx=14, pady=7):
    if primary:
        bg, bg_hover, fg, active_fg = ACCENT, ACCENT_DK, '#241505', '#241505'
    elif danger:
        bg, bg_hover, fg, active_fg = DANGER, '#dc5b5b', '#2a0b0b', '#2a0b0b'
    else:
        bg, bg_hover, fg, active_fg = BTN_BG, BTN_HOVER, FG, FG
    b = tk.Button(parent, text=text, command=command, font=ui(size, bold), bg=bg, fg=fg,
                  activebackground=bg_hover, activeforeground=active_fg, relief='flat', bd=0,
                  padx=padx, pady=pady, cursor='hand2', highlightthickness=0)

    def enter(_e):
        if str(b['state']) != 'disabled':
            b.configure(bg=bg_hover)

    def leave(_e):
        if str(b['state']) != 'disabled':
            b.configure(bg=bg)
    b.bind('<Enter>', enter)
    b.bind('<Leave>', leave)
    return b


def make_entry(parent, width=24):
    return tk.Entry(parent, width=width, font=ui(11), bg=ENTRY_BG, fg=FG, insertbackground=FG,
                    selectbackground=CHIP_BG, selectforeground=FG, relief='flat', bd=0,
                    highlightthickness=1, highlightbackground=BORDER, highlightcolor=ACCENT)


def make_check(parent, text, var, bg=BG):
    return tk.Checkbutton(parent, text=text, variable=var, bg=bg, fg=FG, selectcolor=ENTRY_BG,
                          activebackground=bg, activeforeground=FG, font=ui(10), bd=0,
                          highlightthickness=0, cursor='hand2')


def make_radio(parent, text, var, value, bg=BG):
    return tk.Radiobutton(parent, text=text, variable=var, value=value, bg=bg, fg=FG, selectcolor=ENTRY_BG,
                          activebackground=bg, activeforeground=FG, font=ui(10), bd=0,
                          highlightthickness=0, cursor='hand2')


def center_dialog(dlg, parent, w, h):
    dlg.update_idletasks()
    x = parent.winfo_rootx() + (parent.winfo_width() - w) // 2
    y = parent.winfo_rooty() + (parent.winfo_height() - h) // 2
    dlg.geometry('%dx%d+%d+%d' % (w, h, max(0, x), max(0, y)))


def preview_text(res):
    lines = ['将创建 %d 条自动化（%s；时间：%s）' % (res['createCount'], res['label'], ', '.join(res['times']))]
    for p in res['plans']:
        lines.append('')
        lines.append('【%s %s】共 %d 条' % (p['wake'], p['label'], len(p['steps'])))
        for s in p['steps']:
            lines.append('  ' + s['row'])
    if res.get('deleteGroups'):
        lines.append('')
        lines.append('会先删除这些周几上的旧组：')
        for g in res['deleteGroups']:
            lines.append('  %s %s（%d 条）' % (g['wake'], g['label'], g['count']))
    return '\n'.join(lines)


class WakeGui:
    def __init__(self, root):
        self.root = root
        self.q = queue.Queue()
        self.busy = False
        self.login_watch = False
        self.state = None
        self.cfg = dict(DEFAULTS)
        root.title('光唤醒 · 米家床头灯 2')
        root.configure(bg=BG)
        root.geometry('980x790')
        root.minsize(920, 720)
        self._build_header()
        self._build_cards()
        self._build_params()
        self._build_buttons()
        self._build_log()
        root.protocol('WM_DELETE_WINDOW', root.destroy)
        root.after(80, self._poll)
        root.after(200, lambda: self.refresh_state(initial=True))

    # ---------------- 界面构建 ----------------
    def _build_header(self):
        hdr = tk.Frame(self.root, bg=BG)
        hdr.pack(fill='x', padx=22, pady=(18, 10))
        left = tk.Frame(hdr, bg=BG)
        left.pack(side='left', anchor='w')
        tk.Label(left, text='光唤醒', font=ui(22, True), fg=FG, bg=BG).pack(anchor='w')
        tk.Label(left, text='米家床头灯 2 · 每日定时自动化', font=ui(10), fg=MUTED, bg=BG).pack(anchor='w', pady=(2, 0))
        right = tk.Frame(hdr, bg=BG)
        right.pack(side='right', anchor='e')
        self.lbl_dev = tk.Label(right, text='● 连接中…', font=ui(10, True), fg=WARN, bg=BG)
        self.lbl_dev.pack(anchor='e')
        self.lbl_sum = tk.Label(right, text='读取中…', font=ui(12, True), fg=FG, bg=BG)
        self.lbl_sum.pack(anchor='e', pady=(4, 0))
        self.lbl_next = tk.Label(right, text='下次唤醒：—', font=ui(9), fg=MUTED, bg=BG)
        self.lbl_next.pack(anchor='e', pady=(3, 0))

    def _build_cards(self):
        wrap = tk.Frame(self.root, bg=BG)
        wrap.pack(fill='x', padx=22)
        self.cards = []
        for i in range(1, 8):
            card = tk.Frame(wrap, bg=PANEL, highlightbackground=BORDER, highlightthickness=1, padx=9, pady=9, cursor='hand2')
            card.grid(row=0, column=i - 1, sticky='nsew', padx=(0 if i == 1 else 6, 0))
            wrap.columnconfigure(i - 1, weight=1, uniform='day')
            top = tk.Frame(card, bg=PANEL)
            top.pack(fill='x')
            title = tk.Label(top, text=WEEK[i - 1], font=ui(11, True), fg=FG, bg=PANEL)
            title.pack(side='left')
            today_tag = tk.Label(top, text='', font=ui(8), fg=ACCENT, bg=PANEL)
            today_tag.pack(side='right')
            times = tk.Frame(card, bg=PANEL)
            times.pack(fill='x', pady=(6, 6))
            foot = tk.Label(card, text='未设置', font=ui(8), fg=MUTED, bg=PANEL)
            foot.pack(anchor='w')

            def enter(_e, c=card):
                c.configure(highlightbackground=ACCENT)

            def leave(_e, c=card):
                c.configure(highlightbackground=BORDER)

            def click(_e, d=i):
                self.open_add(preset_day=d)
            d = {'frame': card, 'title': title, 'today': today_tag, 'times': times, 'foot': foot,
                 'enter': enter, 'leave': leave, 'click': click, 'day': i}
            for w in (card, top, title, today_tag, times, foot):
                w.bind('<Enter>', enter)
                w.bind('<Leave>', leave)
                w.bind('<Button-1>', click)
            self.cards.append(d)
        tk.Label(self.root, text='点任意一天，可直接为该天添加 / 修改唤醒（同一周几的旧组在写入时自动替换）。',
                 font=ui(8), fg='#5d6a88', bg=BG).pack(anchor='w', padx=24, pady=(5, 0))

    def _build_params(self):
        self.lbl_params = tk.Label(self.root, text='', font=ui(9), fg=MUTED, bg=BG, justify='left', anchor='w', wraplength=920)
        self.lbl_params.pack(fill='x', padx=22, pady=(10, 0))

    def _build_buttons(self):
        bar = tk.Frame(self.root, bg=BG)
        bar.pack(fill='x', padx=22, pady=(13, 8))
        make_button(bar, '＋ 添加 / 修改', lambda: self.open_add(), primary=True).pack(side='left')
        make_button(bar, '－ 删除', self.open_delete).pack(side='left', padx=(8, 0))
        make_button(bar, '⚙ 生成参数', self.open_params).pack(side='left', padx=(8, 0))
        make_button(bar, '⟳ 刷新', lambda: self.refresh_state()).pack(side='left', padx=(8, 0))
        make_button(bar, '扫码登录', self.do_login).pack(side='right')

    def _build_log(self):
        box = tk.Frame(self.root, bg=BG, highlightbackground=BORDER, highlightthickness=1)
        box.pack(fill='both', expand=True, padx=22, pady=(0, 16))
        self.log_text = tk.Text(box, bg=LOG_BG, fg=FG, insertbackground=FG, relief='flat', bd=0, font=ui(9),
                                wrap='word', height=9, padx=10, pady=8, state='disabled', highlightthickness=0)
        sb = tk.Scrollbar(box, command=self.log_text.yview, bg=PANEL2, troughcolor=LOG_BG,
                          activebackground=MUTED, relief='flat', bd=0, width=12)
        self.log_text.configure(yscrollcommand=sb.set)
        sb.pack(side='right', fill='y')
        self.log_text.pack(side='left', fill='both', expand=True)
        self.log_text.tag_configure('time', foreground='#5d6a88')
        self.log_text.tag_configure('info', foreground=FG)
        self.log_text.tag_configure('ok', foreground=SUCCESS)
        self.log_text.tag_configure('warn', foreground=WARN)
        self.log_text.tag_configure('err', foreground=DANGER)

    # ---------------- 日志 / 队列 / 后端 ----------------
    def log(self, text, kind='info'):
        try:
            self.log_text.configure(state='normal')
            self.log_text.insert('end', time.strftime('[%H:%M:%S] '), 'time')
            self.log_text.insert('end', str(text) + '\n', kind)
            self.log_text.see('end')
            self.log_text.configure(state='disabled')
        except tk.TclError:
            pass

    def _poll(self):
        try:
            for _ in range(200):
                item = self.q.get_nowait()
                kind = item[0]
                if kind == 'log':
                    self.log(item[1], item[2] if len(item) > 2 else 'info')
                elif kind == 'login_ok':
                    self.login_watch = False
                    self.log('米家登录成功，正在刷新设置…', 'ok')
                    self.refresh_state()
                elif kind == 'done':
                    _, cb, res = item
                    self.busy = False
                    if cb:
                        try:
                            cb(res)
                        except Exception as e:
                            self.log('处理结果时出错：%s' % e, 'err')
        except queue.Empty:
            pass
        except Exception as e:
            self.log('内部队列出错：%s' % e, 'err')
        try:
            self.root.after(80, self._poll)
        except tk.TclError:
            pass

    def run_async(self, cmd, payload, cb):
        if self.busy:
            self.log('上一个操作还没完成，请稍候再试。', 'warn')
            return False
        if not NODE:
            self.log('找不到 node。请确认已安装 Node.js 22+ 并已加入 PATH，或设置环境变量 WAKE_NODE。', 'err')
            return False
        self.busy = True

        def work():
            try:
                res = self._call(cmd, payload)
            except Exception as e:
                res = {'ok': False, 'error': str(e)}
            self.q.put(('done', cb, res))
        threading.Thread(target=work, daemon=True).start()
        return True

    def _call(self, cmd, payload):
        args = [NODE, API, cmd]
        if payload is not None:
            args.append(json.dumps(payload, ensure_ascii=False))
        proc = subprocess.Popen(args, cwd=HERE, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                                text=True, encoding='utf-8', errors='replace', creationflags=CREATE_NO_WINDOW)
        for line in proc.stderr:
            line = line.rstrip()
            if line:
                self.q.put(('log', line, 'info'))
        out = proc.stdout.read()
        proc.wait()
        lines = [l for l in out.splitlines() if l.strip()]
        if not lines:
            return {'ok': False, 'error': '后端没有输出（exit %s）' % proc.returncode}
        try:
            return json.loads(lines[-1])
        except Exception:
            return {'ok': False, 'error': '无法解析后端输出：' + lines[-1][:200]}

    # ---------------- 状态刷新 ----------------
    def refresh_state(self, initial=False, quiet=False):
        def done(res):
            if not res.get('ok'):
                self.log('读取云端设置失败：' + str(res.get('error', '未知错误')), 'err')
                if self.state is None:
                    self.lbl_dev.configure(text='● 未连接', fg=WARN)
                    self.lbl_sum.configure(text='未连接')
            else:
                self.state = res
                self.cfg = res['config']
                self.apply_state()
                if not quiet:
                    self.log('已刷新：%d 天有唤醒 · %d 组 · %d 条自动化（启用 %d 条）。'
                             % (len(res['days']), len(res['groups']), res['total'], res['enabled']))
        if not self.run_async('state', None, done):
            if initial or quiet:
                self.root.after(500, lambda: self.refresh_state(quiet=True))

    def apply_state(self):
        st = self.state
        if not st:
            return
        days, groups = st['days'], st['groups']
        dev = st['device']
        self.lbl_dev.configure(text=('● %s 在线' % dev['name']) if dev['online'] else ('● %s 离线' % dev['name']),
                               fg=SUCCESS if dev['online'] else DANGER)
        self.lbl_sum.configure(text='%d 天有唤醒 · %d 组 · %d 条' % (len(days), len(groups), st['total']))
        self.lbl_next.configure(text=self.next_wake_text())
        today = datetime.now().isoweekday()
        for i in range(1, 8):
            c = self.cards[i - 1]
            c['title'].configure(fg=ACCENT if i == today else FG)
            c['today'].configure(text='今天' if i == today else '')
            tf = c['times']
            for w in tf.winfo_children():
                w.destroy()
            gs = [g for g in groups if i in g['days']]
            times = sorted({g['wake'] for g in gs})
            if times:
                for t in times:
                    chip = tk.Label(tf, text=' %s ' % t, font=ui(10, True), fg=CHIP_FG, bg=CHIP_BG, padx=4, pady=2)
                    chip.pack(anchor='w', pady=1, fill='x')
                    chip.bind('<Enter>', c['enter'])
                    chip.bind('<Leave>', c['leave'])
                    chip.bind('<Button-1>', c['click'])
            else:
                tk.Label(tf, text='—', font=ui(10), fg='#4b5675', bg=PANEL).pack(anchor='w')
            if gs:
                c['foot'].configure(text='%d 组 · %d 条' % (len(gs), sum(g['count'] for g in gs)), fg=MUTED)
            else:
                c['foot'].configure(text='未设置', fg='#5d6a88')
        self.lbl_params.configure(text=params_text(self.cfg))

    def next_wake_text(self):
        if not self.state:
            return '下次唤醒：—'
        n = self.state.get('next')
        if n:
            off = n.get('dayOffset', 0)
            if off == 0:
                prefix = '今天'
            elif off == 1:
                prefix = '明天'
            else:
                prefix = '%d月%d日' % (int(n['date'][5:7]), int(n['date'][8:10]))
            wdname = WEEK[int(n.get('weekday', 1)) - 1]
            hf = n.get('holidayFilter', '')
            tag = ' · 节假日跳过' if hf == 'cn_workday' else (' · 仅节假日' if hf == 'cn_freeday' else '')
            return '下次唤醒：%s %s（%s%s）' % (prefix, n['wake'], wdname, tag)
        now = datetime.now()
        best = None
        best_off = None
        for off in range(0, 8):
            d = (now + timedelta(days=off)).date()
            wd = d.isoweekday()
            for g in self.state['groups']:
                if wd not in g['days']:
                    continue
                try:
                    hh, mm = [int(x) for x in g['wake'].split(':')]
                except Exception:
                    continue
                dt = datetime(d.year, d.month, d.day, hh, mm)
                if dt <= now:
                    continue
                if best is None or dt < best:
                    best, best_off = dt, off
        if best is None:
            return '下次唤醒：—'
        wdname = WEEK[best.isoweekday() - 1]
        prefix = '今天' if best_off == 0 else ('明天' if best_off == 1 else '%d月%d日' % (best.month, best.day))
        return '下次唤醒：%s %s（%s）' % (prefix, best.strftime('%H:%M'), wdname)

    # ---------------- 操作入口 ----------------
    def open_add(self, preset_day=None):
        dlg = AddDialog(self, preset_day=preset_day)
        self.root.wait_window(dlg)

    def open_delete(self):
        dlg = DeleteDialog(self)
        self.root.wait_window(dlg)

    def open_params(self):
        dlg = ParamsDialog(self)
        self.root.wait_window(dlg)

    # ---------------- 扫码登录 ----------------
    @staticmethod
    def _login_status():
        try:
            with urllib.request.urlopen(QR_URL + 'status', timeout=1.2) as r:
                return json.loads(r.read().decode('utf-8'))
        except Exception:
            return None

    def do_login(self):
        if self.login_watch:
            webbrowser.open(QR_URL)
            self.log('登录页已打开，请用米家 App 扫码。', 'info')
            return
        self.login_watch = True
        self.log('正在准备扫码登录页…', 'info')
        threading.Thread(target=self._login_worker, daemon=True).start()

    def _login_worker(self):
        try:
            st = self._login_status()
            if st is None:
                if not NODE or not os.path.exists(QR_SERVER):
                    self.q.put(('log', '找不到扫码登录服务文件，无法打开登录页。', 'err'))
                    return
                try:
                    logf = open(QR_LOG, 'a', encoding='utf-8')
                    subprocess.Popen([NODE, QR_SERVER], cwd=DATA_DIR, stdout=logf, stderr=subprocess.STDOUT,
                                     creationflags=CREATE_NO_WINDOW, close_fds=True)
                except Exception as e:
                    self.q.put(('log', '启动扫码登录服务失败：%s' % e, 'err'))
                    return
                for _ in range(24):
                    time.sleep(0.25)
                    st = self._login_status()
                    if st:
                        break
                if not st:
                    self.q.put(('log', '扫码登录服务没有响应，请稍后再试。', 'err'))
                    return
            if st.get('status') == 'authenticated':
                self.q.put(('login_ok',))
                return
            webbrowser.open(QR_URL)
            self.q.put(('log', '已打开扫码登录页面：%s —— 用米家 App 扫一扫，登录成功后这里会自动刷新。' % QR_URL, 'info'))
            deadline = time.time() + 240
            while time.time() < deadline:
                time.sleep(2)
                cur = self._login_status()
                if cur and cur.get('status') == 'authenticated':
                    self.q.put(('login_ok',))
                    return
                if cur is None:
                    self.q.put(('log', '扫码登录页已关闭或连接中断。', 'warn'))
                    return
            self.q.put(('log', '等待扫码超时，需要时再点「扫码登录」。', 'warn'))
        finally:
            self.login_watch = False


class AddDialog(tk.Toplevel):
    def __init__(self, app, preset_day=None):
        super().__init__(app.root)
        self.app = app
        self.title('光唤醒 · 添加 / 修改')
        self.configure(bg=BG)
        self.transient(app.root)
        self.resizable(False, False)
        self.protocol('WM_DELETE_WINDOW', self._cancel)
        outer = tk.Frame(self, bg=BG, padx=18, pady=16)
        outer.pack(fill='both', expand=True)
        tk.Label(outer, text='添加 / 修改唤醒', font=ui(15, True), fg=FG, bg=BG).pack(anchor='w')
        tk.Label(outer, text='先勾选周几。时间可以写 7:00、早上7点、9点半、下午2点、晚上10点；多个时间用逗号隔开。',
                 font=ui(9), fg=MUTED, bg=BG, wraplength=660, justify='left').pack(anchor='w', pady=(4, 8))
        self.dvars = {}
        row = tk.Frame(outer, bg=BG)
        row.pack(fill='x')
        for i in range(1, 8):
            v = tk.BooleanVar(value=(preset_day == i))
            self.dvars[i] = v
            make_check(row, WEEK[i - 1], v).pack(side='left', padx=(0, 4))
        quick = tk.Frame(outer, bg=BG)
        quick.pack(fill='x', pady=(6, 12))
        for name in ('每天', '工作日', '周末', '清空'):
            make_button(quick, name, lambda n=name: self._quick(n), size=9, bold=False, padx=9, pady=3).pack(side='left', padx=(0, 6))
        trow = tk.Frame(outer, bg=BG)
        trow.pack(fill='x')
        tk.Label(trow, text='起床时间', font=ui(10, True), fg=FG, bg=BG).pack(side='left')
        self.tvar = tk.StringVar()
        self.time_entry = make_entry(trow, 34)
        self.time_entry.configure(textvariable=self.tvar)
        self.time_entry.pack(side='left', padx=(10, 10))
        tk.Label(trow, text='如 7:00 / 早上7点 / 下午2点', font=ui(8), fg=MUTED, bg=BG).pack(side='left')
        pframe = tk.Frame(outer, bg=LOG_BG, highlightbackground=BORDER, highlightthickness=1)
        pframe.pack(fill='both', expand=True, pady=(12, 8))
        self.preview = tk.Text(pframe, height=15, width=82, bg=LOG_BG, fg=FG, relief='flat', bd=0, font=ui(9),
                               padx=10, pady=8, wrap='word', state='disabled', highlightthickness=0)
        psb = tk.Scrollbar(pframe, command=self.preview.yview, bg=PANEL2, troughcolor=LOG_BG,
                           activebackground=MUTED, relief='flat', bd=0, width=12)
        self.preview.configure(yscrollcommand=psb.set)
        psb.pack(side='right', fill='y')
        self.preview.pack(side='left', fill='both', expand=True)
        self.status_lbl = tk.Label(outer, text='', font=ui(9), fg=MUTED, bg=BG, anchor='w')
        self.status_lbl.pack(fill='x', pady=(0, 8))
        brow = tk.Frame(outer, bg=BG)
        brow.pack(fill='x')
        make_button(brow, '取消', self._cancel).pack(side='right')
        make_button(brow, '写入云端', self._write, primary=True).pack(side='right', padx=(0, 8))
        make_button(brow, '预览', self._preview).pack(side='right', padx=(0, 8))
        center_dialog(self, app.root, 760, 700)
        self.grab_set()
        self.time_entry.focus_set()

    def _alive(self):
        return bool(self.winfo_exists())

    def _set_status(self, text, color=MUTED):
        if self._alive():
            self.status_lbl.configure(text=text, fg=color)

    def _show_preview(self, text):
        if not self._alive():
            return
        self.preview.configure(state='normal')
        self.preview.delete('1.0', 'end')
        self.preview.insert('1.0', text)
        self.preview.configure(state='disabled')

    def _quick(self, name):
        sel = {'每天': range(1, 8), '工作日': range(1, 6), '周末': (6, 7)}.get(name, ())
        for i in range(1, 8):
            self.dvars[i].set(i in sel)
        self.time_entry.focus_set()

    def _collect(self):
        days = [i for i in range(1, 8) if self.dvars[i].get()]
        times = self.tvar.get().strip()
        if not days:
            messagebox.showwarning('光唤醒', '至少选一个周几。', parent=self)
            return None
        if not times:
            messagebox.showwarning('光唤醒', '请填写起床时间，例如 7:00 或 早上7点。', parent=self)
            return None
        return {'days': days, 'times': times}

    def _preview(self):
        p = self._collect()
        if not p:
            return
        if not self.app.run_async('preview', p, self._on_preview):
            self._set_status('上一个操作还没完成，请稍候…', WARN)
            return
        self._set_status('正在生成预览…', WARN)

    def _on_preview(self, res):
        if not self._alive():
            return
        if not res.get('ok'):
            self._show_preview('预览失败：%s' % res.get('error'))
            self._set_status('', MUTED)
            return
        self.last = res
        self._show_preview(preview_text(res))
        self._set_status('将创建 %d 条自动化（%s）' % (res['createCount'], res['label']), MUTED)

    def _write(self):
        p = self._collect()
        if not p:
            return
        if not self.app.run_async('preview', p, lambda res: self._after_confirm(res, p)):
            self._set_status('上一个操作还没完成，请稍候…', WARN)
            return
        self._set_status('正在生成预览…', WARN)

    def _after_confirm(self, res, payload):
        if not self._alive():
            return
        if not res.get('ok'):
            self._show_preview('预览失败：%s' % res.get('error'))
            self._set_status('', MUTED)
            return
        self._show_preview(preview_text(res))
        msg = '将创建 %d 条自动化（%s）。' % (res['createCount'], res['label'])
        if res.get('deleteGroups'):
            ds = '；'.join('%s %s（%d 条）' % (g['wake'], g['label'], g['count']) for g in res['deleteGroups'])
            msg += '\n\n以下周几上的旧自动化会先被删除：\n' + ds
        msg += '\n\n写入云端后立即生效，确认？'
        if not messagebox.askyesno('光唤醒 · 确认写入', msg, parent=self):
            self._set_status('已取消。', MUTED)
            return
        if not self.app.run_async('apply', payload, self._on_applied):
            self._set_status('上一个操作还没完成，请稍候…', WARN)
            return
        self._set_status('正在写入云端…（下方日志会显示进度）', WARN)

    def _on_applied(self, res):
        if res.get('ok'):
            self.app.log('写入完成：新建 %d 条（%s），删除旧组 %d 条，回读校验 %d 条（启用 %d）。'
                         % (res['created'], res['label'], sum(g['count'] for g in res['deleted']),
                            res['verified'], res['verifiedEnabled']), 'ok')
            if self._alive():
                self.destroy()
            self.app.refresh_state(quiet=True)
        else:
            msg = str(res.get('error', '未知错误'))
            self.app.log('写入失败：' + msg, 'err')
            if res.get('details'):
                self.app.log('详情：' + json.dumps(res['details'], ensure_ascii=False)[:500], 'err')
            self._set_status('写入失败：' + msg, DANGER)
            if self._alive():
                messagebox.showerror('光唤醒 · 写入失败', msg, parent=self)

    def _cancel(self):
        if self.app.busy:
            self._set_status('正在处理，请稍候…', WARN)
            return
        self.destroy()


class DeleteDialog(tk.Toplevel):
    def __init__(self, app):
        super().__init__(app.root)
        self.app = app
        self.title('光唤醒 · 删除')
        self.configure(bg=BG)
        self.transient(app.root)
        self.resizable(False, False)
        outer = tk.Frame(self, bg=BG, padx=18, pady=16)
        outer.pack(fill='both', expand=True)
        tk.Label(outer, text='删除唤醒自动化', font=ui(15, True), fg=FG, bg=BG).pack(anchor='w')
        tk.Label(outer, text='先选删除方式，再勾选周几 / 填时间。', font=ui(9), fg=MUTED, bg=BG).pack(anchor='w', pady=(4, 8))
        self.mode = tk.StringVar(value='days')
        mframe = tk.Frame(outer, bg=BG)
        mframe.pack(fill='x')
        for val, text in (('days', '按周几：删除这些周几的全部唤醒'),
                          ('time', '按时间：删除所有天上这个时间的唤醒'),
                          ('exact', '周几 + 时间：只删这些周几在这个时间的唤醒'),
                          ('all', '全部清空：删除所有光唤醒自动化')):
            make_radio(mframe, text, self.mode, val).pack(anchor='w', pady=2)
        drow = tk.Frame(outer, bg=BG)
        drow.pack(fill='x', pady=(10, 6))
        tk.Label(drow, text='周几', font=ui(10, True), fg=FG, bg=BG).pack(side='left', padx=(0, 8))
        self.dvars = {}
        for i in range(1, 8):
            v = tk.BooleanVar(value=False)
            self.dvars[i] = v
            make_check(drow, WEEK[i - 1], v).pack(side='left', padx=(0, 3))
        trow = tk.Frame(outer, bg=BG)
        trow.pack(fill='x')
        tk.Label(trow, text='时间', font=ui(10, True), fg=FG, bg=BG).pack(side='left')
        self.tvar = tk.StringVar()
        make_entry(trow, 24).configure(textvariable=self.tvar)
        self.time_entry = trow.winfo_children()[-1]
        self.time_entry.pack(side='left', padx=(10, 8))
        tk.Label(trow, text='如 早上7点 / 15:50', font=ui(8), fg=MUTED, bg=BG).pack(side='left')
        self.status_lbl = tk.Label(outer, text='', font=ui(9), fg=MUTED, bg=BG, anchor='w')
        self.status_lbl.pack(fill='x', pady=(10, 8))
        brow = tk.Frame(outer, bg=BG)
        brow.pack(fill='x')
        make_button(brow, '取消', self.destroy).pack(side='right')
        make_button(brow, '删除', self._go, danger=True).pack(side='right', padx=(0, 8))
        center_dialog(self, app.root, 620, 430)
        self.grab_set()

    def _alive(self):
        return bool(self.winfo_exists())

    def _set_status(self, text, color=MUTED):
        if self._alive():
            self.status_lbl.configure(text=text, fg=color)

    def _go(self):
        mode = self.mode.get()
        days = [i for i in range(1, 8) if self.dvars[i].get()]
        t = self.tvar.get().strip()
        payload = {'mode': mode}
        if mode in ('days', 'exact'):
            if not days:
                messagebox.showwarning('光唤醒', '请勾选周几。', parent=self)
                return
            payload['days'] = days
        if mode in ('time', 'exact'):
            if not t:
                messagebox.showwarning('光唤醒', '请填写时间，例如 早上7点。', parent=self)
                return
            payload['time'] = t
        desc = {'days': '删除 %s 的全部唤醒' % days_label(days),
                'time': '删除所有天上「%s」的唤醒' % t,
                'exact': '删除 %s 在「%s」的唤醒' % (days_label(days), t),
                'all': '删除全部光唤醒自动化'}[mode]
        if not messagebox.askyesno('光唤醒 · 确认删除', desc + '。\n\n确认？', parent=self):
            return
        if not self.app.run_async('delete', payload, self._done):
            self._set_status('上一个操作还没完成，请稍候…', WARN)
            return
        self._set_status('正在删除…', WARN)

    def _done(self, res):
        if not res.get('ok'):
            msg = str(res.get('error', '未知错误'))
            self.app.log('删除失败：' + msg, 'err')
            if self._alive():
                self._set_status('删除失败：' + msg, DANGER)
                messagebox.showerror('光唤醒 · 删除失败', msg, parent=self)
            return
        d = res.get('deleted', [])
        if not d:
            self.app.log('没有找到匹配的光唤醒自动化。', 'warn')
            if self._alive():
                messagebox.showinfo('光唤醒', '没有找到匹配的光唤醒自动化。', parent=self)
                self.destroy()
            return
        total = sum(x['count'] for x in d)
        self.app.log('已删除：' + '；'.join('%s %s（%d 条）' % (x['wake'], x['label'], x['count']) for x in d) + '，共 %d 条。' % total, 'ok')
        if self._alive():
            self.destroy()
        self.app.refresh_state(quiet=True)


class ParamsDialog(tk.Toplevel):
    FIELDS = (
        ('steps', '亮度档数', '1–60，默认 10'),
        ('interval', '每档间隔（分钟）', '默认 3'),
        ('start', '起始亮度（%）', '1–100，默认 10'),
        ('end', '结束亮度（%）', '1–100，默认 100'),
        ('warm', '渐亮色温（K）', '1700–6500，默认 1700（暖黄）'),
        ('dayCt', '起床后色温（K）', '0=不切；1700–6500，默认 4000（中性白）'),
        ('dayCtAfter', '起床后切色温延时（分钟）', '默认 10'),
        ('offAfter', '起床后关灯延时（分钟）', '默认 45；0=不关灯'),
    )

    def __init__(self, app):
        super().__init__(app.root)
        self.app = app
        self.title('光唤醒 · 生成参数')
        self.configure(bg=BG)
        self.transient(app.root)
        self.resizable(False, False)
        outer = tk.Frame(self, bg=BG, padx=18, pady=16)
        outer.pack(fill='both', expand=True)
        tk.Label(outer, text='生成参数', font=ui(15, True), fg=FG, bg=BG).pack(anchor='w')
        tk.Label(outer, text='改完后点保存；已设置的自动化不会自动更新，需要重新添加一次对应周几才会用新参数生成。',
                 font=ui(9), fg=MUTED, bg=BG, wraplength=620, justify='left').pack(anchor='w', pady=(4, 10))
        grid = tk.Frame(outer, bg=BG)
        grid.pack(fill='x')
        self.vars = {}
        for r, (key, label, hint) in enumerate(self.FIELDS):
            tk.Label(grid, text=label, font=ui(10), fg=FG, bg=BG, anchor='w', width=22).grid(row=r, column=0, sticky='w', pady=4)
            v = tk.StringVar(value=fmt_num(app.cfg.get(key, DEFAULTS[key])))
            self.vars[key] = v
            e = make_entry(grid, 8)
            e.configure(textvariable=v)
            e.grid(row=r, column=1, sticky='w', padx=(8, 10), pady=4)
            tk.Label(grid, text=hint, font=ui(8), fg=MUTED, bg=BG, anchor='w').grid(row=r, column=2, sticky='w', pady=4)
        self.status_lbl = tk.Label(outer, text='', font=ui(9), fg=MUTED, bg=BG, anchor='w')
        self.status_lbl.pack(fill='x', pady=(10, 8))
        brow = tk.Frame(outer, bg=BG)
        brow.pack(fill='x')
        make_button(brow, '恢复默认', self._restore, size=9, bold=False).pack(side='left')
        make_button(brow, '取消', self.destroy).pack(side='right')
        make_button(brow, '保存', self._save, primary=True).pack(side='right', padx=(0, 8))
        center_dialog(self, app.root, 660, 560)
        self.grab_set()

    def _alive(self):
        return bool(self.winfo_exists())

    def _set_status(self, text, color=MUTED):
        if self._alive():
            self.status_lbl.configure(text=text, fg=color)

    def _restore(self):
        for key, _, _ in self.FIELDS:
            self.vars[key].set(fmt_num(DEFAULTS[key]))

    def _save(self):
        cfg = {}
        for key, label, _ in self.FIELDS:
            raw = self.vars[key].get().strip()
            if raw == '':
                messagebox.showwarning('光唤醒', '「%s」不能为空。' % label, parent=self)
                return
            try:
                num = float(raw)
            except ValueError:
                messagebox.showwarning('光唤醒', '「%s」需要是数字。' % label, parent=self)
                return
            if float(num).is_integer():
                num = int(num)
            cfg[key] = num
        if not self.app.run_async('saveconfig', {'config': cfg}, self._done):
            self._set_status('上一个操作还没完成，请稍候…', WARN)
            return
        self._set_status('正在保存…', WARN)

    def _done(self, res):
        if not res.get('ok'):
            msg = str(res.get('error', '未知错误'))
            self.app.log('保存参数失败：' + msg, 'err')
            if self._alive():
                self._set_status('保存失败：' + msg, DANGER)
                messagebox.showerror('光唤醒 · 参数', msg, parent=self)
            return
        self.app.cfg = res['config']
        self.app.log('生成参数已保存：' + params_text(res['config']), 'ok')
        self.app.apply_state()
        if self._alive():
            self.destroy()


def enable_dpi_awareness():
    if os.name != 'nt':
        return
    try:
        ctypes.windll.shcore.SetProcessDpiAwareness(1)
    except Exception:
        try:
            ctypes.windll.user32.SetProcessDPIAware()
        except Exception:
            pass


_MUTEX = None


def single_instance():
    global _MUTEX
    if os.name != 'nt':
        return True
    try:
        k32 = ctypes.WinDLL('kernel32', use_last_error=True)
        _MUTEX = k32.CreateMutexW(None, False, 'WakeLightGuiMutex_v1')
        if ctypes.get_last_error() == 183:
            return False
    except Exception:
        pass
    return True


def main():
    enable_dpi_awareness()
    root = tk.Tk()
    root.withdraw()
    if not single_instance():
        messagebox.showinfo('光唤醒', '光唤醒面板已经在运行。')
        root.destroy()
        return
    if not NODE:
        messagebox.showerror('光唤醒', '找不到 node。请确认已安装 Node.js 22+ 并已加入 PATH，或设置环境变量 WAKE_NODE。')
        root.destroy()
        return
    root.deiconify()
    WakeGui(root)
    root.mainloop()


if __name__ == '__main__':
    main()
