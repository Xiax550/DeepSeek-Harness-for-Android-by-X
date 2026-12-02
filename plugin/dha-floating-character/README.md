# DHA 悬浮角色

独立的 DHA 原生角色资源插件，不是模型工具插件，不申请额外权限。
在设置的“悬浮窗样式”中离线安装、更新或卸载；该页面紧跟“悬浮球”。消息、语音、观察模式由主程序提供。
卸载后使用内置的角色上半身图标，并保留自定义图片；升级不会重新安装已卸载的插件。

角色资源的编辑源仍在 `payload/opt/dsh/android/ball-web/reference`，便于现有动画制作及预览工具使用。
两种热更新构建器均将整个目录打包到 `opt/dsh/android/recommended/dha-floating-character/reference`，
不再将角色打包到核心 `ball-web` 目录。安装后复制到应用私有 `files/character-plugins`，
以完整版本目录及原子偏好切换发布，避免安装失败破坏已安装版本。

角色及服装来源声明见资源包内 `reference/NOTICE.md`，第三方渲染代码继续遵循原许可证。
不包含个人原始照片。插件资源随应用离线提供，因此卸载仅回收已安装副本，不减小 APK 大小。
