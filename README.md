# mijia-bslamp2-wakeup · 米家床头灯 2 光唤醒调度器

用米家床头灯 2（`yeelink.light.bslamp2`）做「光唤醒闹钟」：输入**周几 + 起床时间**，
程序自动反推每一档的时间与亮度，生成小米云端的定时自动化 —— 到点渐亮 → 醒后切冷一点的白光 → 再关灯。
所有自动化都存在**小米云端**：设好之后电脑、手机都不用一直开着，灯保持通电联网即可。

> 非小米官方项目；使用的是小米账号云端接口（依赖 [mijia-cloud-skill](https://github.com/chenbong/mijia-cloud-skill)），
> 接口可能随米家更新失效，账号风险自担，请只用于自己的设备。

## 功能

- **网页版 / 手机浏览器版**（`wake-web.mjs` + `web/`）：深色「日出」配色面板，7 张周几卡片、添加/修改、删除、
  生成参数、**一键改色温（原地更新，不删除重建）**、扫码登录、运行日志；支持添加到主屏幕（PWA）。
- **Windows 图形面板**（`wake-gui.py`，tkinter）：独立窗口，同样能添加/删除/改参数/改色温/扫码登录。
- **命令行与双击菜单**（`wake.mjs` / `wake-menu.mjs`）：脚本化、批量操作。
- **手机 Termux 版**：无需电脑，手机本地起页面（`http://127.0.0.1:8787/`），改设置随时可用；
  当天的光唤醒照常由小米云端执行，跟手机/电脑开关机无关。
- **一键改色温** `retune`：直接改已有自动化里的色温动作，不删除、不重建、不改变时间与亮度。
- **法定节假日自动跳过**：周一至周五组默认带小米云端 `cn_workday` 过滤，法定节假日不触发；
  `node wake.mjs holiday --commit` 可给已有周一至周五组原地补上过滤。网页/桌面面板的「下次唤醒」也会按内嵌的
  中国大陆节假日日历跳过节假日（2024–2027，数据来自 china-holiday-calender）。
- 默认曲线：`10 档 × 3 分钟`（醒前约 27 分钟起亮），亮度 `10% → 100%`，渐亮色温 `1700K`（暖黄），
  起床后 `+10 分钟` 切 `5000K`（中性白；可调），`+45 分钟` 关灯。

色温取值是工程选择，不是论文直接给出的数值：1700K 是米家床头灯 2 的色温下限（1700–6500K），
取短波蓝光最少的一端；醒后 5000K 是「中性偏冷但不刺眼」的折中。相关文献（醒前人工黎明/晨光可降低睡眠
惯性、改善醒后警觉；睡眠中持续亮光可能影响心率与代谢；白天需要足够的节律照度）见文末参考。

## 环境要求

- **Node.js ≥ 22**（无第三方 npm 依赖，只用内置模块）
- 小米账号 + 已添加到米家 App 的**米家床头灯 2**；灯需保持通电联网
- 可选：Python 3.9+（自带 tkinter，用于 `wake-gui.py`）；Windows 10/11（`*.bat` 启动器）
- 可选：Android 手机 + Termux（F-Droid 版）

## 快速开始（电脑端）

```bash
git clone https://github.com/wwww791/mijia-bslamp2-wakeup.git
cd mijia-bslamp2-wakeup
node -v        # 需要 v22 或更高
```

### 1. 首次登录（扫码）

```bash
node qr-login-server.mjs
```

打开 <http://127.0.0.1:27391/>，用米家 App「扫一扫」扫描页面上的二维码并确认。
登录成功后页面显示「登录成功」，登录会话保存在 `data/auth.json`（已在 `.gitignore` 中，不会提交）。
之后 `Ctrl+C` 结束这个小服务即可（`data/auth.json` 存在就不用再扫）。

> 也可以在网页版/图形面板里点「扫码登录」重新登录。

### 2. 启动界面

| 方式 | 启动 | 说明 |
|---|---|---|
| 网页版（推荐） | `node wake-web.mjs` 或双击 `网页版.bat` | 打开 <http://127.0.0.1:8787/> |
| 图形面板（Windows） | `python wake-gui.py` 或双击 `光唤醒面板.bat` | 需要 Python 3 + tkinter |
| 双击菜单（旧） | `node wake-menu.mjs` 或双击 `光唤醒菜单.bat` | 黑框菜单，输入 `周几, 时间1, 时间2` |
| 下载服务（手机版用） | `node serve-bundle.mjs` 或双击 `手机下载.bat` | 局域网给手机下载 `bslamp2-termux.tar.gz` |

## 网页版 / 手机浏览器

- 电脑本机：`node wake-web.mjs` → <http://127.0.0.1:8787/>。
- **手机同一 Wi-Fi 访问**：`node wake-web.mjs --host 0.0.0.0`，控制台会打印局域网地址，手机浏览器打开后
  可「添加到主屏幕」。对外开放前可加口令：`node wake-web.mjs --host 0.0.0.0 --key 你的口令`
  （默认只监听 `127.0.0.1`；**不要**把端口映射到公网）。
- 端口/监听地址可用 `--port`、`--host` 或环境变量 `WAKE_WEB_PORT`、`WAKE_WEB_HOST` 修改；口令用 `--key` 或 `WAKE_WEB_KEY`。
- 页面功能：周几卡片（今天高亮；点某一天预填该天）、＋添加/修改、－删除、⚙参数、🎨色温一键改、⟳刷新、扫码登录、运行日志。
- 接口：`GET /api/state`（`?live=1` 强制实时）、`POST /api/job`（异步任务 + `GET /api/job?id=`）、
  `POST /api/login`、`GET /api/login`、`GET /api/qr.png`。

## 生成规则

- **输入**：周几（`周一…周日` / `1-7` / `工作日` / `周末` / `每天` / `周一,三,五` / `1-5`）+ 一个或多个时间；
  时间支持 `7:00`、`7点`、`7点半`、`早上7点`、`上午9点半`、`中午1点`、`下午2点`、`傍晚6点`、`晚上10点`、`晚上12点(=00:00)`。
- **同一周几再次添加 = 覆盖旧设置**（这次没写的时间会被移除）；与已有组周几有重叠时网页/菜单版会提示并先删除旧组再建。
- **删除**：按周几 / 按时间 / 周几+时间 / 全部；网页版与图形面板都先给预览/清单，确认后才写云端。
- 名称形如 `光唤醒 07:00 工作日 01` … `光唤醒 07:00 工作日 10`、`光唤醒 07:00 工作日 起床后转亮`、`光唤醒 07:00 工作日 关灯`。
- 触发方式：云端 7 段 crontab 定时（`0 分钟 小时 * * 周几 *`，`Asia/Shanghai`）。
- **节假日过滤**：所选周几全部在周一至周五（1–5）时，默认在场景 `timewindow.filter` 与触发器 `extra_json.filter`
  同时写入 `cn_workday`（小米云端法定工作日过滤），法定节假日当天不触发；周末/每天组默认不写过滤。
  可用 `--holiday-filter auto|cn_workday|cn_freeday|none` 覆盖（`cn_freeday` 只在法定节假日执行，`none` 关闭过滤）。
  注意：`cn_workday` 按中国大陆法定工作日日历判断；周六/周日本身不在 `周一到周五` 组的 crontab 内，
  调休上班的周末也不会触发。

默认以 07:00 为例（10 档 × 3 分钟）：

| 时刻 | 动作 |
|---|---|
| 06:33 | 开灯，亮度 10%，色温 1700K |
| 06:36 | 亮度 20% |
| … | 每 3 分钟 +10% |
| 07:00 | 亮度 100% |
| 07:10 | 色温 5000K（`dayCt`，可改） |
| 07:45 | 关灯 |

共 12 条自动化，全部启用。

## 命令行版（`wake.mjs`）

```bash
node wake.mjs plan   --wake 07:00 --days 1-5
node wake.mjs apply  --wake 07:00 --days 1-5
node wake.mjs list
node wake.mjs cancel --wake 07:00
node wake.mjs cancel --wake 07:00 --days 1-5
node wake.mjs cancel --all
node wake.mjs holiday            # 预览：给已有周一至周五组补节假日过滤
node wake.mjs holiday --commit   # 真正写入云端
```

| 命令 | 作用 | 写云端 |
|---|---|---|
| `plan` | 只打印时刻表和将创建的场景 | 否 |
| `apply` | 反推并创建/替换自动化（同周几组自动替换） | 是 |
| `list` | 列出现有光唤醒组 | 否 |
| `cancel --wake HH:MM` | 取消该起床时间的**全部**光唤醒任务 | 是 |
| `cancel --wake HH:MM --days ...` | 只取消该起床时间、该周几组 | 是 |
| `cancel --all` | 取消所有光唤醒任务 | 是 |
| `holiday` | 预览给已有周一至周五组补 `cn_workday` 节假日过滤（原地更新，不删除重建） | 否 |
| `holiday --commit` | 执行上面的节假日过滤更新 | 是 |

参数：

- `--wake HH:MM` 起床时刻（支持中文时段词）
- `--days ...` 周几（默认 `每天`）
- `--steps N` 亮度档数（默认 10）
- `--interval MIN` 每档间隔分钟（默认 3）
- `--start PCT` / `--end PCT` 首档/末档亮度（默认 10 / 100）
- `--warm K` 渐亮段色温（默认 1700）
- `--day-ct K` 起床后色温（CLI 默认 4000；仓库 `config.json` 为 5000；`0` = 不切换）
- `--day-ct-after MIN` 起床后几分钟切色温（默认 10）
- `--off-after MIN` 起床后几分钟关灯（默认 45；`0` = 不关灯）
- `--replace-overlap` 重建时一并删除周几有重叠的其他组
- `--holiday-filter auto|cn_workday|cn_freeday|none` 节假日过滤；默认 `auto`（周一至周五组用 `cn_workday`，其他组不过滤）
- `--home ID` / `--did ID` 多家庭/多灯时指定（默认按型号选灯）

`config.json`（面板里的「生成参数」）保存在本目录；**修改参数不会自动重算已建组**，重新添加对应周几才生效。

## 一键改色温（`wake-api.mjs retune`）

```bash
node wake-api.mjs retune '{"scope":"day","dayCt":5100,"dryRun":true}'
```

- `scope`：`warm`（渐亮段，含首条开灯色温）/ `day`（起床后转亮）/ `both`；`dryRun:true` 只预览。
- 原地 `scene.update` 修改已有自动化里的色温属性（`siid 2 / piid 3`），不删除、不重建、不动时间与亮度。
- 同时把新色温写回 `config.json`，以后新建的组沿用新值。
- 限制：不补建/取消「起床后转暗」（`dayCt=0` 时没有转亮场景可改）；只处理名称以 `光唤醒` 开头的自动化。

## 手机 Termux 版（免电脑）

仓库里已经带了构建好的 `bslamp2-termux.tar.gz`（**不含登录会话**）与源码目录 `termux/bslamp2/`；
改了代码后可运行 `node build-termux-bundle.mjs` 重新打包。详细手机操作见 `TERMUX安装步骤.md`。

下载到手机两种方式：

1. 电脑上 `node serve-bundle.mjs`（或双击 `手机下载.bat`），手机同一 Wi-Fi 打开控制台打印的地址，
   或直接 `curl -O http://<电脑IP>:8790/files/bslamp2-termux.tar.gz`；
2. 数据线把 tar.gz 拷到手机 Download 文件夹。

手机上（Termux，已装 Node 22+）：

```bash
tar -xzf bslamp2-termux.tar.gz
bash ~/bslamp2/install.sh
source ~/.bashrc
wake
```

然后用手机 Chrome 打开 <http://127.0.0.1:8787/>（可「添加到主屏幕」）。

**首次登录**在手机版里任选一种：

- 在电脑上先登录（`node qr-login-server.mjs` 扫码），把电脑 `data/auth.json` 复制到手机 `~/bslamp2/data/auth.json`；
- 或者打开手机页面后点「扫码登录」，用米家 App 扫屏幕上的二维码（同机扫码不便时截图后用相册扫，或用另一部设备）。

装好后：自动化在小米云端执行，**关闭 Termux、手机电脑关机都不影响当天光唤醒**；
只有需要改设置时才要重新打开 Termux 并输入 `wake`。

> 手机版页面只监听 `127.0.0.1:8787`（仅本机），不暴露到局域网/公网。

## 目录结构

```
wake.mjs / wake-api.mjs / wake-web.mjs / wake-menu.mjs   核心、后端、网页服务、控制台菜单
wake-gui.py            Windows tkinter 面板
qr-login-server.mjs    扫码登录小页面（127.0.0.1:27391）
serve-bundle.mjs       局域网下载服务（给手机传安装包）
build-termux-bundle.mjs 重新生成 termux/bslamp2 与 bslamp2-termux.tar.gz
web/                   网页版前端（PWA：manifest + service worker + 图标）
termux/bslamp2/        Termux 安装包源目录（app/、mijia-cloud/、install.sh、start-web.sh…）
mijia-cloud/           上游小米云端接口脚本（chenbong/mijia-cloud-skill，GPL-3.0-or-later）
data/                  运行数据目录（默认；auth.json 在此生成，已 gitignore）
config.json            默认参数（10 档 × 3 分钟，1700K → 5000K，+45 分钟关灯）
*.bat / wake.cmd       Windows 启动器（需要 node / pythonw 在 PATH 中）
```

环境变量（可选）：`WAKE_DATA_DIR`（数据目录，默认 `./data`）、`MIJIA_CLOUD_LIB`（云端脚本目录，默认 `./mijia-cloud/scripts`）、
`WAKE_NODE`（图形面板用的 node 路径）、`WAKE_WEB_PORT` / `WAKE_WEB_HOST` / `WAKE_WEB_KEY`、`WAKE_QR_PORT`。

## 安全与隐私

- `data/auth.json` 是小米账号登录会话，**不要**发给别人或提交到 git（`.gitignore` 已排除 `data/*`、`auth.json`、二维码、日志）。
- 本仓库不包含任何个人设备 ID、家庭 ID、账号信息、内网地址或登录凭据。
- 默认只监听本机；用 `--host 0.0.0.0` 供手机访问时请只在可信局域网使用，并考虑加 `--key`。
- 小米云端接口为非官方接口，可能随米家更新失效；请仅用于自有设备，风险自担。

## 已知限制

- 依赖小米云端自动化，离线/局域网直连方案（如 [esphome-xiaomi_bslamp2](https://github.com/mmakaay/esphome-xiaomi_bslamp2)）未包含，需要拆机刷固件。
- 云端场景动作只接受 `set_properties` / `action`；「亮度+」等价于设置 `brightness-delta`（+10% 一档）；多动作场景 `id/order` 必须从 1 递增（否则小米报 `[SetScene] action Order is invalid`）。
- 自动化挂在「普通自动化/手动场景」里，大量条数会撑满面板列表；取消按周几/时间/全部走本程序即可。
- 网页版需要本机起服务（电脑或手机上的 Termux）；光唤醒本身不需要。
- 节假日过滤使用小米云端的 `cn_workday`（中国大陆法定工作日语义，经实测可用）；中国以外地区请用 `--holiday-filter none` 或手动调整。
- 页面「下次唤醒」用的内嵌日历覆盖 2024–2027；超出该范围的年份按周一至周五判断，届时更新 `holiday-cn.mjs` 即可。

## 许可与致谢

本仓库以 **GPL-3.0** 发布（见 `LICENSE`），包含来自以下项目的代码/文档（详见 `NOTICE.md`）：

- [chenbong/mijia-cloud-skill](https://github.com/chenbong/mijia-cloud-skill)（GPL-3.0-or-later）— 小米账号登录与云端场景接口脚本（`mijia-cloud/` 目录原样收录）。
- [mmakaay/esphome-xiaomi_bslamp2](https://github.com/mmakaay/esphome-xiaomi_bslamp2)、[nitrimandylis/lamp](https://github.com/nitrimandylis/lamp) — 床头灯 2 协议与行为参考。

## 参考

- Brown TM, et al. *Recommendations for daytime, evening, and nighttime indoor light exposure to best support physiology, sleep, and wakefulness in healthy adults.* PLoS Biology, 2022. doi:10.1371/journal.pbio.3001571
- Hilditch CJ, et al. *Lighting the path toward enhanced morning alertness.* Sleep, 2022（醒后晨光与警觉/睡眠惯性）
- Van De Werken M, et al. *Artificial dawn in regular sleepers: effects on subjective sleepiness and skin temperature.* Journal of Sleep Research, 2010.
- Giménez MC, et al. *Dawn simulation and sleep inertia.* Chronobiology International, 2010.
- Mason IC, et al. *Light exposure during sleep impairs cardiometabolic function.* PNAS, 2022. doi:10.1073/pnas.2113290119
- Ando K, Kripke DF. *Effects of timing of light exposure with closed eyes.* 1996（眼睑透光比例）
- Figueiro MG, et al. *Red light through closed eyelids and sleep inertia.* Nature and Science of Sleep, 2019.
- Zeitzer JM, et al. *Sensitivity of the human circadian pacemaker to nocturnal light.* J Physiol, 2000.
