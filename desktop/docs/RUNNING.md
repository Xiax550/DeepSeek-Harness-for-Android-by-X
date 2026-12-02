# 启动与本次进展

在本目录执行 ./start.ps1，打开 http://127.0.0.1:7717，填写启动输出中的本机访问令牌。端口被占用时可设置 DHA_PORT。

模型配置有两种写法，环境变量优先：

1. 写 `data/model.json`：`{"baseUrl":"https://api.deepseek.com/v1","model":"deepseek-chat","apiKey":"sk-..."}`。`data/` 已在 `.gitignore` 里，这个文件不会提交。
2. 启动前设置 `DHA_MODEL_URL`（兼容 Chat Completions 的基础地址，包含 /v1）、`DHA_MODEL_NAME`、`DHA_MODEL_KEY`。

配置后重启主机生效。未配置时任务明确报错，不返回伪造回答；只有地址没有密钥会在启动日志里警告。不要将密钥写入源码或提交仓库。

手机：先配对，再设置 DHA_PHONE_URL。

```powershell
adb forward tcp:18777 tcp:8399
node packages/host/bin/dha-pair.mjs --code 623451 --phone http://127.0.0.1:18777 --name 我的电脑
$env:DHA_PHONE_URL = 'http://127.0.0.1:18777'
npm run host
```

六位码在手机「电脑连接 → 与电脑配对」里显示，两分钟有效。配对凭据写入 data/pairing.json，令牌取最近配对的手机；`dha-pair.mjs --status` 列出已配对设备，`--adopt-legacy` 接管旧版共享密钥。

外部插件：默认关闭。设置 `DHA_ENABLE_PLUGINS=1` 后加载 plugins/ 下的只读插件，见 docs/PLUGINS.md。

数据保存在 data/dha.sqlite，数据库使用 WAL。备份应先停止主机再复制整个 data 目录。会话及任务状态重启可恢复，中断任务取消而不自动重复执行。

## 本轮验证（2026-12-02）

- 真实上游模型：`data/model.json` 指向 `https://api.deepseek.com/v1`、模型 `deepseek-chat`，主机建会话后提交 `model.chat`，任务 `done`，返回中文回答（内容见 docs/STATUS.md）。
- 62 项 Node 测试通过（新增 6 项模型配置：文件/环境变量优先级、坏 JSON、缺密钥警告、日志不含密钥）。
- 电脑端界面重做：顶栏品牌与连接状态、会话侧栏、气泡对话与状态胶囊、悬浮输入框、记忆/插件/手机面板、浅色与深色主题（跟随系统或手动切换）。Electron 实际渲染并截图，见 `data/ui-shot/`。
- 桌宠重做：角色立绘、状态环、状态胶囊、悬停显示「打开对话」，空闲/处理中/等待审批三态。
- 手机端原生界面重做：控制面板品牌头部与状态胶囊、分区标题、主次按钮、圆角卡片与发丝描边、深色配色；开机封面与配对码/审批对话框同步换肤。APK 2.0.0-alpha.3（20003）已构建签名。
- 手机主界面换肤：会话页在 payload rootfs 里，直接改就要重打 190 MB 载荷。改为随 App 打包 `android/app/assets/dha-skin.css`，由 `MainActivity` 在页面就绪后注入 `<style id="dha-skin">`（幂等，页面重载会重新注入）。皮肤只设颜色、圆角与阴影：渐变底、胶囊侧栏、靛蓝渐变用户气泡、助手白卡、毛玻璃输入条，深浅色跟随系统。改皮肤只需编辑该文件并重装 App，不用动 rootfs。
- 手机验收截图：`docs/images/phone-home-skin.png`（首页）、`phone-main-skin.png`（会话页）、`phone-settings-skin.png`（设置面板）、`phone-panel-skin.png`（控制台）、`phone-approval-skin.png`（电脑审批）。APK 433,407,975 B，SHA256 `FBB45305…F2AF80E70`。
- 真机回归（alpha.3 最终包）：配对 10 项、远程写 19 项、语音 5 项、主机↔真机 `phone.status` 全部通过。

## 上一轮验证（2026-11-30）

56 项 Node 测试通过，含本机 HTTP 模型模拟服务、取消、审批过期、重启恢复、记忆并发版本保留与墓碑、双向 HTTP 同步、丢失确认后的重试、中文大记录分页、SQLite 备份重新打开、手机修改电脑来源记忆的回传、过期修改纠正、双手机中继、信封解包、远程写操作分级与撤回、插件接口、外部插件子进程与 HTTP 端到端、配对握手与伪造证明拒绝、页面静态资源。

两台模拟手机 + 一台电脑跑 15 轮写入/修改/删除，在 UTC、Asia/Shanghai、America/New_York 三个时区下都收敛且不重复（scripts/soak-sync.mjs）。

真机（PLF110 / 3B6F5NEAZ2KAK6KR，Android 16）：

- 配对 10 项：六位码窗口、错码 403、桌面握手完成、双方 deviceId 一致、每台电脑独立令牌被接受、配对前令牌失效、窗口用后关闭、手机列出电脑、旧码重放 403。
- 远程写 19 项：未知动作不弹框即拒绝、读/写/危险三级、批准后真实滑动与点按、撤回后拒绝且框消失、审计、批准「打开应用」后应用在虚拟副屏（Display #5）resumed、撤销凭据后不能再发起。
- 远程鉴权 13 项、记忆 HTTP 6 项、记忆存储 12 项（重跑）。
- 语音 5 项：bundled Vosk 中文模型在设备上可用，中文语音转写出「打开 微信」。
- 电脑主机 ↔ 真机经 adb 转发的端到端：配对令牌 + 手机确认框 + phone.status 返回真实状态（服务、悬浮窗、麦克风、输入通道 1080x2392）。

桌面端：Electron 实际渲染页面并登录后截图，插件面板与手机面板 9 个动作；截图在 data/ui-shot。

模型：本机没有有效的 DeepSeek 官方 API key（~/.dsh 里 DEEPSEEK_API_KEY / A112_API_KEY 都是占位符 "1"，账号 OAuth 令牌请求接口返回 401）。用本地 OpenAI 兼容桩跑通了 `model.chat` 全链路，真实上游仍需用户提供 HTTPS 端点与密钥。

## 记忆同步与备份

执行 npm run backup，生成 backups 下带时间戳的 SQLite 一致性备份，不需要直接复制运行中的 WAL 文件。备份内可能包含个人对话和记忆，不应上传 GitHub。
执行 npm run memory:sync 前，需显式设置 DHA_PEER_URL、DHA_PEER_TOKEN、DHA_PEER_ID。URL 仅支持本机或本机隧道端点，ID 必须是已确认对端的 hostId。脚本先拉取再推送，持久记录游标；确认丢失会安全重试。电脑之间目前仍是手动同步，不包含网络发现或自动配对。
手机记忆同步：设置 DHA_PHONE_MEMORY_URL、DHA_PHONE_MEMORY_TOKEN（可选 DHA_PHONE_ID、DHA_SYNC_MINUTES），默认每 10 分钟自动同步，也可在记忆页点击“同步手机记忆”。协议与限制见 docs/PHONE-SYNC.md。
多实例写记忆使用 SQLite 事务重新读取最新日志，避免同步进程覆盖主机刚写入的内容。

## 仍未完成的验收项目

Android 工作副本位于 ../android。RemoteGrant 通过 27 项 JVM 断言（动作分级、绑定来源与动作、过期、撤回、拒绝未知动作）。RemoteApprovalUi 按请求绑定，撤回只关闭对应请求的对话框。

未验证：两台真实手机同时长跑自动同步。真实上游模型已在 2026-12-02 用有效密钥跑通；phone.launch、语音识别、设备身份配对、第三方插件通道均已验证（phone.launch 打开在虚拟副屏，主屏不切换）。
当前开发版不能代替旧版手机 App 的日常使用，未发布 GitHub。

## 应用内更新（2.0.0-alpha.4）

- 打开控制台的「更新源」填自己的 update.json（https，或本机/局域网的 http），保存后点「检查更新」；清单里 pp.versionCode 大于当前版本时提示「发现新版本」，点「下载并安装」会把 APK 写进 Downloads 并打开系统安装器，系统再确认一次。签名不一致系统会拒绝，这是预期行为。
- 也可以「从文件安装 APK」直接选一个已下载的包。
- 真机验证（2026-12-02）：本地 update.json 指向 http://127.0.0.1:8099/DHA.apk（db reverse 隧道），检查→下载→系统安装器→「安装成功」全链路通过。
- alpha.4 同时修了：渲染进程被系统回收后 App 崩溃（现在会自动重建 WebView 与悬浮球）、手机端轨道品牌标/加号的白底方块。
- 最终包：433,408,752 B，SHA256 `7F044AAB…E426F667`，20004。