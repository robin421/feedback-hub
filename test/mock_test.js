/**
 * Feedback Hub - 自动化集成与单元模拟测试套件
 * 运行方式: node test/mock_test.js
 */

import assert from "node:assert";
import "../clients/feedback-hub.js";
import worker, {
  resolveTargetRepo,
  analyzeWithGemini,
  determineFallbackSeverity,
  mapFallbackCategory,
  renderHTML
} from "../src/index.js";

const FeedbackHubWeb = globalThis.FeedbackHub;

let passedCount = 0;
let totalCount = 0;

function runTest(testName, fn) {
  totalCount++;
  try {
    fn();
    console.log(`  ✓ [PASS] ${testName}`);
    passedCount++;
  } catch (err) {
    console.error(`  ✗ [FAIL] ${testName}`);
    console.error(err);
    process.exitCode = 1;
  }
}

async function runAsyncTest(testName, fn) {
  totalCount++;
  try {
    await fn();
    console.log(`  ✓ [PASS] ${testName}`);
    passedCount++;
  } catch (err) {
    console.error(`  ✗ [FAIL] ${testName}`);
    console.error(err);
    process.exitCode = 1;
  }
}

console.log("\n================ 开始执行 Feedback Hub 测试用例 ================\n");

// 1. 测试静态 H5 渲染与动态参数解析
runTest("GET / 页面渲染包含必要的安全字段、预期管理文案与 Tailwind 资源", () => {
  const html = renderHTML({
    pkg: "com.turboLink.fast",
    ver: "2.1.0",
    os: "Android 14",
    lang: "zh",
    extra: '{"node":"hk-01"}',
    tencentViewUrl: "https://docs.qq.com/sheet/example"
  });

  assert(html.includes("<!DOCTYPE html>"), "应该输出合法的 HTML5 骨架");
  assert(html.includes("data-feedback-styles") && !html.includes("cdn.tailwindcss.com"), "应使用自托管静态样式");
  assert(html.includes('name="website_url"'), "应该包含 Honeypot 蜜罐防刷字段");
  assert(html.includes("APP_CONFIG"), "应该包含客户端动态配置字典");
  assert(html.includes("不会进行人工一对一回复"), "应该在界面上包含去客服化预期管理文案");
  assert(html.includes("/sheet"), "应该包含在线工单表格导航直达链接");
});

// 2. 测试仓库路由映射解析
runTest("resolveTargetRepo 正确路由已知包名与默认兜底仓库", () => {
  const env = {
    GITHUB_DEFAULT_REPO: "my-org/custom-inbox",
    REPO_MAP_JSON: JSON.stringify({
      "com.custom.app": "my-org/custom-repo"
    })
  };

  // 已知内置映射
  assert.strictEqual(
    resolveTargetRepo("com.turboLink.fast", env),
    "your-org/nnlink-repo",
    "com.turboLink.fast 应该匹配到对应仓库"
  );

  // 环境变量动态追加的映射
  assert.strictEqual(
    resolveTargetRepo("com.custom.app", env),
    "my-org/custom-repo",
    "环境变量定义的自定义包名应该被正确解析"
  );

  // 未配置的新包名，落入 GITHUB_DEFAULT_REPO 兜底仓库
  assert.strictEqual(
    resolveTargetRepo("unknown.new.app", env),
    "my-org/custom-inbox",
    "未知包名应该自动落入兜底仓库"
  );
});

// 3. 测试降级推断算法
runTest("determineFallbackSeverity 与 mapFallbackCategory 降级推断符合预期", () => {
  assert.strictEqual(determineFallbackSeverity("程序报错/闪退", "每次启动都闪退"), "high");
  assert.strictEqual(determineFallbackSeverity("连接失败", "无法连接香港服务器"), "high");
  assert.strictEqual(determineFallbackSeverity("新功能建议", "希望能加一个深色模式开关"), "low");
  assert.strictEqual(determineFallbackSeverity("其他问题", "这里有个小文案不对"), "medium");

  assert.strictEqual(mapFallbackCategory("程序报错/闪退"), "bug");
  assert.strictEqual(mapFallbackCategory("会员与订阅"), "billing");
  assert.strictEqual(mapFallbackCategory("新功能建议"), "enhancement");
  assert.strictEqual(mapFallbackCategory("其他问题"), "question");
});

// 4. 测试 Gemini 降级保障机制 (当无 API Key 或网络失败时绝不丢单)
await runAsyncTest("analyzeWithGemini 无 API Key 时应平滑降级并保证摘要不超过15字", async () => {
  const content = "这是一个超过十五个字符的很长很长的用户详细反馈内容用来测试降级截断";
  const result = await analyzeWithGemini(content, "功能异常", "test.pkg", {});

  assert.strictEqual(result.is_spam, false);
  assert(result.summary_zh.length <= 15, "降级摘要长度不能超过 15 个字");
  assert.strictEqual(result.translation_zh, content);
  assert(["high", "medium", "low"].includes(result.severity));
  assert(["bug", "enhancement", "billing", "question"].includes(result.category_label));
});

// 5. 测试 Worker POST /api/submit 校验拦截与无长度限制
await runAsyncTest("POST /api/submit 拒绝空内容/纯空白，且不限制输入长度（1字符与>2000字符均返回200）", async () => {
  // 5.1 空内容 / 纯空白应返回 400
  for (const emptyContent of ["", "   \n\t  "]) {
    const emptyReq = new Request("https://example.com/api/submit", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        category: "Bug",
        content: emptyContent
      })
    });
    const emptyRes = await worker.fetch(emptyReq, {});
    assert.strictEqual(emptyRes.status, 400);
    const emptyData = await emptyRes.json();
    assert.strictEqual(emptyData.success, false);
    assert.strictEqual(emptyData.error, "Feedback content cannot be empty.");
  }

  // 5.2 1 个字符短内容与 >2000 字符超长内容均应返回 200
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    if (String(url).includes("api.github.com/repos/")) {
      return new Response(
        JSON.stringify({ number: 200, html_url: "https://github.com/test/repo/issues/200" }),
        { status: 201, headers: { "Content-Type": "application/json" } }
      );
    }
    return originalFetch(url);
  };

  try {
    const fakeEnv = { GITHUB_TOKEN: "mock-token", GITHUB_DEFAULT_REPO: "test/repo" };

    const shortReq = new Request("https://example.com/api/submit", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ category: "Bug", content: "卡" })
    });
    const shortRes = await worker.fetch(shortReq, fakeEnv);
    assert.strictEqual(shortRes.status, 200);
    const shortData = await shortRes.json();
    assert.strictEqual(shortData.success, true);

    const longContent = "a".repeat(2500);
    const longReq = new Request("https://example.com/api/submit", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ category: "Bug", content: longContent })
    });
    const longRes = await worker.fetch(longReq, fakeEnv);
    assert.strictEqual(longRes.status, 200);
    const longData = await longRes.json();
    assert.strictEqual(longData.success, true);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

// 6. 测试 Honeypot 蜜罐防爬虫拦截（返回 200 假成功，不请求后端）
await runAsyncTest("POST /api/submit 蜜罐字段触发时应静默拦截并返回假成功", async () => {
  const req = new Request("https://example.com/api/submit", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      category: "Bug",
      content: "这是一条正常的超过十个字符的测试反馈内容",
      website_url: "http://bot-spam-url.com" // 机器人填写了隐藏字段
    })
  });

  const res = await worker.fetch(req, {});
  assert.strictEqual(res.status, 200);
  const data = await res.json();
  assert.strictEqual(data.success, true);
  assert.strictEqual(data.message, "Feedback submitted successfully.");
});

// 7. 测试全链路模拟（Mock GitHub API，验证创建 Issue 的完整交互）
await runAsyncTest("POST /api/submit 全链路模拟：成功分发到目标仓库并返回 issue", async () => {
  let createdIssuePayload = null;
  let requestedRepo = null;

  // 模拟全局 fetch 以截获 GitHub 与 Gemini 请求
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url, options) => {
    const urlStr = String(url);

    // 截获 Gemini API
    if (urlStr.includes("generativelanguage.googleapis.com")) {
      return new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: JSON.stringify({
                      is_spam: false,
                      summary_zh: "节点连接超时",
                      translation_zh: "Connection to node times out repeatedly.",
                      severity: "high",
                      category_label: "bug"
                    })
                  }
                ]
              }
            }
          ]
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }

    // 截获 GitHub API
    if (urlStr.includes("api.github.com/repos/")) {
      const match = urlStr.match(/repos\/(.+?)\/issues/);
      if (match) {
        requestedRepo = match[1];
      }
      createdIssuePayload = JSON.parse(options.body);

      return new Response(
        JSON.stringify({
          number: 108,
          html_url: `https://github.com/${requestedRepo}/issues/108`
        }),
        { status: 201, headers: { "Content-Type": "application/json" } }
      );
    }

    return originalFetch(url, options);
  };

  try {
    const fakeEnv = {
      GEMINI_API_KEY: "mock-gemini-key",
      GITHUB_TOKEN: "mock-github-token",
      GITHUB_DEFAULT_REPO: "test-org/fallback-inbox"
    };

    const req = new Request("https://example.com/api/submit", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        pkg: "com.turboLink.fast",
        ver: "3.0.1",
        os: "Android 14",
        category: "连接失败",
        content: "在开启专线加速后，频繁出现握手超时无法连接节点的问题，请核实",
        email: "user@example.com",
        extra: { server: "jp-tokyo-02" }
      })
    });

    const res = await worker.fetch(req, fakeEnv);
    assert.strictEqual(res.status, 200);
    const body = await res.json();
    assert.strictEqual(body.success, true);
    assert.strictEqual(body.data.issue_number, 108);

    // 验证目标仓库匹配
    assert.strictEqual(requestedRepo, "your-org/nnlink-repo", "应该分发到 com.turboLink.fast 映射的仓库");

    // 验证 GitHub Issue Title 与 Labels
    assert.strictEqual(createdIssuePayload.title, "[连接失败] 节点连接超时 (v3.0.1)");
    assert(createdIssuePayload.labels.includes("user-feedback"));
    assert(createdIssuePayload.labels.includes("severity:high"));
    assert(createdIssuePayload.labels.includes("bug"));
    assert(createdIssuePayload.labels.includes("pkg:com.turboLink.fast"));

    // 验证 Issue Body 中包含扩展业务参数和结构化模块
    assert(createdIssuePayload.body.includes("jp-tokyo-02"), "Issue 详情应该包含 extra 参数");
    assert(createdIssuePayload.body.includes("user@example.com"), "Issue 详情应该包含联系邮箱");
    assert(createdIssuePayload.body.includes("AI 智能分拣与中文翻译"), "Issue 详情应该包含 AI 模块");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

// 8. 测试不过滤任何用户反馈（即使 Gemini 标记 is_spam === true 也照常创建 Issue 并返回 200）
await runAsyncTest("analyzeWithGemini 即使标记 is_spam 为 true，Worker 仍保留工单并创建 Issue", async () => {
  let githubCalled = false;
  const originalFetch = globalThis.fetch;

  globalThis.fetch = async (url) => {
    const urlStr = String(url);
    if (urlStr.includes("generativelanguage.googleapis.com")) {
      return new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: JSON.stringify({
                      is_spam: true,
                      summary_zh: "疑似广告文本",
                      translation_zh: "Spam content",
                      severity: "low",
                      category_label: "question"
                    })
                  }
                ]
              }
            }
          ]
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }
    if (urlStr.includes("api.github.com")) {
      githubCalled = true;
      return new Response(
        JSON.stringify({ number: 109, html_url: "https://github.com/test/repo/issues/109" }),
        { status: 201, headers: { "Content-Type": "application/json" } }
      );
    }
    return originalFetch(url);
  };

  try {
    const fakeEnv = {
      GEMINI_API_KEY: "mock-key",
      GITHUB_TOKEN: "mock-token"
    };

    const req = new Request("https://example.com/api/submit", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        pkg: "com.turboLink.fast",
        category: "其他",
        content: "加微信号 xxxxx 领取博彩优惠券，点击链接免费注册"
      })
    });

    const res = await worker.fetch(req, fakeEnv);
    assert.strictEqual(res.status, 200);
    const data = await res.json();
    assert.strictEqual(data.success, true);
    assert.strictEqual(githubCalled, true, "不过滤任何用户反馈，应正常调用 GitHub API 创建 Issue");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

// 9. 测试 App 自定义工单内容（标题、描述、分类列表、输入框提示语）注入与解析
runTest("GET / 支持 App 动态传入自定义工单内容 (title, desc, categories, placeholder)", () => {
  const customHtml = renderHTML({
    pkg: "videocut.pro",
    ver: "3.2.0",
    os: "Android 15",
    lang: "zh",
    customTitle: "剪辑大师用户反馈专区",
    customDesc: "反馈导出黑屏、转码卡顿或滤镜失效，我们全力跟进",
    customCategories: "导出黑屏,滤镜失效,音频不同步,功能建议",
    customPlaceholder: "请详细说明视频分辨率和卡顿时间节点...",
    sheetViewUrl: "https://docs.google.com/spreadsheets/d/test"
  });

  assert(customHtml.includes("SERVER_CUSTOM_CONFIG"), "应该包含 SERVER_CUSTOM_CONFIG 配置对象");
  assert(customHtml.includes("剪辑大师用户反馈专区"), "应该注入 App 自定义的工单标题");
  assert(customHtml.includes("导出黑屏,滤镜失效,音频不同步,功能建议"), "应该注入 App 自定义的分类列表");
  assert(customHtml.includes("请详细说明视频分辨率和卡顿时间节点..."), "应该注入 App 自定义的占位提示");
  assert(customHtml.includes("videocut.pro"), "应该保留传递的包名");
});

// 10. 测试 GET / HTTP 请求端到端解析 URL Query 自定义参数
await runAsyncTest("worker.fetch(GET /?title=...&categories=...) 正确将 Query 注入 HTML", async () => {
  const req = new Request("https://feedback-hub.robin421.workers.dev/?pkg=fitflow&lang=ja&title=%E3%83%AF%E3%83%BC%E3%82%AF%E3%82%A2%E3%82%A6%E3%83%88%E6%94%B9%E5%96%84&categories=%E8%A8%98%E9%8C%B2%E3%82%A8%E3%83%A9%E3%83%BC,%E6%96%B0%E7%A8%AE%E7%9B%AE%E8%A6%81%E6%9C%9B&placeholder=%E8%A9%B3%E7%B4%B0%E3%82%92%E5%85%A5%E5%8A%9B%E3%81%97%E3%81%A6%E3%81%8F%E3%81%A0%E3%81%95%E3%81%84");
  const res = await worker.fetch(req, {});
  assert.strictEqual(res.status, 200);
  const text = await res.text();
  assert(text.includes("ワークアウト改善"), "应包含 URL 解码后的自定义标题");
  assert(text.includes("記録エラー,新種目要望"), "应包含 URL 解码后的自定义分类");
  assert(text.includes("詳細を入力してください"), "应包含 URL 解码后的自定义占位符");
});

// 11. 测试 clients/feedback-hub.js 的 validate 与 submit 纯接口
runTest("clients/feedback-hub.js validate 仅校验非空且不限制长度", () => {
  assert.deepStrictEqual(FeedbackHubWeb.validate({ category: "", content: "ok" }), {
    valid: false,
    error: "invalid_category"
  });
  assert.deepStrictEqual(FeedbackHubWeb.validate({ category: "Bug", content: "   " }), {
    valid: false,
    error: "content_empty"
  });
  assert.deepStrictEqual(FeedbackHubWeb.validate({ category: "Bug", content: "a" }), {
    valid: true
  });
  assert.deepStrictEqual(FeedbackHubWeb.validate({ category: "Bug", content: "x".repeat(3000) }), {
    valid: true
  });
});

await runAsyncTest("clients/feedback-hub.js submit 通过 Mock fetch 正确提交并返回结果", async () => {
  let capturedUrl = null;
  let capturedBody = null;

  const mockFetch = async (url, options) => {
    capturedUrl = url;
    capturedBody = JSON.parse(options.body);
    return new Response(
      JSON.stringify({
        success: true,
        data: {
          ticket_id: "FH-20261116-001",
          issue_number: 301,
          issue_url: "https://github.com/test/repo/issues/301"
        }
      }),
      { status: 200, headers: { "Content-Type": "application/json" } }
    );
  };

  const result = await FeedbackHubWeb.submit(
    {
      pkg: "ext.lockbox",
      ver: "1.2.3",
      os: "macOS",
      lang: "zh",
      category: "功能建议",
      content: "希望支持快捷键一键填充",
      email: "dev@example.com",
      extra: { vault: "default" }
    },
    {
      baseUrl: "https://feedback-hub.example.com/",
      fetchImpl: mockFetch
    }
  );

  assert.strictEqual(capturedUrl, "https://feedback-hub.example.com/api/submit");
  assert.strictEqual(capturedBody.pkg, "ext.lockbox");
  assert.strictEqual(capturedBody.category, "功能建议");
  assert.strictEqual(capturedBody.content, "希望支持快捷键一键填充");
  assert.strictEqual(result.ok, true);
  assert.strictEqual(result.ticketId, "FH-20261116-001");
  assert.strictEqual(result.issueNumber, 301);
  assert.strictEqual(result.issueUrl, "https://github.com/test/repo/issues/301");
  assert.strictEqual(result.status, 200);

  // 校验失败时不应发起请求
  let calledOnInvalid = false;
  const invalidRes = await FeedbackHubWeb.submit(
    { category: "Bug", content: "  " },
    { fetchImpl: async () => { calledOnInvalid = true; } }
  );
  assert.strictEqual(calledOnInvalid, false);
  assert.strictEqual(invalidRes.ok, false);
  assert.strictEqual(invalidRes.error, "content_empty");
});

// 13. 测试 Worker GET /api/tickets 强制鉴权拦截未授权访问
await runAsyncTest("GET /api/tickets 未携带有效 ADMIN_TOKEN 时应返回 401", async () => {
  const noAuthRes = await worker.fetch(new Request("https://example.com/api/tickets"), {
    ADMIN_TOKEN: "secret-admin-token"
  });
  assert.strictEqual(noAuthRes.status, 401);

  const okRes = await worker.fetch(
    new Request("https://example.com/api/tickets", {
      headers: { Authorization: "Bearer secret-admin-token" }
    }),
    { ADMIN_TOKEN: "secret-admin-token" }
  );
  assert.strictEqual(okRes.status, 200);
});

// 14. 即使旧的 VPS 变量还留在环境里，也不再转发
await runAsyncTest("POST /api/submit 不再转发到 VPS，直接创建 GitHub Issue", async () => {
  const originalFetch = globalThis.fetch;
  const hosts = [];
  globalThis.fetch = async (url) => {
    hosts.push(new URL(String(url)).hostname);
    return new Response(JSON.stringify({ number: 1, html_url: "https://github.com/test/repo/issues/1" }), { status: 201 });
  };
  try {
    const res = await worker.fetch(
      new Request("https://example.com/api/submit", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ pkg: "fitflow", category: "Bug", content: "直接进 GitHub" })
      }),
      { GITHUB_TOKEN: "mock-token", SYDNEY_UPSTREAM_URL: "https://vps.example.com" }
    );
    assert.strictEqual(res.status, 200);
    assert.deepStrictEqual(hosts, ["api.github.com"]);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

// 15. GitHub 是唯一的持久存储，写入失败时不能假装成功
await runAsyncTest("POST /api/submit GitHub 写入失败时返回 503 与 TICKET_NOT_DELIVERED", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response("{}", { status: 500 });
  try {
    const res = await worker.fetch(
      new Request("https://example.com/api/submit", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ pkg: "fitflow", category: "Bug", content: "没存进去" })
      }),
      { GITHUB_TOKEN: "mock-token" }
    );
    assert.strictEqual(res.status, 503);
    assert.strictEqual((await res.json()).code, "TICKET_NOT_DELIVERED");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

console.log(`\n================ 测试完成: ${passedCount}/${totalCount} 用例全部通过 ================\n`);
