import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';

/// 自动采集的设备与环境信息
class FeedbackDeviceInfo {
  const FeedbackDeviceInfo({
    required this.pkg,
    required this.ver,
    required this.os,
    required this.lang,
  });

  final String pkg;
  final String ver;
  final String os;
  final String lang;
}

/// 表单字段校验结果
class FeedbackValidationResult {
  const FeedbackValidationResult({
    required this.valid,
    this.error,
  });

  final bool valid;
  final String? error;
}

/// 工单提交结果
class FeedbackSubmitResult {
  const FeedbackSubmitResult({
    required this.ok,
    this.ticketId,
    this.issueNumber,
    this.issueUrl,
    this.error,
    this.status,
    this.code,
    this.screenshotRemaining,
  });

  final bool ok;
  final String? ticketId;
  final int? issueNumber;
  final String? issueUrl;
  final String? error;
  final int? status;

  /// 服务端错误代码，见 docs/API.md，用于显示 App 自己的文案
  final String? code;

  /// 今天还能上传的图片数
  final int? screenshotRemaining;
}

/// FeedbackHub - Flutter / Dart 纯接口客户端（无内置 UI，零第三方依赖）
///
/// 仅依赖 Dart 标准库 (`dart:async`, `dart:convert`, `dart:io`)：
/// 1. 自动采集设备操作系统与真实系统语言（zh, zh-tw, en, ja, ko, es, de, fr 等）
/// 2. 提供纯数据校验（仅校验非空，不限制内容长度）与基于 HttpClient 的工单提交接口
/// 3. 不提供任何内置 Scaffold / WebView UI，由接入方自由定制原生界面与交互
class FeedbackHub {
  /// 默认线上地址（Cloudflare Worker）
  static const String defaultBaseUrl = 'https://feedback-hub.robin421.workers.dev';

  /// 默认网络请求超时时间
  static const Duration defaultTimeout = Duration(seconds: 30);

  /// 自动探测设备当前真实系统语言并规范化为核心 8 语种代码
  static String detectDeviceLanguage() {
    final locale = Platform.localeName.toLowerCase().replaceAll('_', '-');
    if (locale.startsWith('zh-tw') ||
        locale.startsWith('zh-hk') ||
        locale.startsWith('zh-mo') ||
        locale.startsWith('zh-hant')) {
      return 'zh-tw';
    } else if (locale.startsWith('zh')) {
      return 'zh';
    } else if (locale.startsWith('ja')) {
      return 'ja';
    } else if (locale.startsWith('ko')) {
      return 'ko';
    } else if (locale.startsWith('es')) {
      return 'es';
    } else if (locale.startsWith('de')) {
      return 'de';
    } else if (locale.startsWith('fr')) {
      return 'fr';
    } else {
      return 'en';
    }
  }

  /// 采集当前应用与设备环境信息
  static FeedbackDeviceInfo collectDeviceInfo({
    required String packageName,
    String appVersion = '1.0.0',
    String? lang,
  }) {
    final osInfo = '${Platform.operatingSystem} ${Platform.operatingSystemVersion}';
    final finalLang = (lang != null && lang.trim().isNotEmpty)
        ? lang.trim().toLowerCase()
        : detectDeviceLanguage();

    return FeedbackDeviceInfo(
      pkg: packageName.trim().isEmpty ? 'default' : packageName.trim(),
      ver: appVersion.trim().isEmpty ? '1.0.0' : appVersion.trim(),
      os: osInfo,
      lang: finalLang,
    );
  }

  /// 校验分类与反馈内容非空（不限制输入长度）
  static FeedbackValidationResult validate({
    required String? category,
    required String? content,
  }) {
    if (category == null || category.trim().isEmpty) {
      return const FeedbackValidationResult(valid: false, error: 'invalid_category');
    }
    if (content == null || content.trim().isEmpty) {
      return const FeedbackValidationResult(valid: false, error: 'content_empty');
    }
    return const FeedbackValidationResult(valid: true);
  }

  /// [screenshots] 截图：最多 3 张，每张为重新编码过的 JPEG，不超过 512 KB（见 docs/API.md）
  /// 提交工单到 `/api/submit`（基于 `dart:io` HttpClient，30 秒超时保护）
  static Future<FeedbackSubmitResult> submit({
    required String packageName,
    required String category,
    required String content,
    String appVersion = '1.0.0',
    String? email,
    Map<String, dynamic>? extraData,
    String? lang,
    String baseUrl = defaultBaseUrl,
    Duration timeout = defaultTimeout,
    List<Uint8List> screenshots = const [],
  }) async {
    final validation = validate(category: category, content: content);
    if (!validation.valid) {
      return FeedbackSubmitResult(ok: false, error: validation.error);
    }

    final deviceInfo = collectDeviceInfo(
      packageName: packageName,
      appVersion: appVersion,
      lang: lang,
    );

    final normalizedBase = baseUrl.trim().isEmpty
        ? defaultBaseUrl
        : baseUrl.trim().replaceAll(RegExp(r'/+$'), '');
    final endpoint = Uri.parse('$normalizedBase/api/submit');
    final effectiveTimeout = timeout > Duration.zero ? timeout : defaultTimeout;

    final payload = <String, dynamic>{
      'pkg': deviceInfo.pkg,
      'ver': deviceInfo.ver,
      'os': deviceInfo.os,
      'lang': deviceInfo.lang,
      'category': category.trim(),
      'content': content.trim(),
      'email': email?.trim() ?? '',
      'extra': extraData,
      'website_url': '',
      if (screenshots.isNotEmpty)
        'screenshots': screenshots.map(base64Encode).toList(),
    };

    final client = HttpClient()..connectionTimeout = effectiveTimeout;
    try {
      final request = await client.postUrl(endpoint).timeout(effectiveTimeout);
      request.headers.contentType = ContentType.json;
      request.headers.set(HttpHeaders.acceptHeader, 'application/json');
      request.add(utf8.encode(jsonEncode(payload)));

      final response = await request.close().timeout(effectiveTimeout);
      final responseBody = await response.transform(utf8.decoder).join().timeout(effectiveTimeout);

      Map<String, dynamic>? parsed;
      try {
        final decoded = jsonDecode(responseBody);
        if (decoded is Map<String, dynamic>) {
          parsed = decoded;
        }
      } catch (_) {
        parsed = null;
      }

      final isHttpOk = response.statusCode >= 200 && response.statusCode < 300;
      final isSuccess = parsed?['success'] != false;

      if (isHttpOk && isSuccess) {
        final data = parsed?['data'];
        final dataMap = data is Map<String, dynamic> ? data : null;
        return FeedbackSubmitResult(
          ok: true,
          ticketId: dataMap?['ticket_id']?.toString(),
          issueNumber: dataMap?['issue_number'] is int
              ? dataMap!['issue_number'] as int
              : int.tryParse(dataMap?['issue_number']?.toString() ?? ''),
          issueUrl: dataMap?['issue_url']?.toString(),
          status: response.statusCode,
          screenshotRemaining: dataMap?['screenshot_remaining'] as int?,
        );
      }

      final errorMsg = parsed?['error']?.toString() ??
          parsed?['message']?.toString() ??
          'HTTP ${response.statusCode}';
      return FeedbackSubmitResult(
        ok: false,
        error: errorMsg,
        status: response.statusCode,
        code: parsed?['code'] as String?,
        screenshotRemaining: parsed?['remaining'] as int?,
      );
    } on TimeoutException {
      return const FeedbackSubmitResult(ok: false, error: 'timeout');
    } on SocketException catch (e) {
      return FeedbackSubmitResult(ok: false, error: e.message.isNotEmpty ? e.message : 'network_error');
    } catch (e) {
      return FeedbackSubmitResult(ok: false, error: e.toString());
    } finally {
      client.close(force: true);
    }
  }
}
