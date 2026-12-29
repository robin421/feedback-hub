# 🚀 Feedback Hub (集中式工单反馈中心)

> **专为独立开发者多产品矩阵打造：零服务器成本、单向工单收集（免当客服）、AI 智能分拣与 GitHub 跨仓库敏捷聚合。**

---

## 💡 为什么需要 Feedback Hub？

作为独立开发者（Indie Hacker），你可能维护着多个独立的 iOS/Android App、Chrome 浏览器插件或 Web 网站，代码分散在 GitHub 的各个独立仓库中。传统做法存在以下痛点：
1. **客服沟通内耗**：许多用户反馈是情绪发泄、一句话乱码，或者需要来回拉扯询问设备型号与 App 版本，消耗大量宝贵编码时间；
2. **多端维护成本高**：每个 App 单独做一套反馈后端极不划算，买第三方客服 SaaS 又面临高昂的按人头/按月订阅费；
3. **语言障碍与分拣困难**：海外用户使用多种语言反馈，手动复制翻译繁琐低效；
4. **Issue 分散无法统揽**：频繁在多个 GitHub 仓库间来回切换查看反馈，容易遗漏高危崩溃 Bug。

**Feedback Hub** 彻底解决以上问题：
- **单 Worker 极简部署**：一个 Cloudflare Worker 同时承载静态自适应 H5 表单（GET `/`）与 API 路由（POST `/api/submit`），100% 运行在 Cloudflare 免费额度（每日 10 万次请求），**永久零服务器成本**；
- **去客服化心理预期管理**：界面与提交成功页温和引导：“团队专注改代码，所有工单直达排期看板，通常不提供人工一对一回复”，彻底免除客服包袱；
- **Gemini 2.5 Flash 智能分拣**：
  - 自动中文翻译与 15 字核心摘要（直接作为 Issue 标题）；
  - 智能评级严重程度（`high` / `medium` / `low`）；
  - 不过滤任何用户反馈，只拦截填写了隐藏蜜罐字段的机器人；
  - 5 秒超时保护与平滑降级，**绝不丢单**；
- **GitHub 跨仓库自动分发**：根据传入的 `pkg` 自动创建 Issue 到对应的独立项目仓库；未配置的新项目自动落入 `feedback-inbox` 兜底仓库；
- **跨平台一行代码接入**：提供 Android、iOS、Flutter、Web/Chrome Extension 开箱即用的客户端工具类。

---

## 🛠️ 技术架构

```mermaid
flowchart TD
    subgraph Clients["各端应用矩阵 (Clients)"]
        A1["Android (Kotlin)"]
        A2["iOS (Swift)"]
        A3["Flutter (Dart)"]
        A4["Web / Chrome Ext (JS)"]
    end

    subgraph CFWorker["Cloudflare Worker (feedback-hub)"]
        W1["GET / (H5 动态表单)"]
        W2["POST /api/submit"]
        W3["Honeypot & 字段校验"]
        W4["Gemini 2.5 Flash (AI 分拣/翻译)"]
        W5["机器人静默拦截"]
        W6["路由映射 (REPO_MAP)"]
        W7["GitHub REST API"]
    end

    subgraph GitHubMatrix["GitHub 代码资产矩阵"]
        R1["your-org/nnlink-repo (Issue)"]
        R2["your-org/lockbox-repo (Issue)"]
        R3["your-org/feedback-inbox (兜底 Issue)"]
        G_PROJ["GitHub Projects (v2) 跨仓库总看板"]
    end

    A1 -->|POST JSON| W2
    A2 -->|POST JSON| W2
    A3 -->|POST JSON| W2
    A4 -->|POST JSON| W2

    W1 -->|表单提交| W2
    W2 --> W3
    W3 --> W4
    W3 -->|命中蜜罐| W5
    W4 --> W6
    W6 --> W7

    W7 -->|pkg: com.turboLink.fast| R1
    W7 -->|pkg: ext.lockbox| R2
    W7 -->|未知 pkg 兜底| R3

    R1 -.->|label: user-feedback| G_PROJ
    R2 -.->|label: user-feedback| G_PROJ
    R3 -.->|label: user-feedback| G_PROJ
```

---

## 📁 目录结构

```text
feedback-hub/
├── clients/                  # 跨平台纯接口 SDK (无内置 UI、零第三方依赖、不限长度)
│   ├── FeedbackHub.kt        # Android (Kotlin) 纯接口 SDK (HttpURLConnection)
│   ├── FeedbackHub.swift     # iOS / macOS (Swift) 纯接口 SDK (URLSession)
│   ├── feedback_hub.dart     # Flutter / Dart 纯接口 SDK (dart:io HttpClient)
│   ├── feedback-hub.js       # Web 与 Chrome 扩展纯接口模块 (fetch)
│   └── feedback-hub-rn.ts    # React Native & Web 纯 TypeScript 接口模块 (fetch)
├── docs/                     # 运维与接入配置指南
│   ├── DEPLOYMENT_GUIDE.md   # Cloudflare Worker 部署手册
│   └── GITHUB_SETUP_GUIDE.md # GitHub Fine-grained PAT 最小权限与跨仓库看板配置
├── src/
│   └── index.js              # Cloudflare Worker 核心代码 (包含 H5 渲染、Gemini 与 GitHub API)
├── test/
│   └── mock_test.js          # 本地全自动化集成与单元模拟测试套件
├── package.json              # 项目脚本与依赖
├── wrangler.toml             # Cloudflare Worker 部署配置文件
└── TEAM_BOARD.md             # 项目协作与任务看板
```

---

## ⚡ 快速上手

### 1. 克隆与安装依赖
```bash
git clone <your-repo> feedback-hub
cd feedback-hub
npm install
```

### 2. 配置密钥与环境变量
在终端中执行以下命令写入 Cloudflare Worker 密钥：
```bash
# 配置 Google Gemini API Key
npx wrangler secret put GEMINI_API_KEY

# 配置 GitHub Fine-grained Token (详见 docs/GITHUB_SETUP_GUIDE.md)
npx wrangler secret put GITHUB_TOKEN
```

在 `wrangler.toml` 中配置默认仓库与跨仓库映射：
```toml
[vars]
GITHUB_DEFAULT_REPO = "your-github-username/feedback-inbox"
REPO_MAP_JSON = '{"com.turboLink.fast": "your-github-username/nnlink-repo", "ext.lockbox": "your-github-username/lockbox-repo"}'
```

### 3. 本地测试与调试
```bash
# 运行单元与集成模拟测试 (8/8 全部通过)
npm run test

# 启动本地开发预览
npm run dev
```

在浏览器访问：
`http://localhost:8787/?pkg=com.turboLink.fast&ver=1.2.0&os=Android%2014&lang=zh`

### 4. 一键部署至 Cloudflare
```bash
npm run deploy
```

---

## 📱 客户端纯接口 SDK 接入示例

所有客户端 SDK 均采用**纯接口、无内置 UI、零第三方依赖、不限输入长度**设计：
- 不内置 Dialog / ViewController / Scaffold / WebView 页面，由接入方自由定制符合自身产品风格的原生 UI 与交互；
- 仅校验分类与内容非空，**不限制输入长度**；
- 默认自动采集设备系统语言（`zh`, `zh-tw`, `en`, `ja`, `ko`, `es`, `de`, `fr`）与软硬件环境参数，并提供 30 秒超时保护。

各端都支持传 `screenshots`（最多 3 张 JPEG）。选图、压缩和提示文案由 App 自己做，字段、限制与错误代码见 [docs/API.md](docs/API.md)。

### 1. Android (Kotlin)
复制 [clients/FeedbackHub.kt](clients/FeedbackHub.kt) 至工程中（零第三方依赖，仅需声明 `INTERNET` 权限）：
```kotlin
// 1. 采集设备信息 & 校验输入（仅校验非空，不限长度）
val info = FeedbackHub.collectDeviceInfo(context)
val validation = FeedbackHub.validate(category, content)
if (!validation.valid) return

// 2. 异步提交（后台线程请求，主线程回调）
FeedbackHub.submit(
    context = this,
    category = "数据同步失败",
    content = userContent,
    email = userEmail,
    extraData = mapOf("plan" to "pro", "userId" to "usr_1002")
) { result ->
    if (result.ok) {
        // result.ticketId / result.issueNumber / result.issueUrl
    }
}

// 或在协程 / 后台线程使用同步阻塞版本：
// val result = FeedbackHub.submitSync(context = this, category = "Bug", content = userContent)
```

### 2. iOS / macOS (Swift)
复制 [clients/FeedbackHub.swift](clients/FeedbackHub.swift) 至工程中（零第三方依赖，基于 `URLSession`）：
```swift
// 1. 校验输入（仅校验非空，不限长度）
let check = FeedbackHub.validate(category: category, content: content)
guard check.valid else { return }

// 2. async/await 提交（iOS 13+ / macOS 10.15+）
let result = await FeedbackHub.submit(
    category: "视频黑屏",
    content: userContent,
    email: userEmail,
    extraData: ["plan": "pro", "userId": "usr_998"]
)
if result.ok {
    print("Ticket: \(result.ticketId ?? "")")
}

// 也支持回调版本：FeedbackHub.submit(category: ..., content: ...) { result in ... }
```

### 3. Flutter / Dart
复制 [clients/feedback_hub.dart](clients/feedback_hub.dart) 至工程中（纯 Dart 标准库实现，零第三方依赖，无需额外 `pubspec.yaml` 配置）：
```dart
// 1. 校验输入（仅校验非空，不限长度）
final check = FeedbackHub.validate(category: category, content: content);
if (!check.valid) return;

// 2. 提交工单到 /api/submit
final result = await FeedbackHub.submit(
  packageName: 'com.yourcompany.app',
  appVersion: '1.2.0',
  category: '导出黑屏',
  content: userContent,
  email: userEmail,
  extraData: {'plan': 'premium'},
);
if (result.ok) {
  // result.ticketId / result.issueNumber / result.issueUrl
}
```

### 4. Web / Chrome Extension (JavaScript)
复制 [clients/feedback-hub.js](clients/feedback-hub.js) 至工程中：
```javascript
// 纯接口校验与提交（不限长度，30s 超时保护）
const check = FeedbackHub.validate({ category: "功能建议", content: userContent });
if (check.valid) {
  const result = await FeedbackHub.submit({
    pkg: "ext.lockbox",
    category: "功能建议",
    content: userContent,
    extra: { autoFillSuccess: false, targetDomain: "example.com" }
  });
}

```

### 5. React Native & Web (TypeScript)
复制 [clients/feedback-hub-rn.ts](clients/feedback-hub-rn.ts) 至工程中（纯 TypeScript 接口，零第三方依赖）：
```typescript
import { validateFeedbackPayload, submitFeedbackTicket } from './feedback-hub-rn';

const check = validateFeedbackPayload({ category, content });
if (check.valid) {
  const result = await submitFeedbackTicket({
    pkg: 'com.yourcompany.app',
    ver: '1.0.0',
    os: 'iOS 18',
    category,
    content,
  });
}
```

---

## 🛡️ 安全与防护设计

1. **Honeypot 蜜罐防爬虫**：
   表单内置不可见的 `website_url` 字段，爬虫自动填充后触发静默拦截，直接返回 200 假成功，不耗费 Gemini API 与 GitHub 配额；
2. **客户端 60 秒限流**：
   通过 `localStorage` 记录时间戳，提交后 60 秒内禁用提交按钮并呈现倒计时提示，防止重复点击与刷单；
3. **Gemini 垃圾内容拦截**：
   AI 判定 `is_spam === true`（无意义字符、纯骂人宣泄、商业广告）时，Worker 直接伪成功响应，不在 GitHub 产生 Issue；
4. **全链路容错降级**：
   Gemini API 设有 5 秒超时保护，发生超时或网络异常时自动使用用户原话截断兜底，**确保任何网络波动下用户反馈零丢失**；
5. **最小权限 Token**：
   GitHub Fine-grained PAT 仅授予所选仓库的 Issues 读写权限，无权读取或篡改源码，无信息外泄风险。

---

## 📄 开源许可
MIT License.
