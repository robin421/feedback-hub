# 接口说明

`POST https://feedback-hub.robin421.workers.dev/api/submit`，`Content-Type: application/json`，整个请求不超过 3 MB。

| 字段 | 必填 | 说明 |
|---|---|---|
| `pkg` | 是 | App 标识，决定工单进哪个仓库 |
| `category` | 是 | 问题分类 |
| `content` | 是 | 正文，不能为空 |
| `email` | 否 | 联系邮箱 |
| `ver` / `os` / `lang` | 否 | 版本、系统、语言 |
| `extra` | 否 | 附加信息，对象或字符串 |
| `screenshots` | 否 | base64 字符串数组，见下 |

## 截图

- 最多 3 张；每张必须是 JPEG，解码后不超过 512 KB；base64 不带 `data:` 前缀、不换行。
- App 必须先把图片重新编码成 JPEG（建议长边 1600 px 以内）。这一步同时去掉照片里的定位等信息，**服务端不会代劳，不要直接上传原图文件**。
- 界面上请提醒用户先遮挡隐私信息。图片只有开发者能看，30 天后删除。
- 同一网络每天 6 张，所有 App 合计每天 100 张，UTC 0 点重置。

## 返回

成功 `200`：`{"success":true,"data":{"ticket_id":"T-…","attachment_count":2,"screenshot_remaining":4}}`

失败：`{"success":false,"error":"英文说明","code":"…","remaining":0}`。界面文案请按 `code` 自己写：

| `code` | HTTP | App 该怎么做 |
|---|---|---|
| `SCREENSHOT_INVALID` | 400 | 图片格式、大小或数量不对，让用户换图 |
| `PAYLOAD_TOO_LARGE` | 413 | 请求太大，压缩后重试 |
| `SCREENSHOT_DAILY_LIMIT` | 429 | 今天额度用完；`remaining` 是还能传几张 |
| `SCREENSHOT_RATE_LIMIT` | 429 | 传得太快，稍后再试 |
| `SCREENSHOT_UNAVAILABLE` | 503 | 图片功能未开启或暂时故障 |

遇到以上任何一种，工单都**没有**提交成功。请保留用户写的文字，并提供「去掉图片，只发文字」。
`TICKET_NOT_DELIVERED`（503）与图片无关：工单没能存进 GitHub，请保留用户写的内容并让用户稍后重试。
没有 `code` 的错误（如分类或正文为空）也与图片无关。
