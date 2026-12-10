# Thiết kế kiến trúc phần mềm — Đi chợ tiện lợi

- **Dự án:** Đi chợ tiện lợi
- **Môn học:** Thiết kế và xây dựng phần mềm
- **Tài liệu liên quan:** `De_Bai.md`, `# BÁO CÁO MÔ HÌNH HÓA YÊU CẦU.md`, `Thiet_Ke_Co_So_Du_Lieu.md`, `Thiet_Ke_Chi_Tiet/`
- **Trạng thái:** Đã chốt và đã hiện thực trong `src/` (Node.js 22 + TypeScript + Express + PostgreSQL 15). Bảng ánh xạ lớp ↔ package ở §3.4.
- **Quy ước:** `[ĐB]` là nội dung từ đề bài; `[ĐX]` là lựa chọn mô hình hóa cần xác nhận khi thiết kế chi tiết.

## 1. Mục đích và phạm vi

Tài liệu xác định cấu trúc cấp cao của hệ thống, trách nhiệm của các thành phần, giao diện giữa chúng, cách triển khai ở mức khái niệm và vị trí của thành phần AI. Kiến trúc được xây dựng từ 16 Use Case, các yêu cầu FURPS+, các ràng buộc DC-01–DC-05 và cơ chế nội bộ INT-01 trong báo cáo mô hình hóa yêu cầu.

Mục tiêu của kiến trúc là:

1. Tách giao diện, nghiệp vụ và truy cập dữ liệu để dễ hiểu, kiểm thử và thay đổi.
2. Giữ các giao dịch quan trọng của danh sách mua và kho nhất quán, không nhập/trừ trùng.
3. Cô lập dịch vụ AI bên ngoài sau một Facade; AI không có quyền ghi dữ liệu nghiệp vụ.
4. Cho phép INT-01 chạy khi không có người dùng đăng nhập.
5. Bảo đảm kiểm tra xác thực, phân quyền và phạm vi dữ liệu ở phía máy chủ.
6. Phù hợp với nhóm sinh viên và phạm vi đồ án; không đưa microservices hoặc hạ tầng phân tán vào core.

Kiến trúc là mô hình cấp cao. Việc chọn framework, ngôn ngữ, hệ quản trị cơ sở dữ liệu và cách triển khai cụ thể cần được nhóm xác nhận trong thiết kế chi tiết `[ĐX]`.

## 2. Bối cảnh và ranh giới hệ thống

### 2.1. Bên ngoài hệ thống

- **Người dùng (U):** sử dụng các chức năng cá nhân, công thức và dữ liệu trong phạm vi được phép.
- **Người nội trợ (H):** vai trò chuyên biệt của Người dùng; quản lý danh sách, kho, kế hoạch, báo cáo và yêu cầu gợi ý AI.
- **Thành viên gia đình (M):** vai trò chuyên biệt của Người dùng; cộng tác trong nhóm theo quyền hiện hành.
- **Quản trị viên (A):** quản lý tài khoản, danh mục, công thức chuẩn, kiểm duyệt và giám sát; không tự có quyền truy cập kho gia đình.
- **Dịch vụ AI/LLM:** tác nhân hỗ trợ bên ngoài UC-11, chỉ trả ứng viên món ăn.

`Reminder Scheduler`, `Notification Inbox` và `AI Facade` là thành phần nội bộ, không phải Actor và không phải Use Case. `INT-01` là cơ chế tự động trong hệ thống, không biến thành một UC mới.

### 2.2. Ranh giới dữ liệu

Hệ thống phục vụ phạm vi cá nhân hoặc một nhóm gia đình đang hoạt động. Mọi thao tác đọc/ghi dữ liệu có mã đối tượng đều phải kiểm tra phiên, vai trò, tư cách thành viên và phạm vi ở máy chủ. Đổi phạm vi làm việc chỉ đổi ngữ cảnh hiển thị; không di chuyển hoặc sao chép dữ liệu.

## 3. Lựa chọn kiểu kiến trúc

### 3.1. Các phương án được xem xét

| Phương án | Ưu điểm | Hạn chế trong đồ án | Đánh giá |
|---|---|---|---|
| **Phân lớp / 3-layer** | Tách giao diện, nghiệp vụ và truy cập dữ liệu; dễ truy vết và kiểm thử; phù hợp DC-01 và slide 03.2. | Cần giữ kỷ luật phụ thuộc giữa các lớp; không tự tạo realtime. | **Chọn làm kiểu chính** |
| MVC trong toàn hệ thống | Tổ chức tốt phần giao diện web theo Model–View–Controller. | Không mô tả đủ scheduler, repository, AI và giao dịch nghiệp vụ nếu dùng như kiến trúc duy nhất. | Dùng cục bộ trong Presentation Layer `[ĐX]` |
| Client–server | Phù hợp ứng dụng web: trình duyệt gửi yêu cầu tới máy chủ; máy chủ kiểm tra quyền và xử lý nghiệp vụ. | Đây là cách phân bố triển khai, không thay thế việc phân chia trách nhiệm bên trong máy chủ. | Kết hợp với phân lớp |
| Microservices | Có thể tách dịch vụ theo miền và triển khai độc lập. | Tăng số lượng dịch vụ, giao tiếp mạng, triển khai, kiểm thử và lỗi phân tán; không cần cho nhóm sinh viên hoặc quy mô đồ án. | Không chọn trong core |

### 3.2. Kiểu được chọn

Hệ thống sử dụng **kiến trúc phân lớp chạy theo mô hình client–server**, trong đó có thể dùng **MVC bên trong lớp giao diện web**:

```text
Trình duyệt web
      │ HTTP/HTTPS
      ▼
Presentation Layer (UI + Controller/MVC)
      │ gọi Application/Domain Services
      ▼
Business Layer (điều phối UC và quy tắc nghiệp vụ)
      │ gọi Repository/port
      ▼
Data Access Layer (Repository và transaction)
      │
      ▼
Cơ sở dữ liệu
```

Lựa chọn này thể hiện nguyên tắc “divide and conquer”, cohesion cao, coupling thấp, encapsulation và design for testability. Lớp thấp không phụ thuộc ngược vào lớp cao; các thành phần nghiệp vụ không truy cập trực tiếp bảng dữ liệu hoặc request HTTP.

### 3.3. Nguyên tắc phụ thuộc

1. Presentation chỉ nhận input, hiển thị output và gọi interface nghiệp vụ; không tự giảm kho hoặc tự quyết định quyền.
2. Business Layer điều phối Use Case và bảo vệ invariant: không âm tồn, không tạo lô trùng, không bỏ qua dị ứng/ràng buộc cứng.
3. Data Access Layer chịu trách nhiệm truy vấn tham số hóa, transaction, khóa chống lặp và kiểm soát phiên bản dữ liệu.
4. Repository trả về abstraction cần thiết; không để nghiệp vụ phụ thuộc vào chi tiết SQL hoặc schema.
5. AI Facade thuộc Business/Integration, không để UI gọi trực tiếp dịch vụ AI bên ngoài.
6. Scheduler gọi service nghiệp vụ hoặc repository qua interface nội bộ; không giả lập một người dùng và không dùng phiên tương tác.

**Chiều phụ thuộc mã nguồn khác chiều gọi lúc chạy.** Sơ đồ ba lớp ở §3.2 biểu diễn luồng gọi runtime (trên → dưới). Ở mức mã nguồn, interface Repository/Provider/Guard được đặt trong package hợp đồng trung lập `contracts`; service nghiệp vụ và implementation SQL/AI **cùng phụ thuộc vào `contracts`**, không phụ thuộc trực tiếp vào nhau (Dependency Inversion). Việc tạo instance và nối dây nằm ở `bootstrap/container.ts` (composition root). Vì vậy chính xác hơn, kiến trúc là **phân lớp 3 lớp logic + đảo phụ thuộc kiểu Ports & Adapters**.

### 3.4. Ánh xạ ba lớp logic sang package mã nguồn

| Lớp logic | Package trong `src/` | Ví dụ lớp |
|---|---|---|
| Presentation | `presentation/web` (controllers, middleware, client SPA) | `InventoryController`, `csrf`/`session` middleware, `ui-14-ai-suggest.ts` |
| Business – điều phối UC | `application/*` | `ShoppingService`, `InventoryService`, `AIRecipeFacade` |
| Business – quy tắc thuần | `domain/*` | `FefoAllocator`, `ShortageCalculator`, `ConversionPolicy`, `RecipeValidationService` |
| Hợp đồng (port) | `contracts/*` | `FoodInventoryRepository`, `AIRecipeProvider`, `IAccessGuard`, DTO |
| Data Access / Tích hợp (adapter) | `adapters/sql`, `adapters/ai`, `adapters/schedule`, `adapters/push` | `PostgresFoodInventoryRepository`, `HttpJsonAIProvider`, `ReminderScheduler`, `WebPushGateway` |
| Lắp ghép | `bootstrap` | `container.ts`, `app.ts`, `server.ts` |

Quy tắc được kiểm bằng grep import: `domain`, `application`, `contracts` không import `express`, `pg` hay `adapters`; `presentation` không import `adapters`.

**Bổ sung 10/12/2026: PWA và Web Push.** Thông báo đẩy được thêm như một adapter tích hợp mới, không đổi kiến trúc:

| Lớp | Thành phần |
|---|---|
| Presentation | `PushController` (P01–P03), `client/push-client.ts`, `public/sw.js`, `public/manifest.webmanifest` |
| Business | `PushSubscriptionService` (kiểm tra đầu vào, chặn SSRF); `ExpiryReminderService` gọi `PushNotifier` **sau khi commit** TX-04 |
| Hợp đồng | `contracts/push.ts`: `PushNotifier`, `PushSubscriptionStore`, `PushMessage` |
| Adapter | `adapters/push/WebPushGateway` (thư viện `web-push`, bảng `PUSH_SUBSCRIPTION`) |

Push là kênh phụ: hộp thư vẫn là nguồn sự thật, lỗi gửi không rollback nhắc hạn. Thiếu khóa VAPID thì container truyền `null` và hệ thống chạy như cũ. Chi tiết ở [Tài liệu hệ thống §9](Tai_Lieu_He_Thong.md#9-pwa-và-thông-báo-đẩy).

## 4. Các lớp và thành phần

### 4.1. Presentation Layer — giao diện web

**Trách nhiệm:**

- Hiển thị giao diện theo vai trò và phạm vi đang chọn.
- Thu nhận, kiểm tra sơ bộ và gửi dữ liệu người dùng.
- Hiển thị trạng thái tải, rỗng, lỗi, từ chối quyền và thành công.
- Hiển thị nhãn trạng thái bằng cả chữ và biểu tượng, không chỉ bằng màu.
- Hiển thị hộp thông báo từ `Notification Inbox`.

**Không chịu trách nhiệm:** xác thực quyền cuối cùng, tính FEFO, tính thiếu, hậu kiểm AI, cập nhật tồn hoặc ghép SQL.

Có thể tổ chức Controller/Model/View theo MVC ở lớp này `[ĐX]`; MVC chỉ là cách tổ chức presentation, không tạo thêm một kiến trúc phân tán.

### 4.2. Business Layer — điều phối nghiệp vụ

Các nhóm service/control chính:

| Thành phần | Trách nhiệm chính | Use Case/cơ chế liên quan |
|---|---|---|
| `RegistrationService`, `AuthenticationService`, `ProfileService`, `GroupService`, `MembershipService` (`application/identity`) | Phiên, hồ sơ, phạm vi, nhóm, thành viên và quyền | UC-01–UC-04, FN-01–FN-02 |
| `ShoppingService` | Danh sách, phân công, trạng thái mua, khóa lặp và giao dịch mua | UC-05–UC-06, FR-01–FR-05 |
| `InventoryService` | Tạo/sửa lô, sử dụng, loại bỏ, FEFO, không âm tồn và lịch sử | UC-06–UC-07, FR-06–FR-10 |
| `MealPlanningService` | Kế hoạch, phân bổ tồn theo ngày và tính nguyên liệu thiếu | UC-08–UC-09, FR-11–FR-13 |
| `RecipeService`, `RecipeCollectionService` (`application/recipes`), `ReportQueryService` (`application/reports`) | Tra cứu công thức, bộ sưu tập và báo cáo giao dịch | UC-10, UC-12–UC-13, FR-14–FR-20 |
| `AIRecipeFacade` | Chuẩn hóa yêu cầu, gọi AI, hậu kiểm, xếp hạng và dự phòng | UC-11, DC-03, FN-04 |
| `CatalogAdminService`, `ModerationService`, `AdminAccountService`, `MonitoringService` | Danh mục, đơn vị, công thức chuẩn, kiểm duyệt, tài khoản và giám sát | UC-14–UC-16, FR-22–FR-25 |
| `ReminderScheduler` (`adapters/schedule`) | Kích hoạt và thử lại INT-01 | FR-08, DC-04, FN-06 |
| `Notification Inbox` | Lưu/đọc thông báo đúng người nhận và phạm vi | UC-07, DC-04 |

Tên trên là tên lớp thật trong mã nguồn; biểu đồ lớp chi tiết ở `Thiet_Ke_Chi_Tiet/Thiet_ke_chi_tiet_hop_nhat_de_xuat/Class_Diagram.md`. Không gom toàn bộ hành vi vào một `SystemController` hoặc một lớp “God class”.

### 4.3. Data Access Layer — truy cập dữ liệu

| Repository/interface | Trách nhiệm |
|---|---|
| `FoodInventoryRepository` | Đọc/ghi lô, số lượng, hạn, phiên bản; hỗ trợ transaction sử dụng/nhập/điều chỉnh. Nhắc hạn chỉ đọc, không giảm lượng. |
| `CatalogUnitRepository` | Danh mục thực phẩm, đơn vị, tỷ lệ quy đổi hợp lệ, công thức chuẩn và phiên bản dữ liệu. |
| Các repository theo aggregate (`IdentityRepository`, `GroupRepository`, `ShoppingRepository`, `MealPlanRepository`, `RecipeRepository`, `NotificationRepository`, `ReminderRepository`, …) | Tài khoản, nhóm, danh sách, kế hoạch, công thức cá nhân, sự kiện lịch sử, thông báo và nhật ký vận hành. Mỗi interface nằm trong `contracts`, hiện thực `Postgres…Repository` nằm trong `adapters/sql`. |

Các repository không thay thế quy tắc nghiệp vụ. Ví dụ, `FoodInventoryRepository` cung cấp thao tác nguyên tử; `InventoryService` mới quyết định một lần sử dụng hợp lệ, quyền của người dùng, FEFO và nguyên nhân điều chỉnh.

## 5. Sơ đồ kiến trúc thành phần

Sơ đồ dưới đây là sơ đồ thành phần cấp cao. Mũi tên biểu diễn phụ thuộc/tương tác thiết kế, không biểu diễn quan hệ `include` hoặc `extend` của Use Case.

```plantuml
@startuml
skinparam componentStyle rectangle
skinparam packageStyle rectangle
left to right direction

actor "Người dùng / Người nội trợ / Thành viên" as User
actor "Quản trị viên" as Admin
cloud "Dịch vụ AI/LLM" as AI

package "Hệ thống đi chợ tiện lợi" {
  package "Presentation Layer" {
    [Web UI theo vai trò] as UI
    [Admin Web UI] as AdminUI
  }

  package "Business Layer" {
    [Tài khoản và nhóm] as Account
    [Danh sách và giao dịch mua] as Shopping
    [Kho thực phẩm] as Inventory
    [Kế hoạch và tính thiếu] as Meal
    [Công thức và báo cáo] as Recipe
    [AI Facade] as Facade
    [Reminder Scheduler] as Scheduler
    [Notification Inbox] as Inbox
    [Quản trị và giám sát] as Ops
  }

  package "Data Access Layer" {
    [Food Inventory Repository] as InvRepo
    [Catalog/Unit Repository] as CatRepo
    [Core Data and History Repository] as CoreRepo
  }
}

User --> UI
Admin --> AdminUI
UI --> Account
UI --> Shopping
UI --> Inventory
UI --> Meal
UI --> Recipe
UI --> Facade
UI --> Inbox
AdminUI --> Ops

Account --> CoreRepo
Shopping --> CoreRepo
Shopping --> Inventory : nhập kho sau xác nhận
Inventory --> InvRepo
Inventory --> CoreRepo : lịch sử
Meal --> InvRepo : đọc tồn khả dụng
Meal --> Shopping : tạo danh sách sau xác nhận
Recipe --> CoreRepo
Recipe --> InvRepo : đối chiếu tồn
Facade --> InvRepo : đọc dữ liệu tối thiểu
Facade --> CatRepo : chuẩn hóa đơn vị/nguyên liệu
Facade --> AI : yêu cầu ứng viên
Facade --> Recipe : thư viện dự phòng
Inventory --> Scheduler : sự kiện sau commit
Scheduler --> InvRepo : quét hạn, chỉ đọc
Scheduler --> Inbox : thông báo + khóa chống trùng
Inbox --> CoreRepo
Ops --> Scheduler : trạng thái/lỗi vận hành
Ops --> CatRepo
Ops --> CoreRepo

note right of Facade
AI chỉ sinh ứng viên.
Không được ghi kho,
không tự lập kế hoạch,
không thực thi nội dung trả về.
end note
@enduml
```

### 5.1. Luồng giao dịch mua và nhập kho

1. UI gửi yêu cầu xác nhận mua với khóa chống lặp và phiên bản dòng danh sách.
2. `ShoppingService` kiểm tra phiên/quyền hiện tại, tra khóa chống lặp trước guard phiên bản/trạng thái mutable; retry cùng nội dung trả chứng từ cũ. Lần ghi mới mới kiểm lượng thực mua, version và phần Chưa mua.
3. `ShoppingService` điều phối transaction chung và cập nhật/tách dòng; `InventoryService.receivePurchase` tạo lô/biến động trong cùng TransactionContext, không tự commit.
4. TransactionManager của lớp truy cập dữ liệu commit một lần theo điều phối ShoppingService; các repository không commit riêng. Nếu lỗi trước commit thì không có lô và dòng vẫn chưa mua.
5. Sau commit, phát tín hiệu nội bộ cho Scheduler. Nếu việc nhắc lỗi, giao dịch mua vẫn giữ nguyên và sự kiện được thử lại.

Sequence diagram chi tiết: `Thiet_Ke_Chi_Tiet/Thiet_ke_chi_tiet_hop_nhat_de_xuat/Sequence/TV2.md` (SQ-05/SQ-06).

### 5.2. Luồng sử dụng thực phẩm

`InventoryService` đọc các lô còn khả dụng, đề xuất FEFO, nhận lượng người dùng xác nhận, kiểm tra phiên bản và cập nhật nhiều lô trong một transaction. Không thao tác xem công thức, xem báo cáo hoặc lập kế hoạch được coi là tiêu thụ.

## 6. Vị trí và thiết kế thành phần AI

### 6.1. Vị trí

`AI Facade` nằm trong **Business Layer**, tại ranh giới tích hợp với dịch vụ ngoài. Đây là lựa chọn theo DC-03 và SP-02: nhà cung cấp AI có thể thay thế sau interface, trong khi luật nghiệp vụ và bộ hậu kiểm vẫn thuộc hệ thống.

```text
UC-11 / Web UI
      │ yêu cầu đã xác thực
      ▼
AI Facade
  ├─ kiểm tra quyền và phạm vi
  ├─ lấy dữ liệu tồn tối thiểu qua Inventory Repository
  ├─ chuẩn hóa nguyên liệu/đơn vị và ràng buộc
  ├─ rate limit + timeout
  ├─ gọi AI/LLM bên ngoài
  ├─ kiểm tra cấu trúc và hậu kiểm nghiệp vụ
  ├─ đối chiếu định lượng, hạn, dị ứng, ràng buộc cứng
  └─ xếp hạng / dự phòng / trả kết quả chỉ đọc
```

### 6.2. Luồng xử lý và các bất biến

- Chỉ gửi dữ liệu tối thiểu cần thiết; không gửi danh tính hoặc hồ sơ đầy đủ nếu không cần.
- Phản hồi AI được coi là dữ liệu không tin cậy. JSON sai cấu trúc, nguyên liệu không xác minh được hoặc nội dung yêu cầu sửa kho đều bị từ chối.
- Món có thành phần vi phạm dị ứng/ràng buộc cứng bị loại, không chỉ gắn cảnh báo.
- Kho 200 g và công thức cần 500 g phải cho kết quả có 200 g, thiếu 300 g; nguyên liệu thiếu không được biến thành tồn.
- Lô hết hạn trước ngày nấu không được tính là khả dụng.
- Ưu tiên nguyên liệu sắp hết hạn chỉ áp dụng sau khi đã thỏa mãn các ràng buộc cứng.
- Kết quả AI không tự trừ kho, giữ chỗ kho, lưu kế hoạch hoặc ghi công thức. Người dùng phải xác nhận hành động UC-08, UC-10 hoặc UC-12 riêng.
- Khi AI timeout/sai cấu trúc, Facade dùng thư viện công thức nội bộ và gắn nhãn `Chế độ dự phòng`; kết quả dự phòng đi qua cùng bộ hậu kiểm.
- Rate limit cuộc gọi AI và timeout 10 giây là lựa chọn triển khai theo NFR-04/ST-30; cần đo và xác nhận ở kiểm thử `[ĐX]`.
- Log có correlation ID nhưng không ghi mật khẩu, khóa dịch vụ, hồ sơ sức khỏe đầy đủ hoặc prompt nhạy cảm không cần thiết.

Bộ kiểm thử AI-T01–AI-T08 trong báo cáo yêu cầu là đầu vào nghiệm thu đề xuất. Tài liệu kiến trúc không tuyên bố AI đã đạt các tiêu chí khi chưa có triển khai và kiểm thử.

## 7. INT-01 — Scheduler và Notification Inbox

`Reminder Scheduler` và `Notification Inbox` là các thành phần bên trong máy chủ ứng dụng. Scheduler có thể được kích hoạt bởi bộ lập lịch của môi trường chạy `[ĐX]`; không dùng tài khoản người dùng làm Actor.

Luồng chính:

1. Scheduler chạy hằng ngày hoặc nhận sự kiện sau khi lô được commit.
2. Đọc các lô còn lượng qua `FoodInventoryRepository`.
3. Tính `days_left` theo ngày lịch và múi giờ `Asia/Ho_Chi_Minh`.
4. Với `0 <= days_left <= 3`, kiểm tra khóa `(maLo, ngayHetHan)`.
5. Trong cùng transaction, tạo thông báo đúng phạm vi và ghi khóa chống trùng.
6. Ghi nhật ký lượt chạy, lỗi và mã tương quan; lỗi được đưa vào thử lại.

Scheduler **không** giảm số lượng, không tự xác nhận tiêu thụ, không tự loại bỏ thực phẩm quá hạn và không tính lãng phí. Người dùng đọc thông báo qua UC-07; hành vi đọc không phải điều kiện để INT-01 hoàn thành.

## 8. Triển khai khái niệm

Kiến trúc triển khai tối giản gồm trình duyệt, một máy chủ ứng dụng và một cơ sở dữ liệu. Dịch vụ AI là hệ thống ngoài được gọi qua HTTPS. Scheduler chạy trong máy chủ ứng dụng hoặc tiến trình nền cùng hệ thống; không cần một cluster riêng trong phạm vi đồ án.

```plantuml
@startuml
title Deployment view — Đi chợ tiện lợi
node "Thiết bị người dùng" {
  artifact "Trình duyệt web" as Browser
}
node "Máy chủ ứng dụng" as App {
  artifact "Web UI / Controller" as Web
  artifact "Business Services" as Services
  artifact "Reminder Scheduler" as Job
}
database "Cơ sở dữ liệu quan hệ" as DB
cloud "Dịch vụ AI/LLM bên ngoài" as AI

Browser --> Web : HTTPS
Web --> Services : gọi nội bộ
Job --> Services : INT-01
Services --> DB : truy vấn tham số hóa / transaction
Services --> AI : HTTPS, timeout, rate limit
@enduml
```

Việc gộp các tiến trình trên một máy là lựa chọn triển khai đơn giản `[ĐX]`, không phải yêu cầu bắt buộc của đề bài. Khi coding, nhóm có thể chạy Scheduler bằng một tác vụ nền đơn giản; không cần message broker, Kubernetes hoặc microservices.

## 9. Bảo mật và toàn vẹn dữ liệu tại các lớp

| Mối quan tâm | Vị trí kiểm soát | Liên quan |
|---|---|---|
| Đăng ký, đăng nhập, phiên | Controller kiểm tra input; Account service xác thực; mật khẩu băm Bcrypt/Argon2; rate limit đăng nhập | FN-01, UC-01–UC-03 |
| Phân quyền và phạm vi | Middleware/service ở máy chủ kiểm tra vai trò, active membership và object ID trước đọc/ghi | FN-01, FN-02, NFR-06 |
| Không truy cập nhầm nhóm | Repository nhận phạm vi đã được kiểm tra; không tin `scopeId` từ giao diện | FN-02, E2E-05 |
| SQL Injection | Data Access Layer dùng truy vấn tham số hóa hoặc ORM đúng cách | FN-03 |
| XSS | Validate dữ liệu đầu vào và encode khi hiển thị văn bản tự do/chờ duyệt | FN-03 |
| AI không ghi dữ liệu | Chỉ AI Facade tạo kết quả đọc; mọi thay đổi phải đi qua UC riêng và xác nhận người dùng | FN-04, DC-03 |
| Giao dịch mua/kho | Transaction, idempotency key, optimistic version và kiểm tra invariant | RL-02, RL-03, BR-03, BR-12 |
| Nhật ký | Logging service/cross-cutting concern; correlation ID; loại bỏ secret và prompt nhạy cảm | FN-05, SP-04, UC-16 |

Các lớp UI có thể ẩn nút theo vai trò để dễ dùng, nhưng đó không phải cơ chế bảo mật. Quyền phải được kiểm tra lại ở phía máy chủ.

## 10. Truy vết kiến trúc

### 10.1. Truy vết theo ràng buộc thiết kế

| Mã | Thành phần kiến trúc | Cách đáp ứng |
|---|---|---|
| DC-01 | Presentation, Business, Data Access Layer | Tách giao diện, điều phối nghiệp vụ và repository; phụ thuộc một chiều. |
| DC-02 | `FoodInventoryRepository` + `InventoryService` | UC-06/UC-07 ghi; UC-08–UC-11 đọc qua interface thống nhất; Scheduler chỉ đọc. |
| DC-03 | `AI Facade` | Chuẩn hóa, gọi ngoài, hậu kiểm, dự phòng; provider không lộ lên UI. |
| DC-04 | `Reminder Scheduler` + `Notification Inbox` | INT-01 chạy độc lập phiên; retry, khóa chống trùng, hiển thị thông báo đúng phạm vi. |
| DC-05 | `CatalogUnitRepository` + Admin service | UC-14 quản lý danh mục/đơn vị; lịch sử giữ phiên bản quy đổi. |

### 10.2. Truy vết theo nhóm Use Case

| Use Case | Thành phần chính | Bằng chứng cần thiết ở thiết kế/kiểm thử |
|---|---|---|
| UC-01–UC-04 | Account and Group Service | Phiên, active membership, chuyển phạm vi, quyền nhóm và lịch sử. |
| UC-05–UC-06 | Shopping Service, Inventory Service, Core/Inventory Repository | Mua một phần, nhập kho nguyên tử, idempotency, xung đột phiên bản. |
| UC-07 | Inventory Service, Food Inventory Repository, Notification Inbox | FEFO, sử dụng/loại bỏ tách biệt, trạng thái hạn, đọc thông báo. |
| UC-08–UC-09 | Meal Planning Service, Inventory Repository, Shopping Service | Không giữ chỗ/trừ kho; tính thiếu không cộng dồn khi chạy lại. |
| UC-10, UC-12 | Recipe and Report Service, Core Repository | Tìm/xem/lưu đúng phạm vi; công thức AI chỉ lưu sau hậu kiểm và xác nhận. |
| UC-11 | AI Facade, Inventory/Catalog Repository, AI/LLM | AI-T01–AI-T08, timeout, fallback, không thực thi phản hồi. |
| UC-13 | Recipe and Report Service, Core Repository | Phân biệt mua, sử dụng, lãng phí, quá hạn còn tồn và nhập sai. |
| UC-14–UC-16 | Admin and Monitoring Service, Catalog/Core Repository, Scheduler | Soft deletion, kiểm duyệt, log, chỉ số và trạng thái INT-01. |
| INT-01 | Reminder Scheduler, Food Inventory Repository, Notification Inbox | Chạy không cần phiên, cửa sổ 0–3 ngày, chống trùng, retry. |

### 10.3. Truy vết theo yêu cầu phi chức năng

| Yêu cầu | Điểm đặt trong kiến trúc |
|---|---|
| FN-01–FN-03, NFR-03, NFR-06 | Controller/middleware, Business authorization, Catalog/Data Access, output encoding và query tham số hóa. |
| FN-04, NFR-04 | AI Facade, hậu kiểm, fallback, rate limit và log an toàn. |
| FN-05, NFR-05 | Core history repository, logging/correlation ID, Admin and Monitoring Service. |
| FN-06, NFR-02 | Scheduler, Inbox và quyền phạm vi khi tạo/đọc thông báo. |
| NFR-01 | UI và cơ chế cập nhật đơn giản như polling; không bắt buộc WebSocket `[ĐX]`. |
| NFR-07 | Presentation Layer: thuật ngữ, trạng thái, kiểm tra input và thiết kế màn hình. |
| RL-01–RL-05, SP-01–SP-05 | Transaction/repository, service nghiệp vụ, Facade, Scheduler và bộ regression test. |

Các chỉ tiêu PF-01–PF-05, RL-06–RL-07 và US-04–US-05 là đề xuất cần đo trong môi trường đã thống nhất; sơ đồ kiến trúc không được coi là bằng chứng đạt chỉ tiêu.

## 11. Phân biệt tài liệu và triển khai

### 11.1. Core nên triển khai

- Một ứng dụng web client–server phân 3 lớp logic, đảo phụ thuộc qua `contracts` (§3.4).
- Xác thực, phân quyền theo phạm vi, kiểm tra object ID và mật khẩu băm.
- Danh sách, mua/nhập kho, kho, sử dụng/loại bỏ, công thức và kế hoạch ở mức cần thiết.
- Repository thống nhất cho kho và chuẩn hóa đơn vị.
- INT-01 với scheduler đơn giản, khóa chống trùng và hộp thông báo.
- AI Facade với provider có thể thay thế, hậu kiểm và thư viện dự phòng.
- Log an toàn, kiểm thử hồi quy cho các kịch bản E2E-01–E2E-06.

### 11.2. Phần mở rộng đã hiện thực và phần chưa cam kết

- Component/deployment diagram và các interface abstraction.
- Optimistic locking (`expectedVersion`) và `Idempotency-Key` **đã hiện thực** cho các thao tác ghi; lý do giữ: nhiều thành viên gia đình cùng bấm "đã mua" một mục không được nhập kho hai lần.
- Kiểm duyệt nội dung, giám sát vận hành, phiên bản hóa công thức là **mở rộng ngoài MVP** đã làm; khi thiếu thời gian demo có thể bỏ qua mà không ảnh hưởng luồng chính.
- Các chỉ tiêu hiệu năng PF-01–PF-05, backup/RPO/RTO và availability chưa được tuyên bố đạt.
- Bộ đánh giá AI-T01–AI-T08 cần được chuẩn bị cùng test data ẩn danh.

### 11.3. Ngoài phạm vi core

Microservices, message broker, Kubernetes, thanh toán thật, tích hợp siêu thị/giao hàng, WebSocket phức tạp, OCR/vision hóa đơn và dự đoán tiêu thụ không thuộc kiến trúc triển khai core. Có thể ghi ở hướng phát triển nhưng không được làm thay đổi các Use Case hiện hành.

## 12. Hạn chế và quyết định cần xác nhận

1. Công nghệ đã chốt (Quyet_Dinh Q7): Node.js 22 + TypeScript strict + Express 4 + PostgreSQL ≥ 15; frontend SPA TypeScript thuần phục vụ cùng origin.
2. Theo V-QD04 của TV2, polling 2 giây khi trang danh sách đang mở là phương án thiết kế cho UI-06, có dừng khi tab ẩn và không chồng request; đây chưa phải bằng chứng đạt NFR-01/p95. Khi tích hợp toàn nhóm, TV4/TV5 xác nhận hoặc điều chỉnh hợp đồng cập nhật nhưng giữ kiểm soát version/xung đột; không dùng WebSocket chỉ để đạt cảm giác realtime.
3. Trong thiết kế TV2, V-QD04 đề xuất lịch quét hằng ngày ban đầu là 08:00 Asia/Ho_Chi_Minh và bản thử cấu hình mặc định thành **17:00** (`REMINDER_CRON=0 17 * * *`, `[BT-R04]`) kèm retry qua task cùng DB; cửa sổ 0–3 ngày không đổi. Đây là lựa chọn thiết kế, chưa chứng minh đạt các ngưỡng hiệu năng. Timeout AI 10 giây và quyết định riêng của module AI vẫn chờ chủ module, không được TV2 tự chốt.
4. Các sequence diagram, lớp phân tích `boundary/control/entity`, class diagram và mô hình dữ liệu sẽ cụ thể hóa kiến trúc này. Không tạo class hoặc bảng mới nếu chưa có trách nhiệm và truy vết.
5. Khi một lựa chọn làm thay đổi tên Actor, mã UC, trạng thái GT-04/GT-16–GT-21 hoặc ranh giới INT-01, phải cập nhật báo cáo mô hình hóa yêu cầu trước khi coding.

## 13. Checklist rà soát kiến trúc

- [x] Kiến trúc xuất phát từ yêu cầu và DC-01–DC-05.
- [x] Có lựa chọn kiểu kiến trúc và lý do không chọn microservices.
- [x] Có sơ đồ component và deployment bằng PlantUML.
- [x] AI Facade nằm trong Business Layer; AI không có quyền ghi dữ liệu.
- [x] Scheduler/Inbox là thành phần nội bộ; INT-01 không phải Actor/UC.
- [x] Repository kho được dùng chung và Scheduler không làm giảm lượng.
- [x] Có kiểm soát xác thực, phân quyền, IDOR/BOLA, SQL Injection và XSS ở đúng lớp.
- [x] Có traceability tới UC, FR/NFR, DC và SP.
- [x] Phân biệt phần mô tả kiến trúc, phần core triển khai và phần ngoài phạm vi.
- [x] Đã có data model riêng tại `Thiet_Ke_Co_So_Du_Lieu.md`.
- [x] Đã hợp nhất bản đề xuất thiết kế chi tiết (`TKCT-BT-1.0`) tại `Thiet_Ke_Chi_Tiet/Thiet_ke_chi_tiet_hop_nhat_de_xuat/` và hiện thực bản thử trong `src/` (mốc review chéo M3/M4 của nhóm gốc vẫn đang mở).
