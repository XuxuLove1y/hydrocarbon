# 素材与授权（Assets & Licensing）

## 代码

- 全部代码：**AGPL-3.0**（见根目录 `LICENSE`）。
- 用户导入的世界书、人物卡、图片、音乐等：归用户/原作者所有，不在本仓库许可范围；仓库不包含用户私人内容。

## 随仓库/构建分发的默认素材

| 素材 | 位置 | 来源与说明 |
| --- | --- | --- |
| 默认场景包（约 28 张 WebP + 预览） | `assets/custom/visual-assets/scene-package/`、`content/custom/visual-assets/scene-package.json` | 项目内置场景；由项目生成/制作并压缩，随项目分发。商业再发行前请自行确认生成/制作环节的条款。 |
| 默认通用剪影/头像（10 套年龄性别槽位） | `apps/web/assets/stage-fallbacks/` | 项目内置通用剪影，无具体角色/IP 指向。 |
| 默认物品图标（44 个） | `apps/web/assets/item-icons/` | 项目内置基础物品图标（生成/绘制）；构建时转 256 WebP。 |
| 动作 UI 图标 | `apps/web/assets/action-ui/` | 项目内置动作图标。 |
| 终端 HUD 运行切片 | `apps/web/assets/terminal-hud-v1/` | 项目内置终端界面素材（仅保留运行所需切片）。 |
| 发布页演示立绘 | `apps/mobile/landing/demo-actor.webp` | 由项目作者提供并明确无版权风险；仅用于发布页展示，不代表任何既有作品/角色。 |
| 演示场景 | `apps/mobile/landing/demo-scene.webp` | 由默认场景包压缩而来。 |
| 发布页视觉/文案基础 | `apps/mobile/landing.css`、`landing.js`、`docs/design/landing-v2/` | 由豆包（Doubao）v2 设计稿 + 项目作者润色；设计源随仓库归档。 |
| 字体 Inter | `apps/web/assets/fonts/Inter-Latin.woff2` | SIL Open Font License 1.1（许可文本随附）。移动端中文使用系统字体，不随包分发 Noto Sans SC。 |
| 内置 BGM（6 首 m4a） | `apps/web/assets/audio/bgm/` | 项目合成/制作；随项目提供作离线氛围音乐。 |

## 不包含

- 任何既有游戏/动漫/小说/组织的 **角色名、立绘、截图、剧情、音乐或设定**；
- 任何未获授权的第三方图片/字体/图标/音频；
- 用户导入的书籍/角色/素材（仅存在用户本机浏览器）。

## 贡献素材

新增图片/音频/字体需在 PR 中注明来源与许可，且不得包含第三方 IP 角色/立绘/截图。演示/截图素材需确认可公开再分发。

## 商标/名称

“烃 / Hydrocarbon”为本项目名称；第三方名称/商标归其各自所有者。本项目与任何既有作品无关联。
