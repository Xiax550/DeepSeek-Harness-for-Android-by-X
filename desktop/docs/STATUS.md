# 审计与验收记录

最近更新：2026-12-02。仅对已读取源码与实际运行结果作结论。

## 2026-12-02（晚）：三问题修复与 alpha.4

- 构建：2.0.0-alpha.4（20004），433,408,752 B，SHA256 `7F044AAB…E426F667`，同证书，`update.json` 同步；真机已通过应用内更新链路完成一次覆盖安装（系统安装器显示「安装成功」，`lastUpdateTime=23:15:28`）。
- 更新：`Updates` 支持自定义清单地址（https 或本机/局域网 http）；`Panel` 增加「保存更新源 / 检查更新 / 从文件安装 APK」，`UpdateInstaller` 下载后校验包名与版本，再经 MediaStore 放进 Downloads 交给系统安装器（静默 `PackageInstaller` 会话在 ColorOS 上返回 -1，已弃用）；`AndroidManifest` 增加 `REQUEST_INSTALL_PACKAGES`，未授权时跳「安装未知应用」设置。
- 崩溃：`MainActivity` 与 `BallService` 的 `WebViewClient` 都覆写了 `onRenderProcessGone`——Toast 提示并在 300 ms 后重建 WebView / 悬浮球窗口；实测 kill 渲染进程后 App 存活并自动重载。
- 外观：清掉手机端轨道顶部品牌标的白底 tile 与折叠态加号的浅底方块（`dha-skin.css`）；`Panel` 的配色说明改为如实描述「注入一层皮肤」。

## 2026-12-02：真实模型、双端界面、alpha.3

- 真实上游模型：新增 `packages/host/src/config.mjs`，从 `data/model.json` 或 `DHA_MODEL_URL/NAME/KEY` 读取（环境变量优先），启动日志打印模型与端点、不含密钥；`model.mjs` 失败时把响应体摘要带进错误。用真实 `https://api.deepseek.com/v1` + `deepseek-chat` 跑通：建会话、提交 `model.chat`、任务 `done`，返回中文回答「DHA 2.0 是升级版数字化健康助手…」。
- 电脑端界面：`packages/host/web/{index.html,style.css,ui.css,app.js}` 重写——顶栏品牌与连接状态胶囊、主题菜单（跟随系统/浅色/深色，localStorage）、会话侧栏、气泡对话与状态胶囊、悬浮输入框、记忆/插件/手机面板、错误自动消失、Ctrl/⌘+Enter 发送、移动端折叠。
- 桌宠：`packages/desktop/{pet.html,pet.css,pet.js,main.cjs}` 重做——角色立绘、状态环、状态胶囊、悬停「打开对话」，三态与任务状态联动；`DHA_DESKTOP_SHOT=1` 可生成浅色/深色控制台与三态桌宠截图（`data/ui-shot/`）。
- 手机端界面：`Panel.java` 品牌头部与状态胶囊、分组标题、主次按钮、圆角输入/发丝描边；`colors.xml` 与 `values-night/colors.xml` 重写为靛蓝浅/深两套；`RemotePairing.java` 配对码弹窗改为大字码 + 可复制命令；`RemoteApprovalUi.java` 调整正文与按钮配色；`MainActivity.createLoadingOverlay/createSetupOverlay` 换渐变封面。
- 手机主界面皮肤（真正改到 payload 里的会话页）：新皮肤 `android/app/assets/dha-skin.css`，由 `MainActivity.skinScript()` 在页面就绪后注入 `<style id="dha-skin">`，不重打 payload，也不改 rootfs；覆盖 `--dsw-alias-*` 设计变量与上游 CSS Modules 片段选择器（`_rail`、`_composer`、`_markdown`、`Sixlwa_bubble` 等），包含浅色与 `prefers-color-scheme: dark` 两套。真机效果：渐变底、用户气泡靛蓝渐变、助手白卡、毛玻璃输入条、胶囊工具条；`MainActivity` 的 ≡ 入口改为屏幕右缘竖条把手（常驻，运行中半透明），不再压住页面自身的标题与标签栏。截图 `docs/images/phone-main-skin.png`、`phone-home-skin.png`、`phone-settings-skin.png`、`phone-panel-skin.png`、`phone-approval-skin.png`。设置面板同步换肤：顶部标签改胶囊选中态、选项行分隔线与卡片感、下拉与步进器改圆角浅底、主题方块选中态加靛蓝描边、开关轨道；`MainActivity` 的 ≡ 从右上角浮块改为屏幕右缘竖条把手，避免压住设置标签栏。
- 构建：2.0.0-alpha.3（20003），433,407,975 B，SHA256 `FBB45305…F2AF80E70`，同证书签名，`update.json` 同步；手机浅色/深色主题（`values/styles.xml` + `values-night/styles.xml`）修正状态栏与对话框配色。`build_apk.ps1` 增加 `assets/dha-skin.css` 打包项。
- 测试：`node scripts/test.mjs` 62 项通过、0 失败（原 56 + 6 项模型配置）。

## 2026-11-30：配对、插件、真机验收

- 设备身份配对（不再共享密钥）：手机 `PairingCrypto` / `RemotePairing` 生成 P-256 身份，`/pair/status|hello|confirm` 三个 loopback 接口，一次性六位码两分钟有效、错五次锁一分钟；电脑端 `packages/host/src/pairing.mjs` 同一套 ECDH 派生。真机 10 项检查通过：六位码、错码 403、双方设备身份一致、每台电脑独立令牌、旧令牌失效、窗口用后关闭、手机列出电脑、已用码不可重放。
- 第三方插件通道：`packages/host/src/file-plugins.mjs` 扫描 `plugins/<名字>/plugin.json`，只接受 `api:1` 与 `read` 动作，入口必须在插件目录内；每次调用 fork 独立子进程，环境变量白名单，默认 10 秒超时与 65536 字节结果上限。默认不加载，`DHA_ENABLE_PLUGINS=1` 才开。真机之外用示例插件跑通 `POST /v1/plugins/run`。
- `phone.launch` 真机启动已成立：审批后目标应用在**虚拟副屏（Display #5）**启动并 resumed，手机主屏保持 DHA 不切换；以 `dumpsys activity activities` 的分显示器结果核对（此前只看「第一个 topResumedActivity」会把副屏误当主屏，2026-12-02 已更正）。
- 语音识别真机成立：bundled Vosk 中文模型在设备上解压，喂入 16 kHz 中文合成语音，得到「打开 微信」。
- 电脑主机 ↔ 真机经 adb 转发的端到端：配对令牌、手机确认框、`phone.status` 返回真实设备状态。
- 模型链路：本地 OpenAI 兼容桩跑通 `model.chat` 全链路；真实上游仍缺有效密钥（详见 RUNNING.md）。

## 2026-11-29

- dha-next 原先 packages/docs 无实现，只有协议与脚本骨架。
- D:/AI/lanfeiyu-harness/VERSION 为 1.2.59，VERSION_CODE 为 10275。
- G:/DHA 2.0/_ref/dsh-go-files/carrier.dart 的 DshCarrier.call/openLink：传输分离；本次独立实现 HttpTransport，未实现 Mux/SSH。
- dsh_client.dart：客户端分层，借鉴 Host/Session/Workspace 隔离。
- phone_approval.dart 的 answerPhoneApproval：按次关联审批；本次绑定 taskId/approvalId。
- pet_overlay_bridge.dart 的 petOverlayBridgeProvider：订阅状态；本次提供事件源，桌宠仍是最小实现。

## 许可与素材

旧 DHA 根 LICENSE 为 MIT，后续复制须保留作者声明。dsh-go-meta.json 标记 AGPL-3.0，仍需完整源码许可核实；此次未复制其代码或素材。Coopanion 候选目录未取得可审计源码与许可，暂不复用。完整依赖审计未完成。角色参考图、服饰、配色均未改变。

## 验收

Windows / Node.js 24.22.2；`node scripts/test.mjs`：62 项通过、0 失败。覆盖工作区隔离、动作白名单、事件顺序、取消、迟到结果、失败恢复、快照隔离、单次审批、HTTP 认证、Origin 拒绝、畸形 JSON、SSE 初始快照、手机只读接口、外部插件（隔离/超时/取消/清单校验/HTTP 端到端）、配对握手（身份持久、错码、伪造证明、legacy 采纳）、模型配置（优先级/坏 JSON/缺密钥警告/日志不含密钥）。

真机（PLF110 / 3B6F5NEAZ2KAK6KR，Android 16）：alpha.3 上重跑配对 10 项、远程写 19 项、语音 5 项全部通过（远程写判前台改为 PC 侧 `dumpsys activity activities`，见 REPORT.md 的 UiAutomation 说明）；alpha.2 上远程鉴权 13 项、记忆 HTTP 6 项、记忆存储 12 项仍为最近一次通过记录。APK 2.0.0-alpha.2（20002）与 2.0.0-alpha.3（20003）已签名。

## 下一阶段

两台真实手机小时级自动同步；发布 GitHub 前补齐依赖许可审计与更新包验证；Windows 桌宠行为继续打磨。
