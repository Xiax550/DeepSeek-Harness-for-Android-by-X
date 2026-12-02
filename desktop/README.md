# DHA 2.0 开发版

当前版本：2.0.0-alpha.4。双端架构原型：电脑主机 + 真机 App，已完成本机 API、真实模型接入、手机配对、远程操作、共享记忆、第三方只读插件通道，以及手机端与电脑端的界面重做。alpha.4 修好了三处体验问题：应用内「检查更新 → 下载并安装」现在会走系统安装器（不再静默失败）、WebView/悬浮球渲染进程被系统回收后自动恢复而不再带走整个 App、手机端轨道顶部的品牌标与加号不再有多余白底。

## 已实现

- 本机 HTTP API、随机 Bearer 令牌，仅监听 127.0.0.1。
- Host / Session / Workspace 隔离、串行任务队列、失败和取消。
- SSE 事件及重连全量快照，关闭订阅不取消任务。
- 绑定任务的单次审批原语。
- Android 无障碍状态只读适配器。
- SQLite 会话与任务持久化，重启中断保护。
- 浏览器会话与记忆管理界面，兼容 Chat Completions 的模型适配器。
- 记忆增量交换、并发版本保留及删除墓碑。
- 手机记忆双向同步（手动按钮 + 定时）、删除墓碑、冲突保留、持久游标、断线重试与一致性备份。
- 手机修改电脑来源的记忆会接回原实体链；多手机中继；旧库自动迁移；跨时区时间戳归一化。
- 插件面板（内置 + 外部只读插件）与手机面板（读、点按、滑动、按键、输入、点文字、打开应用），按 `read / write / danger` 分级。
- 设备身份配对：手机生成一次性六位码，电脑与手机各生成 P-256 密钥做 ECDH，双方派生出只属于这台电脑的令牌；旧令牌自动迁为 legacy 对端。
- 外部插件通道：默认关闭，`DHA_ENABLE_PLUGINS=1` 才加载；每个调用在独立子进程运行，只允许 read 动作，有限时与结果上限。
- 远程写操作在电脑端确认后再到手机上逐次确认；取消任务或撤销凭据会立刻关闭手机上的确认框。
- 真实 DeepSeek 官方接口（`https://api.deepseek.com/v1`，`deepseek-chat`）端到端跑通：主机建会话、提交 `model.chat`、取回中文回答。
- 界面重做：电脑 Web 控制台（顶栏、会话侧栏、气泡对话、深色主题、手机/插件/记忆面板）、像素级小尺寸桌宠（角色立绘 + 状态环 + 对话入口）、手机原生控制面板（品牌头部、状态胶囊、分区标题、主次按钮、圆角卡片与发丝描边）、开机启动封面、配对与审批对话框。
- 62 项 Node 测试（含模型配置、外部插件、配对、真实模型模拟服务）。

## 界面

电脑控制台（浅色 / 深色）：

![控制台](docs/images/console.png)
![控制台深色](docs/images/console-dark.png)

桌宠（空闲 / 处理中）：

![桌宠](docs/images/pet.png)
![桌宠处理中](docs/images/pet-working.png)

手机端（首页 / 会话页 / 控制台 / 设置 / 电脑审批）：

![手机首页](docs/images/phone-home-skin.png)
![手机主界面](docs/images/phone-main-skin.png)
![手机控制台](docs/images/phone-panel-skin.png)
![手机设置](docs/images/phone-settings-skin.png)
![手机审批](docs/images/phone-approval-skin.png)

手机会话页的皮肤是 `android/app/assets/dha-skin.css`，运行期由 App 注入，不修改 payload 载荷；改完重新装机即生效，细节见 `docs/RUNNING.md`。

重跑截图：`DHA_DESKTOP_SHOT=1 npm run desktop`，输出到 `data/ui-shot/`。

## 使用

在本目录执行 npm test 测试，npm run host 启动 API。需要 Node.js 22.5 以上，本次使用 24.22.2。
默认端口 7717，可用 DHA_PORT 调整。终端打印认证令牌，不要公开。打开本机网页填写令牌；数据持久保存于 data/dha.sqlite。

接口：GET /v1/snapshot、GET /v1/events、POST /v1/sessions、POST /v1/tasks、POST /v1/cancel、POST /v1/approve。

模型配置有两种写法，环境变量优先：

1. 写 `data/model.json`（已被 `.gitignore` 的 `data/` 排除，不会提交）：

   ```json
   { "baseUrl": "https://api.deepseek.com/v1", "model": "deepseek-chat", "apiKey": "sk-..." }
   ```

2. 或者启动前设置 `DHA_MODEL_URL` / `DHA_MODEL_NAME` / `DHA_MODEL_KEY`。

未配置时 `model.chat` 明确报错，不返回伪造回答；配置了地址但没密钥会在启动日志里警告。密钥不要写进源码或提交到仓库。

手机连接分两步：

1. 手机打开 DHA，点控制面板「连接电脑」→「与电脑配对」，屏幕显示六位码，两分钟内有效。
2. 电脑执行 `node packages/host/bin/dha-pair.mjs --code <六位码> --phone http://127.0.0.1:18777 --name <电脑名>`，配对凭据写入 data/pairing.json；之后启动主机设置 `DHA_PHONE_URL=http://127.0.0.1:18777` 即可，令牌自动取最近配对的手机。`--status` 查看已配对设备，`--adopt-legacy <旧令牌>` 接管旧版共享密钥。

手机经 `adb forward tcp:18777 tcp:8399` 暴露本机桥；主机只接受 loopback 地址。手机端确认框写明请求方、风险与具体动作，读操作也要在手机上点一次「仅允许这一次」。

第三方插件：见 plugins/README.md 与 docs/PLUGINS.md。

## 尚未完成

两台真实手机小时级自动同步（本机只有一台真机，模拟双机 15 轮已验证）；依赖许可与更新包的完整审计；未发布 GitHub。
手机端完整功能与长时待机仍以上一版 App 为准，本目录的 Android 工作副本只用于 2.0 开发。
验收记录见 docs/STATUS.md，最新进展见 docs/RUNNING.md。
