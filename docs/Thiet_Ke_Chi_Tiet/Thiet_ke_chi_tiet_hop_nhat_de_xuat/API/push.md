# Thông báo đẩy (PWA Web Push)

[Hồ sơ thiết kế](../README.md) · [Tài liệu hệ thống §9](../../../Tai_Lieu_He_Thong.md#9-pwa-và-thông-báo-đẩy) · **Quy tắc bản thử `[BT-R04]`** (bổ sung 3 operation P01–P03 vào 92 operation gốc của TKCT-BT-1.0 thành 95 route).

Cả ba operation yêu cầu đăng nhập (cookie `dctl_sid`). P02, P03 là POST nên cần thêm `Origin` hợp lệ và `X-CSRF-Token` như mọi thao tác ghi (H5). Lớp nhận: `PushController` → `PushSubscriptionService` → `PostgresPushSubscriptionRepository` (bảng thứ 50 `PUSH_SUBSCRIPTION`); gửi push qua `WebPushGateway` implement `PushNotifier`. Giới hạn tối đa **10 đăng ký/tài khoản** (`MAX_SUBSCRIPTIONS_PER_ACCOUNT = 10`): khi vượt ngưỡng, hệ thống tự xóa các bản ghi cũ nhất theo `created_at`.

Push là **bản sao** của nhắc hạn: thông báo trong hộp thư (N01) vẫn là nguồn chính, push lỗi hay bị tắt không làm mất nhắc hạn.

<a id="p01"></a>

## P01 · `getPushPublicKey`

**`GET /api/v1/push/public-key`** · UI-10

Trả khóa VAPID công khai để trình duyệt tạo đăng ký. `null` nghĩa là máy chủ chưa cấu hình `VAPID_*`: giao diện ẩn nút bật.

**Thành công · 200**

```json
{ "publicKey": "BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeAtA3LFgDzkrxZJjSgSnfckjBJuBkr3qBUYIHBQFLXYp5Nksh8U" }
```

**Lỗi · 401** khi chưa đăng nhập (`UNAUTHENTICATED`).

<a id="p02"></a>

## P02 · `subscribePush`

**`POST /api/v1/push/subscriptions`** · UI-10 (nút "Bật thông báo trên thiết bị này")

Body là đúng kết quả `PushSubscription.toJSON()` của trình duyệt. Gọi lại với cùng `endpoint` là idempotent; nếu endpoint đang gắn với tài khoản khác (cùng trình duyệt, người khác đăng nhập) thì được **gắn lại** cho người gọi.

```json
{
  "endpoint": "https://fcm.googleapis.com/fcm/send/dQw4w9WgXcQ:APA91bH",
  "expirationTime": null,
  "keys": {
    "p256dh": "BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM",
    "auth": "tBHItJI5svbpez7KI4CCXg"
  }
}
```

| Trường | Ràng buộc |
|---|---|
| `endpoint` | URL `https`, ≤ 2048 ký tự, host thuộc dịch vụ đẩy của trình duyệt: `fcm.googleapis.com`, `android.googleapis.com`, `*.push.apple.com`, `*.push.services.mozilla.com`, `*.notify.windows.com`; không port riêng, không user/password |
| `keys.p256dh` | base64url, ≤ 200 ký tự |
| `keys.auth` | base64url, ≤ 100 ký tự |
| `expirationTime` | được phép gửi kèm, máy chủ bỏ qua |

**Thành công · 204** (không body).

**Lỗi đáng chú ý**

| Mã | Khi nào |
|---|---|
| 400 `MALFORMED_REQUEST` | Thiếu `Content-Type: application/json`, body không phải object, có trường lạ |
| 422 `VALIDATION_FAILED` (`fieldErrors[].code = INVALID_PUSH_SUBSCRIPTION`) | Endpoint ngoài danh sách host (chống SSRF), khóa sai định dạng |
| 503 `PUSH_NOT_CONFIGURED` | Máy chủ chưa có khóa VAPID |

```json
{
  "code": "VALIDATION_FAILED",
  "message": "Đăng ký nhận thông báo không hợp lệ.",
  "fieldErrors": [
    { "field": "endpoint", "code": "INVALID_PUSH_SUBSCRIPTION", "message": "Địa chỉ nhận thông báo không thuộc dịch vụ đẩy của trình duyệt." }
  ],
  "correlationId": "demo-p02"
}
```

<a id="p03"></a>

## P03 · `unsubscribePush`

**`POST /api/v1/push/subscriptions/remove`** · UI-10 (nút "Tắt trên thiết bị này") và tự gọi khi đăng xuất

```json
{ "endpoint": "https://fcm.googleapis.com/fcm/send/dQw4w9WgXcQ:APA91bH" }
```

Chỉ xóa đăng ký **của chính người gọi**; endpoint của tài khoản khác hoặc không tồn tại vẫn trả 204 (không lộ thông tin). Dùng POST vì H5 cấm body trên DELETE và endpoint không nên nằm trên URL (bị ghi vào log).

**Thành công · 204**.

## Luồng gửi (không có HTTP trigger)

1. INT-01 tạo `NOTIFICATION` + `EXPIRY_REMINDER` + `NOTIFICATION_RECIPIENT` cho từng lô trong TX-04 và **commit** (lô rollback không bao giờ được đưa vào hàng chờ push).
2. Sau khi xử lý xong toàn bộ lô của lượt chạy, `ExpiryReminderService.run()` gọi `reminderRepo.finishRun()` **trước** khi gửi push để trạng thái `REMINDER_RUN` và `finished_at` không bị giữ ở `RUNNING` vì độ trễ mạng.
3. Nếu thời điểm chạy thuộc **giờ yên lặng (`22:00–06:00` giờ `Asia/Ho_Chi_Minh`)**, hệ thống bỏ qua bước push (hộp thư N01 vẫn giữ đầy đủ thông báo cho từng lô).
4. Ngoài giờ yên lặng, `ExpiryReminderService` gom các lô vừa commit theo từng người nhận (mỗi người nhận **1 push tóm tắt/lượt chạy** qua `buildExpiryDigestCopy`) và gọi `PushNotifier.notifyAccounts([accountId], {title, body, url: "#/notifications", tag})` với `tag` tách theo loại kích hoạt:
   - `SCHEDULED`: `expiry-digest-<businessDate>`
   - `RETRY`: `expiry-retry-<runId>` (không ghi đè tin tổng hợp `SCHEDULED` trong ngày)
   - `LOT_CHANGED`: `<lotId>`
5. `WebPushGateway` đọc đăng ký qua `PostgresPushSubscriptionRepository`, mã hóa (RFC 8291, `aes128gcm`), ký VAPID (RFC 8292), gửi với giới hạn tối đa **10 kết nối đồng thời**, `TTL = 24h`, `Topic` dẫn xuất từ `tag`.
6. Dịch vụ đẩy trả `404`/`410` thì xóa đăng ký; lỗi khác (`500`/timeout/mạng) chỉ ghi log đã làm sạch (`name`, `statusCode`, `message` che URL — không ghi `endpoint`/`headers`/`body`), không retry và không ảnh hưởng `REMINDER_RUN`.
7. Service worker (`/sw.js`, trả `Cache-Control: no-cache`) hiện thông báo; bấm vào thì mở/chuyển tới `event.notification.data?.url ?? '#/notifications'`.
