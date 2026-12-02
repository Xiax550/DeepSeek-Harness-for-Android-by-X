# DHA 2.0

DHA（DeepSeek Harness for Android by X）2.0 开发版：**Android 客户端 + Windows 电脑端**。两端共享长期记忆，对话上下文保持独立；电脑端提供本机 Host、Web 控制台与桌宠，手机端保留 PRoot / WebView / 无障碍 / Shizuku / Vosk 离线语音。

- 当前版本：`2.0.0-alpha.4`（versionCode `20004`）
- 状态：开发版。双真机小时级同步长跑、发布前的依赖许可审计尚未完成，请勿当作稳定版。
- 本仓库只包含源码，不包含 APK / EXE、签名密钥、真实模型 key 或配对文件。

## 仓库结构

```text
.
├─ app/                 Android 应用（Java，无 Gradle）
├─ payload/             随包 rootfs / DSH 运行时
├─ scripts/             APK 构建与打包脚本（build_apk.ps1 等）
├─ plugin/              内置 Android 插件
├─ test-device/         真机仪器测试源码
├─ test-java/           JVM 单元测试
├─ desktop/             Windows 电脑端（Node 22 + Electron）
│  ├─ packages/host    Host API、模型适配、配对、任务队列
│  ├─ packages/core    引擎、动作风险、插件注册
│  ├─ packages/desktop Electron 主窗口与桌宠
│  └─ docs/            运行、插件、同步说明
├─ LICENSES/            第三方许可证全文
├─ VERSION / VERSION_CODE
├─ update.json          应用内更新清单
└─ DHA2_STATUS.md       Android 端当前状态与验证记录
```

## 快速开始

### 电脑端

需要 Node.js 22.5 以上（开发时使用 24.x）。

```bash
cd desktop
npm install
npm run host       # 仅启动本机 Host API
npm run desktop    # 启动 Electron 控制台 + 桌宠
```

默认端口 `7717`，可用 `DHA_PORT` 调整。终端会打印本机认证令牌，请勿公开。模型配置支持环境变量 `DHA_MODEL_URL` / `DHA_MODEL_NAME` / `DHA_MODEL_KEY`，或写入 `desktop/data/model.json`（已被 `.gitignore` 排除）。

### Android

Android 端不使用 Gradle，构建入口为 `scripts/build_apk.ps1`。需要 JDK 17、Android SDK、Python 与随包 payload / rootfs；具体参数与真机验证流程见 [`DHA2_STATUS.md`](DHA2_STATUS.md)。签名密钥不随仓库分发。

## 数据与密钥

- `data/`、`desktop/data/`、`*.db`、`*.p12`、`*.jks`、`.env` 均不会提交。
- `desktop/data/model.json` 含真实 API key，`desktop/data/pairing.json` 含配对凭据，**不要提交或分发**。
- 手机端签名密钥、个人照片与本地数据库同样不在仓库内。

## 已知限制

- 仓库尚未上传 Release 安装包；`update.json` 中的 APK / payload / hot 下载地址在资产上传前会返回 404。
- 双真机（两台真实手机）小时级自动同步长跑尚未执行，目前只有单真机 + 模拟双机验证。
- 发布前的依赖许可审计未完成；`LICENSES/`、`THIRD_PARTY.md`、`DEPENDENCIES.md` 已列出当前依赖与许可证，但不构成完整审计结论。

## 许可

DHA 代码采用 MIT 许可证，见 [`LICENSE`](LICENSE)。第三方组件、字体、模型与素材的归属和许可证见 [`THIRD_PARTY.md`](THIRD_PARTY.md)、[`DEPENDENCIES.md`](DEPENDENCIES.md)、[`NOTICE.md`](NOTICE.md)、[`ARTWORK_RIGHTS.md`](ARTWORK_RIGHTS.md) 与 [`LICENSES/`](LICENSES/)。

DHA 是非官方分发，基于 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness)；上游及第三方作者保留其署名与权利。

## 致谢

感谢 DeepSeek、ChatGPT 在开发过程中的协助；感谢所有上游开源项目与素材作者。作者与维护者：夏侯玲文。
