# 浙大上课爽

网课学习辅助工具：同步字幕、豆包翻译、PPT 讲解、截图问答、课堂缓存、课件 OCR、课堂提醒和学习记录。

## 当前发布

- 当前开发版本：`0.20.143`
- 后端发布记录：`0.20.123`，已通过网关健康检查和公网资源校验。
- 最新扩展包：[Chrome / Edge ZIP](dist/zhiyun-subtitles-0.20.143.zip)
- 油猴脚本：仅保留在仓库，不通过 gateway 公开；本轮不构建、不上传油猴安装脚本或更新元数据。
- 浏览器商店：扩展包可用于本地测试或商店提交流程，最终提交与审核需在开发者后台完成。

## 安装

1. 解压 `dist/zhiyun-subtitles-0.20.143.zip`。
2. 打开 Edge 或 Chrome 的扩展管理页，开启开发者模式，选择“加载已解压的扩展程序”。
3. 在插件设置中填写网关地址并登录。普通字幕、PPT 缩放和本机缓存不需要登录；AI、语音、云端问答、收藏、OCR 和课堂提醒按账号权限与额度运行。

## 开发与测试

```powershell
npm install
npm run build:extension
npm run test:release
```

后端部署使用 `python backend/deploy_release.py`。部署脚本会备份代码、环境和 SQLite 数据库，上传后执行 Python 编译检查、公网资源哈希校验和网关健康检查。后端部署清单不包含 `install.user.js` 或 `install.meta.js`。

## 发布说明

- 浏览器扩展与后端可以独立发布；旧插件继续使用 API v1 时，后端应保持旧接口和兼容性测试通过。
- 不要把供应商密钥放入扩展、油猴脚本或网页；模型请求由 gateway 代理并计量。
- 发布前运行本轮涉及功能的 Chrome 与 Edge 回归，并确认 `git status` 干净后再推送。

## 版本历史

详细的功能迭代、测试证据、部署状态和设计评审记录统一放在 [CHANGELOG.md](CHANGELOG.md)。README 只描述当前安装和发布方式，不重复维护版本历史。
