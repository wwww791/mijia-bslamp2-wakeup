# Termux 安装步骤（手机免电脑）

目标：在 Android 手机上用 Termux 起本地网页（`http://127.0.0.1:8787/`），随时改光唤醒设置。
**光唤醒本身在小米云端执行**：设好后手机、电脑关机都不影响当天唤醒，只有改设置时才要打开 Termux。
周一至周五组默认使用小米云端 `cn_workday` 过滤：法定节假日自动跳过，平常工作日正常执行；页面显示的「下次唤醒」也会跳过法定节假日。

> 本仓库的 `bslamp2-termux.tar.gz` 不含任何登录会话，首次使用需扫码登录（见第 6 步）。

## 0. 准备

- Android 手机，装 **Termux**（推荐从 F-Droid 下载 APK：<https://f-droid.org/packages/com.termux/>；
  或 GitHub Releases 的 `termux-app_v*-universal.apk`）。不要用应用商店里的旧版。
- 电脑和手机连**同一个 Wi-Fi**（仅下载安装包时使用；也可以用数据线把 tar.gz 拷到手机 Download 文件夹）。
  电脑上的防火墙如弹窗，请允许 Node 通过「专用网络」。

## 1. 电脑上把安装包发到手机

在电脑上进入本项目目录，运行：

```bash
node serve-bundle.mjs        # 或双击「手机下载.bat」
```

控制台会打印：

```
本机:   http://127.0.0.1:8790/
局域网: http://192.168.x.x:8790/
```

手机浏览器打开那个局域网地址，点 `bslamp2-termux.tar.gz` 下载（保存到 Download 文件夹）；
或者手机端跳过第 2 步的 `curl`，直接用浏览器下载也可以。电脑端的黑框用完即可关掉。

## 2. 在 Termux 里装 Node

打开 Termux，输入（逐行执行）：

```bash
pkg update -y
pkg install -y nodejs
node -v          # 需要 v22 或更高
```

> 若 `pkg` 很慢或失败，可先 `termux-change-repo` 换个镜像再试。

## 3. 拿到安装包

**方式 A（Termux 内直接 curl）**——把 `<电脑IP>` 换成上面控制台打印的地址：

```bash
cd ~
curl -O http://<电脑IP>:8790/files/bslamp2-termux.tar.gz
ls -l bslamp2-termux.tar.gz     # 约 70 KB
```

（如果 `curl` 提示未安装，先 `pkg install -y curl`。）

**方式 B（用手机浏览器下载的）**——先授权访问共享存储：

```bash
termux-setup-storage
```

出现 `(y/n)` 时**只输入 `y` 回车**（提示里说重建结构，但不会删共享存储里的文件）。
然后：

```bash
ls ~/storage/downloads | grep bslamp2
cp ~/storage/downloads/bslamp2-termux.tar.gz ~/
```

**方式 C（数据线）**——把 tar.gz 拷到手机 Download 文件夹，然后按方式 B 复制到 `~`。

## 4. 解压并安装

```bash
cd ~
tar -xzf bslamp2-termux.tar.gz
ls bslamp2        # 应看到 app data install.sh mijia-cloud start-web.sh README-TERMUX.txt
bash ~/bslamp2/install.sh
source ~/.bashrc
```

看到 `✓ 已就绪（Node v..）` 即安装完成。

## 5. 启动网页

```bash
wake
```

看到：

```
光唤醒 Web 已启动：
本机： http://127.0.0.1:8787/
数据目录：/data/data/com.termux/files/home/bslamp2/data
```

**不要关 Termux、不要按 Ctrl+C**，切到手机 Chrome 打开 <http://127.0.0.1:8787/>。

## 6. 首次登录（二选一）

- **A：从电脑拷登录会话** —— 在电脑上执行 `node qr-login-server.mjs`，打开 <http://127.0.0.1:27391/>
  用米家 App 扫码确认；成功后把电脑上的 `data/auth.json` 拷到手机
  `/data/data/com.termux/files/home/bslamp2/data/auth.json`（例如 `cp ~/downloads/auth.json ~/bslamp2/data/`）。
- **B：在手机上扫码** —— 在手机页面右上角点「扫码登录」，用米家 App 扫页面上的二维码
  （同一台手机扫自己的屏不方便时，可以用另一部设备打开
  `http://<手机局域网IP>:8787/`，或截图后用相册扫）。

## 7. 添加到主屏幕并验证

Chrome 菜单 →「添加到主屏幕」（PWA 图标）。打开后应显示「床 头灯 在线」「X 天有唤醒 · Y 组 · Z 条」；
点 ⟳ 刷新、点 🎨 色温预览取消、点某天卡片确认预填时间正确。

## 8. 以后每天怎么用

- **只有改设置时**才需要：打开 Termux → 输入 `wake` → Chrome 打开 <http://127.0.0.1:8787/>。
- 改完可直接关 Chrome、按 Ctrl+C 停 Termux；唤醒仍由小米云端执行。
- 电脑不用开机（用手机版时）；电脑版和手机版改的是同一个账号的云端自动化。
- 若 Termux 被系统清理，重新打开 Termux 输入 `wake` 即可（安装文件仍在 `~/bslamp2`）。

## 常见问题

| 现象 | 处理 |
|---|---|
| `ls ~/storage/downloads | grep bslamp2` 没输出 | 文件下载到了别处。用 `find ~/storage/shared -maxdepth 4 -iname '*bslamp2*'` 找，或改用 Termux 内 `curl` |
| `node: not found` | `pkg update -y && pkg install -y nodejs` |
| `CANNOT LINK EXECUTABLE "node": library "libcrypto.so.4" not found` | `pkg install -y openssl`，不行就 `pkg update -y && pkg upgrade -y` |
| `CANNOT LINK EXECUTABLE "node": cannot locate symbol "__ZNSt6__ndk113__hash_memoryEPKvm"` | 旧 libc++：`pkg update -y && pkg upgrade -y`（弹 `openssl.cnf` 时直接回车选默认） |
| `source ~/.bashrc` 提示 No such file | 先跑 `bash ~/bslamp2/install.sh` 再 source |
| `wake`: command not found | 重开 Termux 或 `source ~/.bashrc`；也可直接 `bash ~/bslamp2/start-web.sh` |
| 页面显示「登录已失效」 | 按第 6 步重新扫码（或重新拷 auth.json） |
| 手机打不开 `http://127.0.0.1:8787/` | 确认 Termux 里 `wake` 还在运行（没被 Ctrl+C / 杀后台） |

## 安全提醒

- `data/auth.json` 是小米账号登录会话，**不要发给别人、不要提交到 git**。
- 手机版网页只监听 `127.0.0.1:8787`（仅本机）；不要把它暴露到公网。
- 电脑端下载服务只用于局域网内传安装包，用完关掉；不要做路由器端口映射。
