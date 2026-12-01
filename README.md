# 浙大上课爽

## 本次修改追踪（0.20.167，本地测试）

网课学习辅助工具：同步字幕、豆包翻译、PPT 讲解、截图问答、课堂缓存、课件 OCR、课堂提醒和学习记录。

## 当前发布

- 当前版本：`0.20.167`
- 最新扩展包：[Chrome / Edge ZIP](dist/zhiyun-subtitles-0.20.167.zip)
- 本轮更新：暴风吸入 PPT 缩放、拖动画布、讲稿栏可调宽度，以及阅读布局状态持久化。
- 后端：本轮会同步部署讲稿提示词与兼容逻辑；部署后以网关健康检查和公网资源校验为准。
- 油猴脚本和元数据仅保留本地构建，不通过 gateway 公开，也不随本轮更新。

## 安装

1. 下载上方 ZIP，解压后在 Edge 或 Chrome 扩展管理页开启开发者模式，选择“加载已解压的扩展程序”。
2. 在插件设置中填写网关地址并登录。普通字幕、PPT 缩放和本机缓存不需要登录；AI、语音、云端问答、收藏、OCR 和课堂提醒按账号权限与额度运行。

## 开发与测试

```powershell
npm install
npm run build:extension
npm run test:release
npm run test:storm
```

后端部署使用 `python backend/deploy_release.py`。部署脚本会备份代码、环境和 SQLite 数据库，上传后执行 Python 编译检查、公网资源哈希校验和网关健康检查；部署清单不包含 `install.user.js` 或 `install.meta.js`。

## 发布约定

浏览器扩展与后端可以独立发布。发布前运行本轮涉及功能的 Chrome 与 Edge 回归，确认扩展 ZIP 内容和元数据，再提交 Git。详细功能迭代、测试证据和发布状态统一放在 [CHANGELOG.md](CHANGELOG.md)，README 只描述当前安装和发布方式。
