# Contributing

感谢愿意一起把「烃 / Hydrocarbon」做好。这个项目目前是作者主导的小型开源项目，优先接受**可复现的 Bug、明确的体验改进、文档与素材授权清晰的贡献**。

## 开始之前

- 先看 [README](README.md)、[ARCHITECTURE](docs/ARCHITECTURE.md)、[SELF-HOST](docs/SELF-HOST.md)。
- 不要在 Issue/PR/截图里粘贴 **API Key、私人存档、世界书/人物卡原文** 或任何未授权的第三方 IP 素材。
- 默认素材的授权说明见 [ASSETS](docs/ASSETS.md)；新增图片/音频/字体必须能说明来源与许可。

## 开发流程

1. Fork + 新建分支（如 `fix/terminal-memory`）。
2. 改动保持小步、聚焦；移动端 UI 改动请附 430×932 竖屏与 956×440 横屏截图（发布页/安装卡/游戏 HUD/阅读器按需）。
3. 构建与自测：

```bash
node tools/server.mjs
# 另开终端
node tools/build-mobile-next.mjs
cd dist/hydrocarbon-mobile-next && python -m http.server 8798
```

- 不要提交 `dist/`、`tmp/`、个人 `content/custom/`、`assets/custom/` 中的用户素材或密钥。
- 涉及规则/记忆/日程/终端的改动请说明数据如何持久化、是否会破坏旧存档。
- 提交信息尽量说清“改了什么/为什么”。

## 报告 Bug

请附：构建号（设置页「当前构建」）、设备/系统/浏览器、复现步骤、预期/实际、截图（隐藏 Key 与个人内容）。UI 问题请注明竖屏发布页/横屏游戏/安装引导。

## 安全

参考 [SECURITY.md](SECURITY.md)，不要公开披露未修复漏洞。

## 许可

贡献的代码默认以 AGPL-3.0 发布；新增素材须与 [ASSETS](docs/ASSETS.md) 兼容并在 PR 中注明来源/许可。
