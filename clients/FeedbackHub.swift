import Foundation
#if canImport(UIKit)
import UIKit
#endif

/**
 * FeedbackHub - iOS / macOS 纯接口客户端（无内置 UI，零第三方依赖）
 *
 * 适用于独立开发者多产品矩阵：
 * 1. 自动采集 Bundle ID、App 版本与构建号、系统机型及真实系统语言（zh, zh-tw, en, ja, ko, es, de, fr 等）
 * 2. 提供纯数据校验（仅校验非空，不限制内容长度）与基于 URLSession 的工单提交接口
 * 3. 不提供任何内置 ViewController / WKWebView UI，由接入方自由定制原生界面与交互
 */
public struct FeedbackDeviceInfo {
    public let pkg: String
    public let ver: String
    public let os: String
    public let lang: String

    public init(pkg: String, ver: String, os: String, lang: String) {
        self.pkg = pkg
        self.ver = ver
        self.os = os
        self.lang = lang
    }
}

public struct FeedbackValidationResult {
    public let valid: Bool
    public let error: String?

    public init(valid: Bool, error: String? = nil) {
        self.valid = valid
        self.error = error
    }
}

public struct FeedbackSubmitResult {
    public let ok: Bool
    public let ticketId: String?
    public let issueNumber: Int?
    public let issueUrl: String?
    public let error: String?
    public let status: Int?
    /// 服务端错误代码，见 docs/API.md，用于显示 App 自己的文案
    public let code: String?
    /// 今天还能上传的图片数
    public let screenshotRemaining: Int?

    public init(
        ok: Bool,
        ticketId: String? = nil,
        issueNumber: Int? = nil,
        issueUrl: String? = nil,
        error: String? = nil,
        status: Int? = nil,
        code: String? = nil,
        screenshotRemaining: Int? = nil
    ) {
        self.ok = ok
        self.ticketId = ticketId
        self.issueNumber = issueNumber
        self.issueUrl = issueUrl
        self.error = error
        self.status = status
        self.code = code
        self.screenshotRemaining = screenshotRemaining
    }
}

public final class FeedbackHub {

    /// 默认线上地址（Cloudflare Worker）
    public static let defaultBaseUrl = "https://feedback-hub.robin421.workers.dev"

    /// 默认网络请求超时时间（秒）
    public static let defaultTimeoutSeconds: TimeInterval = 30.0

    /**
     * 自动探测设备当前真实系统语言并规范化为核心 8 种语言代码
     */
    public static func detectDeviceLanguage() -> String {
        let preferredLang = (Locale.preferredLanguages.first ?? "en").lowercased()
        if preferredLang.starts(with: "zh-tw") || preferredLang.starts(with: "zh-hk") || preferredLang.starts(with: "zh-mo") || preferredLang.starts(with: "zh-hant") {
            return "zh-tw"
        } else if preferredLang.starts(with: "zh") {
            return "zh"
        } else if preferredLang.starts(with: "ja") {
            return "ja"
        } else if preferredLang.starts(with: "ko") {
            return "ko"
        } else if preferredLang.starts(with: "es") {
            return "es"
        } else if preferredLang.starts(with: "de") {
            return "de"
        } else if preferredLang.starts(with: "fr") {
            return "fr"
        } else {
            return "en"
        }
    }

    /**
     * 采集当前应用与设备信息
     */
    public static func collectDeviceInfo(lang: String? = nil) -> FeedbackDeviceInfo {
        let bundleId = Bundle.main.bundleIdentifier ?? "default"
        let appVersion = Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String ?? "1.0.0"
        let buildNumber = Bundle.main.infoDictionary?["CFBundleVersion"] as? String ?? "1"
        let fullVersion = "\(appVersion)(\(buildNumber))"

        #if canImport(UIKit)
        let systemName = UIDevice.current.systemName
        let systemVersion = UIDevice.current.systemVersion
        let model = UIDevice.current.model
        let osInfo = "\(systemName) \(systemVersion) - \(model)"
        #else
        let osVersion = ProcessInfo.processInfo.operatingSystemVersionString
        let osInfo = "macOS \(osVersion)"
        #endif

        let trimmedLang = lang?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        let finalLang = trimmedLang.isEmpty ? detectDeviceLanguage() : trimmedLang.lowercased()

        return FeedbackDeviceInfo(pkg: bundleId, ver: fullVersion, os: osInfo, lang: finalLang)
    }

    /**
     * 校验分类与反馈内容非空（不限制输入长度）
     */
    public static func validate(category: String?, content: String?) -> FeedbackValidationResult {
        let trimmedCategory = category?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        if trimmedCategory.isEmpty {
            return FeedbackValidationResult(valid: false, error: "invalid_category")
        }
        let trimmedContent = content?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        if trimmedContent.isEmpty {
            return FeedbackValidationResult(valid: false, error: "content_empty")
        }
        return FeedbackValidationResult(valid: true)
    }

    /**
     * 提交工单到 `/api/submit`（回调版本，30 秒超时保护，主线程回调）
     */
    public static func submit(
        category: String,
        content: String,
        email: String? = nil,
        extraData: [String: Any]? = nil,
        lang: String? = nil,
        baseUrl: String = defaultBaseUrl,
        timeout: TimeInterval = defaultTimeoutSeconds,
        screenshots: [Data] = [], // 截图：最多 3 张，每张为重新编码过的 JPEG，不超过 512 KB（见 docs/API.md）
        completion: @escaping (FeedbackSubmitResult) -> Void
    ) {
        let validation = validate(category: category, content: content)
        if !validation.valid {
            DispatchQueue.main.async {
                completion(FeedbackSubmitResult(ok: false, error: validation.error))
            }
            return
        }

        let trimmedBase = baseUrl.trimmingCharacters(in: .whitespacesAndNewlines)
        let normalizedBase = trimmedBase.isEmpty ? defaultBaseUrl : String(trimmedBase.reversed().drop(while: { $0 == "/" }).reversed())
        guard let url = URL(string: "\(normalizedBase)/api/submit") else {
            DispatchQueue.main.async {
                completion(FeedbackSubmitResult(ok: false, error: "invalid_url"))
            }
            return
        }

        let deviceInfo = collectDeviceInfo(lang: lang)
        let effectiveTimeout = timeout > 0 ? timeout : defaultTimeoutSeconds

        var payload: [String: Any] = [
            "pkg": deviceInfo.pkg,
            "ver": deviceInfo.ver,
            "os": deviceInfo.os,
            "lang": deviceInfo.lang,
            "category": category.trimmingCharacters(in: .whitespacesAndNewlines),
            "content": content.trimmingCharacters(in: .whitespacesAndNewlines),
            "email": email?.trimmingCharacters(in: .whitespacesAndNewlines) ?? "",
            "website_url": ""
        ]
        if let extra = extraData {
            payload["extra"] = extra
        } else {
            payload["extra"] = NSNull()
        }

        if !screenshots.isEmpty {
            payload["screenshots"] = screenshots.map { $0.base64EncodedString() }
        }

        guard let bodyData = try? JSONSerialization.data(withJSONObject: payload, options: []) else {
            DispatchQueue.main.async {
                completion(FeedbackSubmitResult(ok: false, error: "serialization_error"))
            }
            return
        }

        var request = URLRequest(url: url, timeoutInterval: effectiveTimeout)
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        request.httpBody = bodyData

        let task = URLSession.shared.dataTask(with: request) { data, response, error in
            let finish: (FeedbackSubmitResult) -> Void = { result in
                DispatchQueue.main.async {
                    completion(result)
                }
            }

            if let err = error as NSError? {
                if err.code == NSURLErrorTimedOut {
                    finish(FeedbackSubmitResult(ok: false, error: "timeout"))
                } else {
                    finish(FeedbackSubmitResult(ok: false, error: err.localizedDescription))
                }
                return
            }

            let statusCode = (response as? HTTPURLResponse)?.statusCode
            var parsed: [String: Any]?
            if let data = data {
                parsed = (try? JSONSerialization.jsonObject(with: data, options: [])) as? [String: Any]
            }

            let isHttpOk = statusCode.map { (200...299).contains($0) } ?? false
            let isSuccess = (parsed?["success"] as? Bool) ?? true

            if isHttpOk && isSuccess {
                let dataDict = parsed?["data"] as? [String: Any]
                let ticketId = dataDict?["ticket_id"] as? String
                let issueNumber = dataDict?["issue_number"] as? Int
                let issueUrl = dataDict?["issue_url"] as? String
                finish(FeedbackSubmitResult(
                    ok: true,
                    ticketId: ticketId,
                    issueNumber: issueNumber,
                    issueUrl: issueUrl,
                    status: statusCode,
                    screenshotRemaining: dataDict?["screenshot_remaining"] as? Int
                ))
            } else {
                let errMsg = (parsed?["error"] as? String)
                    ?? (parsed?["message"] as? String)
                    ?? (statusCode.map { "HTTP \($0)" } ?? "network_error")
                finish(FeedbackSubmitResult(
                    ok: false,
                    error: errMsg,
                    status: statusCode,
                    code: parsed?["code"] as? String,
                    screenshotRemaining: parsed?["remaining"] as? Int
                ))
            }
        }
        task.resume()
    }

    /**
     * 提交工单到 `/api/submit`（async/await 版本，30 秒超时保护）
     */
    @available(iOS 13.0, macOS 10.15, *)
    public static func submit(
        category: String,
        content: String,
        email: String? = nil,
        extraData: [String: Any]? = nil,
        lang: String? = nil,
        baseUrl: String = defaultBaseUrl,
        timeout: TimeInterval = defaultTimeoutSeconds,
        screenshots: [Data] = []
    ) async -> FeedbackSubmitResult {
        await withCheckedContinuation { continuation in
            submit(
                category: category,
                content: content,
                email: email,
                extraData: extraData,
                lang: lang,
                baseUrl: baseUrl,
                timeout: timeout,
                screenshots: screenshots
            ) { result in
                continuation.resume(returning: result)
            }
        }
    }
}
