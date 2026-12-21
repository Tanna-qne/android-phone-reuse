# android-phone-reuse
改造与再利用旧安卓手机的开源项目

**[DSH 开发交接与验收清单](DSH_HANDOFF.md)** · 先验证双手机真实往返，无设备时从 P1 客户端测试开始。

## 第一版 · 手机任务终端

把闲置的小米 11T Pro 当作私人任务终端。第一版用 iPhone 浏览器发出只读请求，小米通过 Termux 主动领取，再把结果送回独立的 Cloudflare Worker。无需 Root、模型、开放手机端口或读取聊天。与原「又见」网站和数据库隔离。

## 不上云先试

在小米上安装 [Termux](https://github.com/termux/termux-app#installation)，打开后执行以下命令。首次自检无需绑定云端或输入口令。

```sh
pkg install git python
git clone https://github.com/Tanna-qne/android-phone-reuse.git
cd android-phone-reuse
python phone.py check
```

看到 pong 和本机可用空间即可。电量是可选项，需从与 Termux 相同来源安装 [Termux:API](https://github.com/termux/termux-api)，再执行 `pkg install termux-api`。缺少插件时只返回错误标记。

## 跨手机试跑

1. 在 Cloudflare 单独新建 D1 库 again-android，在 Console 执行 schema.sql。新建同名 Worker，粘贴 worker.mjs 替换模板，把新库绑定为 DB。勿覆盖 again-core 或 again-memory。
2. 在可信终端执行 `python phone.py keys`。把两个随机值分别保存为此 Worker 的 OWNER 和 DEVICE 加密 Secret。只在自己的设备上保管，勿上传截图、提交仓库或复用已有口令。部署后检查自己的 HTTPS 地址。
3. iPhone 打开这个 Worker 的首页，填 OWNER，点「在吗」。保持页面打开，页面仅保留最后一个任务编号。
4. 小米执行 `python phone.py`，按提示输入 Worker 根地址和 DEVICE。iPhone 点「查看回执」。收到回应说明本次往返成功，不表示手机一直在线。
5. 默认只拉一次。临时测试可用 `python phone.py --loop` 每分钟取一个任务，出错逐步延长到最多 15 分钟。按 Ctrl+C 停止。持续运行每天约 1440 次空闲请求，可能消耗配额和电量，系统休眠时可能中断。先核对自己账户的免费额度，不用买套餐。

任务十分钟过期，领取后有一分钟回传，超时可再次领取，所以只允许可重复的只读动作。结果只包括 pong、可用空间、电量或错误码。24 小时后不可查询，下次提交任务时清理旧行。撤销访问可替换对应 Secret。尚未接入手机的其它 App。

## 开发验证

用 Node.js 24 和 Python 3 执行 `node test.mjs`。本地 SQLite 模拟 D1 接口，调用真实 Python 处理函数，检查权限、超时重领、过期、重复提交和结果结构。未覆盖线上 Cloudflare、MIUI 后台或真实电池插件。
