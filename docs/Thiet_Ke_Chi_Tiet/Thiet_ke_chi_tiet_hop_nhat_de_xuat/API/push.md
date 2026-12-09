# Thông báo đẩy (PWA Web Push)

[Hồ sơ thiết kế](../README.md) · [Tài liệu hệ thống §9](../../../Tai_Lieu_He_Thong.md#9-pwa-và-thông-báo-đẩy) · Bổ sung ngày 10/12/2026, ngoài 92 operation gốc của TKCT-BT-1.0.

Cả ba operation yêu cầu đăng nhập (cookie `dctl_sid`). P02, P03 là POST nên cần thêm `Origin` hợp lệ và `X-CSRF-Token` như mọi thao tác ghi (H5). Lớp nhận: `PushController` → `PushSubscriptionService` → `WebPushGateway` (bảng `PUSH_SUBSCRIPTION`).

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

1. INT-01 tạo `NOTIFICATION` + `EXPIRY_REMINDER` trong TX-04 và **commit**.
2. Sau commit, `ExpiryReminderService` gọi `PushNotifier.notifyAccounts(recipientIds, {title, body, url: "#/notifications", tag: lotId})`.
3. `WebPushGateway` đọc các đăng ký của người nhận, mã hóa (RFC 8291, `aes128gcm`), ký VAPID (RFC 8292), gửi song song với `TTL = 24h`, `Topic` theo lô.
4. Dịch vụ đẩy trả 404/410 thì xóa đăng ký; lỗi khác chỉ ghi log, không retry, không ảnh hưởng kết quả `NOTIFIED`.
5. Service worker (`/sw.js`) hiện thông báo; bấm vào thì mở/chuyển tới `#/notifications`.
