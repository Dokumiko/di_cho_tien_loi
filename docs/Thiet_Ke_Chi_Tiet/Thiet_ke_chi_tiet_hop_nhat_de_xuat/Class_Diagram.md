# Thiết kế lớp và ánh xạ dữ liệu

[Hồ sơ thiết kế](README.md) · [Bản hợp nhất gốc](../Thiet_Ke_Chi_Tiet_Hop_Nhat_De_Xuat.md) · **TKCT-BT-1.0 · HIỆU LỰC BẢN THỬ**

<a id="mo-hinh"></a>

## Các view và chữ ký

Sơ đồ tổng giải thích quan hệ persistent. Năm view cộng tác dưới đây cụ thể hóa lớp của từng miền; lớp lặp lại là cùng lớp. `+` công khai cho caller hợp lệ; `-` private; lỗi, quyền và tiền/hậu điều kiện theo bảng operation, không suy từ đường mũi tên.

| Miền | View chi tiết | Bảng operation và lỗi |
|---|---|---|
| TV1 · Tài khoản và nhóm | [CD-01](Mo_Hinh_Lop/CD-01.md) | [Realization TV1](Sequence/TV1.md), [API §5.1](API_Backend.md#api-identity) |
| TV2 · Danh sách, mua, kho, nhắc hạn | [CD-02](Mo_Hinh_Lop/CD-02.md) | [Realization TV2](Sequence/TV2.md), [API §5.2](API_Backend.md#api-stock) |
| TV3 · Công thức, AI, bộ sưu tập | [CD-03](Mo_Hinh_Lop/CD-03.md) | [Realization TV3](Sequence/TV3.md), [API §5.3](API_Backend.md#api-recipe) |
| TV4 · Kế hoạch, tính thiếu, báo cáo | [CD-04](Mo_Hinh_Lop/CD-04.md) | [Realization TV4](Sequence/TV4.md), [API §5.4](API_Backend.md#api-plan) |
| TV5 · Dữ liệu nền, kiểm duyệt, giám sát | [CD-05](Mo_Hinh_Lop/CD-05.md) | [Realization TV5](Sequence/TV5.md), [API §5.5](API_Backend.md#api-admin) |

## Sơ đồ lớp tổng quan và bảng persistent

```plantuml
@startuml
skinparam classAttributeIconSize 0
skinparam defaultFontName Arial
class Account <<entity>> {
 -id : UUID
 -status : AccountStatus
 -version : Int
}
class UserProfile <<entity>> {
 -displayName : String
 -version : Int
}
class DataScope <<entity>> {
 -id : UUID
 -inventoryVersion : Int
}
class ShoppingList <<entity>> {
 -version : Int
 -hidden : Boolean
}
class ShoppingItem <<entity>> {
 -quantity : Decimal
 -version : Int
}
class InventoryLot <<entity>> {
 -expiryDate : LocalDate
 -version : Int
}
class InventoryMovement <<entity>> {
 -quantityDelta : Decimal
}
class MealPlan <<entity>> {
 -status : PlanStatus
 -version : Int
}
class MealDish <<entity>> {
 -servings : Decimal
}
class Recipe <<entity>>
class RecipeVersion <<entity>>
class AiCandidate <<entity>>
Account "1" -- "1" UserProfile
DataScope "1" -- "0..*" ShoppingList
ShoppingList "1" -- "0..*" ShoppingItem
DataScope "1" -- "0..*" InventoryLot
InventoryLot "1" -- "1..*" InventoryMovement
DataScope "1" -- "0..*" MealPlan
MealPlan "1" -- "1..*" MealDish : qua MealSlot
Recipe "1" -- "1..*" RecipeVersion
MealDish "0..*" --> "0..1" RecipeVersion
MealDish "0..*" --> "0..1" AiCandidate
note bottom of MealDish : đúng một nguồn (XOR)
@enduml
```

View trên là lớp persistent chính, không vẽ quan hệ cascade. `ShoppingList` có ≥1 dòng lúc tạo; 0 dòng **hiện hành** hợp lệ sau khi ẩn nhu cầu, không đồng nghĩa tạo list rỗng. Chữ ký public của control/port ở §3–5; dependency lưu private, chỉ lộ DTO; không expose entity thẳng ra UI. Bảng này là phần tích hợp của class view:

| Miền / boundary → control | Lớp, nguồn sự thật, liên hệ; giới hạn view |
|---|---|
| `identity` · Account/Group/Profile/AdminAccountController → RegistrationService, AuthenticationService, ProfileService, WorkspaceScopeService, GroupService, MembershipService, AdminAccountService | `Account` → ACCOUNT; `displayName` chỉ ở `UserProfile` → USER_PROFILE (chiếu vào DTO account); `AccessSession` → ACCESS_SESSION (hợp lệ dẫn xuất từ `expiresAt/revokedAt` + account, không có cột status/version); `FamilyGroup` → FAMILY_GROUP dùng chung PK với DATA_SCOPE; `GroupMember` N:M theo `(group,account)`, trạng thái hiện hành, tái gia nhập cập nhật `joinedAt`, audit giữ lịch sử; `Invitation` → GROUP_INVITATION; `ProfileScopeGrant` khóa `(account,scope)`; `UserConstraint` → USER_CONSTRAINT. |
| `shopping/inventory/reminders` · Shopping/Inventory/InboxController → ShoppingService, InventoryService, InboxService; ReminderScheduler → ExpiryReminderService | `ShoppingItem` có 0..1 PURCHASE_LINE; một dòng mua gắn đúng một `InventoryLot`, một lô nhập tay không có dòng mua; `StockChange` 1:N INVENTORY_MOVEMENT (mỗi lô một lần/phiếu), gồm PURCHASE_TRANSACTION mở rộng khi mua; tồn = SUM(delta), không cột số dư. Hạn và trạng thái lô dẫn xuất theo ngày/số dư/loại biến động cuối. `Notification` N:M account qua NOTIFICATION_RECIPIENT; `ExpiryReminder` UQ(lot, expiry); REMINDER_TASK một hàng/lô, REMINDER_RUN theo lượt. |
| `recipes` · RecipeController → RecipeService, RecipeCollectionService, AIRecipeFacade, AIRecipeContextService, RecipeValidationService | RECIPE 1:N RECIPE_VERSION bất biến (ingredient/step/rule con); RECIPE_FAVORITE `(account,recipe)`; RECIPE_POPULAR_MARK `(scope,recipe)` có version, **không** lượt thích; AI_REQUEST 1:N AI_CANDIDATE và AI_REQUEST_DINER; candidate ingredients con, lượng checked là snapshot. `ProviderPayload`, `IngredientCheck`, `InventorySnapshot` chỉ DTO, không nhân thành nguồn tồn. |
| `meal/reports` · MealPlan/MissingGeneration/ReportController → MealPlanningService, MissingGenerationService, ReportQueryService | MEAL_PLAN 1:N MEAL_SLOT (duy nhất ngày/buổi), MEAL_SLOT 1:N MEAL_DISH, dish tham chiếu revision/candidate XOR; version ở plan, không ở slide/bữa; MISSING_GENERATION một receipt/actor+key. ReportView/ShortagePreview là projection, không bảng. |
| `catalog/admin` · Catalog/RecipeLibrary/Moderation/MonitoringController → CatalogAdminService, RecipeLibraryService, ModerationService, MonitoringService | `StandardFood`, `FoodCategory`, `MeasurementUnit`, `UnitConversion` → bảng cùng nghĩa CSDL §5.2; `ModerationCase` → MODERATION_CASE (target đa loại được allowlist, không FK giả); `SystemAlert` 1:N ALERT_ACTION, AUDIT_EVENT append-only; OPERATION_SAMPLE chỉ số đo. Quản trị recipe không tạo entity thứ hai. |

**Chỉ mục view chi tiết và phần bị thay:**

| Nguồn | Giữ / thay trong bản này |
|---|---|
| [TV1 package](../VuTueHaiDang_ThietKeChiTiet/VuTueHaiDang_ThietKeChiTiet/PackageDiagram.md), [ThietKeUC](../VuTueHaiDang_ThietKeChiTiet/VuTueHaiDang_ThietKeChiTiet/ThietKeUC.md), [Tổng hợp](../VuTueHaiDang_ThietKeChiTiet/VuTueHaiDang_ThietKeChiTiet/Tong_Hop_CV01-CV04.md), [TruyVet](../VuTueHaiDang_ThietKeChiTiet/VuTueHaiDang_ThietKeChiTiet/TruyVet.md), [ThuatNgu](../VuTueHaiDang_ThietKeChiTiet/VuTueHaiDang_ThietKeChiTiet/ThuatNgu.md) | Dùng quy tắc quyền và case C7; **không dùng** package nguồn/B2, hình lớp §3.1–3.3 sai layout/enum, bảng API §6, ma trận cũ hoặc mục “chờ nộp”: thay bằng §2/H1/H5, §4.1, §5.1, §7. Hình lớp TV1 đọc thêm ở view dưới và bảng DTO, không phải render bản cũ. Glossary chuẩn là SRS Phần 5. |
| [TV2](../TV2_Dang_The_Vinh.md) | Giữ §2.2–2.3, §3.2–3.4, §4.1–4.4 phần kho, §5.1–5.2/5.5–5.6 (đọc cùng ghi chú SQ), §6.2–6.5, §7, §9. H1/H2/H3 thay chữ ký điểm giao §4.2–4.3/§8; SQ-07a/b dưới đây thay hình §5.3–5.4; H5/§5.2 thay error/chuẩn HTTP §6.1 và envelope lỗi §6.4; **áp dụng kết quả ghép thay lời “chờ” §10**. |
| [TV3](../TV3_Le%20Van%20Huy.md) | Giữ cách tách lớp A.1/B.1–B.4 và ý tưởng lỗi kho A.7. §2–5, §6–7 bản này thay **mọi mô tả hành vi/hợp đồng** V2 §2.1–2.5 và A.2–A.9/C–E, kể cả diagram UC-11 lỗi, ba tiêu đề §2.5, provider thứ hai, schema candidate, lượt thích và Bearer. |
| [TV4](../TV4_Vu_Hoang_Tung.md) | Giữ §2 ánh xạ plan/report và §3.2.3 phép tính nền; giữ khung chi tiết UI-11/16 §5, SQ-08 chính §3.1 với các sửa dưới đây. SQ-09/SQ-13, H2–H5, §5.4, §6 thay §3.1.3 A2 (PATCH), §3.2.2/3.3.2/4.1–4.7 và UI-12 cũ; §4/7 bản này thay §7.2 “chờ”/OpenAPI và D-01 dẫn 2.0. |
| [TV5 lớp/sequence](../NguyenManhHiep_ThietKeChiTiet/TV5_NguyenManhHiep_ThietKeChiTiet/01_Thiet_Ke_Lop_Sequence_UC14_UC16.md), [API](../NguyenManhHiep_ThietKeChiTiet/TV5_NguyenManhHiep_ThietKeChiTiet/02_API_UC14_UC16.md), [UI/flow](../NguyenManhHiep_ThietKeChiTiet/TV5_NguyenManhHiep_ThietKeChiTiet/03_UI_UX.md) | Giữ §2–3 trách nhiệm/handler, SD-14A/B với tên API và guard §5.5, cách trình bày UI §2–3. SQ-14c/d và SQ-16a/b dưới đây thay SD-14C/D, SD-16A/B và bản xuất tương ứng (không lấy luồng cũ để coding); H4/H5/§5.5 thay §1–5 API khi khác; §6 thay ST-00, UF và khung UI-07, hành vi UI-19/20. |

```plantuml
@startuml
skinparam classAttributeIconSize 0
skinparam defaultFontName Arial
class ProfileController <<boundary>>
class ProfileService <<control>>
interface IAccessGuard
interface IProfileConstraintReader
class ProfileConstraintReader
class UserProfile <<entity>> {
 -accountId : UUID
 -displayName : String
 -lastScopeId : UUID
 -constraintsConfirmedAt : Instant
 -version : Int
}
class UserConstraint <<entity>> {
 -ruleId : UUID
 -rawText : String
 -strength : Strength
}
class ProfileScopeGrant <<entity>> {
 -scopeId : UUID
 -revokedAt : Instant
 -version : Int
}
class AccessSession <<entity>> {
 -tokenHash : String
 -expiresAt : Instant
 -revokedAt : Instant
}
class Account <<entity>>
ProfileController --> ProfileService
ProfileService ..> IAccessGuard
ProfileConstraintReader ..|> IProfileConstraintReader
ProfileConstraintReader ..> IAccessGuard
ProfileConstraintReader --> UserProfile
Account "1" -- "0..*" AccessSession
Account "1" -- "1" UserProfile
UserProfile "1" -- "0..*" UserConstraint
UserProfile "1" -- "0..*" ProfileScopeGrant
@enduml
```

`lastScopeId`, `constraintsConfirmedAt`, `ruleId`, `rawText`, `revokedAt` có thể null đúng CSDL §5.1. Enum account=`ACTIVE/LOCKED/DEACTIVATED`, member=`ACTIVE/LEFT/REMOVED`, invitation=`PENDING/ACCEPTED/REJECTED/CANCELLED/EXPIRED`, strength=`HARD/SOFT`; không có enum status phiên persistent. Không tạo Actor trưởng nhóm/admin scheduler mới.


## Phân bổ trách nhiệm từ UC đến lớp thiết kế

| UC | Boundary | Control | Entity, dữ liệu chính và đầu ra |
|---|---|---|---|
| UC-01 | UI-01 → account boundary | RegistrationService | ACCOUNT/DATA_SCOPE/USER_PROFILE → xác nhận đăng ký, không phiên |
| UC-02 | UI-02/Shell → auth boundary | AuthenticationService | ACCOUNT/ACCESS_SESSION → SessionView hoặc yêu cầu đăng nhập |
| UC-03 | UI-03 → ProfileController và scope boundary | ProfileService/WorkspaceScopeService | USER_PROFILE/USER_CONSTRAINT/PROFILE_SCOPE_GRANT [BT-R01] → hồ sơ chính chủ/ScopeSelection |
| UC-04 | UI-04 → GroupController | GroupService/MembershipService | FAMILY_GROUP/GROUP_MEMBER/GROUP_INVITATION → nhóm hoặc lời mời hiện hành |
| UC-05 | UI-05/06 → ShoppingController | ShoppingService | SHOPPING_LIST/SHOPPING_ITEM; NOTIFICATION khi phân công → danh sách và phiên bản |
| UC-06 | UI-07 → ShoppingController | ShoppingService → InventoryService | PURCHASE_TRANSACTION/PURCHASE_LINE/INVENTORY_LOT/STOCK_CHANGE/INVENTORY_MOVEMENT → một receipt mới hoặc replay |
| UC-07 | UI-08/09/10 → InventoryController/InboxController | InventoryService/InboxService | INVENTORY_LOT/INVENTORY_MOVEMENT và inbox → LotView, UseProposal, receipt hoặc đích được phép |
| UC-08 | UI-11 → MealPlanController | MealPlanningService | MEAL_PLAN/MEAL_SLOT/MEAL_DISH → kế hoạch đã lưu, không biến động tồn |
| UC-09 | UI-12 → MissingGenerationController | MissingGenerationService → port TV2 | MEAL_PLAN/MISSING_GENERATION/SHOPPING_ITEM → preview và receipt |
| UC-10 | UI-13 → RecipeController | RecipeService | RECIPE/RECIPE_VERSION và kho chỉ đọc → dữ liệu có/thiếu theo khẩu phần |
| UC-11 | UI-14 → RecipeController | AIRecipeFacade/AIRecipeContextService/RecipeValidationService | AI_REQUEST/AI_CANDIDATE → chỉ ứng viên qua hậu kiểm; provider là biên ngoài |
| UC-12 | UI-14/15 → RecipeController | RecipeCollectionService | RECIPE_FAVORITE/RECIPE_POPULAR_MARK/RECIPE → cờ đúng khóa hoặc bản cá nhân |
| UC-13 | UI-16 → ReportController | ReportQueryService | Chứng từ mua, ledger và V_LOT_BALANCE → ReportView, không lưu bảng thống kê mới |
| UC-14 | UI-17/18 → CatalogController/RecipeLibraryController/ModerationController | CatalogAdminService/RecipeLibraryService/ModerationService | CATALOG/RECIPE_VERSION/MODERATION_CASE/AUDIT_EVENT → bản ghi mới hoặc vụ đã xử lý |
| UC-15 | UI-19 → AdminAccountController | AdminAccountService | ACCOUNT/ACCESS_SESSION/FAMILY_GROUP/GROUP_MEMBER → trạng thái đích, giữ lịch sử |
| UC-16 | UI-20 → MonitoringController | MonitoringService | OPERATION_SAMPLE/SYSTEM_ALERT/ALERT_ACTION và Reader TV2/3 → tín hiệu đã lọc |
| INT-01 | Scheduler nội bộ, không HTTP/Actor | ExpiryReminderService | REMINDER_TASK/REMINDER_RUN/EXPIRY_REMINDER/NOTIFICATION_RECIPIENT → inbox hoặc retry |

`CATALOG` là tên nhóm dữ liệu, không phải bảng mới: FOOD_CATEGORY, STANDARD_FOOD, MEASUREMENT_UNIT, UNIT_CONVERSION, DIETARY_RULE và FOOD_RULE. `DATA_SCOPE` là ranh giới đối tượng; một `FAMILY_GROUP` dùng chung PK của scope nhóm, không tạo kế thừa lớp theo khóa SQL. Xem [CSDL §5](../../Thiet_Ke_Co_So_Du_Lieu.md) để tra FK/index hiện có, [quy tắc áp dụng riêng cho bản thử](Quyet_Dinh.md#dong-bo) (`[BT-R01]`, `[BT-R02]`: 47 bảng CSDL gốc + `AI_REQUEST_RULE` + `AI_REQUEST_EXCLUDED_FOOD` = 49 bảng bản thử; cột `grant_version`, `membership_version` ở `AI_REQUEST_DINER`; `AI_CANDIDATE.instructions` là JSON `string[]`). Các port không nhận entity có password hash vào giao diện, và không tự commit.

## Trạng thái và guard (không thêm cột lưu)

| Đối tượng | Chuyển/dẫn xuất | Guard/tác động |
|---|---|---|
| Account và phiên | `ACTIVE ⇄ LOCKED`; vô hiệu hóa sang `DEACTIVATED`; hiệu lực phiên dẫn xuất | Khóa thu hồi phiên, không chuyển trưởng. Vô hiệu hóa là cuối, bảo vệ admin duy nhất, TX-05 giải quyết tư cách/trưởng/phân công. |
| Lời mời | `PENDING → ACCEPTED/REJECTED/CANCELLED/EXPIRED` | Người nhận phản hồi, trưởng hủy, chỉ `ACCEPTED` hợp lệ tạo tư cách; hết hạn không cấp quyền. |
| ShoppingList/Item | `DRAFT/SHOPPING/COMPLETED`; `UNPURCHASED/PURCHASED`; ẩn độc lập | Cập nhật theo quyền/phiên bản, đã mua không đảo trạng thái hoặc sửa lượng. Mua một phần tách dòng, không dời kho đích. |
| InventoryLot | `VALID/EXPIRING/EXPIRED/USED_UP/DISCARDED` dẫn xuất từ lượng, ngày và sự kiện | Không thêm trạng thái lưu; hết hạn vẫn không tự sinh lãng phí; ghi biến động mới, không sửa ledger cũ. |
| MealPlan | `DRAFT → CONFIRMED`, vẫn sửa được sau xác nhận; ẩn độc lập | Không quay lại DRAFT; chỉ xác nhận sinh danh sách ở UC-09; ẩn giữ lịch sử. |
| ModerationCase | `PENDING → APPROVED/STANDARDIZED/REJECTED` | Kiểm case/target version; handler chưa apply hoặc lỗi audit rollback giữ PENDING. |
| SystemAlert | `OPEN → ACKNOWLEDGED/RESOLVED`, `ACKNOWLEDGED → RESOLVED` | Note-only giữ trạng thái hiện thời. RESOLVED cần chứng cứ; write + audit + version chung TX. |

Dùng bảng guard thay vì nhân bản state diagram cho các đối tượng đơn giản. Các enum/lịch sử ở [H1–H5](Hop_Dong_Noi_Bo.md) và [thiết kế CSDL](../../Thiet_Ke_Co_So_Du_Lieu.md).
