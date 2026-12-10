# Thiết kế package

[Hồ sơ thiết kế](README.md) · [Bản hợp nhất gốc](../Thiet_Ke_Chi_Tiet_Hop_Nhat_De_Xuat.md) · **TKCT-BT-1.0 · HIỆU LỰC BẢN THỬ**

## 2. Package, lớp và ánh xạ dữ liệu

Theo slide 03.1/04/06 và thực hành 02/04: tách boundary giao tiếp, control điều phối và entity giữ invariant; tên trên mũi tên gọi trỏ đúng operation (đặc tả §3–5). Slide 03.2: mũi tên **phụ thuộc mã** dưới đây khác chiều gọi lúc chạy. Slide 07 và thực hành 05: ánh xạ khóa và multiplicity, không tạo lớp CRUD cho mỗi bảng. Slide 05/thực hành 03: §6 tách màn, trường/nút và luồng chuyển; không lấy màn hình làm bước UC mới. Slide 08 và 10–12: §7–9 dùng ca theo UC, biên, điều kiện kết hợp, cohesion và thử thay thế qua port.

```plantuml
@startuml
skinparam packageStyle rectangle
skinparam defaultFontName Arial
package "presentation.web" as Web
package "application\nidentity · shopping · inventory\nmeal · recipes · reports · admin · reminders" as App
package "domain\nentity + quy tắc thuần" as Dom
package "contracts\naccess · inventory · shopping\ncatalog · recipes · monitoring · tx" as Ports
package "adapters.sql" as SQL
package "adapters.ai" as AI
package "adapters.schedule" as Jobs
package "bootstrap" as Boot
Web ..> App
Jobs ..> App : kích hoạt nội bộ
App ..> Dom
App ..> Ports
Dom ..> Ports : kiểu giá trị / port đọc thuần
SQL ..> Ports : hiện thực
AI ..> Ports : hiện thực provider
Boot ..> Web
Boot ..> App
Boot ..> SQL
Boot ..> AI
Boot ..> Jobs
@enduml
```

Một web, một backend phân lớp, một CSDL quan hệ; Scheduler cùng hệ thống, một kết nối AI ngoài qua HTTPS. `contracts` chứa kiểu giá trị/DTO và giao diện hẹp, không import adapter, UI hay concrete service. Domain không biết SQL/HTTP. Các consumer liên module chỉ thấy port, đăng ký implementation ở `bootstrap`; `PostgresFoodInventoryRepository` hiện thực cả hai mặt đọc/ghi trên cùng DB. Không phân tán TX. Không còn lớp chi tiết `CoreDataRepository`, `RecipeAndReportService` hay lớp TV1 `FoodInventoryRepository` đóng vai implementation.



| Package | Trách nhiệm và UC | Điểm vào / phụ thuộc |
|---|---|---|
| `presentation.web` | UI-01–20 và biên HTTP UC-01–16; không thay quyết định nghiệp vụ | Controller → application, H5 |
| `application.identity` | Phiên, hồ sơ, nhóm, quản trị tài khoản: UC-01–04, UC-15 | IAccessGuard, IProfileConstraintReader; gọi IOpenAssignmentPort |
| `application.shopping` / `inventory` / `reminders` | UC-05–07, INT-01; mua–kho, FEFO, inbox, lịch nhắc | H2/H3, InventoryReadRepository/FoodInventoryRepository; gọi CatalogLookup và guard |
| `application.recipes` | UC-10–12, công thức và gợi ý | RecipeSourcePort, provider, CatalogLookup, H1/H2; không writer tồn |
| `application.meal` / `reports` | UC-08/09/13 | H2/H3/H4, FoodReportReadRepository; TX-03 do service điều phối |
| `application.admin` | UC-14/16 | CatalogLookup cấp cho module; gọi RecipeLibraryWritePort, hai reader giám sát và guard ADMIN |
| `contracts` / `domain` | Kiểu giá trị, port và bất biến entity; không là endpoint | Không nhập adapter/presentation; bảng lớp ghi điểm map persistent |
| `adapters.sql` / `ai` / `push` / `schedule` | Biên DB (gồm `PostgresPushSubscriptionRepository`), một provider ngoài, `WebPushGateway` (`[BT-R04]`) và kích hoạt INT-01 | SQL/AI/Push hiện thực contracts (`PushSubscriptionRepository`/`PushNotifier`), scheduler gọi application; UI không gọi adapter thẳng |
| `bootstrap` | Lắp các lớp và các adapter | Dependency một chiều; đổi provider/DB adapter không đổi UI |

**Ánh xạ công nghệ bản thử (Q7, `[BT-R04]`):** `presentation.web` và `bootstrap` = Node.js ≥ 22 + TypeScript 5 (strict) + Express cùng origin (REST `/api/v1` 95 route và giao diện HTML/CSS/Vanilla TS + PWA `manifest.webmanifest`/`sw.js`); `adapters.sql` = PostgreSQL ≥ 15 qua `pg` (`PostgresFoodInventoryRepository`, `PostgresPushSubscriptionRepository`, SQL tham số hóa, advisory lock `catalog`); `adapters.ai` = `DeterministicMockAIProvider` (mặc định `AI_PROVIDER_MODE=mock`) và `HttpJsonAIProvider`; `adapters.push` = `WebPushGateway` (`web-push`, VAPID RFC 8292, tối đa 10 luồng song song); `adapters.schedule` = bộ hẹn giờ trong tiến trình (quét mặc định `17:00` qua `REMINDER_CRON`, thu hồi `RUNNING` mồ côi khi khởi động, drain 10 giây, kèm `TtlCleanupScheduler` dọn TTL vận hành 7/30/30 ngày qua `adapters.sql/ttl-cleanup`); `application.identity` băm/xác minh mật khẩu Argon2id bằng `argon2`; kiểm thử Vitest + Supertest. Chỉ đổi adapter/bootstrap, không đổi `contracts`.

Xem [mô hình lớp và bảng persistent](Class_Diagram.md), [interface giữa các package](Hop_Dong_Noi_Bo.md).
