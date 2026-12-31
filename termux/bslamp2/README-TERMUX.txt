光唤醒 · 米家床头灯 2（Termux 手机版）
=====================================
本包内容（不含任何登录会话）：
  app/            唤醒程序（wake.mjs / wake-api.mjs / wake-web.mjs + 手机网页 + config.json）
  mijia-cloud/    小米云端接口脚本（4 个文件，Node 22+，无第三方依赖，GPL-3.0-or-later）
  data/           运行数据目录（空；登录后生成 auth.json）
  start-web.sh    启动控制页面（只监听 127.0.0.1:8787）
  install.sh      安装脚本
  README-TERMUX.txt 本文件

首次使用需要在手机上安装 Node 并登录小米账号：

  pkg update -y && pkg install -y nodejs
  node -v                       # 需要 v22 或更高（建议随后再执行 pkg upgrade -y）
  tar -xzf bslamp2-termux.tar.gz
  bash ~/bslamp2/install.sh
  source ~/.bashrc

登录（两种方式，任选其一）：
  A. 电脑上先登录：在电脑项目目录执行 node qr-login-server.mjs，浏览器打开
     http://127.0.0.1:27391/ 用米家 App 扫码，成功后把电脑的 data/auth.json
     复制到手机 ~/bslamp2/data/auth.json。
  B. 用手机页面登录：wake → Chrome 打开 http://127.0.0.1:8787/ → 点「扫码登录」，
     再用米家 App 扫屏幕上的二维码（同机扫码不便时可截图到相册再扫，或用另一部设备）。

启动控制页面：
  wake                          # 启动页面服务；保持 Termux 在后台（不要 Ctrl+C）
  Chrome 打开 http://127.0.0.1:8787/，右上角 ⋮ → 添加到主屏幕

说明：
  1. 页面只监听手机本机 127.0.0.1:8787，不暴露到局域网/公网。
  2. 自动化创建后保存在小米云端，由云端定时触发；关闭 Termux 不影响唤醒。
     周一至周五组默认带小米云端 cn_workday 过滤：法定节假日自动跳过；页面「下次唤醒」也会跳过节假日。
  3. 登录失效时页面上会提示「扫码登录」。
  4. data/auth.json 是小米账号登录会话，不要发给别人，也不要提交到 git。
  5. 若 node 报缺 libcrypto / symbol 之类错误：执行 pkg update -y && pkg upgrade -y 再试。
