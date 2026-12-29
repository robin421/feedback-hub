package com.example.feedbackhub

import android.content.Context
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.util.Base64
import org.json.JSONArray
import org.json.JSONObject
import java.io.BufferedReader
import java.io.InputStreamReader
import java.io.OutputStreamWriter
import java.net.HttpURLConnection
import java.net.SocketTimeoutException
import java.net.URL
import java.util.Locale

/**
 * FeedbackHub - Android 纯接口客户端（无内置 UI，零第三方依赖）
 *
 * 适用于独立开发者多产品矩阵：
 * 1. 自动采集设备包名、版本号、系统信息与真实系统语言（zh, zh-tw, en, ja, ko, es, de, fr 等）
 * 2. 提供纯数据校验（仅校验非空，不限制内容长度）与结构化 API 提交接口（基于 HttpURLConnection）
 * 3. 不提供任何内置 Dialog / WebView UI，由接入方自由定制原生界面与交互
 *
 * 只需在 AndroidManifest.xml 中声明网络权限：
 * <uses-permission android:name="android.permission.INTERNET" />
 */
object FeedbackHub {

    /**
     * 默认线上地址（Cloudflare Worker）
     */
    const val DEFAULT_BASE_URL: String = "https://feedback-hub.robin421.workers.dev"

    /**
     * 默认网络请求超时时间（毫秒）
     */
    const val DEFAULT_TIMEOUT_MS: Int = 30_000

    /**
     * 自动采集的设备与环境信息
     */
    data class DeviceInfo(
        val pkg: String,
        val ver: String,
        val os: String,
        val lang: String
    )

    /**
     * 表单字段校验结果
     */
    data class ValidationResult(
        val valid: Boolean,
        val error: String? = null
    )

    /**
     * 工单提交结果
     */
    data class SubmitResult(
        val ok: Boolean,
        val ticketId: String? = null,
        val issueNumber: Int? = null,
        val issueUrl: String? = null,
        val error: String? = null,
        val status: Int? = null,
        /** 服务端错误代码，见 docs/API.md，用于显示 App 自己的文案 */
        val code: String? = null,
        /** 今天还能上传的图片数 */
        val screenshotRemaining: Int? = null
    )

    /**
     * 自动探测客户端设备系统真实语言，规范化为支持的 8 种核心语言代码
     */
    fun detectDeviceLanguage(): String {
        val localeTag = Locale.getDefault().toLanguageTag().lowercase()
        return when {
            localeTag.startsWith("zh-tw") || localeTag.startsWith("zh-hk") || localeTag.startsWith("zh-mo") || localeTag.startsWith("zh-hant") -> "zh-tw"
            localeTag.startsWith("zh") -> "zh"
            localeTag.startsWith("ja") -> "ja"
            localeTag.startsWith("ko") -> "ko"
            localeTag.startsWith("es") -> "es"
            localeTag.startsWith("de") -> "de"
            localeTag.startsWith("fr") -> "fr"
            else -> "en"
        }
    }

    /**
     * 采集当前应用与设备信息
     */
    fun collectDeviceInfo(context: Context, lang: String? = null): DeviceInfo {
        val pm = context.packageManager
        val pkg = context.packageName
        val versionName = try {
            val pInfo = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                pm.getPackageInfo(pkg, android.content.pm.PackageManager.PackageInfoFlags.of(0))
            } else {
                @Suppress("DEPRECATION")
                pm.getPackageInfo(pkg, 0)
            }
            pInfo.versionName ?: "1.0.0"
        } catch (_: Exception) {
            "1.0.0"
        }

        val osInfo = "Android ${Build.VERSION.RELEASE} (API ${Build.VERSION.SDK_INT}) - ${Build.MANUFACTURER} ${Build.MODEL}"
        val finalLang = if (!lang.isNullOrBlank()) lang.trim().lowercase() else detectDeviceLanguage()

        return DeviceInfo(
            pkg = pkg,
            ver = versionName,
            os = osInfo,
            lang = finalLang
        )
    }

    /**
     * 校验分类与反馈内容非空（不限制输入长度）
     */
    fun validate(category: String?, content: String?): ValidationResult {
        if (category.isNullOrBlank()) {
            return ValidationResult(valid = false, error = "invalid_category")
        }
        if (content.isNullOrBlank()) {
            return ValidationResult(valid = false, error = "content_empty")
        }
        return ValidationResult(valid = true)
    }

    /**
     * 同步阻塞提交工单到 `/api/submit`（请在后台线程或协程 IO 调度器中调用）
     */
    fun submitSync(
        context: Context,
        category: String,
        content: String,
        email: String? = null,
        extraData: Map<String, Any>? = null,
        lang: String? = null,
        baseUrl: String = DEFAULT_BASE_URL,
        timeoutMs: Int = DEFAULT_TIMEOUT_MS,
        /** 截图：最多 3 张，每张为重新编码过的 JPEG，不超过 512 KB（见 docs/API.md） */
        screenshots: List<ByteArray> = emptyList()
    ): SubmitResult {
        val validation = validate(category, content)
        if (!validation.valid) {
            return SubmitResult(ok = false, error = validation.error)
        }

        val deviceInfo = collectDeviceInfo(context, lang)
        val endpoint = "${baseUrl.trimEnd('/')}/api/submit"
        val effectiveTimeout = if (timeoutMs > 0) timeoutMs else DEFAULT_TIMEOUT_MS

        val payload = JSONObject().apply {
            put("pkg", deviceInfo.pkg)
            put("ver", deviceInfo.ver)
            put("os", deviceInfo.os)
            put("lang", deviceInfo.lang)
            put("category", category.trim())
            put("content", content.trim())
            put("email", email?.trim() ?: "")
            if (extraData != null) {
                put("extra", JSONObject(extraData))
            } else {
                put("extra", JSONObject.NULL)
            }
            put("website_url", "")
            if (screenshots.isNotEmpty()) {
                put("screenshots", JSONArray(screenshots.map { Base64.encodeToString(it, Base64.NO_WRAP) }))
            }
        }

        var connection: HttpURLConnection? = null
        return try {
            connection = (URL(endpoint).openConnection() as HttpURLConnection).apply {
                requestMethod = "POST"
                connectTimeout = effectiveTimeout
                readTimeout = effectiveTimeout
                doOutput = true
                setRequestProperty("Content-Type", "application/json; charset=UTF-8")
                setRequestProperty("Accept", "application/json")
            }

            OutputStreamWriter(connection.outputStream, Charsets.UTF_8).use { writer ->
                writer.write(payload.toString())
                writer.flush()
            }

            val statusCode = connection.responseCode
            val stream = if (statusCode in 200..299) connection.inputStream else connection.errorStream
            val responseText = stream?.let {
                BufferedReader(InputStreamReader(it, Charsets.UTF_8)).use { reader -> reader.readText() }
            }.orEmpty()

            val json = try {
                if (responseText.isNotBlank()) JSONObject(responseText) else null
            } catch (_: Exception) {
                null
            }

            if (statusCode in 200..299 && (json == null || json.optBoolean("success", true))) {
                val data = json?.optJSONObject("data")
                val issueNum = if (data != null && data.has("issue_number") && !data.isNull("issue_number")) {
                    data.optInt("issue_number")
                } else {
                    null
                }
                val issueUrl = if (data != null && data.has("issue_url") && !data.isNull("issue_url")) {
                    data.optString("issue_url").takeIf { it.isNotEmpty() }
                } else {
                    null
                }
                val ticketId = data?.optString("ticket_id")?.takeIf { it.isNotEmpty() }

                SubmitResult(
                    ok = true,
                    ticketId = ticketId,
                    issueNumber = issueNum,
                    issueUrl = issueUrl,
                    status = statusCode,
                    screenshotRemaining = data?.intOrNull("screenshot_remaining")
                )
            } else {
                val errorMsg = json?.optString("error")?.takeIf { it.isNotEmpty() }
                    ?: json?.optString("message")?.takeIf { it.isNotEmpty() }
                    ?: "HTTP $statusCode"
                SubmitResult(
                    ok = false,
                    error = errorMsg,
                    status = statusCode,
                    code = json?.optString("code")?.takeIf { it.isNotEmpty() },
                    screenshotRemaining = json?.intOrNull("remaining")
                )
            }
        } catch (_: SocketTimeoutException) {
            SubmitResult(ok = false, error = "timeout")
        } catch (e: Exception) {
            SubmitResult(ok = false, error = e.message ?: "network_error")
        } finally {
            connection?.disconnect()
        }
    }

    /**
     * 异步提交工单到 `/api/submit`（后台线程执行网络请求，主线程回调结果）
     */
    fun submit(
        context: Context,
        category: String,
        content: String,
        email: String? = null,
        extraData: Map<String, Any>? = null,
        lang: String? = null,
        baseUrl: String = DEFAULT_BASE_URL,
        timeoutMs: Int = DEFAULT_TIMEOUT_MS,
        screenshots: List<ByteArray> = emptyList(),
        onResult: (SubmitResult) -> Unit
    ) {
        val appContext = context.applicationContext
        val mainHandler = Handler(Looper.getMainLooper())
        Thread {
            val result = submitSync(
                context = appContext,
                category = category,
                content = content,
                email = email,
                extraData = extraData,
                lang = lang,
                baseUrl = baseUrl,
                timeoutMs = timeoutMs,
                screenshots = screenshots
            )
            mainHandler.post { onResult(result) }
        }.start()
    }

    private fun JSONObject.intOrNull(key: String): Int? = if (isNull(key)) null else optInt(key)
}
