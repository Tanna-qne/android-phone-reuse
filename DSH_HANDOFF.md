# DSH 交接 · 旧安卓手机再利用

**接手先跑一次真实往返。** 在 iPhone 浏览器点「在吗」，让小米 11T Pro 的 Termux 领取这条任务并回传，最后在 iPhone 上看到「小米已回应」。先完成这一件事，再做后台常驻或模型部署。

记录日期 2026-12-21。代码基线 [d40d958](https://github.com/Tanna-qne/android-phone-reuse/commit/d40d958208516164f6c7914850a3a26400d77e63)。接手时以 main 最新代码为准，先检查工作区差异，保留已有修改。

## 项目要解决什么

让闲置的 8 GB 安卓手机承担可编程、重复的工作。日常入口仍在 iPhone，最终希望从「又见」聊天中触发动作，结果自然回到对话。手机关机时，「又见」原有聊天和卡片应能独立使用。新增预算目标为零，优先减少空闲请求、耗电和用户操作。第一版不需要购买服务、Root 或模型推理。

## 已有代码和验证边界

| 文件 | 用途 |
| --- | --- |
| [phone.py](phone.py) | Termux 客户端。check 本机自检，keys 生成两把口令，默认领取一次，--loop 临时轮询 |
| [worker.mjs](worker.mjs) | 独立的 Cloudflare Worker，含手机控制页、身份校验和任务队列接口 |
| [schema.sql](schema.sql) | D1 任务表及索引 |
| [test.mjs](test.mjs) | Node.js 24 内存 SQLite 模拟 D1，调用 Python 的 run 函数 |

已在开发环境重跑 `node test.mjs`，结果 PASS。测试覆盖角色隔离、未知任务拒绝、超时重领、过期和重复回执。**未验证** Cloudflare 实际部署、Python 的 HTTPS 往返、小米电量插件、锁屏运行和 iPhone 真机。当前控制页独立于「又见」，两者尚未接通。

## P0 · 先交付一条真机回执

1. 读 [README](README.md)，在本地用 Node.js 24 和 Python 3 运行 `node test.mjs`。确认命令 `python` 指向 Python 3。
2. 小米按 README 安装 Termux 并克隆本仓库。执行 `python phone.py check`。先确认 pong 和可用空间。缺少 Termux:API 时电量返回 install_termux_api，不影响前两项。
3. 检查 Cloudflare 是否已经有本项目专用资源，避免重复创建。仅使用独立的 Worker 和 D1，建议命名 again-android，绑定名 DB。按 README 部署并分别配置 OWNER、DEVICE。不要覆盖又见的 again-core、again-memory，勿修改 Dify 或现有陪练权限。
4. iPhone 打开该 Worker 首页，填 OWNER，提交「在吗」。先不要刷新或提交第二条，当前页面只保留最后一个任务编号。小米在十分钟内执行 `python phone.py`，输入自己的 Worker 根地址和 DEVICE。回到同一页点「查看回执」。
5. 验收以两端结果为准。小米显示「已回传 ping」，iPhone 显示「小米已回应」。接着按同样步骤分别验证空间和电量。再让小米离线，验证十分钟后任务显示已过期，恢复后不会领取旧任务。

**拿不到设备或云端会话时，直接做下列可独立完成的代码工作。** 标出真机阻塞点，不把模拟结果写成已上线。需要用户操作时，一次只给当前必需的一步，不索取口令。

## P1 · 无设备也能立即开工

- [ ] 先补 Python 客户端测试。现有测试只调用 run，未覆盖 once、无任务、回传失败、拒绝重定向及退避逻辑。用标准库 unittest 和测试替身，确保异常不会把口令打印出来。
- [ ] 修复单次模式连接失败仍以成功状态退出的问题。让自动化能区分空闲、完成和连接失败，补退出码测试。
- [ ] 改进控制页，防止连点覆盖待处理任务。刷新后能找回待查任务编号，只保存编号，不持久化口令。已排队、已完成、已过期、请求失败要分开显示。
- [ ] 再测低耗运行。当前循环每分钟一次，空闲一天约 1440 次请求。先记录基线，再比较空闲退避与按需唤醒。任务只活十分钟，退避过长会漏单。记录熄屏后 15 分钟、1 小时和一夜的成功率、响应时间和电量变化，不默认启用常驻。
- [ ] P0 通过后，再设计与「又见」的最小联动。先做「小米还在线吗」这一句，收到真实回执再回答，超时只说未收到回应。当前 Worker 未配置跨域，不能假定 GitHub Pages 可以直接调用。优先评估独立页面跳转或受控服务端转发。不要把口令放进前端代码、网址或 AI 上下文。

## 接口和排障

所有接口均为 POST，使用 JSON 和 Bearer 身份验证。两把口令分别为不同的 64 位小写十六进制字符串。

| 调用方 | 路径 | 输入与结果 |
| --- | --- | --- |
| OWNER | /add | kind 仅允许 ping、storage、battery，返回 id |
| DEVICE | /take | 空对象请求，返回 id、kind、lease，空闲返回空对象 |
| DEVICE | /done | id、lease、result，成功后同一任务不能重复回传 |
| OWNER | /status | 传 id，返回 pending、expired 或实际结果 |

- 401 先查角色和口令是否对应。503 查 DB 绑定、两把 Secret 是否符合格式且不同。数据库报表不存在时查 schema.sql 是否在正确的库执行。
- 领取后有 60 秒回传窗口。409 可能是认领已失效或结果已提交，先查状态。只读动作可能重复运行，新增有副作用的动作前要单独设计去重与确认。
- 24 小时后结果不可查询，旧数据在下一次提交任务时清理。单次 ping 只证明那一次往返成功。
- 仓库公开。不得提交真实密钥、设备标识、个人日志、聊天或数据库。禁止把任务内容拼进 shell 执行。当前没有解锁或刷机步骤。

## 进展记录 · 2026-12-21（DSH 接手）

- 本地已重跑 `node test.mjs`，结果 **PASS**（Node v24.21，Python 3.12）。
- 小米端已装 Termux（GitHub arm64 debug 版 v0.118.3）并 `pkg install python`。
- `termux-setup-storage` 后进入 `~/storage/downloads` 运行 `python phone.py check`：
  - `ping {'reply': 'pong'}`
  - `storage {'free_mib': 72366}`
  - `battery {'error': 'install_termux_api'}`（Termux:API 尚未安装）
- 已开启开发者选项 → USB 调试 / USB 调试（安全设置）；USB 的 adb 授权在小米上不稳定，最终用 **无线调试**（配对码配对 + `adb connect`）连上。
- scrcpy 5.1 已在本机用无线 adb 镜像手机画面并可操作（PC 侧文件，未入库）。
- **未完成**：Cloudflare Worker 与 D1 尚未部署（本机还没有 Cloudflare 登录/资源），因此 P0 的第 3–5 步（云端往返、iPhone 回执、过期不重领）都未验证。下一步从这里继续。

## 每轮交付

将修复和对应测试一起提交。报告提交链接、实际运行的命令与结果、真机验证了什么、仍缺什么。若只完成了本地测试，明确标注。下一位接手者应能从第一项未完成的工作继续。
