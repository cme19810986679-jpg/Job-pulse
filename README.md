# Job-Pulse

Job-Pulse 是一款本地优先的求职投递管理桌面应用，面向校招、社招和实习求职场景。它可以帮助你记录岗位投递进度、管理简历和求职素材、解析公开岗位链接，并基于你自己的 AI 接口配置生成简历与岗位匹配分析。

项目不提供云端账号系统，默认将数据保存在本机。真实 API Key 只应放在本地 `.env` 文件中，不要提交到 GitHub。

## 功能概览

- 岗位投递记录：公司、岗位、链接、地点、类型、JD、投递日期、测评/面试/截止时间、反馈记录。
- 状态流转：已投递、测评、简历初筛、一面、二面、offer、拒绝、失联。
- 标签管理：支持技能标签和求职偏好标签，用于筛选和分类岗位。
- 岗位链接解析：读取公开招聘页面，并调用用户配置的 AI 接口提取岗位草稿。
- 简历与素材库：支持导入 PDF、DOCX、Markdown 等求职材料。
- AI 匹配分析：基于岗位 JD 和简历内容生成 ATS 分项评分、缺失技能、优化建议和面试问题。
- 本地备份：支持导出/导入备份数据，便于换电脑迁移。

## 技术栈

- Electron
- React
- Vite
- TypeScript
- sql.js
- pnpm

## 环境要求

- Windows 10/11
- Node.js 20.19 或更高版本
- pnpm 9 或更高版本

安装 pnpm：

```powershell
corepack enable
corepack prepare pnpm@latest --activate
```

如果 Corepack 不可用，也可以使用：

```powershell
npm install -g pnpm
```

## 本地运行

```powershell
pnpm install
pnpm run dev
```

也可以在 Windows 上双击 `start-job-pulse.cmd` 启动。首次运行前仍然需要安装 Node.js、pnpm，并执行过 `pnpm install`。

## AI 配置

复制示例配置：

```powershell
Copy-Item .env.example .env
```

然后编辑 `.env`：

```env
JOB_PULSE_AI_ENDPOINT=https://api.example.com/v1
JOB_PULSE_AI_API_KEY=your-api-key-here
JOB_PULSE_AI_MODEL=your-model-name
```

说明：

- `.env` 已被 `.gitignore` 忽略，请勿提交真实密钥。
- `JOB_PULSE_AI_ENDPOINT` 支持兼容 OpenAI Chat Completions 风格的 `/v1` 或 `/v1/chat/completions` 接口。
- 如果使用 `/responses` 结尾的接口，应用会使用 Responses 风格请求体。

## 构建

生成前端和 Electron 主进程构建产物：

```powershell
pnpm run build
```

生成 Windows 绿色版文件夹：

```powershell
pnpm run package:win
```

打包结果会输出到 `release/Job-Pulse-win-x64-时间戳/`。其中包含 `Job-Pulse.exe`，可复制到其他 Windows 电脑运行。

为了避免泄露密钥，绿色版打包脚本只会带上 `.env.example`，不会带上本地 `.env`。

## 数据位置与迁移

应用数据默认保存在 Electron 的用户数据目录中，Windows 通常是：

```text
C:\Users\你的用户名\AppData\Roaming\job-pulse
```

目录中会包含：

- `job-pulse.sqlite`
- `materials/`
- `resumes/`

推荐使用应用内的备份导出/导入功能迁移数据。手动迁移时，请先关闭应用，再复制上述目录。

## GitHub 发布建议

提交到 GitHub 时建议包含：

- `electron/`
- `scripts/`
- `src/`
- `tests/`
- `.env.example`
- `.gitignore`
- `index.html`
- `package.json`
- `pnpm-lock.yaml`
- `pnpm-workspace.yaml`
- `README.md`
- `tsconfig*.json`
- `vite.config.ts`
- `start-job-pulse.cmd`

不要提交：

- `.env`
- `node_modules/`
- `.pnpm-store/`
- `dist/`
- `dist-electron/`
- `release/`
- `artifacts/`
- `*.log`

## 测试

```powershell
pnpm run test
```

UI 烟测：

```powershell
pnpm run test:ui
```

## 安全边界

Job-Pulse 不会自动投递岗位，不会绕过登录、验证码或二维码验证，也不会将用户数据上传到自有服务器。岗位解析和 AI 分析功能会把相关文本发送到你在 `.env` 中配置的第三方 AI 接口，请根据自己的隐私要求选择接口服务。

## License

如果要开源发布，请在仓库中补充明确的许可证文件，例如 MIT、Apache-2.0 或其他你选择的协议。
