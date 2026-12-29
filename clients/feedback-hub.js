/**
 * FeedbackHub - Web & Chrome Extension 极简接入客户端
 * 
 * 适用于：
 * 1. 浏览器插件 (Chrome / Edge / Firefox Extension)
 * 2. 独立 Web 工具 / SaaS 网站 / 静态站点
 */
(function (root, factory) {
  if (typeof define === 'function' && define.amd) {
    define([], factory);
  } else if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.FeedbackHub = factory();
  }
}(typeof self !== 'undefined' ? self : (typeof globalThis !== 'undefined' ? globalThis : this), function () {

  const DEFAULT_BASE_URL = 'https://feedback-hub.robin421.workers.dev';
  const DEFAULT_TIMEOUT_MS = 30000;

  /**
   * 判断当前是否处于 WebExtension (Chrome/Edge Extension) 上下文
   */
  function isExtensionEnvironment() {
    return typeof chrome !== 'undefined' && chrome.runtime && typeof chrome.runtime.getManifest === 'function';
  }

  /**
   * 获取运行环境信息
   */
  async function detectEnvironment(defaultPkg = 'web.app') {
    let pkg = defaultPkg;
    let ver = '1.0.0';
    let os = 'Web Browser';

    if (isExtensionEnvironment()) {
      try {
        const manifest = chrome.runtime.getManifest();
        pkg = manifest.name ? manifest.name.toLowerCase().replace(/[^a-z0-9.]/g, '-') : defaultPkg;
        ver = manifest.version || '1.0.0';
        
        if (chrome.runtime.getPlatformInfo) {
          const platformInfo = await new Promise(resolve => chrome.runtime.getPlatformInfo(resolve));
          os = `Chrome Extension (${platformInfo.os} - ${platformInfo.arch})`;
        } else {
          os = 'Chrome Extension';
        }
      } catch (e) {
        console.warn('[FeedbackHub] Error reading extension metadata:', e);
      }
    } else if (typeof window !== 'undefined') {
      pkg = window.location.hostname || defaultPkg;
      os = navigator.userAgent.includes('Mac') ? 'macOS' :
           navigator.userAgent.includes('Win') ? 'Windows' :
           navigator.userAgent.includes('Linux') ? 'Linux' :
           navigator.userAgent.includes('Android') ? 'Android Web' :
           navigator.userAgent.includes('iPhone') ? 'iOS Web' : 'Web';
    }

    const navLang = (typeof navigator !== 'undefined' ? (navigator.languages?.[0] || navigator.language || 'en') : 'en').toLowerCase();
    let lang = 'en';
    if (navLang.startsWith('zh-tw') || navLang.startsWith('zh-hk') || navLang.startsWith('zh-mo') || navLang.startsWith('zh-hant')) {
      lang = 'zh-tw';
    } else if (navLang.startsWith('zh')) {
      lang = 'zh';
    } else if (navLang.startsWith('ja')) {
      lang = 'ja';
    } else if (navLang.startsWith('ko')) {
      lang = 'ko';
    } else if (navLang.startsWith('es')) {
      lang = 'es';
    } else if (navLang.startsWith('de')) {
      lang = 'de';
    } else if (navLang.startsWith('fr')) {
      lang = 'fr';
    }

    return { pkg, ver, os, lang };
  }

  /**
   * 校验工单分类与正文非空（不限制输入长度）
   *
   * @param {Object} input
   * @param {string} [input.category]
   * @param {string} [input.content]
   * @returns {{ valid: boolean, error?: string }}
   */
  function validate(input) {
    if (!input || typeof input.category !== 'string' || input.category.trim().length === 0) {
      return { valid: false, error: 'invalid_category' };
    }
    const trimmedContent = typeof input.content === 'string' ? input.content.trim() : '';
    if (trimmedContent.length === 0) {
      return { valid: false, error: 'content_empty' };
    }
    return { valid: true };
  }

  /**
   * 纯接口提交工单到 `/api/submit`（使用 fetch + AbortController，30 秒超时保护）
   *
   * @param {Object} input
   * @param {string} input.category - 问题分类
   * @param {string} input.content - 反馈正文（不限长度）
   * @param {string} [input.pkg] - 应用包名/标识
   * @param {string} [input.ver] - 应用版本
   * @param {string} [input.os] - 操作系统信息
   * @param {string} [input.lang] - 语言代码
   * @param {string} [input.email] - 联系邮箱
   * @param {Object|string|null} [input.extra] - 附加业务参数
   * @param {string[]} [input.screenshots] - 最多 3 张，每张为不超过 512 KB 的 JPEG 的 base64，不带 data: 前缀（见 docs/API.md）
   * @param {Object} [options={}]
   * @param {string} [options.baseUrl] - 自定义 Worker 基础 URL
   * @param {number} [options.timeoutMs] - 超时毫秒数（默认 30000）
   * @param {Function} [options.fetchImpl] - 自定义 fetch 实现（便于测试注入）
   * @returns {Promise<{ ok: boolean, ticketId?: string, issueNumber?: number|null, issueUrl?: string|null, error?: string, code?: string, screenshotRemaining?: number|null, status?: number }>}
   */
  async function submit(input, options = {}) {
    const validation = validate(input);
    if (!validation.valid) {
      return { ok: false, error: validation.error };
    }

    const fetchFn = options.fetchImpl || (typeof fetch === 'function' ? fetch : null);
    if (typeof fetchFn !== 'function') {
      return { ok: false, error: 'fetch_unavailable' };
    }

    const env = await detectEnvironment(input.pkg);
    const rawBaseUrl = (options.baseUrl && typeof options.baseUrl === 'string' && options.baseUrl.trim())
      ? options.baseUrl.trim()
      : DEFAULT_BASE_URL;
    const endpoint = `${rawBaseUrl.replace(/\/+$/, '')}/api/submit`;
    const timeoutMs = (typeof options.timeoutMs === 'number' && options.timeoutMs > 0)
      ? options.timeoutMs
      : DEFAULT_TIMEOUT_MS;

    const controller = typeof AbortController !== 'undefined' ? new AbortController() : undefined;
    const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : undefined;

    const body = {
      pkg: (typeof input.pkg === 'string' && input.pkg.trim()) ? input.pkg.trim() : env.pkg,
      ver: (typeof input.ver === 'string' && input.ver.trim()) ? input.ver.trim() : env.ver,
      os: (typeof input.os === 'string' && input.os.trim()) ? input.os.trim() : env.os,
      lang: (typeof input.lang === 'string' && input.lang.trim()) ? input.lang.trim().toLowerCase() : env.lang,
      category: input.category.trim(),
      content: input.content.trim(),
      email: typeof input.email === 'string' ? input.email.trim() : '',
      extra: input.extra !== undefined ? input.extra : null,
      website_url: ''
    };
    if (Array.isArray(input.screenshots) && input.screenshots.length > 0) {
      body.screenshots = input.screenshots;
    }

    try {
      const response = await fetchFn(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json'
        },
        body: JSON.stringify(body),
        signal: controller ? controller.signal : undefined
      });

      let parsed = null;
      try {
        parsed = await response.json();
      } catch (_) {
        parsed = null;
      }

      if (response.ok && (!parsed || parsed.success !== false)) {
        return {
          ok: true,
          ticketId: parsed && parsed.data ? parsed.data.ticket_id : undefined,
          issueNumber: parsed && parsed.data && parsed.data.issue_number !== undefined ? parsed.data.issue_number : null,
          issueUrl: parsed && parsed.data && parsed.data.issue_url !== undefined ? parsed.data.issue_url : null,
          screenshotRemaining: parsed?.data?.screenshot_remaining ?? null,
          status: response.status
        };
      }

      return {
        ok: false,
        error: (parsed && (parsed.error || parsed.message)) || `HTTP ${response.status}`,
        code: parsed?.code,
        screenshotRemaining: parsed?.remaining ?? null,
        status: response.status
      };
    } catch (err) {
      if (err && err.name === 'AbortError') {
        return { ok: false, error: 'timeout' };
      }
      if (err && err.message) {
        return { ok: false, error: err.message };
      }
      return { ok: false, error: 'network_error' };
    } finally {
      if (timer !== undefined) {
        clearTimeout(timer);
      }
    }
  }

  return {
    detectEnvironment,
    validate,
    submit
  };
}));
