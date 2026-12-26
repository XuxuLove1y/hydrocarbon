# Self-host / 部署指南

## 1. 用 Release 静态包（最快）

1. 从 GitHub Releases 下载 `hydrocarbon-mobile-next-<build>.zip` 并校验 SHA-256。
2. 解压到 HTTPS 站点根目录（例如 `/var/www/hydrocarbon-mobile-next`）。
3. 纯静态托管；不需要 Node/Python 后端。`/api/*` 由浏览器内的离线 API 接管。

### Caddy 最小配置

```caddyfile
example.com {
    encode zstd gzip
    root * /var/www/hydrocarbon-mobile-next
    @nocache path / /index.html /sw.js /manifest.webmanifest /build-report.json
    header @nocache Cache-Control "no-cache"
    file_server
}
```

- 必须 HTTPS（Service Worker / 添加到主屏幕要求安全上下文）。
- `/`、`/index.html`、`/sw.js`、`/manifest.webmanifest`、`/build-report.json` 不可长缓存；其余静态资源可正常缓存。
- 首次访问会由 SW 预缓存全部离线资源（当前约 11.2MB / 579 文件）；**不要**在部署时漏掉中文路径资源（Linux 上 unzip 建议 `unzip -O UTF-8`）。
- 不要把 `content/custom`、`assets/custom` 中的用户素材、`secrets.local.json`、`.env`、构建源码或备份目录放入站点根目录。

### 线路建议（重要）

本项目公网演示部署在腾讯云首尔；从中国大陆访问时，单连接约 2Mbps、6 并发约 7–9Mbps，11.2MB 首包约 40–70 秒。想更快：

- 优先：**香港/日本优化线路（CN2 GIA/三网优化）** 或 **大陆服务器 + ICP 备案 + 国内 CDN**；
- 已做的服务端优化：启用 BBR、Caddy 仅 `protocols h1`（关闭 HTTP/3、H2，避免跨境 UDP 限速/队头阻塞）；
- 不建议：Cloudflare 免费版（从华北联通实测落到 LAX，约 133KB/s）。

## 2. 本地/自建构建

要求：Node.js ≥ 20；Python 3 + Pillow；ffmpeg 可选（仓库已带压缩 BGM m4a，不需要 ffmpeg 也能构建）。

```bash
node tools/server.mjs                 # 默认 8787，提供默认素材包 API；可 PORT=8790 修改
# 另开终端：
MOBILE_BUILD_BASE=http://127.0.0.1:8787 node tools/build-mobile-next.mjs
node tools/package-mobile-next.mjs    # 生成 dist/hydrocarbon-mobile-next.zip
```

Windows PowerShell 示例：

```powershell
$env:MOBILE_BUILD_BASE = "http://127.0.0.1:8787"
$env:PYTHON = "python"
node tools/build-mobile-next.mjs
```

- 构建输出：`dist/hydrocarbon-mobile-next/`；本地预览可 `cd dist/hydrocarbon-mobile-next; python -m http.server 8798`（手机真机需 HTTPS）。
- 默认场景包：`assets/custom/visual-assets/scene-package/`（WebP）+ `content/custom/visual-assets/scene-package.json`；默认立绘/物品由 `stage-fallbacks`、`item-icons` 生成。
- 构建细节与模块地图见 [ARCHITECTURE](ARCHITECTURE.md)。

## 3. 部署检查清单

- [ ] `build-report.json` 中 `buildId` 与预期一致、`secretHits: 0`；
- [ ] `/`、`/sw.js`、`/manifest.webmanifest`、`/index.html` 为 `no-cache`；
- [ ] 中文资源路径（如 `apps/web/assets/action-ui/...`）可访问；
- [ ] 首次下载进度条显示当前/总 MB 与速率；断网后能进标题/续玩；
- [ ] 手机竖屏发布页 → 添加到主屏幕 → 横屏启动流程正常；
- [ ] 站点根目录不含源码、备份、用户数据或密钥。

## 4. 隐私/合规

- 模型 Key 只存在用户浏览器；本站不接收 Key 与用户内容；
- 用户导入的世界书/人物卡/图片由用户自行确保权利；
- 如需公开运营，请按当地法规补充隐私政策/备案/内容治理说明。
