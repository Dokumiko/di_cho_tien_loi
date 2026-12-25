# Tài liệu hệ thống: Đi chợ tiện lợi

Phiên bản: 10/12/2026. Tài liệu này mô tả hệ thống **như đang chạy trong mã nguồn** (bản thử triển khai từ thiết kế hợp nhất **TKCT-BT-1.0**, gồm các quy tắc mở rộng bản thử `[BT-R01]`–`[BT-R04]`; mốc review chéo M3/M4 của nhóm gốc vẫn mở): thành phần, luồng chính, dữ liệu, cấu hình, cách cài đặt, triển khai, vận hành và xử lý sự cố. Phần thiết kế gốc nằm ở [SRS](%23%20BÁO%20CÁO%20MÔ%20HÌNH%20HÓA%20YÊU%20CẦU.md), [Thiết kế kiến trúc](Thiet_Ke_Kien_Truc.md), [Thiết kế CSDL](Thiet_Ke_Co_So_Du_Lieu.md) và [Thiết kế chi tiết TKCT-BT-1.0](Thiet_Ke_Chi_Tiet/Thiet_Ke_Chi_Tiet_Hop_Nhat_De_Xuat.md).

## Mục lục

1. [Tổng quan](#1-tổng-quan)
2. [Kiến trúc](#2-kiến-trúc)
3. [Các luồng nghiệp vụ chính](#3-các-luồng-nghiệp-vụ-chính)
4. [Dữ liệu](#4-dữ-liệu)
5. [API](#5-api)
6. [Tác vụ nền](#6-tác-vụ-nền)
7. [Gợi ý món bằng AI](#7-gợi-ý-món-bằng-ai)
8. [Bảo mật](#8-bảo-mật)
9. [PWA và thông báo đẩy](#9-pwa-và-thông-báo-đẩy)
10. [Cấu hình](#10-cấu-hình)
11. [Cài đặt, chạy và triển khai](#11-cài-đặt-chạy-và-triển-khai)
12. [Kiểm thử](#12-kiểm-thử)
13. [Vận hành và xử lý sự cố](#13-vận-hành-và-xử-lý-sự-cố)
14. [Giới hạn đã biết](#14-giới-hạn-đã-biết)
15. [Nhật ký cập nhật 09–10/12/2026](#15-nhật-ký-cập-nhật-0910122026)

## 1. Tổng quan

Đi chợ tiện lợi là ứng dụng web cho gia đình: lập danh sách đi chợ, chia sẻ và phân công người mua, ghi mua thành lô trong kho, dùng thực phẩm theo nguyên tắc FEFO (hết hạn trước dùng trước), nhắc hạn sử dụng, lập kế hoạch bữa ăn, tính nguyên liệu còn thiếu và gợi ý món bằng AI có hậu kiểm dị ứng/chế độ ăn.

| Hạng mục | Giá trị |
|---|---|
| Dạng sản phẩm | Web app một trang (SPA), cài được ra màn hình chính như app (PWA) |
| Người dùng | Người dùng (cá nhân hoặc thành viên nhóm gia đình) và một Quản trị viên |
| Giao diện | 20 màn hình `UI-01`–`UI-20`, responsive: dưới 600px chuyển sang thanh điều hướng dưới |
| API | 97 operation REST dưới `/api/v1` (92 theo TKCT-BT-1.0 + 3 Web Push + 2 đơn vị tự tạo) |
| CSDL | PostgreSQL ≥ 15, 50 bảng miền (47 gốc + 2 `[BT-R02]` + 1 `push_subscription` `[BT-R04]`; tổng 51 tính cả `schema_migrations`) + 2 view, 4 migration |
| Tác vụ nền | Quét nhắc hạn 17:00 giờ Việt Nam, hàng đợi nhắc theo lô, dọn dữ liệu hết hạn lưu |
| Thông báo | Hộp thư trong app (nguồn chính) và thông báo đẩy về điện thoại (tùy chọn) |

**Công nghệ:** Node.js ≥ 22, TypeScript 5 (strict), Express 4, PostgreSQL (`pg`), `decimal.js` cho mọi số lượng, `argon2` (Argon2id) cho mật khẩu, `web-push` cho thông báo đẩy, Vitest + Supertest cho kiểm thử. Giao diện viết bằng TypeScript thuần, không framework.

## 2. Kiến trúc

Kiến trúc phân lớp kết hợp ports & adapters. Mọi phụ thuộc hướng vào `contracts`; `bootstrap/container.ts` là nơi duy nhất ghép lớp cụ thể vào cổng.

```mermaid
flowchart TB
  subgraph Client["Trình duyệt / PWA"]
    SPA["SPA (src/presentation/web/client)"]
    SW["Service worker (public/sw.js)"]
  end
  subgraph Server["Node.js + Express (một tiến trình)"]
    P["presentation/web: controllers, middleware"]
    A["application: services điều phối UC, TX-01..TX-05"]
    D["domain: FEFO, quy đổi, tính thiếu, hậu kiểm AI"]
    C["contracts: cổng H1–H5, DTO"]
    AD["adapters: sql, ai, schedule, push"]
    B["bootstrap: config, container, app, server"]
  end
  DB[("PostgreSQL")]
  AI["Dịch vụ AI OpenAI-compatible (tùy chọn)"]
  PS["Dịch vụ đẩy của trình duyệt: FCM / Apple / Mozilla / WNS"]

  SPA -- "HTTPS /api/v1 (cookie + CSRF)" --> P
  P --> A --> D
  A --> C
  AD --> C
  AD --> DB
  AD --> AI
  AD -- "Web Push (VAPID)" --> PS
  PS --> SW
  B -.lắp ghép.-> P & A & AD
```

| Thư mục | Vai trò | Lớp tiêu biểu |
|---|---|---|
| `src/presentation/web/controllers` | Nhận HTTP, kiểm tra hình thức đầu vào, trả mã lỗi chuẩn | `InventoryController`, `RecipeController`, `PushController` |
| `src/presentation/web/middleware` | Phiên, CSRF/Origin, correlation id, xử lý lỗi, ghi mẫu vận hành | `createOriginAndCsrfMiddleware`, `errorHandler` |
| `src/presentation/web/client` | SPA: router theo hash, mỗi màn hình một tệp `ui-xx-*.ts` | `shell.ts`, `api-client.ts`, `push-client.ts` |
| `src/application` | Điều phối use case, mở/đóng transaction, kiểm quyền qua `IAccessGuard` | `ShoppingService`, `ExpiryReminderService`, `AIRecipeFacade` |
| `src/domain` | Quy tắc thuần, không biết HTTP hay SQL | `FefoAllocator`, `ShortageCalculator`, `RecipeValidationService` |
| `src/contracts` | Giao diện cổng và kiểu dữ liệu dùng chung | `FoodInventoryRepository`, `AIRecipeProvider`, `PushNotifier` |
| `src/adapters/sql` | Repository PostgreSQL, migration, seed | `PostgresFoodInventoryRepository`, `migrator.ts` |
| `src/adapters/ai` | Nhà cung cấp AI thật và giả lập | `HttpJsonAIProvider`, `DeterministicMockAIProvider` |
| `src/adapters/schedule` | Bộ lập lịch trong tiến trình | `ReminderScheduler`, `TtlCleanupScheduler` |
| `src/adapters/push` | Lưu đăng ký và gửi Web Push | `WebPushGateway` |
| `src/bootstrap` | Đọc cấu hình, ghép dependency, khởi động | `config.ts`, `container.ts`, `app.ts`, `server.ts` |
| `public/` | Tệp tĩnh | `index.html`, `styles.css`, `manifest.webmanifest`, `sw.js`, `icons/` |

Quy tắc phụ thuộc được kiểm tự động trong `tests/security/security-regression.test.ts`: `domain`, `application`, `contracts` không import `express`, `pg` hay `adapters`; `presentation` không import `adapters`.

### 2.1. Nguyên tắc SOLID và mẫu thiết kế

| Nguyên tắc | Áp dụng | Còn hạn chế |
|---|---|---|
| S | Quy tắc tiền, tồn kho nằm trong lớp domain nhỏ (`FefoAllocator`, `ConversionPolicy`); đơn vị tự tạo tách riêng domain, service, repository, controller | `ShoppingService` và vài màn (`ui-09`, `ui-17`) còn lớn |
| O | Thêm loại nội dung kiểm duyệt chỉ cần một `ModerationTargetHandler`; đổi AI bằng cấu hình | Danh mục quản trị (`pg-catalog-unit-repository.ts`) còn rẽ nhánh theo loại |
| L | Mọi adapter cài đủ cổng, không còn phương thức tuỳ chọn; nhà cung cấp AI thật và giả lập thay nhau được | — |
| I | Cổng nhỏ theo nhu cầu (`PurchaseReceiverPort`, `CustomUnitRepository`), service chỉ nhận phần cần dùng qua `Pick<>` | `CatalogLookup`, `IdentityRepository` còn rộng |
| D | Service phụ thuộc giao diện trong `contracts/`; adapter chỉ được ghép ở `container.ts` | — |

| Mẫu | Ở đâu | Để làm gì |
|---|---|---|
| Repository, Ports and Adapters | `contracts/*` và `adapters/sql/*` | Use case không biết SQL |
| Strategy + bảng đăng ký | `ModerationTargetHandler`, `buildModerationHandlerRegistry` | Mỗi loại nội dung tự khai cách kiểm duyệt và gợi ý |
| Strategy / Adapter | `AIRecipeProvider`: `HttpJsonAIProvider`, `DeterministicMockAIProvider` | Đổi AI thật và giả lập |
| Facade | `AIRecipeFacade` | Gộp giới hạn lượt, gọi AI, hậu kiểm và dự phòng |
| Adapter / Gateway | `WebPushGateway` | Che thư viện web-push |
| Chain of Responsibility | Middleware Express trong `app.ts` | Phiên, CSRF, đo thời gian, xử lý lỗi |
| Dependency Injection, Composition Root | `container.ts` | Một nơi lắp ghép, test thay được từng phần |

**Khởi động** (`server.ts`): đọc `.env` → kiểm tra DB dùng UTF-8 → chạy migration còn thiếu → seed tài khoản quản trị (nếu có `BOOTSTRAP_ADMIN_PASSWORD`) → mở cổng HTTP → bật bộ lập lịch nhắc hạn và dọn dữ liệu.

## 3. Các luồng nghiệp vụ chính

### 3.1. Phạm vi dữ liệu

Mỗi dữ liệu (danh sách, kho, kế hoạch) thuộc một **phạm vi**: Cá nhân hoặc một Nhóm gia đình. Người dùng chọn phạm vi đang xem ở thanh bên. Mọi yêu cầu đi qua `IAccessGuard`: không có quyền thì trả **404** giống hệt "không tồn tại" để không lộ dữ liệu của nhóm khác. Rời nhóm hoặc bị xóa khỏi nhóm thì mất quyền ngay ở yêu cầu kế tiếp (TX-05).

### 3.2. Đi chợ và nhập kho (UC-05, UC-06, TX-01)

1. Tạo danh sách, thêm mặt hàng, phân công người mua (người được phân công nhận thông báo).
2. Người mua bấm "Đã mua", nhập số lượng thực mua và hạn sử dụng.
3. Máy chủ trong **một transaction**: đánh dấu mua (đủ, thiếu thì tách phần còn lại thành dòng mới, vượt thì phải xác nhận), tạo lô kho, ghi biến động.
4. Gửi lại cùng `Idempotency-Key` (do mạng chập chờn) trả đúng kết quả cũ, không tạo lô thứ hai. Hai người cùng sửa thì người sau nhận **409** và giao diện tải lại danh sách.

**Đơn vị tự tạo:** ngoài 6 đơn vị hệ thống, người dùng tạo đơn vị của nhà mình (bó, vỉ, mớ…) ngay ở ô chọn đơn vị. Đơn vị thuộc phạm vi đang xem nên cả nhóm dùng chung, nhóm khác không thấy; quản trị viên không quản lý. Mỗi đơn vị tự tạo là một chiều đếm riêng, chỉ quy đổi về chính nó, nên tồn kho, FEFO và tính thiếu không cộng lẫn "bó" với "gam". Danh sách chia sẻ sang nhóm mang theo đơn vị của nó. Chỉ xoá được khi chưa chỗ nào dùng.

### 3.3. Kho FEFO (UC-07, TX-02)

Kho lưu theo **lô** (mỗi lần nhập là một lô có hạn riêng). Dùng hoặc bỏ thực phẩm thì `FefoAllocator` lấy từ lô hết hạn sớm nhất trước. Số lượng quy về đơn vị chuẩn của thực phẩm (g, ml, cái…) bằng `ConversionPolicy`; lấy lẻ từ lô đếm theo cái thì làm tròn **lên** ở 6 chữ số thập phân, để không báo thiếu ảo.

### 3.4. Nhắc hạn (INT-01, TX-04)

Lô còn 0–3 ngày đến hạn được nhắc **một lần cho mỗi cặp (lô, hạn)**: mọi thành viên của phạm vi nhận một thông báo trong hộp thư. Thông báo đẩy (nếu đã bật trên thiết bị) được **gom**: mỗi lượt chạy, mỗi người nhận tối đa một push tóm tắt, và không push trong giờ yên lặng 22:00–06:00 (§9.3). Chi tiết lịch chạy ở §6.

### 3.5. Kế hoạch bữa ăn và tính thiếu (UC-08, UC-09, TX-03)

1. Lập kế hoạch theo ngày hoặc tuần, mỗi bữa chọn món từ thư viện hoặc từ gợi ý AI.
2. "Tính nguyên liệu thiếu" (`ShortageCalculator`): cộng nhu cầu theo ngày, phân bổ tồn kho theo FEFO với điều kiện lô còn hạn đến ngày dùng, trừ dần qua các ngày. **Những ngày đã qua bị bỏ qua**, để bữa đã nấu không "giữ" hàng của bữa sau.
3. Xem trước rồi xác nhận sinh danh sách đi chợ (mới hoặc gộp vào danh sách có sẵn). Bản xem trước có "dấu vân tay" gồm phiên bản kho và ngày hiện tại: kho đổi hoặc qua nửa đêm thì xác nhận bị từ chối (409) và phải xem trước lại.

### 3.6. Báo cáo (UC-13)

Thống kê mua, dùng, bỏ, quá hạn theo kỳ, tách theo đơn vị đo (không cộng gam với cái). Danh sách lô quá hạn tính tại thời điểm xem.

### 3.7. Quản trị (UC-14–UC-16)

Quản lý danh mục thực phẩm, đơn vị, thư viện công thức; duyệt nội dung người dùng nhập tự do; khóa hoặc ngừng tài khoản; bảng giám sát (tỷ lệ lỗi, thời gian phản hồi, tỷ lệ AI phải dùng dự phòng, các lượt nhắc hạn, cảnh báo).

## 4. Dữ liệu

| Nhóm | Bảng chính | Migration |
|---|---|---|
| Tài khoản, phiên, nhóm, hồ sơ ràng buộc | `account`, `access_session`, `data_scope`, `family_group`, `group_member`, `group_invitation`, `user_constraint`… | 001 |
| Danh mục và quy đổi | `standard_food`, `food_category`, `measurement_unit`, `unit_conversion`, `food_rule`… | 001 |
| Danh sách, mua, kho | `shopping_list`, `shopping_item`, `purchase_line`, `inventory_lot`, `inventory_movement`, `stock_change`… | 001 |
| Công thức, kế hoạch, AI | `recipe`, `recipe_version`, `meal_plan`, `ai_request`, `ai_candidate`, `ai_request_rule`… | 002 |
| Thông báo, nhắc hạn, vận hành | `notification`, `expiry_reminder`, `reminder_task`, `reminder_run`, `operation_sample`, `system_alert`… | 002 |
| Thông báo đẩy | `push_subscription` | 003 |

- Tổng cộng 50 bảng miền (47 gốc + 2 `[BT-R02]` + 1 `push_subscription` `[BT-R04]`; tổng 51 bảng tính cả `schema_migrations`) và 2 view (`v_lot_balance`, `v_lot_state`). Từ điển dữ liệu đầy đủ ở [Thiết kế CSDL](Thiet_Ke_Co_So_Du_Lieu.md).
- Số dư lô không lưu trực tiếp mà tính từ biến động qua view, nên lịch sử kho không bị mất.
- Số lượng dùng `NUMERIC(18,6)` ở DB và `decimal.js` ở mã, không dùng số thực dấu phẩy động.
- Ngày nghiệp vụ (hạn dùng, ngày nấu) là kiểu `DATE` theo giờ Việt Nam (+07:00, không có giờ mùa hè).
- Migration chạy tự động khi khởi động, theo thứ tự tên tệp; bảng `schema_migrations` lưu checksum, tệp đã chạy mà bị sửa thì khởi động báo lỗi.

## 5. API

Chi tiết từng operation ở [thư mục API](Thiet_Ke_Chi_Tiet/Thiet_ke_chi_tiet_hop_nhat_de_xuat/API/README.md).

| Nhóm | Mã | Ví dụ |
|---|---|---|
| Tài khoản, nhóm, quyền | A01–A29, K01 | đăng ký, đăng nhập, mời thành viên |
| Danh sách, kho, hộp thư | S00–S11, I01–I11, N01–N03 | mua mặt hàng, dùng FEFO, đọc thông báo |
| Công thức, AI | R1–R7 | gợi ý món, lưu yêu thích |
| Kế hoạch, sinh danh sách, báo cáo | D1–D6, E1–E2, F1 | tính thiếu, xác nhận sinh danh sách |
| Quản trị, giám sát | C01–C14, M01–M03, O01–O03 | danh mục, kiểm duyệt, cảnh báo |
| Đơn vị tự tạo | U01–U02 | [unit.md](Thiet_Ke_Chi_Tiet/Thiet_ke_chi_tiet_hop_nhat_de_xuat/API/unit.md) |
| Thông báo đẩy | P01–P03 | [push.md](Thiet_Ke_Chi_Tiet/Thiet_ke_chi_tiet_hop_nhat_de_xuat/API/push.md) |

Quy ước chung:

- Xác thực bằng cookie phiên `dctl_sid` (`HttpOnly`, `SameSite=Lax`, `Secure` khi `COOKIE_SECURE=true`). Mọi thao tác ghi cần header `Origin` đúng `APP_BASE_URL` và `X-CSRF-Token` lấy từ phiên.
- Lỗi luôn có dạng `{ code, message, fieldErrors?, correlationId }`. Mã thường gặp: 400 sai hình thức, 401 chưa đăng nhập, 404 không có hoặc không có quyền, 409 xung đột phiên bản, 422 sai nghiệp vụ, 429 quá tần suất, 503 dịch vụ phụ không sẵn sàng.
- Thao tác dễ bị gửi lặp (mua, dùng kho, sinh danh sách) nhận `Idempotency-Key`. Thao tác sửa có `expectedVersion`.
- Giao diện cập nhật bằng polling (danh sách 2 giây, giám sát 60 giây), không dùng WebSocket.
- Không có API nào để chạy tay tác vụ nhắc hạn.

## 6. Tác vụ nền

Cả hai bộ lập lịch chạy **trong cùng tiến trình** với web server.

### 6.1. Nhắc hạn (`ReminderScheduler` + `ExpiryReminderService`)

| Kích hoạt | Khi nào | Làm gì |
|---|---|---|
| `SCHEDULED` | 17:00 giờ Việt Nam (`REMINDER_CRON`), mỗi ngày một lần — trước giờ tan làm để kịp tính bữa tối | Quét toàn bộ lô theo lô 100, nhắc lô còn 0–3 ngày chưa từng nhắc với hạn hiện tại |
| `LOT_CHANGED` | Ngay sau khi thêm/sửa hạn một lô | Hàng đợi `reminder_task` được ghi trong cùng transaction, scheduler được đánh thức để xử lý lô đó |
| `RETRY` | Mỗi `REMINDER_DRAIN_INTERVAL_MS` (10 giây) | Xử lý task đến hạn; lỗi thì thử lại sau 30 giây, 2 phút, 10 phút, 30 phút rồi phát cảnh báo |

Quy tắc khởi động lại (catch-up):

- Khởi động **sau 17:00** mà hôm nay chưa có lượt quét hoàn tất → quét ngay. Nếu lúc đó đang trong giờ yên lặng (22:00–06:00) thì chỉ ghi hộp thư, không push.
- Khởi động **trước 17:00** → không quét, chờ đúng 17:00.
- Lượt quét bị bỏ dở do tiến trình chết (dòng `reminder_run` còn `RUNNING`) **không** được tính là đã chạy.
- Không gửi trùng: ràng buộc duy nhất `(lot_id, expiry_date)` trên `expiry_reminder`.

Mỗi lượt ghi một dòng `reminder_run` (đếm số lô quét, đã nhắc, lỗi) để xem ở màn hình giám sát UI-20.

### 6.2. Dọn dữ liệu (`TtlCleanupScheduler`)

Định kỳ xóa phiên đăng nhập hết hạn quá `SESSION_RETENTION_DAYS` (7 ngày), mẫu đo vận hành cũ hơn `SAMPLE_RETENTION_DAYS` (30 ngày), yêu cầu AI không còn được tham chiếu cũ hơn `UNREFERENCED_AI_RETENTION_DAYS` (30 ngày). Không bao giờ xóa lịch sử kho, mua, kế hoạch, nhắc hạn hay audit.

## 7. Gợi ý món bằng AI

```text
UI-14 ─► AIRecipeFacade ─► AIRecipeContextService (ẩn danh hóa kho + ràng buộc)
                        ─► AIRecipeProvider (http hoặc mock, timeout 10 s)
                        ─► RecipeValidationService (hậu kiểm bắt buộc)
                        ─► dự phòng: thư viện công thức nội bộ (cùng bộ hậu kiểm)
```

**Hai chế độ:**

| Chế độ | Bật khi | Hành vi |
|---|---|---|
| Nấu với đồ có sẵn | Mặc định | AI chỉ được dùng nguyên liệu trong kho. Kho trống thì trả `EMPTY_INVENTORY`, không gọi AI |
| Lên thực đơn | Tick "Cho phép gợi ý món cần mua thêm nguyên liệu" (`allowMissingIngredients: true`) | Prompt LLM hướng dẫn mỗi món thêm tối đa 3 nguyên liệu cần mua từ danh mục chuẩn (`purchasableFoodNames`, tối đa 200 tên đã lọc sẵn đồ đang có, đồ loại trừ, tên chứa `@`/UUID và thực phẩm vi phạm/chưa có bằng chứng cho quy tắc cứng). Chạy được cả khi kho trống; server luôn hậu kiểm an toàn cứng và tính lại tồn/thiếu từ kho thật theo FEFO (không loại món chỉ vì thiếu nguyên liệu, bảo toàn `AI-T01` và `CSDL §5.5`) |

**Hậu kiểm** (luôn chạy, kể cả với dự phòng): nguyên liệu phải ánh xạ được về danh mục và đơn vị quy đổi được; mọi nguyên liệu phải **tương thích** với dị ứng/chế độ ăn bắt buộc (thiếu bằng chứng cũng bị loại); số lượng "đã có" tính lại từ kho thật theo FEFO, không tin số AI trả. Món nấu được ngay xếp trước, rồi tới món dùng nhiều đồ sắp hết hạn.

**Riêng tư:** dữ liệu gửi cho AI không chứa id, email hay tên người; bộ kiểm tra `assertAnonymizedProviderPayload` chặn mọi chuỗi dạng UUID hoặc có `@`.

**Giới hạn:** 10 yêu cầu mỗi 60 giây mỗi người (bộ đếm trong bộ nhớ, reset khi khởi động lại). Chế độ `mock` dùng cho demo và kiểm thử, không cần mạng.

## 8. Bảo mật

| Mối đe dọa | Biện pháp |
|---|---|
| Lộ mật khẩu | Argon2id; không log mật khẩu; giới hạn 5 lần đăng nhập sai mỗi 5 phút |
| Chiếm phiên, CSRF | Cookie `HttpOnly` + `SameSite=Lax`; kiểm `Origin` và `X-CSRF-Token` cho mọi thao tác ghi; CSRF token chỉ giữ trong RAM của trang |
| Truy cập dữ liệu nhóm khác (IDOR) | `IAccessGuard` kiểm từng yêu cầu, trả 404 đồng nhất |
| XSS | CSP `default-src 'self'`, không script inline; giao diện chỉ dùng `textContent`, không `innerHTML` |
| Clickjacking | `X-Frame-Options: DENY`, `frame-ancestors 'none'` |
| SQL injection | Chỉ dùng truy vấn tham số hóa |
| SSRF qua Web Push | Chỉ nhận endpoint của FCM, Apple, Mozilla, Windows; `https`, không port riêng (§9.5) |
| Lộ dữ liệu sức khỏe cho AI | Ẩn danh hóa payload, kiểm tra tự động trước khi gửi |
| Lộ bí mật | Khóa AI và khóa VAPID chỉ nằm trong `.env` (đã có trong `.gitignore`) |

## 9. PWA và thông báo đẩy

### 9.1. Thành phần

| Thành phần | Tệp | Vai trò |
|---|---|---|
| Manifest | `public/manifest.webmanifest` | Tên, icon, `display: standalone`, màu chủ đạo, `start_url` mở trang Thông báo |
| Icon | `public/icons/icon-192.png`, `icon-512.png` (dùng cả làm maskable), `apple-touch-icon.png` (180, cho iPhone) | Biểu tượng trên màn hình chính |
| Thẻ meta | `public/index.html` | `<link rel="manifest">`, `theme-color`, `apple-mobile-web-app-*` |
| Service worker | `public/sw.js` | Nhận `push` → hiện thông báo; bấm thông báo → mở hoặc chuyển tab sang `#/notifications` |
| Giao diện | `client/push-client.ts`, thẻ "Thông báo trên điện thoại" ở UI-10 | Kiểm tra hỗ trợ, xin quyền, đăng ký, hủy; tự hủy khi đăng xuất |
| API | `PushController` P01–P03 | Lấy khóa công khai, lưu và xóa đăng ký |
| Gửi & Lưu | `WebPushGateway` + `PostgresPushSubscriptionRepository` | Mã hóa và ký VAPID qua `web-push`, gửi với giới hạn tối đa 10 kết nối song song; giới hạn 10 đăng ký/tài khoản (cắt bản cũ nhất) |
| Dữ liệu | bảng `push_subscription` | Một dòng mỗi trình duyệt/thiết bị |

Service worker **cố ý không cache** trang hay API: mọi màn hình hiển thị dữ liệu kho/danh sách sống, bản cũ trong cache dễ gây hiểu sai hơn là báo mất mạng.

### 9.2. Luồng

```mermaid
sequenceDiagram
  actor U as Người dùng
  participant B as Trình duyệt (SPA + sw.js)
  participant S as Máy chủ
  participant P as Dịch vụ đẩy (FCM/Apple)
  U->>B: Bấm "Bật thông báo trên thiết bị này"
  B->>B: Notification.requestPermission() (trong lần chạm)
  B->>S: P01 lấy khóa VAPID công khai (lấy sẵn khi mở trang)
  B->>P: pushManager.subscribe(khóa công khai)
  P-->>B: endpoint + khóa p256dh/auth
  B->>S: P02 lưu đăng ký
  Note over S: 17:00 hoặc khi thêm/sửa lô
  S->>S: TX-04 ghi thông báo vào hộp thư, COMMIT (từng lô)
  S->>S: Gom các lô vừa nhắc theo người nhận; bỏ qua nếu 22:00–06:00
  S->>P: POST endpoint (1 push tóm tắt/người, mã hóa, chữ ký VAPID, TTL 24h)
  P->>B: Đánh thức service worker
  B->>U: Hiện thông báo "Sắp hết hạn: …"
  U->>B: Bấm thông báo → mở #/notifications
```

### 9.3. Gom thông báo và giờ yên lặng

| Quy tắc | Chi tiết |
|---|---|
| Hộp thư | Không đổi: mỗi lô một thông báo, là nguồn chính thức |
| Gom push | Sau khi mọi lô của một lượt chạy đã commit, mỗi người nhận **một** push. Một món: nội dung như nhắc từng lô. Nhiều món: tiêu đề "N món sắp hết hạn", nội dung nêu tối đa 3 món gần hạn nhất rồi "và N món khác" (`buildExpiryDigestCopy`) |
| Thẻ (tag) | Quét hằng ngày (`SCHEDULED`): `expiry-digest-<ngày>`; quét thử lại (`RETRY`): `expiry-retry-<runId>` (không ghi đè tin tổng hợp `SCHEDULED` trong ngày); khi thêm/sửa một lô (`LOT_CHANGED`): `lotId` |
| Giờ yên lặng | 22:00–06:00 giờ nghiệp vụ (`isPushQuietHour`), áp cho mọi kích hoạt (`SCHEDULED`, `LOT_CHANGED`, `RETRY`, quét bù khi khởi động). Trong khung này chỉ ghi hộp thư; lô đó **không** được push lại sau (đã đánh dấu đã nhắc) |
| Lỗi push | Không ảnh hưởng kết quả lượt chạy (`notifiedCount` vẫn đếm theo hộp thư) |

Chưa làm (đợt sau): push khi người khác thêm món/mua xong trong danh sách dùng chung, nhắc lên danh sách cuối tuần, cài đặt giờ nhắc riêng cho từng người.

### 9.4. iPhone và Android

| | Android (Chrome, Edge, Samsung Internet, Firefox) | iPhone, iPad (Safari) |
|---|---|---|
| Phiên bản tối thiểu | Mọi bản Chrome hiện hành | **iOS/iPadOS 16.4** |
| Có cần cài ra màn hình chính | Không. Bật ngay trong trình duyệt được | **Bắt buộc.** Trong tab Safari không có Push API |
| Cách cài | Menu ⋮ → "Cài đặt ứng dụng"/"Thêm vào màn hình chính" (tùy chọn) | Nút Chia sẻ → "Thêm vào Màn hình chính" → mở app "Đi chợ" từ icon |
| Xin quyền | Bấm nút bật, Android 13+ hỏi quyền thông báo | Bấm nút bật **bên trong app đã cài**; iOS chỉ hỏi khi có lần chạm của người dùng |
| HTTPS | Bắt buộc (trừ `localhost`) | Bắt buộc |
| Cần tài khoản nhà phát triển | Không (không cần Firebase project) | Không (không cần Apple Developer, chỉ cần VAPID) |
| Tắt lại | Nút "Tắt trên thiết bị này", hoặc cài đặt trang web của trình duyệt | Nút tắt, hoặc Cài đặt → Thông báo → Đi chợ |

Thẻ trên UI-10 tự nhận biết tình huống: trình duyệt không hỗ trợ, iPhone đang mở bằng Safari (hiện hướng dẫn 3 bước cài), máy chủ chưa cấu hình khóa, người dùng đã chặn quyền, đang tắt, đang bật.

Lưu ý thực tế:

- iOS yêu cầu mỗi push phải hiện thông báo thấy được (không có push im lặng); `sw.js` luôn gọi `showNotification`.
- Android có thể làm thông báo đến trễ khi máy ở chế độ tiết kiệm pin.
- Gỡ app hoặc xóa dữ liệu trình duyệt làm đăng ký hết hiệu lực. Dịch vụ đẩy trả 404/410 và máy chủ tự xóa dòng đó.
- `tag` / RFC 8030 `Topic` phân tách theo loại kích hoạt như bảng §9.3 (`expiry-digest-<ngày>` cho `SCHEDULED`, `expiry-retry-<runId>` cho `RETRY`, `lotId` cho `LOT_CHANGED`) để không chồng thông báo cùng loại mà vẫn không để `RETRY` ghi đè tin tổng hợp trong ngày.

### 9.5. Bảo mật và riêng tư

- **Chống SSRF:** máy chủ sẽ gửi HTTP tới `endpoint` lưu trong DB, nên `PushSubscriptionService` chỉ nhận URL `https` không port riêng, host thuộc `fcm.googleapis.com`, `android.googleapis.com`, `*.push.apple.com`, `*.push.services.mozilla.com`, `*.notify.windows.com`.
- Nội dung push được mã hóa đầu cuối (RFC 8291); dịch vụ đẩy chỉ thấy bản mã. Nội dung chỉ gồm tên thực phẩm và hạn dùng như thông báo nhắc hạn trong hộp thư, không có dị ứng hay hồ sơ. Log lỗi push ở server chỉ ghi `name`, `statusCode`, `message` đã che URL (tuyệt đối không ghi `endpoint`, `headers`, `body`).
- Chỉ gửi cho người đang là thành viên của phạm vi tại thời điểm nhắc (danh sách lấy từ `IAccessGuard.recipients`).
- Đăng xuất thì giao diện gọi P03 và hủy đăng ký trên trình duyệt, để người sau dùng chung máy không nhận nhắc của tài khoản trước. Cùng trình duyệt đăng ký dưới tài khoản khác thì endpoint được gắn lại cho tài khoản mới.

### 9.6. Bật trên máy chủ

```bash
npx web-push generate-vapid-keys
```

Điền vào `.env` (không commit):

```env
VAPID_PUBLIC_KEY=<Public Key>
VAPID_PRIVATE_KEY=<Private Key>
VAPID_SUBJECT=mailto:<email liên hệ thật của nhóm>
```

`VAPID_SUBJECT` phải là `mailto:` hoặc `https://`; nên dùng email hoặc tên miền thật vì dịch vụ đẩy của Apple có thể từ chối địa chỉ kiểu `localhost`. Đổi cặp khóa thì mọi đăng ký cũ hết hiệu lực, người dùng phải bật lại.

### 9.7. Thử trên điện thoại thật

Điện thoại không truy cập được `localhost` của máy tính và push cần HTTPS, nên cần một địa chỉ HTTPS:

1. **Cách nhanh (tunnel):** chạy `cloudflared tunnel --url http://localhost:3000`, lấy địa chỉ `https://<tên>.trycloudflare.com`.
2. Khởi động lại server với `APP_BASE_URL=https://<tên>.trycloudflare.com` (bắt buộc, vì CSRF kiểm `Origin`) và `COOKIE_SECURE=true`.
3. Android: mở địa chỉ trong Chrome, đăng nhập, vào Thông báo, bấm "Bật thông báo trên thiết bị này".
4. iPhone: mở bằng Safari → Chia sẻ → Thêm vào Màn hình chính → mở app từ icon → đăng nhập → Thông báo → bấm bật.
5. Tạo nhắc ngay: thêm vào kho một lô có hạn trong 3 ngày tới. Task `LOT_CHANGED` được xử lý trong khoảng 10 giây và thông báo hiện trên máy *(lưu ý: trong khung giờ yên lặng 22:00–06:00 giờ VN, hệ thống chỉ ghi vào hộp thư trong app và không gửi push)*.

Địa chỉ `trycloudflare.com` đổi mỗi lần chạy, nên đăng ký cũ và app đã cài cũng phải làm lại. Khi deploy thật (tên miền cố định, HTTPS), chỉ cần đặt `APP_BASE_URL`, `COOKIE_SECURE=true` và ba biến VAPID.

## 10. Cấu hình

Tất cả qua biến môi trường (tệp `.env` được nạp tự động khi chạy `server.js`). Mẫu đầy đủ ở [`.env.example`](../.env.example).

| Biến | Mặc định | Ý nghĩa |
|---|---|---|
| `PORT` | `3000` | Cổng HTTP |
| `APP_BASE_URL` | `http://localhost:<PORT>` | Origin hợp lệ cho kiểm tra CSRF; **phải khớp địa chỉ người dùng mở** |
| `APP_TIMEZONE` | `Asia/Ho_Chi_Minh` | Múi giờ nghiệp vụ |
| `DATABASE_URL` / `TEST_DATABASE_URL` | DB `dichotienloi_dev` / `_test` | DB test bắt buộc có tên kết thúc bằng `_test` (test xóa toàn bộ schema) |
| `SESSION_COOKIE_NAME`, `SESSION_TTL_HOURS`, `COOKIE_SECURE` | `dctl_sid`, `24`, `false` | Bật `COOKIE_SECURE=true` khi chạy sau HTTPS |
| `TRUST_PROXY` | `false` | Tùy chọn Express `trust proxy`; mặc định tắt. Đặt `loopback` khi chạy sau reverse proxy cục bộ (ví dụ Tailscale Serve trong `demo.bat`) để `LoginLimiter` nhận đúng IP client |
| `INVITATION_TTL_DAYS` | `7` | Hạn lời mời vào nhóm |
| `LOGIN_RATE_LIMIT_MAX` / `_WINDOW_SEC` | `5` / `300` | Chống dò mật khẩu |
| `AI_PROVIDER_MODE` | `mock` | `mock` hoặc `http` |
| `AI_API_URL`, `AI_API_KEY`, `AI_MODEL` | trống | Bắt buộc khi `http` (API dạng OpenAI chat completions) |
| `AI_PROVIDER_TIMEOUT_MS` | `10000` | Quá thời gian thì dùng dự phòng. Trình duyệt tự chờ lâu hơn mức này 10 giây (`/client-config.js`) |
| `AI_RATE_LIMIT_MAX` / `_WINDOW_SEC` | `10` / `60` | Giới hạn gợi ý AI mỗi người |
| `UI_LIST_POLL_INTERVAL_MS`, `UI_MONITOR_POLL_INTERVAL_MS` | `2000`, `60000` | Chu kỳ làm mới giao diện |
| `REMINDER_CRON`, `REMINDER_DRAIN_INTERVAL_MS` | `0 17 * * *`, `10000` | Giờ quét nhắc hạn hằng ngày, chu kỳ xử lý hàng đợi |
| `SESSION_RETENTION_DAYS`, `SAMPLE_RETENTION_DAYS`, `UNREFERENCED_AI_RETENTION_DAYS` | `7`, `30`, `30` | Thời gian giữ dữ liệu vận hành |
| `BOOTSTRAP_ADMIN_USERNAME`, `_EMAIL`, `_PASSWORD` | `admin`, `admin@dichotienloi.local`, trống | Tài khoản quản trị tạo khi khởi động (mật khẩu 8–72 byte) |
| `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` | trống (push tắt) | Khóa Web Push; điền đủ cả 3 hoặc để trống cả 3, sai thì server không khởi động |

## 11. Cài đặt, chạy và triển khai

### 11.1. Máy phát triển

```bash
npm install
# Tạo 2 DB UTF-8: dichotienloi_dev và dichotienloi_test (xem README §4)
cp .env.example .env        # điền BOOTSTRAP_ADMIN_PASSWORD, tùy chọn AI và VAPID
npm run build
npm run seed:demo           # dữ liệu mẫu, chỉ chạy trên DB dev (chạy trước npm start hoặc ở terminal khác)
npm start                   # http://localhost:3000
```

Nếu chưa có PostgreSQL, có thể dùng Docker:

```bash
docker run -d --name dctl-pg -e POSTGRES_PASSWORD=postgres -e POSTGRES_DB=dichotienloi_dev -p 127.0.0.1:5432:5432 postgres:16-alpine
docker exec dctl-pg createdb -U postgres dichotienloi_test
```

Trên Windows có sẵn Docker Desktop, sau khi tạo `.env` có thể chạy nhanh bằng [`demo.bat`](../demo.bat) (tự bật container `dctl-pg` ở `127.0.0.1:5432:5432` đủ 2 DB `dichotienloi_dev`/`dichotienloi_test`, cài dependency nếu thiếu, `npm run build`, `npm run seed:demo`, khởi động server và tự mở Tailscale Serve HTTPS cổng `8443` với `TRUST_PROXY=loopback` nếu máy đang chạy Tailscale; chạy `demo.bat local` để bỏ qua Tailscale).

Tài khoản demo sau `seed:demo`: xem bảng trong [README §4 bước 5](../README.md).

### 11.2. Triển khai

Ứng dụng là **một tiến trình Node** phục vụ cả giao diện lẫn API, cần một PostgreSQL. Yêu cầu khi đưa lên máy chủ:

1. HTTPS phía trước (reverse proxy như Nginx/Caddy, hoặc nền tảng PaaS có sẵn HTTPS). Bắt buộc nếu dùng PWA/push.
2. `APP_BASE_URL` = địa chỉ HTTPS công khai, `COOKIE_SECURE=true`.
3. Đặt `BOOTSTRAP_ADMIN_PASSWORD` ở lần chạy đầu; khóa AI và VAPID qua biến môi trường của nền tảng, không để trong mã.
4. `npm ci && npm run build && npm start`. Migration tự chạy khi khởi động.
5. **Chỉ chạy một instance.** Bộ lập lịch nhắc hạn và bộ giới hạn tần suất AI nằm trong bộ nhớ tiến trình; chạy nhiều instance sẽ quét trùng (DB vẫn chặn gửi trùng, nhưng tốn tài nguyên) và giới hạn AI không chính xác.

Kiểm tra sống: `GET /health` trả `{"status":"ok"}`.

## 12. Kiểm thử

| Lệnh | Phạm vi | Cần DB |
|---|---|---|
| `npm run typecheck` | Kiểm kiểu TypeScript strict | Không |
| `npm run test:unit` | Quy tắc miền, bộ lập lịch, danh sách host push | Không |
| `npm test` | Unit + integration + E2E + blackbox + security (tự build trước) | Có, `TEST_DATABASE_URL` |

Kết quả gần nhất (10/12/2026, PostgreSQL cục bộ): **65 tệp, 484 test, tất cả đạt (100%)**.

| Thư mục | Kiểm gì |
|---|---|
| `tests/unit` | FEFO, quy đổi, tính thiếu, hậu kiểm AI, nhắc hạn, catch-up khởi động, chống SSRF |
| `tests/integration` | Từng nhóm API với DB thật: TX-01..TX-05, DB-T01..T20, AI-T01..T08, migration, Web Push |
| `tests/e2e` | Kịch bản nhiều bước E2E-01..06 qua `ApiClient` của giao diện |
| `tests/blackbox` | BB-01..04 theo phân hoạch tương đương, giá trị biên |
| `tests/security` | SQL injection, ranh giới package, số bảng và số route |

Thông báo đẩy được kiểm bằng dịch vụ đẩy giả trong test; mã hóa và ký thật do thư viện `web-push` đảm nhiệm. Nhận push trên thiết bị thật phải thử tay theo §9.7.

## 13. Vận hành và xử lý sự cố

| Triệu chứng | Nguyên nhân thường gặp | Cách xử lý |
|---|---|---|
| Mọi thao tác ghi trả 403 | `APP_BASE_URL` không khớp địa chỉ đang mở (ví dụ mở qua IP hoặc tunnel) | Đặt `APP_BASE_URL` đúng origin rồi khởi động lại |
| Đăng nhập xong vẫn bị đá ra | `COOKIE_SECURE=true` nhưng đang chạy HTTP | Dùng HTTPS hoặc đặt `false` khi phát triển |
| Server không khởi động, báo `VAPID` | Điền thiếu 1–2 trong 3 biến VAPID, hoặc subject sai dạng | Điền đủ cả 3 hoặc xóa cả 3 |
| Thẻ push báo "Máy chủ chưa bật thông báo đẩy" | Chưa cấu hình VAPID | §9.6 |
| iPhone không thấy nút bật, chỉ thấy hướng dẫn | Đang mở bằng tab Safari | Thêm vào Màn hình chính và mở từ icon |
| Đã bật nhưng không nhận push | Chưa có lô nào vào cửa sổ 0–3 ngày; máy tiết kiệm pin; khóa VAPID đã đổi | Thêm lô hạn gần để thử; xem log `[web-push]` của server; bật lại trên thiết bị |
| Không có nhắc hạn chiều nay | Server tắt lúc 17:00 | Khởi động lại sau 17:00 sẽ tự quét bù (sau 22:00 chỉ vào hộp thư, không push); xem lượt chạy ở UI-20 |
| Gợi ý AI luôn là "thư viện nội bộ" | `AI_PROVIDER_MODE=mock`, hoặc AI lỗi/quá 10 giây/hết hạn mức | Kiểm tra biến `AI_*`; tỷ lệ dự phòng hiển thị ở UI-20 |
| Báo lỗi 429 khi gợi ý AI | Quá 10 lần/phút | Chờ theo `Retry-After` |
| Khởi động báo checksum migration | Sửa tệp migration đã chạy | Không sửa migration cũ; thêm tệp `005_*.sql` mới |

Mỗi yêu cầu có `correlationId` trong phản hồi lỗi và trong log, dùng để tra lại sự cố. Màn hình UI-20 (quản trị) hiển thị tỷ lệ lỗi, thời gian phản hồi p95, tỷ lệ AI dự phòng, lịch sử lượt nhắc và cảnh báo mở.

## 14. Giới hạn đã biết

- Đơn vị tự tạo chưa quy đổi được sang đơn vị khác (1 vỉ = 10 quả): đồ cất theo "vỉ" không trừ được cho công thức tính theo "quả".
- Chỉ chạy một instance (lập lịch và giới hạn AI trong bộ nhớ).
- Không có chế độ offline: mất mạng thì giao diện báo lỗi, không hiện dữ liệu cũ.
- Push không có retry riêng: lỗi tạm thời của dịch vụ đẩy thì bỏ qua lần đó, người dùng vẫn thấy nhắc trong hộp thư.
- Gửi push chờ trong vòng xử lý nhắc hạn (tối đa 5 giây mỗi thiết bị); phù hợp quy mô gia đình, cần hàng đợi riêng nếu một phạm vi có hàng trăm thiết bị.
- Đơn vị hiển thị một số chỗ còn mã thô (`piece`, `pack`), nhãn "AI · Đã hậu kiểm" vẫn hiện khi đang dùng provider giả lập.
- Chưa thử nhận push trên iPhone/Android thật trong đợt này (cần HTTPS, §9.7).

## 15. Nhật ký cập nhật 09–10/12/2026

| Phần | Thay đổi | Tài liệu liên quan |
|---|---|---|
| FEFO | Làm tròn lên khi lấy lẻ từ lô đếm theo cái, hết báo thiếu ảo | §3.3 |
| AI | Ưu tiên nguyên liệu sắp hết hạn trong prompt; chấp nhận số dạng JSON number; cảnh báo sức khỏe trên UI | §7, [SRS §6.8.3](%23%20BÁO%20CÁO%20MÔ%20HÌNH%20HÓA%20YÊU%20CẦU.md) |
| AI | Hai chế độ: nấu với đồ có sẵn / lên thực đơn (`allowMissingIngredients`), chạy được khi kho trống; lọc tên danh mục có `@`/UUID | §7, [API recipe.md](Thiet_Ke_Chi_Tiet/Thiet_ke_chi_tiet_hop_nhat_de_xuat/API/recipe.md) |
| Kế hoạch | Bỏ qua ngày đã qua khi tính thiếu | §3.5 |
| Nhắc hạn | Catch-up không bị chặn bởi lượt chết dở; không quét trước 17:00; push gom 1 tin/người/lượt, im lặng 22:00–06:00 | §6.1, §9.3 |
| Đi chợ | Hộp thoại "Đã mua" tự đóng và tải lại khi xung đột phiên bản | §3.2 |
| Giao diện | Bỏ 27 mã tài liệu nội bộ khỏi chữ hiển thị | — |
| PWA, Web Push | Manifest, icon, service worker, bảng `push_subscription`, API P01–P03, gửi push sau khi nhắc hạn commit, thẻ bật/tắt ở UI-10 | §9, [API push.md](Thiet_Ke_Chi_Tiet/Thiet_ke_chi_tiet_hop_nhat_de_xuat/API/push.md), [Thiết kế CSDL §5.6](Thiet_Ke_Co_So_Du_Lieu.md), [Thiết kế kiến trúc §3.4](Thiet_Ke_Kien_Truc.md), SRS FR-27 |
| Tài liệu | Đồng bộ SRS, kiến trúc, CSDL, TKCT-BT-1.0 (`[BT-R04]`) và tài liệu hệ thống này | [TKCT-BT-1.0](Thiet_Ke_Chi_Tiet/Thiet_ke_chi_tiet_hop_nhat_de_xuat/Quyet_Dinh.md) |
