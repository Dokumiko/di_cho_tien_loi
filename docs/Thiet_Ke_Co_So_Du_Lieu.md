# Thiết kế cơ sở dữ liệu — Đi chợ tiện lợi

**Phiên bản:** 1.0 — Thiết kế logic đề xuất  
**Phạm vi:** 16 Use Case, cơ chế nội bộ INT-01; cơ sở dữ liệu quan hệ của một ứng dụng web phân lớp.  
**Đầu ra:** ERD, lược đồ quan hệ, kiểm tra 3NF, toàn vẹn dữ liệu và truy vết kiểm thử.  
**Trạng thái:** Tài liệu thiết kế; chưa phải migration hoặc bằng chứng phần mềm đã chạy.

## 1. Căn cứ và phạm vi

### 1.1. Nguồn và cách vận dụng

| Nguồn trong dự án | Nội dung áp dụng vào thiết kế này |
|---|---|
| `docs/De_Bai.md`, §2–4, Dữ liệu, AI cơ bản | Danh sách → mua → kho → sử dụng; kế hoạch/công thức; báo cáo; một quản trị viên; đơn vị chuẩn; AI chỉ gợi ý từ dữ liệu thực. Không có thanh toán/giao hàng. |
| `docs/# BÁO CÁO MÔ HÌNH HÓA YÊU CẦU.md`, phiên bản 2.1, §2.2–2.3, §4.1–4.18, §5–7 | Bộ mã UC-01–UC-16; FR-01–FR-26; BR-01–BR-12; GT-01–GT-27; Glossary; FURPS+ và ST-01–ST-42. Đây là đặc tả chi tiết hiện hành để cụ thể hóa đề bài. |
| `docs/Thiet_Ke_Kien_Truc.md`, §3–4, §5.1–5.2, §6–7, §9–12 | Một CSDL quan hệ; Repository kho; AI Facade; giao dịch nguyên tử; Scheduler/Inbox nội bộ. Không biến các service/repository thành bảng. |
| `docs/Backlog_Tuan_1.xlsx`, `docs/Bao_Cao_Tuan_1_dichotienloi.docx` | Đối chiếu phạm vi/story của báo cáo tuần 1. Mã truy vết trong tài liệu này theo bộ UC/ST hiện hành ở báo cáo Markdown, không tự tạo bộ UC thứ hai. |
| `slide/07-Data Modeling.pdf`, slide 2, 5–8, 25–40, 43–60 | Đi từ yêu cầu/lớp persistent đến thực thể; phân biệt mô hình khái niệm–logic–vật lý; ánh xạ association thành FK, M:N thành bảng nối; phân tích phụ thuộc hàm, loại phụ thuộc bộ phận/bắc cầu đến 3NF. |
| `slide/06-Class Design.pdf`, mục Identifying Design Classes, Entity Classes, Multiplicity | Một thực thể có trách nhiệm tập trung; xác định tính bắt buộc/tùy chọn của quan hệ. Không suy ra một bảng cho mọi lớp boundary/control/DTO. |
| `practice/Bai tap 04_MaSinhVien_HoTenSinhVien.docx`, §5.3.1.1–5.3.1.4 | Ánh xạ entity, tách đối tượng đầu/chi tiết, phân biệt DTO với persistent object, chia sơ đồ theo nhóm để đọc được. Không sao chép nghiệp vụ, tên lớp hay phần mẫu chưa hoàn thiện của AIMS. |
| `AGENTS.md`, §2–6 | Giải pháp nhỏ nhất đủ dùng, truy vết rõ, dữ liệu riêng tư, transaction và kiểm thử từ yêu cầu; không thêm cơ chế enterprise. |

**Nhãn:** `[ĐB]` yêu cầu đề bài; `GT-xx` giả định đã có trong báo cáo; `[ĐX]` lựa chọn thiết kế ở tài liệu này, không phải yêu cầu gốc. Tên bảng/cột, kiểu dữ liệu, khóa và cách khóa transaction dưới đây đều là lựa chọn thiết kế `[ĐX]` để thực hiện các yêu cầu đã dẫn.

### 1.2. Đối chiếu trước khi thiết kế

Các điểm dễ hiểu sai được xử lý công khai, không sửa âm thầm tài liệu nguồn:

1. Kiến trúc §2.2 nói đổi phạm vi không di chuyển dữ liệu: áp dụng **chuyển ngữ cảnh UC-03**. Riêng **chia sẻ danh sách UC-05** thực sự đổi phạm vi theo GT-25, chỉ trước giao dịch mua. Hai hành vi không đồng nhất.
2. Mua một phần phải có phần **Đã mua và Chưa mua** (UC-05 A7, UC-06 A1), không chỉ một dòng tổng có cờ “mua một phần”. Thiết kế tách dòng thực tế, mỗi phần mua gắn đúng một lô.
3. UC-06 bắt hạn không trước ngày mua; UC-07 cho nhập lô quá hạn để đối soát sau xác nhận. Vì vậy **không đặt CHECK cấm mọi lô quá hạn** ở bảng lô.
4. BR-02 đòi đơn vị chuẩn khi ghi lượng; GT-19 cho giữ văn bản đơn vị lạ để kiểm duyệt. Đơn vị lạ chỉ là nội dung chưa chuẩn hóa, **không là FK đơn vị hợp lệ**, không tự vào kho hoặc phép quy đổi.
5. GT-18 chỉ lưu AI thành **công thức cá nhân khi chọn lưu**; UC-08 vẫn cho chọn ứng viên AI vào kế hoạch. Kế hoạch có thể tham chiếu ứng viên đã hậu kiểm, không buộc tạo một công thức cá nhân ngầm.
6. Kiến trúc chưa có class diagram chi tiết. Mục 2 bổ sung ánh xạ các khái niệm persistent của Glossary, không giả định đã tồn tại lớp code hoặc thiết kế lớp đầy đủ.

### 1.3. Phân tầng phạm vi

- **Core/Must:** tài khoản, phạm vi/nhóm, danh sách, mua–kho, danh mục/đơn vị/công thức, hồ sơ ràng buộc, AI cơ bản, kế hoạch, nhắc hạn, phân quyền và nhật ký cần thiết.
- **Should/Could đã có trong yêu cầu:** sinh danh sách thiếu, tìm/lọc, bộ sưu tập/cờ phổ biến, báo cáo, kiểm duyệt, số liệu giám sát. Thiết kế vẫn bao phủ; triển khai theo ưu tiên của backlog, không coi tất cả là bắt buộc cùng một sprint.
- **Ngoài phạm vi:** thanh toán, siêu thị, giao hàng, OCR, dự đoán tiêu thụ, tính calo chuyên dụng, microservices, message broker. Bộ ví dụ AI-T01–AI-T08 có thể lưu dưới dạng fixture ẩn danh của bộ test, không cần hệ thống quản trị thí nghiệm riêng.

## 2. Từ khái niệm persistent đến mô hình dữ liệu

| Khái niệm/lớp persistent đề xuất | Glossary / trách nhiệm | Bảng hoặc phép ánh xạ |
|---|---|---|
| Account, Profile, Scope, FamilyGroup | GL-06, GL-12, GL-29–30: định danh, hồ sơ, chủ sở hữu dữ liệu, thành viên | ACCOUNT, USER_PROFILE, DATA_SCOPE, FAMILY_GROUP, GROUP_MEMBER; không có bảng “Người nội trợ” riêng |
| StandardFood, FoodCategory, MeasurementUnit | GL-15–17, GL-22: từ điển và đơn vị tương thích | STANDARD_FOOD, FOOD_CATEGORY, MEASUREMENT_UNIT, UNIT_CONVERSION |
| ShoppingList, ShoppingItem, Purchase | GL-08, GL-13–14: nhu cầu và phần thực mua | SHOPPING_LIST, SHOPPING_ITEM, PURCHASE_TRANSACTION, PURCHASE_LINE |
| InventoryLot, StockChange | GL-09–10, GL-18–21: lô và lần biến động nhiều lô | INVENTORY_LOT, STOCK_CHANGE, INVENTORY_MOVEMENT |
| Recipe, RecipeVersion, RecipeIngredient | GL-25: danh tính và nội dung công thức có phiên bản | RECIPE, RECIPE_VERSION, RECIPE_INGREDIENT, RECIPE_STEP |
| MealPlan, MealSlot, MealDish | GL-23–24: lịch bữa và món/khẩu phần | MEAL_PLAN, MEAL_SLOT, MEAL_DISH |
| Favorite, PopularMark | GL-27–28, GL-46: quan hệ theo người/phạm vi | Hai bảng nối, không phải thuộc tính toàn cục của công thức |
| DietaryRule, UserConstraint, Candidate | GL-32–33: ràng buộc và ứng viên hậu kiểm | DIETARY_RULE, USER_CONSTRAINT, AI_REQUEST, AI_CANDIDATE và các dòng nguyên liệu |
| Notification, ExpiryReminder | GL-38, GL-41: sự kiện nhắc và từng người nhận | NOTIFICATION, NOTIFICATION_RECIPIENT, EXPIRY_REMINDER |
| MissingIngredients, InventoryBalance | GL-26: kết quả theo kho/ngày nấu | Truy vấn/DTO; **không** là tồn kho hoặc bảng giữ chỗ |
| Facade, Repository, Scheduler, Controller | GL-31, GL-40, kiến trúc §4 | Thành phần xử lý, không có bảng cùng tên chỉ để biểu diễn lớp |

Tách quan hệ M:N bằng bảng nối (thành viên, thành phần, yêu thích, thẻ ràng buộc, người nhận). Không dùng cascade chỉ vì quan hệ có vẻ composition: lịch sử mua, kho và kế hoạch phải được giữ theo GT-12/GT-26.

## 3. Quy ước lược đồ

- Tên bảng/cột ASCII; nhãn UI tiếng Việt theo Glossary. `PK` là khóa chính; `FK` là khóa ngoại; `UQ` là khóa duy nhất; dấu `?` sau kiểu nghĩa là **NULL được phép**, các cột khác **NOT NULL**.
- `id` = UUID; `str` = chuỗi Unicode có giới hạn, tên tối đa 200 ký tự, mã 64, idempotency key 128 `[ĐX]`; `text` = văn bản; `int` = số nguyên; `bool` = boolean; `qty` = NUMERIC(18,6); `factor` = NUMERIC(24,12); `date` = ngày; `time` = timestamp có múi giờ. Hash dùng chuỗi theo thuật toán, không áp giới hạn 64 cho password hash.
- `version_no int` mặc định 1, CHECK >= 1, tăng mỗi cập nhật đối tượng; `revision_no` là phiên bản **nội dung bất biến**, không phải optimistic version. Ngày nghiệp vụ dùng Asia/Ho_Chi_Minh, timestamp lưu UTC.
- Mọi lượng nhập/khẩu phần > 0; delta tồn khác 0; hệ số > 0; số lần thử/số đếm/thời gian phản hồi >= 0. Không dùng float để cộng định lượng. `[ĐX]` Tính trung gian bằng decimal độ chính xác cao; khi ghi lượng, làm tròn một lần đến 6 chữ số thập phân và hiển thị lượng chốt. Lượng dương nhỏ đến mức làm tròn thành 0 hoặc vượt NUMERIC phải bị từ chối, không mất âm thầm. Dòng mua và movement nhập dùng cùng lượng đã chốt; tính thiếu làm tròn lên ở độ chính xác lưu để không báo đủ do làm tròn xuống.
- Email/tên đăng nhập/mã chuẩn được chuẩn hóa trước UQ (trim, quy tắc hoa thường thống nhất). Tên hiển thị không phải khóa trừ khi ghi UQ. Tìm không dấu theo ST-18 là hàm/index tìm kiếm, không thay đổi tên lưu.
- FK mặc định `ON DELETE RESTRICT`, `ON UPDATE RESTRICT`. Ngoại lệ xóa có kiểm soát ở mục 8.4. Quan hệ có NULL là tùy chọn, không có nghĩa bỏ qua kiểm tra quyền.
- Các FK ghép và UQ được liệt kê sau mỗi bảng. Miền trạng thái dùng CHECK hoặc lookup cố định, không tạo một bảng trạng thái tổng quát cho mọi thực thể.
- Không lưu `scope_id` lặp trên từng bảng con nếu có thể truy qua cha; **FK tồn tại không chứng minh có quyền hoặc cùng phạm vi**. Quy tắc liên bảng phải được kiểm tra trong transaction ở mục 8.

## 4. ERD

Sơ đồ chia thành sáu view của **cùng một lược đồ**; thực thể lặp ở các view là cùng bảng, không phải bản sao. Các hộp liệt kê PK và FK chính; một số FK người tạo/người xử lý và liên kết phụ được lược khỏi view để dễ đọc, danh sách đầy đủ ở mục 5. Ký hiệu chân quạ: `||` đúng một, `o|` không hoặc một, `o{` không hoặc nhiều. Đường nét liền khi FK tham gia PK (quan hệ định danh), nét đứt cho FK không thuộc PK theo slide 07; không mặc nhiên suy ra cascade delete. Các điều kiện “ít nhất một dòng khi xác nhận” là invariant transaction, không ép cho trạng thái nháp/chưa commit bằng một FK đơn lẻ.

### 4.1. Tài khoản, phạm vi và nhóm

```plantuml
@startuml
title Tài khoản, phạm vi và nhóm
!pragma layout smetana
hide methods
hide stereotypes
skinparam linetype ortho
skinparam shadowing false
skinparam defaultFontSize 12
entity "ACCOUNT" as ACCOUNT {
  * account_id : id <<PK>>
}
entity "USER_PROFILE" as USER_PROFILE {
  * account_id : id <<PK, FK>>
}
entity "ACCESS_SESSION" as ACCESS_SESSION {
  * session_id : id <<PK>>
  * account_id : id <<FK>>
}
entity "DATA_SCOPE" as DATA_SCOPE {
  * scope_id : id <<PK>>
    personal_owner_id : id? <<FK>>
}
entity "FAMILY_GROUP" as FAMILY_GROUP {
  * group_id : id <<PK, FK>>
}
entity "GROUP_MEMBER" as GROUP_MEMBER {
  * group_id : id <<PK, FK>>
  * account_id : id <<PK, FK>>
}
entity "GROUP_INVITATION" as GROUP_INVITATION {
  * invitation_id : id <<PK>>
  * group_id : id <<FK>>
  * recipient_id : id <<FK>>
}
entity "USER_CONSTRAINT" as USER_CONSTRAINT {
  * constraint_id : id <<PK>>
  * account_id : id <<FK>>
    rule_id : id? <<FK>>
}
entity "PROFILE_SCOPE_GRANT" as PROFILE_SCOPE_GRANT {
  * account_id : id <<PK, FK>>
  * scope_id : id <<PK, FK>>
}
entity "DIETARY_RULE" as DIETARY_RULE {
  * rule_id : id <<PK>>
}
ACCOUNT ||--o| USER_PROFILE : account_id
ACCOUNT ||..o{ ACCESS_SESSION : account_id
ACCOUNT |o..o| DATA_SCOPE : personal_owner_id
DATA_SCOPE ||--o| FAMILY_GROUP : group_id
FAMILY_GROUP ||--o{ GROUP_MEMBER : group_id
ACCOUNT ||--o{ GROUP_MEMBER : account_id
FAMILY_GROUP ||..o{ GROUP_INVITATION : group_id
ACCOUNT ||..o{ GROUP_INVITATION : recipient_id
ACCOUNT ||..o{ USER_CONSTRAINT : account_id
DIETARY_RULE |o..o{ USER_CONSTRAINT : rule_id
ACCOUNT ||--o{ PROFILE_SCOPE_GRANT : account_id
DATA_SCOPE ||--o{ PROFILE_SCOPE_GRANT : scope_id
@enduml
```

### 4.2. Danh mục, đơn vị và ràng buộc

```plantuml
@startuml
title Danh mục, đơn vị và ràng buộc
!pragma layout smetana
hide methods
hide stereotypes
skinparam linetype ortho
skinparam shadowing false
skinparam defaultFontSize 12
entity "FOOD_CATEGORY" as FOOD_CATEGORY {
  * category_id : id <<PK>>
}
entity "STANDARD_FOOD" as STANDARD_FOOD {
  * food_id : id <<PK>>
  * category_id : id <<FK>>
}
entity "MEASUREMENT_UNIT" as MEASUREMENT_UNIT {
  * unit_id : id <<PK>>
}
entity "UNIT_CONVERSION" as UNIT_CONVERSION {
  * conversion_id : id <<PK>>
  * from_unit_id : id <<FK>>
  * to_unit_id : id <<FK>>
}
entity "FOOD_RULE" as FOOD_RULE {
  * food_id : id <<PK, FK>>
  * rule_id : id <<PK, FK>>
}
entity "DIETARY_RULE" as DIETARY_RULE {
  * rule_id : id <<PK>>
    allergen_food_id : id? <<FK>>
    allergen_category_id : id? <<FK>>
}
FOOD_CATEGORY ||..o{ STANDARD_FOOD : category_id
MEASUREMENT_UNIT ||..o{ UNIT_CONVERSION : from_unit_id
MEASUREMENT_UNIT ||..o{ UNIT_CONVERSION : to_unit_id
STANDARD_FOOD ||--o{ FOOD_RULE : food_id
DIETARY_RULE ||--o{ FOOD_RULE : rule_id
STANDARD_FOOD |o..o{ DIETARY_RULE : allergen_food_id
FOOD_CATEGORY |o..o{ DIETARY_RULE : allergen_category_id
@enduml
```

### 4.3. Danh sách, mua và kho

```plantuml
@startuml
title Danh sách, mua và kho
!pragma layout smetana
hide methods
hide stereotypes
skinparam linetype ortho
skinparam shadowing false
skinparam defaultFontSize 12
entity "SHOPPING_LIST" as SHOPPING_LIST {
  * list_id : id <<PK>>
  * scope_id : id <<FK>>
}
entity "SHOPPING_ITEM" as SHOPPING_ITEM {
  * item_id : id <<PK>>
  * list_id : id <<FK>>
    food_id : id? <<FK>>
    category_override_id : id? <<FK>>
  * conversion_id : id <<FK>>
    source_plan_id : id? <<FK>>
}
entity "STOCK_CHANGE" as STOCK_CHANGE {
  * change_id : id <<PK>>
  * scope_id : id <<FK>>
}
entity "PURCHASE_TRANSACTION" as PURCHASE_TRANSACTION {
  * change_id : id <<PK, FK>>
  * list_id : id <<FK>>
}
entity "INVENTORY_LOT" as INVENTORY_LOT {
  * lot_id : id <<PK>>
  * scope_id : id <<FK>>
    food_id : id? <<FK>>
  * category_at_entry_id : id <<FK>>
  * reporting_conversion_id : id <<FK>>
}
entity "PURCHASE_LINE" as PURCHASE_LINE {
  * item_id : id <<PK, FK>>
  * change_id : id <<FK>>
  * lot_id : id <<FK>>
}
entity "INVENTORY_MOVEMENT" as INVENTORY_MOVEMENT {
  * change_id : id <<PK, FK>>
  * lot_id : id <<PK, FK>>
}
entity "MISSING_GENERATION" as MISSING_GENERATION {
  * generation_id : id <<PK>>
  * plan_id : id <<FK>>
    target_list_id : id? <<FK>>
}
entity "DATA_SCOPE" as DATA_SCOPE {
  * scope_id : id <<PK>>
}
entity "MEAL_PLAN" as MEAL_PLAN {
  * plan_id : id <<PK>>
}
entity "STANDARD_FOOD" as STANDARD_FOOD {
  * food_id : id <<PK>>
}
entity "UNIT_CONVERSION" as UNIT_CONVERSION {
  * conversion_id : id <<PK>>
}
DATA_SCOPE ||..o{ SHOPPING_LIST : scope_id
SHOPPING_LIST ||..o{ SHOPPING_ITEM : list_id
STANDARD_FOOD |o..o{ SHOPPING_ITEM : food_id
UNIT_CONVERSION ||..o{ SHOPPING_ITEM : conversion_id
MEAL_PLAN |o..o{ SHOPPING_ITEM : source_plan_id
DATA_SCOPE ||..o{ STOCK_CHANGE : scope_id
STOCK_CHANGE ||--o| PURCHASE_TRANSACTION : change_id
SHOPPING_LIST ||..o{ PURCHASE_TRANSACTION : list_id
DATA_SCOPE ||..o{ INVENTORY_LOT : scope_id
STANDARD_FOOD |o..o{ INVENTORY_LOT : food_id
UNIT_CONVERSION ||..o{ INVENTORY_LOT : reporting_conversion_id
SHOPPING_ITEM ||--o| PURCHASE_LINE : item_id
PURCHASE_TRANSACTION ||..o{ PURCHASE_LINE : change_id
INVENTORY_LOT ||..o| PURCHASE_LINE : lot_id
STOCK_CHANGE ||--o{ INVENTORY_MOVEMENT : change_id
INVENTORY_LOT ||--o{ INVENTORY_MOVEMENT : lot_id
MEAL_PLAN ||..o{ MISSING_GENERATION : plan_id
SHOPPING_LIST |o..o{ MISSING_GENERATION : target_list_id
@enduml
```

### 4.4. Công thức và kế hoạch

```plantuml
@startuml
title Công thức và kế hoạch
!pragma layout smetana
hide methods
hide stereotypes
skinparam linetype ortho
skinparam shadowing false
skinparam defaultFontSize 12
entity "RECIPE" as RECIPE {
  * recipe_id : id <<PK>>
    owner_scope_id : id? <<FK>>
    source_candidate_id : id? <<FK>>
}
entity "RECIPE_VERSION" as RECIPE_VERSION {
  * recipe_version_id : id <<PK>>
  * recipe_id : id <<FK>>
}
entity "RECIPE_INGREDIENT" as RECIPE_INGREDIENT {
  * recipe_version_id : id <<PK, FK>>
  * ingredient_no : int <<PK>>
  * food_id : id <<FK>>
  * conversion_id : id <<FK>>
}
entity "RECIPE_STEP" as RECIPE_STEP {
  * recipe_version_id : id <<PK, FK>>
  * step_no : int <<PK>>
}
entity "RECIPE_RULE" as RECIPE_RULE {
  * recipe_version_id : id <<PK, FK>>
  * rule_id : id <<PK, FK>>
}
entity "RECIPE_FAVORITE" as RECIPE_FAVORITE {
  * account_id : id <<PK, FK>>
  * recipe_id : id <<PK, FK>>
}
entity "RECIPE_POPULAR_MARK" as RECIPE_POPULAR_MARK {
  * scope_id : id <<PK, FK>>
  * recipe_id : id <<PK, FK>>
}
entity "MEAL_PLAN" as MEAL_PLAN {
  * plan_id : id <<PK>>
  * scope_id : id <<FK>>
}
entity "MEAL_SLOT" as MEAL_SLOT {
  * slot_id : id <<PK>>
  * plan_id : id <<FK>>
}
entity "MEAL_DISH" as MEAL_DISH {
  * dish_id : id <<PK>>
  * slot_id : id <<FK>>
    recipe_version_id : id? <<FK>>
    candidate_id : id? <<FK>>
}
entity "ACCOUNT" as ACCOUNT {
  * account_id : id <<PK>>
}
entity "AI_CANDIDATE" as AI_CANDIDATE {
  * candidate_id : id <<PK>>
}
entity "DATA_SCOPE" as DATA_SCOPE {
  * scope_id : id <<PK>>
}
entity "DIETARY_RULE" as DIETARY_RULE {
  * rule_id : id <<PK>>
}
entity "STANDARD_FOOD" as STANDARD_FOOD {
  * food_id : id <<PK>>
}
entity "UNIT_CONVERSION" as UNIT_CONVERSION {
  * conversion_id : id <<PK>>
}
DATA_SCOPE |o..o{ RECIPE : owner_scope_id
AI_CANDIDATE |o..o{ RECIPE : source_candidate_id
RECIPE ||..o{ RECIPE_VERSION : recipe_id
RECIPE_VERSION ||--o{ RECIPE_INGREDIENT : recipe_version_id
STANDARD_FOOD ||..o{ RECIPE_INGREDIENT : food_id
UNIT_CONVERSION ||..o{ RECIPE_INGREDIENT : conversion_id
RECIPE_VERSION ||--o{ RECIPE_STEP : recipe_version_id
RECIPE_VERSION ||--o{ RECIPE_RULE : recipe_version_id
DIETARY_RULE ||--o{ RECIPE_RULE : rule_id
ACCOUNT ||--o{ RECIPE_FAVORITE : account_id
RECIPE ||--o{ RECIPE_FAVORITE : recipe_id
DATA_SCOPE ||--o{ RECIPE_POPULAR_MARK : scope_id
RECIPE ||--o{ RECIPE_POPULAR_MARK : recipe_id
DATA_SCOPE ||..o{ MEAL_PLAN : scope_id
MEAL_PLAN ||..o{ MEAL_SLOT : plan_id
MEAL_SLOT ||..o{ MEAL_DISH : slot_id
RECIPE_VERSION |o..o{ MEAL_DISH : recipe_version_id
AI_CANDIDATE |o..o{ MEAL_DISH : candidate_id
@enduml
```

### 4.5. AI và hậu kiểm

```plantuml
@startuml
title AI và hậu kiểm
!pragma layout smetana
hide methods
hide stereotypes
skinparam linetype ortho
skinparam shadowing false
skinparam defaultFontSize 12
entity "AI_REQUEST" as AI_REQUEST {
  * request_id : id <<PK>>
  * scope_id : id <<FK>>
}
entity "AI_REQUEST_DINER" as AI_REQUEST_DINER {
  * request_id : id <<PK, FK>>
  * account_id : id <<PK, FK>>
}
entity "AI_CANDIDATE" as AI_CANDIDATE {
  * candidate_id : id <<PK>>
  * request_id : id <<FK>>
    fallback_recipe_version_id : id? <<FK>>
}
entity "AI_CANDIDATE_INGREDIENT" as AI_CANDIDATE_INGREDIENT {
  * candidate_id : id <<PK, FK>>
  * ingredient_no : int <<PK>>
    food_id : id? <<FK>>
    conversion_id : id? <<FK>>
}
entity "ACCOUNT" as ACCOUNT {
  * account_id : id <<PK>>
}
entity "DATA_SCOPE" as DATA_SCOPE {
  * scope_id : id <<PK>>
}
entity "RECIPE_VERSION" as RECIPE_VERSION {
  * recipe_version_id : id <<PK>>
}
entity "STANDARD_FOOD" as STANDARD_FOOD {
  * food_id : id <<PK>>
}
entity "UNIT_CONVERSION" as UNIT_CONVERSION {
  * conversion_id : id <<PK>>
}
entity "DIETARY_RULE" as DIETARY_RULE {
  * rule_id : id <<PK>>
}
entity "AI_REQUEST_RULE" as AI_REQUEST_RULE {
  * request_id : id <<PK,FK>>
  * rule_id : id <<PK,FK>>
  --
  * strength : str
}
entity "AI_REQUEST_EXCLUDED_FOOD" as AI_REQUEST_EXCLUDED_FOOD {
  * request_id : id <<PK,FK>>
  * food_id : id <<PK,FK>>
}
AI_REQUEST ||--o{ AI_REQUEST_RULE : request_id
DIETARY_RULE ||--o{ AI_REQUEST_RULE : rule_id
AI_REQUEST ||--o{ AI_REQUEST_EXCLUDED_FOOD : request_id
STANDARD_FOOD ||--o{ AI_REQUEST_EXCLUDED_FOOD : food_id
DATA_SCOPE ||..o{ AI_REQUEST : scope_id
AI_REQUEST ||--o{ AI_REQUEST_DINER : request_id
ACCOUNT ||--o{ AI_REQUEST_DINER : account_id
AI_REQUEST ||..o{ AI_CANDIDATE : request_id
RECIPE_VERSION |o..o{ AI_CANDIDATE : fallback_recipe_version_id
AI_CANDIDATE ||--o{ AI_CANDIDATE_INGREDIENT : candidate_id
STANDARD_FOOD |o..o{ AI_CANDIDATE_INGREDIENT : food_id
UNIT_CONVERSION |o..o{ AI_CANDIDATE_INGREDIENT : conversion_id
@enduml
```

### 4.6. Thông báo, kiểm duyệt và giám sát

```plantuml
@startuml
title Thông báo, kiểm duyệt và giám sát
!pragma layout smetana
hide methods
hide stereotypes
skinparam linetype ortho
skinparam shadowing false
skinparam defaultFontSize 12
entity "NOTIFICATION" as NOTIFICATION {
  * notification_id : id <<PK>>
    invitation_id : id? <<FK>>
    item_id : id? <<FK>>
}
entity "NOTIFICATION_RECIPIENT" as NOTIFICATION_RECIPIENT {
  * notification_id : id <<PK, FK>>
  * account_id : id <<PK, FK>>
}
entity "EXPIRY_REMINDER" as EXPIRY_REMINDER {
  * notification_id : id <<PK, FK>>
  * lot_id : id <<FK>>
}
entity "REMINDER_TASK" as REMINDER_TASK {
  * lot_id : id <<PK, FK>>
}
entity "REMINDER_RUN" as REMINDER_RUN {
  * run_id : id <<PK>>
}
entity "MODERATION_CASE" as MODERATION_CASE {
  * case_id : id <<PK>>
    scope_id : id? <<FK>>
    normalized_food_id : id? <<FK>>
    normalized_unit_id : id? <<FK>>
    normalized_rule_id : id? <<FK>>
}
entity "AUDIT_EVENT" as AUDIT_EVENT {
  * audit_id : id <<PK>>
    scope_id : id? <<FK>>
}
entity "OPERATION_SAMPLE" as OPERATION_SAMPLE {
  * sample_id : id <<PK>>
}
entity "SYSTEM_ALERT" as SYSTEM_ALERT {
  * alert_id : id <<PK>>
}
entity "ALERT_ACTION" as ALERT_ACTION {
  * action_id : id <<PK>>
  * alert_id : id <<FK>>
}
entity "ACCOUNT" as ACCOUNT {
  * account_id : id <<PK>>
}
entity "DATA_SCOPE" as DATA_SCOPE {
  * scope_id : id <<PK>>
}
entity "GROUP_INVITATION" as GROUP_INVITATION {
  * invitation_id : id <<PK>>
}
entity "INVENTORY_LOT" as INVENTORY_LOT {
  * lot_id : id <<PK>>
}
entity "SHOPPING_ITEM" as SHOPPING_ITEM {
  * item_id : id <<PK>>
}
GROUP_INVITATION |o..o| NOTIFICATION : invitation_id
SHOPPING_ITEM |o..o{ NOTIFICATION : item_id
NOTIFICATION ||--o{ NOTIFICATION_RECIPIENT : notification_id
ACCOUNT ||--o{ NOTIFICATION_RECIPIENT : account_id
NOTIFICATION ||--o| EXPIRY_REMINDER : notification_id
INVENTORY_LOT ||..o{ EXPIRY_REMINDER : lot_id
INVENTORY_LOT ||--o| REMINDER_TASK : lot_id
DATA_SCOPE |o..o{ MODERATION_CASE : scope_id
DATA_SCOPE |o..o{ AUDIT_EVENT : scope_id
SYSTEM_ALERT ||..o{ ALERT_ACTION : alert_id
@enduml
```

**Các cardinality cần đọc kèm:**

- Mỗi tài khoản người dùng có đúng một scope cá nhân; tài khoản quản trị không được cấp kho tự động. Mỗi scope nhóm có đúng một FAMILY_GROUP. Điều kiện loại scope được bảo vệ ở transaction tạo, không thể hiện đầy đủ bằng chân quạ.
- Một dòng mua có **0 hoặc 1** PURCHASE_LINE; nếu có thì là Đã mua. Mỗi PURCHASE_LINE chỉ tới **đúng một** lô, lô có **0 hoặc 1** dòng mua nguồn (0 khi nhập thủ công).
- Một STOCK_CHANGE có 1..N INVENTORY_MOVEMENT khi commit, có thể tác động nhiều lô. PURCHASE_TRANSACTION là phần mở rộng 1:1 của STOCK_CHANGE loại PURCHASE_IN.
- Công thức thư viện có owner NULL; công thức riêng có một scope cá nhân. MEAL_DISH tham chiếu **XOR** phiên bản công thức hoặc ứng viên AI đã hậu kiểm.
- Một thông báo có 1..N người nhận lúc tạo thành công; thông báo nhắc hạn có đúng một EXPIRY_REMINDER. Thông báo phân công/lời mời không có dòng nhắc hạn.

## 5. Lược đồ quan hệ và từ điển dữ liệu

### 5.1. Tài khoản, phạm vi, hồ sơ và nhóm

```text
ACCOUNT(
  account_id id, username str, email str, password_hash text,
  system_role str, status str, created_at time, version_no int
)
PK(account_id); UQ(username); UQ(email).

USER_PROFILE(
  account_id id, display_name str, last_scope_id id?,
  constraints_confirmed_at time?, version_no int
)
PK(account_id).
FK(account_id) -> ACCOUNT(account_id).
FK(last_scope_id) -> DATA_SCOPE(scope_id).

ACCESS_SESSION(
  session_id id, account_id id, token_hash text,
  created_at time, expires_at time, revoked_at time?
)
PK(session_id); UQ(token_hash).
FK(account_id) -> ACCOUNT(account_id).

DATA_SCOPE(
  scope_id id, scope_type str, personal_owner_id id?,
  inventory_version int, version_no int
)
PK(scope_id); UQ(personal_owner_id) WHERE personal_owner_id IS NOT NULL.
FK(personal_owner_id) -> ACCOUNT(account_id).

FAMILY_GROUP(
  group_id id, name str, description text?, status str,
  created_by id, created_at time, version_no int
)
PK(group_id).
FK(group_id) -> DATA_SCOPE(scope_id).
FK(created_by) -> ACCOUNT(account_id).

GROUP_MEMBER(
  group_id id, account_id id, membership_status str, is_leader bool,
  joined_at time, left_at time?, version_no int
)
PK(group_id, account_id).
FK(group_id) -> FAMILY_GROUP(group_id).
FK(account_id) -> ACCOUNT(account_id).

GROUP_INVITATION(
  invitation_id id, group_id id, recipient_id id, invited_by id,
  status str, sent_at time, expires_at time, responded_at time?, version_no int
)
PK(invitation_id).
FK(group_id) -> FAMILY_GROUP(group_id).
FK(recipient_id) -> ACCOUNT(account_id).
FK(invited_by) -> ACCOUNT(account_id).

DIETARY_RULE(
  rule_id id, code str, name str, rule_kind str,
  allergen_food_id id?, allergen_category_id id?, evaluator_key str?,
  status str, version_no int
)
PK(rule_id); UQ(code).
FK(allergen_food_id) -> STANDARD_FOOD(food_id).
FK(allergen_category_id) -> FOOD_CATEGORY(category_id).

USER_CONSTRAINT(
  constraint_id id, account_id id, rule_id id?, raw_text text?,
  strength str, version_no int
)
PK(constraint_id); UQ(account_id, rule_id) WHERE rule_id IS NOT NULL.
FK(account_id) -> ACCOUNT(account_id).
FK(rule_id) -> DIETARY_RULE(rule_id).

PROFILE_SCOPE_GRANT(
  account_id id, scope_id id, granted_at time, revoked_at time?, version_no int
)
PK(account_id, scope_id).
FK(account_id) -> ACCOUNT(account_id).
FK(scope_id) -> DATA_SCOPE(scope_id).
```

**Miền và ràng buộc:**

- ACCOUNT.system_role ∈ {USER, ADMIN}; status ∈ {ACTIVE, LOCKED, DEACTIVATED} ↔ Hoạt động/Bị khóa/Đã vô hiệu hóa. Không có hai vai trò tài khoản “nội trợ/thành viên”. UQ có điều kiện trên system_role=ADMIN bảo đảm **tối đa một**; bootstrap tạo **đúng một**, service cấm xóa/khóa/vô hiệu hóa/đổi vai trò quản trị duy nhất. Không nhận ADMIN từ biểu mẫu UC-01/UC-15.
- DATA_SCOPE.scope_type ∈ {PERSONAL, GROUP}; PERSONAL ⇔ personal_owner_id khác NULL; GROUP ⇔ owner NULL và có FAMILY_GROUP chung PK. Tạo account USER + profile + scope cá nhân nguyên tử (UC-01). `last_scope_id` chỉ là lựa chọn gần nhất; mất quyền thì quay về cá nhân, không coi FK này là quyền.
- `inventory_version` tăng ở **mọi** lần thêm/sửa hạn/vị trí/định danh lô/biến động trong scope; dùng kiểm tra snapshot kho ở UC-09/UC-11, bao gồm cả lô mới (tránh chỉ kiểm tra version của các lô cũ).
- FAMILY_GROUP.status ∈ {ACTIVE, INACTIVE}; GROUP_MEMBER.membership_status ∈ {ACTIVE, LEFT, REMOVED}. UQ(group_id) WHERE is_leader=true AND membership_status=ACTIVE bảo đảm tối đa một trưởng nhóm; transaction bắt buộc đúng một khi nhóm ACTIVE. Trưởng nhóm là thuộc tính của quan hệ thành viên, không lưu lặp leader_id ở FAMILY_GROUP.
- Thành viên tái tham gia cập nhật joined_at cho lần tham gia hiện hành; lịch sử rời/tái tham gia ở AUDIT_EVENT. Khi vô hiệu hóa trưởng nhóm, chọn thành viên có membership ACTIVE và account ACTIVE sớm nhất theo joined_at, hòa thì account_id; không ai còn hợp lệ thì INACTIVE. Khi tài khoản chỉ LOCKED, chặn sử dụng phiên nhưng không tự biến thành DEACTIVATED.
- GROUP_INVITATION.status ∈ {PENDING, ACCEPTED, REJECTED, CANCELLED, EXPIRED}; CHECK expires_at > sent_at; tối đa một PENDING cho (group_id, recipient_id). Trước mời mới, xử lý lời mời hết hạn và kiểm tra người chưa là thành viên. Chấp nhận chỉ đúng người nhận, còn hạn, account/nhóm hoạt động; thêm membership và đổi status trong cùng transaction. 7 ngày là `[ĐX]` của GT-21, không phải hằng số khóa cứng của schema.
- ACCESS_SESSION: expires_at > created_at; token ngẫu nhiên chỉ lưu hash; logout thu hồi phiên; mọi request kiểm tra trạng thái ACCOUNT. Không lưu mật khẩu thô hay chuỗi xác nhận mật khẩu.
- DIETARY_RULE.rule_kind ∈ {ALLERGEN, DIET, TASTE}; allergen target thực phẩm hoặc danh mục không đồng thời; evaluator_key là mã bộ kiểm tra được lập trình cho chế độ ăn/khẩu vị, **không phải SQL/script do quản trị nhập để thực thi**. Dữ liệu rule thiếu tiêu chí xác minh phải được coi chưa xác minh. Không thêm tính calo chuyên dụng.
- USER_CONSTRAINT: strength ∈ {HARD, SOFT}; rule_id hoặc raw_text phải có; nếu chưa khớp rule thì giữ nguyên raw_text. ALLERGEN luôn HARD. Dị ứng/ràng buộc cứng chưa chuẩn hóa chặn kết luận an toàn, không bỏ qua. `constraints_confirmed_at` chỉ là xác nhận thông tin của người dùng, không là chứng nhận y tế; hồ sơ rỗng cũng không chứng minh không dị ứng.
- `[ĐX]` PROFILE_SCOPE_GRANT lưu căn cứ cho phép **bộ hậu kiểm** sử dụng tập ràng buộc tối thiểu của người ăn trong scope nhóm theo GT-15/NFR-06. Người đó phải còn là thành viên hoạt động, grant chưa thu hồi; không cho thành viên nhóm đọc toàn bộ hồ sơ. Đây là làm rõ quyền trong UC-03, không thêm UC chia sẻ hồ sơ mới. Khi chưa có đồng ý thì yêu cầu người ăn xác nhận/bổ sung, không mặc định membership là đồng ý. Người dùng luôn dùng được hồ sơ của chính mình.

### 5.2. Danh mục và quy đổi bất biến

```text
FOOD_CATEGORY(
  category_id id, code str, name str, storage_guide text?, status str, version_no int
)
PK(category_id); UQ(code).

STANDARD_FOOD(
  food_id id, category_id id, code str, name str,
  storage_guide text?, safety_reviewed bool, status str, version_no int
)
PK(food_id); UQ(code).
FK(category_id) -> FOOD_CATEGORY(category_id).

MEASUREMENT_UNIT(
  unit_id id, code str, name str, dimension_code str,
  status str, version_no int, owner_scope_id id?
)
PK(unit_id); UQ(code).
FK(owner_scope_id) -> DATA_SCOPE(scope_id).
UQ(owner_scope_id, LOWER(name)) khi owner_scope_id khác NULL.

UNIT_CONVERSION(
  conversion_id id, from_unit_id id, to_unit_id id,
  revision_no int, factor factor, created_at time, enabled bool, version_no int
)
PK(conversion_id); UQ(from_unit_id, to_unit_id, revision_no).
FK(from_unit_id) -> MEASUREMENT_UNIT(unit_id).
FK(to_unit_id) -> MEASUREMENT_UNIT(unit_id).

FOOD_RULE(
  food_id id, rule_id id, assessment str, evidence_note text?, version_no int
)
PK(food_id, rule_id).
FK(food_id) -> STANDARD_FOOD(food_id).
FK(rule_id) -> DIETARY_RULE(rule_id).
```

- Danh mục/thực phẩm/đơn vị/rule có status ∈ {ACTIVE, INACTIVE}, đúng GT-18. Tên hiển thị không cần duy nhất toàn hệ thống; chuẩn hóa và cảnh báo tên trùng trong UC-14, code là định danh duy nhất.
- dimension_code dùng MASS, VOLUME và các nhóm đếm **không quy đổi chéo** như COUNT_PIECE, COUNT_BUNCH, COUNT_PACK `[ĐX]`. Không dùng một nhóm OTHER/COUNT chung để suy diễn mọi đơn vị đếm đổi được cho nhau.
- Chỉ cho from/to cùng đại lượng và có tỷ lệ được duyệt. Danh mục UNIT_CONVERSION có thể chứa nhiều đích cho một đơn vị (ví dụ g→kg và g→g). Riêng FK conversion dùng để lưu định lượng dòng/lô/nguyên liệu phải chọn **đích chuẩn**: g cho MASS, ml cho VOLUME, chính đơn vị đếm đối với quả/bó/gói; có bản quy đổi **đồng nhất** from=to với factor=1. Không đổi gói/bó/quả sang kg, kể cả hai tên tình cờ có ánh xạ không được GT-06 cho phép.
- `q_standard = q_input × factor`. Mỗi dòng nghiệp vụ trỏ `conversion_id`, từ đó suy ra cả đơn vị nhập và đơn vị chuẩn. **Không lưu lại factor/unit_name/base_quantity trên từng dòng.** UNIT_CONVERSION đã tham chiếu không sửa from/to/revision/factor. Thay tỷ lệ tạo revision mới, tắt enabled bản cũ (vẫn đọc được lịch sử). UQ(from_unit_id, to_unit_id) WHERE enabled=true; không có hai tỷ lệ hiện hành. Thay đại lượng hay ý nghĩa đơn vị phải tạo đơn vị mới, không đổi nghĩa khóa đã dùng.
- `FOOD_RULE.assessment` ∈ {CONTAINS, COMPATIBLE, INCOMPATIBLE}; CONTAINS cho dị ứng, hai giá trị còn lại cho luật phù hợp. Không có dòng/không có bằng chứng = **UNKNOWN**, không phải COMPATIBLE. `safety_reviewed` không được LLM tự gán; bộ hậu kiểm vẫn kiểm tra hồ sơ, thành phần và các luật cụ thể. Khi danh mục/rule đổi, đánh giá lại ứng viên, không dùng dấu xác minh cũ làm giấy phép vĩnh viễn.

### 5.3. Danh sách, mua, lô và biến động

```text
SHOPPING_LIST(
  list_id id, scope_id id, created_by id, name str,
  period_type str, start_date date, end_date date,
  status str, is_hidden bool, created_at time, version_no int
)
PK(list_id).
FK(scope_id) -> DATA_SCOPE(scope_id).
FK(created_by) -> ACCOUNT(account_id).

SHOPPING_ITEM(
  item_id id, list_id id, food_id id?, entered_name str,
  category_override_id id?, quantity qty, conversion_id id,
  source_plan_id id?, need_date date?, assigned_to id?,
  is_hidden bool, created_at time, version_no int
)
PK(item_id).
FK(list_id) -> SHOPPING_LIST(list_id).
FK(food_id) -> STANDARD_FOOD(food_id).
FK(category_override_id) -> FOOD_CATEGORY(category_id).
FK(conversion_id) -> UNIT_CONVERSION(conversion_id).
FK(source_plan_id) -> MEAL_PLAN(plan_id).
FK(assigned_to) -> ACCOUNT(account_id).

STOCK_CHANGE(
  change_id id, scope_id id, actor_id id, change_type str,
  idempotency_key str, request_hash text, reason_note text?, occurred_at time
)
PK(change_id); UQ(actor_id, idempotency_key).
FK(scope_id) -> DATA_SCOPE(scope_id).
FK(actor_id) -> ACCOUNT(account_id).

PURCHASE_TRANSACTION(
  change_id id, list_id id
)
PK(change_id).
FK(change_id) -> STOCK_CHANGE(change_id).
FK(list_id) -> SHOPPING_LIST(list_id).

INVENTORY_LOT(
  lot_id id, scope_id id, food_id id?, entered_name str,
  category_at_entry_id id, reporting_conversion_id id,
  expiry_date date, storage_location str, created_by id, created_at time, version_no int
)
PK(lot_id).
FK(scope_id) -> DATA_SCOPE(scope_id).
FK(food_id) -> STANDARD_FOOD(food_id).
FK(category_at_entry_id) -> FOOD_CATEGORY(category_id).
FK(reporting_conversion_id) -> UNIT_CONVERSION(conversion_id).
FK(created_by) -> ACCOUNT(account_id).

PURCHASE_LINE(
  item_id id, change_id id, lot_id id
)
PK(item_id); UQ(lot_id).
FK(item_id) -> SHOPPING_ITEM(item_id).
FK(change_id) -> PURCHASE_TRANSACTION(change_id).
FK(lot_id) -> INVENTORY_LOT(lot_id).
FK(change_id, lot_id) -> INVENTORY_MOVEMENT(change_id, lot_id).

INVENTORY_MOVEMENT(
  change_id id, lot_id id, quantity_delta qty, lot_version_after int
)
PK(change_id, lot_id); UQ(lot_id, lot_version_after).
FK(change_id) -> STOCK_CHANGE(change_id).
FK(lot_id) -> INVENTORY_LOT(lot_id).

MISSING_GENERATION(
  generation_id id, requested_by id, plan_id id, target_list_id id?,
  idempotency_key str, request_hash text, plan_version int,
  inventory_version int, target_version_before int?,
  result_code str, committed_at time
)
PK(generation_id); UQ(requested_by, idempotency_key).
FK(requested_by) -> ACCOUNT(account_id).
FK(plan_id) -> MEAL_PLAN(plan_id).
FK(target_list_id) -> SHOPPING_LIST(list_id).
```

**Danh sách và dòng:**

- SHOPPING_LIST.status ∈ {DRAFT, SHOPPING, COMPLETED} ↔ Đang lập/Đang mua/Hoàn tất. period_type ∈ {DAY, WEEK}; start_date ≤ end_date. DAY bắt start=end; WEEK là khoảng tối đa 7 ngày `[ĐX]`, không bắt tuần phải bắt đầu thứ Hai. Tạo danh sách cần ≥1 dòng hợp lệ; Hoàn tất chỉ khi không còn dòng Chưa mua chưa ẩn. Xóa phần nhu cầu phải xác nhận, không tạo mua giả.
- `food_id` NULL cho tên ngoài danh mục; entered_name bắt buộc để giữ nội dung đã nhập. category_override_id là phân loại người dùng **chọn riêng cho dòng** (ST-09), không phải bản sao bắt buộc của STANDARD_FOOD.category_id. Không override thì lấy danh mục chuẩn, hoặc “Khác” nếu chưa chuẩn. category_at_entry_id là phân loại chốt lúc nhập lô để báo cáo không đổi theo từ điển tương lai.
- Dòng có PURCHASE_LINE ⇒ **Đã mua**, không có ⇒ **Chưa mua**; không lưu cờ cạnh tranh với bằng chứng mua. Mỗi phần mua là một dòng riêng, quantity > 0. Mua 300 trên 500 g: giữ dòng mở quantity=200, tạo dòng mới quantity=300 cùng nguồn và gắn PURCHASE_LINE+lô. Mua đủ thì gắn ngay dòng nguồn; mua vượt thì người dùng xác nhận quantity thực tế trước đóng dòng. Cả tách/cập nhật và nhập kho cùng transaction. Nếu cần nhiều hạn/vị trí thì tách các dòng thực mua và lô riêng, không tự gộp.
- Dòng đã mua không sửa/xóa lượng, thực phẩm, conversion, nguồn hoặc liên kết lô bằng CRUD UC-05. Sửa mua sai đi qua UC-07 và nhật ký điều chỉnh. Có thể ẩn toàn danh sách mà không mất lịch sử.
- Phân công chỉ account ACTIVE, membership ACTIVE cùng group; phạm vi cá nhân không giao người khác. Mọi thành viên hợp lệ vẫn được mua. Khi rời/vô hiệu hóa, gỡ assigned_to ở **dòng chưa mua**, giữ dấu vết cũ ở audit; tăng phiên bản và tạo thông báo khi giao mới.

**Kho và giao dịch:**

- STOCK_CHANGE.change_type ∈ {PURCHASE_IN, MANUAL_IN, USE, EXPIRED_DISCARD, OTHER_DISCARD, CORRECTION}. Ba loại xuất là âm; hai loại nhập là dương; CORRECTION có thể **dương hoặc âm** để sửa lượng nhập thấp/cao, luôn có lý do. Chỉ EXPIRED_DISCARD được tính lãng phí hết hạn; CORRECTION không là mua/sử dụng/lãng phí.
- STOCK_CHANGE là một **lần xác nhận** có thể chứa nhiều lô. Idempotency áp dụng toàn lần xác nhận, không chỉ từng lô; request_hash bao gồm danh sách lô, lượng, phiên bản và loại thao tác theo biểu diễn chuẩn. Cùng khóa/cùng hash trả kết quả cũ sau kiểm tra quyền; khác hash từ chối. Không cần trạng thái PENDING trong sổ giao dịch: chỉ lưu khi commit thành công.
- PURCHASE_TRANSACTION là mở rộng của STOCK_CHANGE loại PURCHASE_IN. Không lặp buyer/scope/time/list ở các dòng; lấy từ bảng cha. Mỗi purchase có ≥1 PURCHASE_LINE khi commit; một lô mua phải có đúng một dòng mua và đúng một movement nhập tương ứng. Nhập thủ công không có PURCHASE_LINE và không được tính vào báo cáo mua.
- Lượng của mọi INVENTORY_MOVEMENT tính bằng **đơn vị gốc của lô**, suy ra từ reporting_conversion_id.from_unit_id. Đơn vị lô và conversion bất biến sau nhập; UI có thể nhận đơn vị khác tương thích nhưng phải hiển thị lượng đổi sang đơn vị lô để người dùng xác nhận. Không đổi đơn vị dưới chân lịch sử. Nếu cần sửa sai đại lượng/thực phẩm, đối soát đóng lô cũ bằng CORRECTION, tạo lô nhập đối soát mới có audit; không viết lại mua cũ.
- `quantity_delta` khác 0; tồn = SUM(delta) không âm sau mỗi transaction. Không được ghi movement trực tiếp ngoài InventoryService/Repository. Sổ biến động là lịch sử nghiệp vụ trong một CSDL, **không phải kiến trúc event sourcing/CQRS**.
- Hạn/vị trí không rỗng, luôn do người dùng xác nhận. UC-06 yêu cầu expiry_date ≥ ngày mua theo Asia/Ho_Chi_Minh; UC-07 cho hạn quá khứ khi đối soát có xác nhận/audit, không tính khả dụng. Không có CHECK chung `expiry >= created_at`.

**Tính thiếu và dòng nguồn:**

- source_plan_id NULL = thêm tay; khác NULL = sinh từ kế hoạch, khi đó food_id và need_date bắt buộc, scope kế hoạch = scope danh sách. Khóa nghiệp vụ của **phần đang Chưa mua** là `(list_id, source_plan_id, food_id, need_date, đơn vị chuẩn)`.
- Vì trạng thái mua được suy ra ở PURCHASE_LINE, DB không thể làm partial index đơn giản bằng CHECK một bảng. **Khóa hàng SHOPPING_LIST trước mọi sửa/tách/sinh dòng**, truy vấn NOT EXISTS(PURCHASE_LINE), kiểm tra khóa nghiệp vụ rồi upsert trong transaction; mua và sinh danh sách đều dùng cùng khóa. Không giả vờ UQ(list,plan,food) áp dụng cả dòng đã mua — như vậy sẽ ngăn lịch sử nhiều lần mua hợp lệ.
- MISSING_GENERATION chỉ lưu kết quả đã commit, result_code ∈ {UPDATED, NO_SHORTAGE}; target_list_id có thể NULL khi đủ nguyên liệu và không tạo danh sách. Cùng key trả kết quả cũ; lần tính mới dùng key mới và version hiện tại. Bản xem trước không ghi vào bảng này.
- Không giữ bảng “đặt chỗ kho”. Phân bổ tạm FEFO theo ngày nấu, một lượng tồn dùng tối đa một lần trong cùng kế hoạch. Lô hạn < ngày nấu bị loại; hạn = ngày nấu được dùng theo GT-09. Nhu cầu chưa mua trên danh sách **không là tồn**.
- Sinh lại đặt lượng đích của dòng mở, không cộng thêm; thiếu=0 thì ẩn dòng mở do kế hoạch sinh, giữ dòng đã mua và dòng tay. Khi trước đó có mua, lượng vừa mua đã nằm trong kho; không trừ mua lần nữa. Chọn đích khác phải hiển thị phần nhu cầu nguồn còn mở ở đích cũ và xác nhận chuyển/ẩn phần đó, không âm thầm tạo hai bộ nhu cầu. Không sửa lịch sử đã mua ở đích cũ.

### 5.4. Công thức và kế hoạch

```text
RECIPE(
  recipe_id id, owner_scope_id id?, created_by id,
  origin str, source_candidate_id id?, status str, created_at time, version_no int
)
PK(recipe_id).
FK(owner_scope_id) -> DATA_SCOPE(scope_id).
FK(created_by) -> ACCOUNT(account_id).
FK(source_candidate_id) -> AI_CANDIDATE(candidate_id).

RECIPE_VERSION(
  recipe_version_id id, recipe_id id, revision_no int,
  title str, base_servings qty, safety_reviewed bool, created_at time
)
PK(recipe_version_id); UQ(recipe_id, revision_no).
FK(recipe_id) -> RECIPE(recipe_id).

RECIPE_INGREDIENT(
  recipe_version_id id, ingredient_no int, food_id id,
  quantity qty, conversion_id id
)
PK(recipe_version_id, ingredient_no).
FK(recipe_version_id) -> RECIPE_VERSION(recipe_version_id).
FK(food_id) -> STANDARD_FOOD(food_id).
FK(conversion_id) -> UNIT_CONVERSION(conversion_id).

RECIPE_STEP(
  recipe_version_id id, step_no int, instruction text
)
PK(recipe_version_id, step_no).
FK(recipe_version_id) -> RECIPE_VERSION(recipe_version_id).

RECIPE_RULE(
  recipe_version_id id, rule_id id, assessment str, evidence_note text?
)
PK(recipe_version_id, rule_id).
FK(recipe_version_id) -> RECIPE_VERSION(recipe_version_id).
FK(rule_id) -> DIETARY_RULE(rule_id).

RECIPE_FAVORITE(
  account_id id, recipe_id id, created_at time
)
PK(account_id, recipe_id).
FK(account_id) -> ACCOUNT(account_id).
FK(recipe_id) -> RECIPE(recipe_id).

RECIPE_POPULAR_MARK(
  scope_id id, recipe_id id, is_marked bool, marked_by id, version_no int
)
PK(scope_id, recipe_id).
FK(scope_id) -> DATA_SCOPE(scope_id).
FK(recipe_id) -> RECIPE(recipe_id).
FK(marked_by) -> ACCOUNT(account_id).

MEAL_PLAN(
  plan_id id, scope_id id, created_by id, plan_type str,
  start_date date, end_date date, status str, is_hidden bool, version_no int
)
PK(plan_id).
FK(scope_id) -> DATA_SCOPE(scope_id).
FK(created_by) -> ACCOUNT(account_id).

MEAL_SLOT(
  slot_id id, plan_id id, meal_date date, meal_type str
)
PK(slot_id); UQ(plan_id, meal_date, meal_type).
FK(plan_id) -> MEAL_PLAN(plan_id).

MEAL_DISH(
  dish_id id, slot_id id, recipe_version_id id?, candidate_id id?, servings qty
)
PK(dish_id).
FK(slot_id) -> MEAL_SLOT(slot_id).
FK(recipe_version_id) -> RECIPE_VERSION(recipe_version_id).
FK(candidate_id) -> AI_CANDIDATE(candidate_id).
```

- RECIPE.origin ∈ {CURATED, PERSONAL, AI_SAVED}; CURATED ⇔ owner_scope_id NULL; còn lại scope cá nhân của chủ sở hữu. AI_SAVED bắt source_candidate_id đã ACCEPTED, hai origin khác NULL. UQ(owner_scope_id, source_candidate_id) WHERE candidate khác NULL chống lưu lặp cùng nguồn **cho cùng người**, không chặn hai người lưu bản riêng. Không tự công khai khi kiểm duyệt.
- RECIPE.status ∈ {ACTIVE, INACTIVE}. Phiên bản nội dung bất biến; chỉnh công thức tạo revision mới cùng nguyên liệu/bước/thẻ. Phiên bản hiện hành = MAX(revision_no), không lưu thêm `is_current` trùng. MEAL_DISH tham chiếu chính xác bản đã chọn, nên sửa thư viện không đổi định lượng kế hoạch cũ. “Đổi sang bản mới” là sửa kế hoạch có xác nhận/version check.
- RECIPE_VERSION khi lưu hợp lệ có ≥1 ingredient và ≥1 step, quantity/base_servings dương, ingredient_no/step_no > 0, có thể lặp food_id ở các bước khác nhau; khi tính nhu cầu thì gộp. Không lưu trùng `instructions` ở đầu phiên bản khi đã có RECIPE_STEP.
- RECIPE_RULE.assessment cùng miền FOOD_RULE. Thẻ dị ứng chỉ bổ sung, không thay kiểm tra từng nguyên liệu; không có thẻ không chứng minh an toàn (UC-10 E3, UC-14 A3).
- Yêu thích là liên kết cá nhân, bỏ lưu xóa liên kết (không xóa công thức). Dùng `set favorite=true/false` với khóa người/công thức, khóa hàng profile và version profile chống tranh chấp, không dùng toggle mù. Cờ phổ biến là `(scope, recipe)`, không phải xếp hạng toàn hệ thống.
- MEAL_PLAN.status chỉ {DRAFT, CONFIRMED}; is_hidden riêng, **không thêm Completed/Cancelled**. Quy tắc khoảng ngày như danh sách; meal_date nằm trong khoảng kế hoạch, meal_type ∈ {BREAKFAST, LUNCH, DINNER, SNACK}. Một kế hoạch lưu có ≥1 bữa có món; không bắt đủ ba bữa mỗi ngày.
- MEAL_DISH có đúng một trong recipe_version_id/candidate_id; servings > 0. Với candidate: đã hậu kiểm, nguyên liệu đầy đủ, thuộc yêu cầu AI đúng scope và còn quyền; tham chiếu giữ được nội dung đã chọn. **Không** tạo RECIPE khi chỉ chọn món vào kế hoạch. Người dùng chọn UC-12 mới lưu bản công thức riêng.
- Công thức riêng không được tự lộ qua kế hoạch nhóm. Chỉ gắn công thức thư viện hoặc nội dung mà scope kế hoạch được phép sử dụng; bản riêng khác scope bị từ chối. Không mở rộng UC này thành tính năng xuất bản/chia sẻ công thức mới.
- Mọi sửa MEAL_SLOT/MEAL_DISH khóa và tăng version của MEAL_PLAN; không cần version dư thừa cho mỗi dòng con. Việc xem/lập kế hoạch không ghi STOCK_CHANGE.

### 5.5. AI: dữ liệu hậu kiểm, không phải quyền ghi nghiệp vụ

```text
AI_REQUEST(
  request_id id, requested_by id, scope_id id, servings qty,
  cook_date date?, prioritize_expiry bool, started_at time, completed_at time?,
  inventory_version int, status str, used_fallback bool, error_code str?, correlation_id str
)
PK(request_id).
FK(requested_by) -> ACCOUNT(account_id).
FK(scope_id) -> DATA_SCOPE(scope_id).

AI_REQUEST_DINER(
  request_id id, account_id id, profile_version int,
  grant_version int?, membership_version int?
)
PK(request_id, account_id).
FK(request_id) -> AI_REQUEST(request_id).
FK(account_id) -> ACCOUNT(account_id).

AI_REQUEST_RULE(
  request_id id, rule_id id, strength str
)
PK(request_id, rule_id).
FK(request_id) -> AI_REQUEST(request_id) ON DELETE CASCADE.
FK(rule_id) -> DIETARY_RULE(rule_id).

AI_REQUEST_EXCLUDED_FOOD(
  request_id id, food_id id
)
PK(request_id, food_id).
FK(request_id) -> AI_REQUEST(request_id) ON DELETE CASCADE.
FK(food_id) -> STANDARD_FOOD(food_id).

AI_CANDIDATE(
  candidate_id id, request_id id, candidate_no int, source_kind str,
  fallback_recipe_version_id id?, title str, base_servings qty?,
  instructions text?, validation_status str, safe_reason text?, checked_at time?
)
PK(candidate_id); UQ(request_id, candidate_no).
FK(request_id) -> AI_REQUEST(request_id).
FK(fallback_recipe_version_id) -> RECIPE_VERSION(recipe_version_id).

AI_CANDIDATE_INGREDIENT(
  candidate_id id, ingredient_no int, raw_name str,
  food_id id?, quantity qty?, conversion_id id?,
  available_standard_qty qty?, missing_standard_qty qty?
)
PK(candidate_id, ingredient_no).
FK(candidate_id) -> AI_CANDIDATE(candidate_id).
FK(food_id) -> STANDARD_FOOD(food_id).
FK(conversion_id) -> UNIT_CONVERSION(conversion_id).
```

- AI_REQUEST_RULE và AI_REQUEST_EXCLUDED_FOOD lưu bộ ràng buộc bổ sung và thực phẩm bị loại **của chính yêu cầu** (quyết định [BT-R02] khi thiết kế chi tiết) để hậu kiểm lại một cách tất định khi người dùng dùng lại ứng viên; cả hai ở 3NF (khóa là toàn bộ PK, `strength` phụ thuộc đầy đủ vào (request, rule)).
- AI_REQUEST.status ∈ {RUNNING, SUCCEEDED, FAILED}; AI_CANDIDATE.validation_status ∈ {UNVERIFIED, ACCEPTED, REJECTED}; source_kind ∈ {AI, FALLBACK}. Đây là **trạng thái kỹ thuật `[ĐX]`**, không thay trạng thái nghiệp vụ trong GT-04/GT-16–GT-21. FALLBACK có FK recipe version; AI không có FK đó.
- Mỗi người ăn phải có quyền dùng hồ sơ theo mục 5.1; profile_version và inventory_version là mốc kiểm tra, không sao chép hồ sơ sức khỏe vào log. Bộ ràng buộc bổ sung theo yêu cầu được lưu ở AI_REQUEST_RULE/AI_REQUEST_EXCLUDED_FOOD; không lưu prompt/token/API key.
- Ứng viên mới luôn UNVERIFIED. ACCEPTED đòi title/khẩu phần/hướng dẫn, ≥1 nguyên liệu, mọi food/conversion xác minh được, lượng >0, đủ thông tin dị ứng/ràng buộc cứng; không hiển thị ứng viên chưa kiểm. Thiếu nguyên liệu kho **không** đồng nghĩa REJECTED: ghi lượng thiếu, không tạo lô.
- Với nguyên liệu chưa xác minh, available/missing là NULL (chưa thể tính), không ghi 0 giả. Với ACCEPTED, available/missing >=0, tổng bằng nhu cầu chuẩn tại checked_at. Đây là **snapshot kết quả đối chiếu**, không là tồn hiện hành. Khi kho/profile/catalog thay đổi, hậu kiểm lại trước hiển thị hoặc dùng; không tin snapshot khi trừ kho.
- Candidate đã được tham chiếu trong kế hoạch/công thức không chỉnh nội dung; cần hậu kiểm mới thì tạo ứng viên mới. Văn bản instructions ở đây là tài liệu ứng viên, không phục vụ truy vấn từng bước; khi UC-12 lưu mới phân tách vào RECIPE_STEP và xác nhận đầy đủ. Không lưu cùng hướng dẫn ở hai nơi như nguồn độc lập của một recipe version.
- Chỉ service nội bộ ghi metadata AI; provider ngoài không có thông tin kết nối CSDL. Timeout/sai cấu trúc dùng thư viện với cùng hậu kiểm; nếu không có món thì trả không có, không nới dị ứng. Rate limit/timeout thuộc Facade, không phải CHECK của CSDL.

### 5.6. Thông báo, retry và vận hành

```text
NOTIFICATION(
  notification_id id, notification_type str, title str, body text,
  invitation_id id?, item_id id?, item_version int?, created_at time
)
PK(notification_id).
FK(invitation_id) -> GROUP_INVITATION(invitation_id).
FK(item_id) -> SHOPPING_ITEM(item_id).

NOTIFICATION_RECIPIENT(
  notification_id id, account_id id, delivered_at time, read_at time?
)
PK(notification_id, account_id).
FK(notification_id) -> NOTIFICATION(notification_id).
FK(account_id) -> ACCOUNT(account_id).

EXPIRY_REMINDER(
  notification_id id, lot_id id, expiry_date date
)
PK(notification_id); UQ(lot_id, expiry_date).
FK(notification_id) -> NOTIFICATION(notification_id).
FK(lot_id) -> INVENTORY_LOT(lot_id).

REMINDER_TASK(
  lot_id id, requested_lot_version int, status str, attempts int,
  next_attempt_at time, last_error_code str?, correlation_id str, version_no int
)
PK(lot_id).
FK(lot_id) -> INVENTORY_LOT(lot_id).

REMINDER_RUN(
  run_id id, trigger_type str, business_date date, status str,
  started_at time, finished_at time?, scanned_count int, notified_count int,
  failed_count int, correlation_id str
)
PK(run_id).

MODERATION_CASE(
  case_id id, submitted_by id, scope_id id?, target_type str, target_id id,
  target_version int, raw_value text, status str, normalized_food_id id?,
  normalized_unit_id id?, normalized_rule_id id?, decision_reason text?,
  processed_by id?, processed_at time?, created_at time, version_no int
)
PK(case_id).
FK(submitted_by) -> ACCOUNT(account_id).
FK(scope_id) -> DATA_SCOPE(scope_id).
FK(normalized_food_id) -> STANDARD_FOOD(food_id).
FK(normalized_unit_id) -> MEASUREMENT_UNIT(unit_id).
FK(normalized_rule_id) -> DIETARY_RULE(rule_id).
FK(processed_by) -> ACCOUNT(account_id).

AUDIT_EVENT(
  audit_id id, actor_id id?, scope_id id?, action_code str,
  target_type str, target_id id, target_version int?,
  safe_details text?, correlation_id str, occurred_at time
)
PK(audit_id).
FK(actor_id) -> ACCOUNT(account_id).
FK(scope_id) -> DATA_SCOPE(scope_id).

OPERATION_SAMPLE(
  sample_id id, subsystem str, operation_code str, observed_at time,
  response_ms int, outcome str, correlation_id str
)
PK(sample_id).

SYSTEM_ALERT(
  alert_id id, subsystem str, severity str, summary text,
  status str, correlation_id str, occurred_at time, version_no int
)
PK(alert_id).

ALERT_ACTION(
  action_id id, alert_id id, actor_id id, note text,
  verification_evidence text?, created_at time
)
PK(action_id).
FK(alert_id) -> SYSTEM_ALERT(alert_id).
FK(actor_id) -> ACCOUNT(account_id).
```

- NOTIFICATION.notification_type ∈ {EXPIRY, ASSIGNMENT, INVITATION}. EXPIRY có đúng một dòng EXPIRY_REMINDER, các target trên NOTIFICATION NULL; ASSIGNMENT có item_id+item_version, invitation NULL; INVITATION có invitation_id, item NULL. UQ(item_id,item_version) cho ASSIGNMENT và UQ(invitation_id) cho INVITATION chống tạo hai lần cùng sự kiện. Không dùng `target_id` tự do cho liên kết mở kho.
- Scope của thông báo suy từ lot/list/group nguồn, không lưu thêm scope có thể lệch. EXPIRY/ASSIGNMENT kiểm tra quyền scope khi tạo, **khi liệt kê nội dung và khi mở liên kết**. INVITATION là ngoại lệ có chủ đích: người được mời được đọc **lời mời của chính mình** trước khi là thành viên, không được đọc kho/nhóm khác. Title/body không chứa hồ sơ nhạy cảm.
- EXPIRY_REMINDER ghi sự kiện nhắc thành công với expiry_date tại lúc nhắc, không phải bản sao luôn đồng bộ với hạn hiện tại. Sửa hạn A→B→A không xóa khóa A. Người nhận tối đa một dòng mỗi sự kiện; nhiều người nhận không tạo nhiều khóa `(lot,expiry)`.
- REMINDER_TASK là bảng công việc nhỏ trong cùng CSDL, **không cần broker**: status ∈ {PENDING, DONE}, attempts >=0. Thêm/sửa hạn lô upsert task trong transaction nghiệp vụ; sau commit đánh thức scheduler. Nếu tiến trình chết giữa commit và đánh thức, task vẫn còn. Retry đặt next_attempt_at, lưu lỗi; ghi DONE có điều kiện requested_lot_version vẫn là phiên bản vừa kiểm tra, không nuốt yêu cầu mới.
- REMINDER_RUN.status ∈ {RUNNING, SUCCEEDED, PARTIAL, FAILED}, trigger_type ∈ {SCHEDULED, LOT_CHANGED, RETRY}; ghi mốc/lượng quét/lỗi, không cộng dồn như sổ nghiệp vụ. Lịch quét hằng ngày ban đầu đề xuất 08:00 trong TV2 V-QD04 và được bản thử cấu hình mặc định thành **17:00** (`REMINDER_CRON=0 17 * * *`, `[BT-R04]`) kèm chu kỳ retry cấu hình `[ĐX]`; cửa sổ 0–3 ngày là quy tắc nghiệp vụ không tự đổi.
- MODERATION_CASE.status ∈ {PENDING, APPROVED, STANDARDIZED, REJECTED}. target_type nằm trong allowlist {SHOPPING_ITEM, INVENTORY_LOT, RECIPE_VERSION, FAMILY_GROUP, USER_CONSTRAINT}; target_id là mã đối tượng thực, target_version là phiên bản đối tượng/aggregate tại khi gắn cờ. Có thể gắn cờ tên nhóm, ghi chú, tên thực phẩm, ràng buộc và văn bản đơn vị lạ; raw_value chỉ là đoạn cần duyệt, không phải toàn hồ sơ.
- Liên kết đa loại của MODERATION_CASE/AUDIT_EVENT **không phải FK SQL**. Service kiểm tra target tồn tại/đúng scope và version lúc tạo/xử lý; allowlist không dùng để ghép SQL tùy ý. Các đối tượng có vụ kiểm duyệt chưa đóng bị chặn xóa vật lý. Audit vẫn giữ tham chiếu logic khi đối tượng chưa từng có lịch sử nghiệp vụ được xóa hợp lệ. Không dùng liên kết đa loại để tính tồn/báo cáo.
- STANDARDIZED cần đúng một đích chuẩn thích hợp hoặc revision nội dung mới được ghi trong safe audit; REJECTED cần lý do. Sửa liên kết chỉ trên phần chưa mua hoặc đối tượng cho phép chỉnh, không đổi lịch sử đã chốt; chuẩn hóa tên không tự thay lượng/đại lượng hoặc tự đưa nội dung riêng ra công khai. Tài khoản quản trị chỉ xem phần gắn cờ được phép, không mở toàn bộ kho/hồ sơ.
- OPERATION_SAMPLE phục vụ FR-25: outcome ∈ {SUCCESS, ERROR}; lưu thời gian phản hồi, phân hệ/operation không chứa tham số riêng tư. Tỷ lệ lỗi/p95 tính từ mẫu theo kỳ; tỷ lệ AI dự phòng từ AI_REQUEST.used_fallback; lịch chạy từ REMINDER_RUN. Nếu thiếu nguồn đo, hiển thị thiếu dữ liệu/mốc cũ, không ghi 0 giả.
- **PUSH_SUBSCRIPTION (bổ sung 10/12/2026, migration `003_push_subscription.sql`):** `PUSH_SUBSCRIPTION(push_subscription_id id, account_id id, endpoint text, p256dh text, auth text, created_at time, last_success_at time?)`, PK(push_subscription_id), FK(account_id) → ACCOUNT ON DELETE CASCADE, UQ(endpoint), INDEX(account_id). Mỗi dòng là một trình duyệt/thiết bị đã bật thông báo đẩy. Endpoint duy nhất toàn hệ thống: cùng trình duyệt đăng ký lại dưới tài khoản khác thì dòng được gắn lại, không nhân đôi. Bảng không chứa nội dung thông báo, chỉ chứa địa chỉ và khóa mã hóa do trình duyệt cấp; dòng bị xóa khi người dùng tắt, đăng xuất, hoặc dịch vụ đẩy trả 404/410. Không tham gia TX-01..TX-05; ghi/xóa là thao tác đơn lẻ. Đạt 3NF: mọi cột phụ thuộc vào endpoint (khóa ứng viên).
- **MEASUREMENT_UNIT.owner_scope_id (bổ sung 25/12/2026, migration `004_custom_unit.sql`):** NULL là đơn vị hệ thống do quản trị viên quản lý; khác NULL là đơn vị người dùng tự tạo trong một phạm vi, luôn thuộc chiều `COUNT_*` riêng (CHECK) và chỉ có một quy đổi đồng nhất hệ số 1. Quản trị viên không thấy các dòng này. Hàm `dctl_unit_in_scope` quyết định phạm vi nào dùng được đơn vị: đơn vị hệ thống, đơn vị của mình, và đơn vị đi theo danh sách được chia sẻ sang. Xoá đơn vị đang được tham chiếu bị khoá ngoại RESTRICT chặn. Vẫn đạt 3NF: chủ sở hữu phụ thuộc trực tiếp vào unit_id.
- SYSTEM_ALERT.status ∈ {OPEN, ACKNOWLEDGED, RESOLVED}; severity ∈ {INFO, WARNING, ERROR, CRITICAL}; đây là miền kỹ thuật `[ĐX]`. Đọc/xác nhận không có nghĩa sự cố đã hết; RESOLVED cần bằng chứng kiểm tra ở ALERT_ACTION. Actor NULL trong audit chỉ cho tác vụ hệ thống xác định, không giả làm người dùng.

## 6. Dữ liệu dẫn xuất và truy vấn báo cáo

### 6.1. Số dư, trạng thái và FEFO

```text
balance(lot) = SUM(INVENTORY_MOVEMENT.quantity_delta)
standard_balance(lot) = balance(lot) * UNIT_CONVERSION.factor của lô
business_date = ngày hiện tại theo Asia/Ho_Chi_Minh
```

Không có cột `remaining_quantity`, `expired_flag`, `days_left` vật lý. View `V_LOT_BALANCE` trả lô cùng số dư; view `V_LOT_STATE` tính:

1. balance>0, expiry-business_date>3: **Còn hạn**.
2. balance>0, 0≤expiry-business_date≤3: **Sắp hết hạn**.
3. balance>0, expiry-business_date<0: **Đã hết hạn**.
4. balance=0, biến động cuối đưa số dư về 0 là USE: **Đã dùng hết**.
5. balance=0, biến động cuối là EXPIRED_DISCARD/OTHER_DISCARD/CORRECTION âm: **Đã loại bỏ**, kèm nguyên nhân.

Thứ tự biến động cùng lô được xác định bằng `lot_version_after`: khóa lô, tăng version và ghi version sau thay đổi vào movement cùng transaction; UQ(lot_id,lot_version_after). Lấy movement có version lớn nhất khi cần nguyên nhân đưa tồn về 0. Các lần sửa hạn/vị trí có thể tạo khoảng trống trong dãy version, không ảnh hưởng thứ tự. Không lấy timestamp có thể trùng hoặc UUID ngẫu nhiên để suy thứ tự nghiệp vụ. CORRECTION dương mở lại lô đã về 0 là thao tác đối soát có xác nhận; trạng thái quay về tính hạn, không tự coi đã dùng hết vĩnh viễn.

Tồn khả dụng tại ngày nấu là số dư dương, expiry_date ≥ ngày nấu, thực phẩm/đơn vị đủ xác minh. FEFO sắp `(expiry_date, created_at, lot_id)` để ổn định; hiển thị phân bổ cho người dùng chỉnh rồi xác nhận. Không dùng lô hết hạn để đề xuất USE. Chỉ cảnh báo hết hạn không làm giảm số dư.

### 6.2. Nhu cầu kế hoạch

Với món dùng công thức: `need = ingredient.quantity × factor × dish.servings / recipe.base_servings`. Với món từ candidate đã ACCEPTED: cùng công thức tính từ nguyên liệu ứng viên. Gộp theo thực phẩm, đơn vị chuẩn và ngày nấu; **không** cộng kg với lít hoặc gói với quả.

Sắp các nhu cầu theo ngày nấu; **bỏ qua các bữa đã qua (`needDate < businessDate`) ở cả UC-08 (`D6`) lẫn UC-09 (`E1–E2`)** để bữa trong quá khứ không chiếm dụng tồn kho hiện tại; giữ bộ đếm còn lại tạm của mỗi lô; phân bổ FEFO một lần cho cả kế hoạch. `missing = max(0, need - allocated)`. Đây là phép tính trong service, không phải một SQL view SUM đơn giản bỏ qua phân bổ theo ngày. Thiếu dữ liệu quy đổi thì báo không thể tính, không giả định missing=0.

Ví dụ: hai bữa cần 200 g + 300 g cà chua, kho 300 g còn hạn cả hai ngày ⇒ phân bổ 200 + 100, thiếu 200 g, không phải mỗi bữa đều được dùng 300 g. Chạy UC-09 hai lần chỉ giữ nhu cầu mở 200 g. Nếu đã mua 100 g (lô còn khả dụng), lần tính mới thiếu 100 g, giữ nguyên dòng Đã mua 100 g.

### 6.3. Báo cáo UC-13

| Báo cáo | Nguồn và công thức | Loại trừ |
|---|---|---|
| Đã mua | PURCHASE_TRANSACTION → PURCHASE_LINE → SHOPPING_ITEM; lượng × conversion.factor của dòng; thời gian STOCK_CHANGE.occurred_at; scope qua transaction | Không cộng nhập thủ công/correction. Dòng Đã mua bất biến; báo cáo mua là lượng xác nhận ban đầu, điều chỉnh đối soát hiển thị riêng, không xóa sự kiện mua. |
| Đã sử dụng | Movement JOIN STOCK_CHANGE type=USE; tổng `-delta × factor_lot` theo ngày/thực phẩm | Xem công thức, AI, kế hoạch, loại bỏ |
| Lãng phí do hết hạn | Movement với type=EXPIRED_DISCARD | OTHER_DISCARD, CORRECTION, lô quá hạn chưa loại bỏ |
| Quá hạn còn tồn | V_LOT_BALANCE với balance>0 và hạn<ngày báo cáo hiện tại | Không gọi đây là lượng lãng phí đã xác nhận |
| Nhập khác/điều chỉnh | MANUAL_IN và CORRECTION riêng | Không trộn vào mua/tiêu thụ |

Lọc kỳ theo ngày địa phương bằng khoảng timestamp `[đầu ngày từ, đầu ngày sau ngày đến)`; nhóm theo scope, food_id (hoặc nhãn chưa chuẩn), category_at_entry_id và đơn vị đích chuẩn. Không có bảng tổng doanh thu/tổng calo/tổng tồn làm nguồn dữ liệu thứ hai. Dữ liệu ngừng dùng vẫn JOIN được lịch sử. Lỗi truy vấn khác bảng rỗng hợp lệ.

## 7. Kiểm tra chuẩn hóa và giải trình dữ liệu lặp

### 7.1. Từ 1NF đến 3NF

Ví dụ bảng phẳng chưa chuẩn hóa:

```text
R(list_id, list_name, scope_id, item_no, food_id, food_name, category_id,
  category_name, unit_id, unit_name, quantity, members[], steps[])
```

- **1NF:** tách members[] thành GROUP_MEMBER, ingredients/steps thành RECIPE_INGREDIENT/RECIPE_STEP; mỗi dòng một quan hệ/thuộc tính nguyên tử. Văn bản hướng dẫn tự do là một giá trị text, không dùng text phân cách để chứa tập FK hay lượng giao dịch.
- **2NF:** nếu khóa dòng là (list_id,item_no), list_name/scope_id chỉ phụ thuộc list_id ⇒ tách SHOPPING_LIST. Với (recipe_version_id,ingredient_no), title/base_servings phụ thuộc recipe_version_id ⇒ đưa về RECIPE_VERSION. Khóa thay thế UUID **không tự sửa** phụ thuộc bộ phận/bắc cầu; vẫn phải xét các khóa ứng viên và phụ thuộc nghiệp vụ.
- **3NF:** food_id→food_name,category_id và category_id→category_name ⇒ tách STANDARD_FOOD/FOOD_CATEGORY. unit_id→unit_name,dimension ⇒ tách MEASUREMENT_UNIT. Hệ số phụ thuộc **cặp đơn vị và revision**, không chỉ from_unit_id ⇒ UNIT_CONVERSION với UQ(from,to,revision). Bảng giao dịch chỉ giữ FK tới conversion bất biến, không lặp unit_name/factor/base_quantity.

Mỗi bước phân rã trên nối lại không mất mát vì phần giao (khóa cha) xác định bảng cha; FD tên/nhóm/đơn vị được bảo toàn ở bảng nguồn. Quan hệ khác trong lược đồ không xuất phát từ một bảng phẳng duy nhất; cần kiểm tra riêng các FD sau.

### 7.2. Phụ thuộc hàm và khóa ứng viên

Quy ước `K → rest` nghĩa khóa xác định mọi thuộc tính còn lại. Các UQ trên cột bắt buộc là khóa ứng viên; UQ có điều kiện/NULL chỉ là khóa trong tập con thỏa điều kiện, không được dùng để chứng minh khóa ứng viên toàn bảng.

| Bảng/nhóm bảng | Khóa/FD chủ yếu | Kết luận |
|---|---|---|
| ACCOUNT | account_id, username, email là ba khóa ứng viên; mỗi khóa → role/status/hash/created/version | 3NF; không lưu tên nhóm hoặc quyền nhóm ở account |
| USER_PROFILE, ACCESS_SESSION | account_id → profile; session_id hoặc token_hash → session data | 3NF; last_scope là lựa chọn riêng, không suy quyền từ đó |
| DATA_SCOPE, FAMILY_GROUP | scope_id → loại/chủ/version; group_id → metadata nhóm | 3NF; loại GROUP không lặp owner/leader trên bảng nhóm |
| GROUP_MEMBER | (group_id,account_id) → membership/is_leader/joined/left/version | 3NF; tên người/nhóm không nằm trong bảng nối |
| GROUP_INVITATION | invitation_id → nhóm/người/thời gian/trạng thái | 3NF; trạng thái không quyết định một expires_at dùng chung |
| DIETARY_RULE, USER_CONSTRAINT, PROFILE_SCOPE_GRANT | rule_id/code → mô tả; constraint_id → chủ/rule/raw/strength; (account,scope) → grant/revoke/version | 3NF; strength là quyết định của cá nhân, không phải tên hoặc loại rule sao chép |
| FOOD_CATEGORY, STANDARD_FOOD, MEASUREMENT_UNIT | id/code → rest của từng bảng | 3NF; category_id chỉ nằm ở food, tên category ở bảng category |
| UNIT_CONVERSION | conversion_id và (from_unit,to_unit,revision_no) → factor/created/enabled/version | 3NF; không có FD from_unit→factor khi có nhiều đích/revision |
| FOOD_RULE, RECIPE_RULE | (food,rule)/(recipe_version,rule) → assessment/evidence | 3NF; đánh giá tùy cặp đối tượng–luật, không chỉ rule |
| SHOPPING_LIST, SHOPPING_ITEM | list_id → metadata; item_id → lượng/nguồn/phân công/nhãn/override | 3NF theo ý nghĩa override và nhãn gốc, xem 7.3; không có FD food_id→category_override_id |
| STOCK_CHANGE, PURCHASE_TRANSACTION | change_id → scope/actor/type/key/hash/time; (actor,key) cũng là khóa; purchase change_id → list_id | 3NF; transaction mua không lặp actor/scope/time đã có ở change |
| INVENTORY_LOT, PURCHASE_LINE | lot_id → metadata lô; item_id và lot_id là khóa của PURCHASE_LINE | 3NF ở mức bảng; liên kết nguồn mua không lặp thành cột trên lô |
| INVENTORY_MOVEMENT | (change_id,lot_id) và (lot_id,lot_version_after) là khóa ứng viên → delta/version hoặc change | 3NF; actor/type/time thuộc change, food/unit/hạn thuộc lot |
| MISSING_GENERATION | generation_id và (requested_by,key) → kết quả lần sinh | 3NF; plan_version/inventory_version là mốc lúc chạy, không là phiên bản hiện hành suy ra từ plan |
| RECIPE, RECIPE_VERSION | recipe_id → danh tính/chủ/nguồn; version_id và (recipe_id,revision_no) → title/base_servings/safety/time | 3NF; title/base_servings thuộc phiên bản, không lặp ở recipe |
| RECIPE_INGREDIENT, RECIPE_STEP | (version,no) → food/qty/conversion hoặc instruction | 3NF; cùng food có thể xuất hiện nhiều dòng với định lượng khác nhau |
| RECIPE_FAVORITE, RECIPE_POPULAR_MARK | (account,recipe) → created; (scope,recipe) → flag/marked_by/version | 3NF; phổ biến không suy ra từ recipe_id đơn lẻ |
| MEAL_PLAN, MEAL_SLOT, MEAL_DISH | plan_id → metadata; slot_id hoặc (plan,date,type) → slot; dish_id → slot/nguồn/servings | 3NF; không lặp scope/plan/date trên dish |
| AI_REQUEST, AI_REQUEST_DINER | request_id → metadata; (request,account) → profile_version | 3NF; version hồ sơ tại yêu cầu là dữ liệu thời điểm |
| AI_CANDIDATE, AI_CANDIDATE_INGREDIENT | candidate_id hoặc (request,no) → ứng viên; (candidate,no) → nguyên liệu/kết quả đối chiếu | **Ngoại lệ snapshot kết quả**, giải trình 7.3, không khẳng định toàn khối AI đạt 3NF nghiêm ngặt |
| NOTIFICATION, NOTIFICATION_RECIPIENT | notification_id → sự kiện; (notification,account) → delivered/read | 3NF cho metadata; body là snapshot thông điệp, không cập nhật theo tên mới |
| EXPIRY_REMINDER | notification_id và (lot_id,expiry_date) → sự kiện nhắc | 3NF; lot_id không xác định expiry_date lịch sử vì đã có nhiều hạn từng nhắc |
| REMINDER_TASK, REMINDER_RUN | lot_id → công việc hiện tại; run_id → thống kê lần chạy | 3NF; requested_version là mốc được yêu cầu, không phải bản sao luôn khớp version lô |
| MODERATION_CASE, AUDIT_EVENT | case_id/audit_id → snapshot/đối tượng/người/quyết định | 3NF metadata; đoạn văn gốc/safe_details là bằng chứng thời điểm, không thay thế FK nghiệp vụ |
| OPERATION_SAMPLE, SYSTEM_ALERT, ALERT_ACTION | từng PK → kết quả đo/cảnh báo/hành động; alert_id không xác định duy nhất note của nhiều action | 3NF; không lặp summary của alert trên mọi action |

**Kết luận:** phần quan hệ nghiệp vụ chính được thiết kế tối thiểu 3NF theo các FD đã xác định. Các phép lưu lặp liên bảng và snapshot AI được chỉ rõ bên dưới; không tuyên bố “mọi bảng đều 3NF” chỉ vì có UUID.

### 7.3. Những chỗ lặp hoặc lưu kết quả có chủ đích

| Vị trí | Bản chất và lý do | Nguồn sự thật / cách tránh bất nhất |
|---|---|---|
| entered_name ở dòng/lô, category_at_entry_id ở lô | Nhãn người dùng xác nhận và phân loại **tại lúc nhập**, có thể khác tên/phân nhóm chuẩn về sau. Không có FD food_id→entered_name/category_at_entry vì một thực phẩm có nhiều lần nhập/override. Đây là snapshot lịch sử, không là bản sao luôn đồng bộ. | Tên hiện hành ở STANDARD_FOOD; chứng từ lịch sử dùng nhãn lúc ghi. Không cập nhật hàng loạt lịch sử khi sửa từ điển. |
| Quantity phần đã mua ở SHOPPING_ITEM và movement nhập lô | **Lặp cùng lượng nhập qua hai quan hệ** để mọi số dư kho cùng dùng sổ biến động, trong khi dòng mua là chứng từ bất biến. Từng bảng có thể 3NF nhưng vẫn có ràng buộc dư thừa liên bảng; không che giấu điểm này. | UC-06 kiểm tra lượng movement bằng lượng dòng mua trong cùng đơn vị/phiên bản quy đổi và commit nguyên tử. Đối soát mỗi PURCHASE_LINE có đúng movement đầu; sửa sai tạo CORRECTION, không sửa hai nguồn cũ độc lập. |
| AI_CANDIDATE_INGREDIENT.available_standard_qty và missing_standard_qty | **Khử chuẩn hóa có chủ đích**: lưu kết quả hậu kiểm tại checked_at; missing có thể suy ra từ quantity×factor và available. Giúp giải thích gợi ý/thiếu ở thời điểm đã trả. Không chọn vì đã đo hiệu năng. | Chỉ Facade tính cả hai cùng một lượt; accepted candidate bất biến. Có thể bỏ các cột snapshot khi coding nếu chỉ hiển thị kết quả tính trực tiếp; nếu giữ phải hậu kiểm lại khi nguồn đổi. Không dùng vào phép giảm kho. |
| Candidate FALLBACK giữ title/khẩu phần/hướng dẫn/nguyên liệu ngoài FK recipe version | Snapshot ứng viên để dùng cùng pipeline AI/Fallback và giữ giải thích theo lượt. Là **sao chép liên bảng có chủ đích**, không phải thư viện công thức thứ hai. | Lấy từ version bất biến; cấm sửa để giả làm kết quả AI. Chỉ recipe version là nguồn thư viện; metadata nguồn giữ FALLBACK. |
| NOTIFICATION.body, MODERATION_CASE.raw_value, AUDIT_EVENT.safe_details | Thông điệp/bằng chứng lịch sử có thể chứa tên cũ, không phải cache tên hiện hành. Không lưu tập FK/array lượng trong text để thay bảng nối. | Khi mở lô luôn đọc lại bản hiện hành và quyền; không dùng thông báo để xác định hạn hiện tại. Lọc dữ liệu nhạy cảm. |
| inventory_version, version_no | Revision marker dùng phát hiện snapshot thay đổi; không phải bản sao số dư hoặc đếm số movement. | Chỉ tăng trong transaction ghi; rollback không tăng; không suy diễn đây là số lượng nghiệp vụ. |

**Không chọn khử chuẩn hóa tồn kho/báo cáo:** không lưu tổng tồn, tổng mua, tổng lãng phí, tổng yêu thích hoặc trạng thái hạn vật lý. Nếu hiệu năng thực đo sau này đòi số dư cache, phải bổ sung quyết định thiết kế, cập nhật nguyên tử và đối soát; không mặc định thêm cache hay materialized view ngay.

## 8. Toàn vẹn, giao dịch và phân quyền

### 8.1. Tách trách nhiệm DB và service

| Invariant | DB trực tiếp | Service/transaction bắt buộc |
|---|---|---|
| Định danh/khóa/miền | PK/FK/UQ/NOT NULL/CHECK số và miền | Chuẩn hóa email/tên; không cấp ADMIN tự đăng ký |
| Cùng phạm vi | FK tới scope/cha | list/plan/change/lot/notification target phải đúng scope; account/membership hoạt động; không tin ID từ UI |
| Không âm tồn | Delta khác 0 | Khóa scope + lô, SUM hiện tại, kiểm tra số dư sau toàn thay đổi; CHECK một dòng không kiểm được SUM nhiều dòng |
| Mua đúng một lô | PURCHASE_LINE PK(item), UQ(lot) | Đúng một movement nhập cho mỗi lô; mọi purchase có ≥1 dòng; scope, food, đơn vị, lượng khớp |
| Không lặp yêu cầu | UQ(actor,key), UQ(requested_by,key) | Hash chuẩn hóa toàn nội dung; quyền hiện tại trước trả kết quả cũ; rollback toàn request |
| Trưởng nhóm | Unique leader hoạt động mỗi group | “Ít nhất một” và account không vô hiệu hóa; chuyển quyền/đóng nhóm nguyên tử |
| Nội dung AI | FK/miền kiểu | Hậu kiểm lượng/hạn/dị ứng; xác minh hồ sơ; cấm thực thi phản hồi |
| Nhắc hạn | UQ(lot,expiry), PK(notification,recipient) | Cửa sổ 0–3, lô còn lượng, quyền hiện tại, atomically tạo sự kiện + người nhận |
| Chống ghi đè | CHECK version≥1 | UPDATE ... WHERE version_no=expected; 0 dòng ⇒ conflict, không “last write wins” |

Không thể thay BR-01 bằng FK hoặc chỉ ẩn nút UI. Quản trị đọc tài khoản/dữ liệu chuẩn/cảnh báo không tự có quyền đọc kho gia đình. CSDL truy cập qua tài khoản backend tối thiểu; scheduler có đường xử lý giới hạn đọc lô/ghi task–inbox, không được ghi movement. Repository dùng parameterized query/ORM; encode văn bản khi hiển thị, không xem dữ liệu AI/kiểm duyệt là HTML tin cậy.

### 8.2. Các giao dịch chính

**Thứ tự khóa `[ĐX]`:** account → scope (nhiều scope theo UUID) → membership/group → list/plan → lot theo UUID. Các service chia sẻ cùng thứ tự, không chỉ kiểm tra quyền ngoài transaction rồi ghi bằng quyền đã hết. Với đồ án một DB, khóa hàng scope cho ghi kho là lựa chọn đơn giản, không cần khóa phân tán. Mọi thay đổi membership/quyền trên scope cũng khóa scope tương ứng để không chạy xen giữa kiểm quyền và commit.

**TX-01 — UC-06 mua–nhập:**

1. Xác thực account, khóa scope/list/dòng theo thứ tự; kiểm tra quyền hiện tại và đối tượng đúng phạm vi. Chưa áp guard version/trạng thái mutable cho yêu cầu retry.
2. Kiểm tra key/hash trước guard mutable; đã thành công thì trả chứng từ dòng/lô cũ sau kiểm tra quyền, kể cả version đã tăng hoặc danh sách đã ẩn. Khác hash từ chối. Chỉ yêu cầu ghi mới mới kiểm danh sách chưa ẩn, version và phần Chưa mua. Không cấp key mới để retry khi mất phản hồi. Đây là làm rõ thứ tự theo V-QD02 trong thiết kế TV2, tránh chặn sai retry đã commit.
3. Chuẩn hóa lượng, kiểm tra đơn vị, hạn không trước ngày mua, vị trí; xác nhận lượng vượt nếu có.
4. Nếu mua một phần, tách dòng; dòng mua giữ quantity thực tế, dòng mở giữ phần dư. Tạo STOCK_CHANGE(PURCHASE_IN), PURCHASE_TRANSACTION, PURCHASE_LINE, lô và movement dương tương ứng.
5. Khóa và tăng inventory_version, version lô/list/dòng; cập nhật danh sách Đang mua/Hoàn tất theo phần nhu cầu còn mở; ghi audit và REMINDER_TASK.
6. Commit toàn bộ hoặc rollback toàn bộ. Sau commit phát đồng bộ và đánh thức scheduler. Lỗi đánh thức không xóa mua; task bền vững sẽ được chạy lại.

**TX-02 — UC-07 sử dụng/loại bỏ/điều chỉnh:**

- Nhận một key/hash cho cả phân bổ nhiều lô; khóa scope/lô, kiểm version, đọc SUM(delta). USE chỉ trên lô còn hạn; kiểm dấu theo loại; mỗi lô sau thay đổi ≥0.
- Tạo một STOCK_CHANGE và các movement; tăng phiên bản tất cả lô/scope; nếu sửa hạn/thêm lô thì upsert task; audit cùng transaction. Bất kỳ lô nào lỗi thì rollback cả lần, không giữ một nửa lượng đã trừ.
- CORRECTION có thể tăng/giảm; lý do bắt buộc. Loại bỏ hết hạn chỉ khi người dùng xác nhận nguyên nhân phù hợp với hạn, không tự tạo khi đồng hồ sang ngày mới.

**TX-03 — UC-09 tính thiếu/sinh danh sách:**

- Bản xem trước ghi nhận version kế hoạch, scope.inventory_version, danh sách đích và các nguồn công thức/candidate. Revision nội dung là bất biến, nhưng trạng thái ACTIVE/quyền vẫn kiểm lại.
- Khi xác nhận, khóa scope, plan và các list nguồn/đích theo thứ tự; kiểm quyền/version và catalog/constraint liên quan. Kho/profile/công thức/quyền thay đổi ⇒ tính lại, hiển thị chênh lệch để xác nhận mới, không ghi dựa bản xem cũ. Snapshot kho bao gồm cả các lô được thêm mới nhờ inventory_version.
- Tính phân bổ tạm FEFO; upsert **phần mở đúng nguồn**, ẩn phần nguồn hết nhu cầu, giữ dòng tay và đã mua. Ghi MISSING_GENERATION và audit cùng transaction; đủ nguyên liệu không tạo danh sách rỗng. Kế hoạch đã lưu trước đó không bị rollback khi lần sinh danh sách thất bại.

**TX-04 — INT-01:**

- Khởi tạo REMINDER_RUN; lấy task đến hạn hoặc quét định kỳ mọi lô hiện có, không phụ thuộc trạng thái hạn lưu cũ/phiên đăng nhập.
- Mỗi lô một transaction: khóa scope/lô, đọc lại balance/expiry/version; còn lượng và 0≤days_left≤3 thì tìm UQ(lot,expiry). Chưa có ⇒ tạo NOTIFICATION, EXPIRY_REMINDER và tất cả recipient hợp lệ **cùng commit**. Không có recipient hợp lệ thì chưa ghi khóa thành công, ghi lý do và lịch thử lại.
- Lỗi DB/inbox rollback cả sự kiện/recipient/dedup; ghi lỗi/lần thử ở transaction riêng sau rollback. Không rollback giao dịch mua đã commit. Task mới đến khi đang xử lý phải còn PENDING nếu version yêu cầu khác bản vừa kiểm.
- Chạy lại/hai scheduler cạnh tranh chỉ có một khóa nhắc; sửa hạn A→B→A không tạo lại A. Lô hết lượng/quá hạn không gửi “sắp hết hạn”; không tự xóa/loại bỏ. Bỏ lỡ cửa sổ thì ghi cảnh báo trễ, không giả vờ đã nhắc đúng hạn.

**TX-05 — nhóm/quản trị/kiểm duyệt:**

- Vô hiệu hóa account, thu hồi session, gỡ phân công mở, chuyển trưởng hoặc đóng nhóm, audit commit cùng nhau. Tài khoản LOCKED/DEACTIVATED bị chặn mỗi request, không chỉ ở login.
- Chấp nhận lời mời thêm membership nguyên tử, unique ngăn hai lần chấp nhận tạo trùng. Rời nhóm thu hồi quyền, reset last_scope còn trỏ nhóm và grant theo scope.
- Chia sẻ danh sách theo GT-25 khóa cả scope nguồn/đích và list, xác nhận chủ danh sách + quyền trưởng nhóm khi thu hồi/đổi, kiểm không có purchase. Gỡ phân công không còn hợp lệ. **Đã chọn trong thiết kế TV2, V-QD03:** với dòng nguồn kế hoạch khác scope mới, phải hiển thị và xác nhận **tách liên kết kế hoạch (`source_plan_id`, `need_date` về NULL), giữ lượng/đơn vị như dòng tay, ghi provenance vào audit** trước đổi; không chuyển kế hoạch ngầm hoặc giữ FK chéo scope. Hủy xác nhận ⇒ không chuyển. Đã làm rõ tương ứng UC-05 A3/A4; không thiết kế lại UC-09.
- UC-14 sửa dữ liệu nền + audit nguyên tử; version không khớp thì từ chối. Kiểm duyệt đích đã sửa từ lúc gắn cờ phải tải lại trước quyết định. Không sửa hồi tố conversion, recipe version hoặc dòng mua đã chốt.

### 8.3. Nguyên tắc lưu lịch sử và số phiên bản

- Bất biến sau commit: STOCK_CHANGE, INVENTORY_MOVEMENT, PURCHASE_TRANSACTION/PURCHASE_LINE, nội dung RECIPE_VERSION và con, thành phần conversion đã tham chiếu, MISSING_GENERATION, AUDIT_EVENT. Sửa sai bằng nghiệp vụ đối soát hoặc revision mới.
- Version ở aggregate bảo vệ con: hồ sơ + USER_CONSTRAINT/grant; kế hoạch + slot/dish; recipe + phiên bản; danh sách + item. Dòng mua/lô vẫn có version riêng cho form cập nhật và phân công. Phải tăng version aggregate tương ứng trong transaction sửa con.
- Thông báo đã phát không sửa body để biến thành sự kiện mới; read_at đặt idempotent, delivered_at≤read_at nếu đã đọc. Sample/action/audit append-only. REMINDER_TASK/alert/case có version cho xử lý cạnh tranh.

### 8.4. Chính sách xóa

| Dữ liệu | Chính sách |
|---|---|
| Account, group, scope | Vô hiệu hóa/ngừng nhóm, giữ PK, membership và chứng từ; không cascade vào kho |
| List, plan, item mở | is_hidden; dòng đã mua và nguồn kế hoạch vẫn truy vết được |
| Catalog/rule/unit/conversion, recipe đã tham chiếu | INACTIVE hoặc enabled=false; không xóa vật lý |
| Lot, movement, purchase | Không xóa; nhập nhầm được CORRECTION; giữ chứng từ mua |
| Favorite, grant | Bỏ favorite xóa liên kết; grant ghi revoked_at để có dấu vết quyền |
| Candidate | Được dọn khi hết thời hạn lưu đề xuất và không có recipe/plan tham chiếu; FK RESTRICT bảo vệ nguồn đã chọn |
| Notification/expiry dedup | Có thể lưu trữ thông báo cũ nhưng **không xóa khóa (lot,expiry)** khi lô còn trong lịch sử có thể sửa hạn; không cascade từ recipient sang sự kiện |
| Session/sample/log vận hành | TTL theo chính sách được chốt khi triển khai; không áp TTL này vào lịch sử mua/kho hoặc khóa idempotency |
| Catalog/recipe chưa tham chiếu | Có thể xóa sau xác nhận UC-14, audit và kiểm không có case chờ; xóa bước/nguyên liệu con trong transaction, không mặc định cascade toàn hệ thống |

## 9. Chỉ mục và định hướng triển khai vừa sức

Chưa chốt DBMS trong tài liệu kiến trúc; UUID, partial UQ và khóa hàng mô tả theo khả năng CSDL quan hệ phổ biến. PostgreSQL là một phương án `[ĐX]`, không phải phụ thuộc bắt buộc. Nếu DBMS không hỗ trợ filtered/partial index, dùng transaction khóa bản ghi cha và kiểm tra tương đương; không bỏ invariant.

Ngoài index PK/UQ, các index khởi đầu có căn cứ truy vấn:

| Index đề xuất | Mục đích |
|---|---|
| GROUP_MEMBER(account_id,membership_status,group_id) | Liệt kê scope và kiểm quyền UC-03/UC-04 |
| SHOPPING_LIST(scope_id,is_hidden,start_date); SHOPPING_ITEM(list_id,source_plan_id,food_id,need_date) | Danh sách và dòng thiếu nguồn |
| INVENTORY_LOT(scope_id,food_id,expiry_date); INVENTORY_MOVEMENT(lot_id,change_id) | FEFO, SUM tồn theo lô; PK movement có change_id trước nên cần index đảo cho lot |
| STOCK_CHANGE(scope_id,occurred_at,change_type) | Báo cáo kỳ và truy vết |
| RECIPE_INGREDIENT(food_id,recipe_version_id) | Tìm món theo nguyên liệu |
| MEAL_PLAN(scope_id,start_date,is_hidden); MEAL_SLOT(plan_id,meal_date) | Lịch ngày/tuần |
| NOTIFICATION_RECIPIENT(account_id,read_at); REMINDER_TASK(status,next_attempt_at) | Inbox và retry |
| MODERATION_CASE(status,created_at); SYSTEM_ALERT(status,occurred_at); OPERATION_SAMPLE(subsystem,observed_at) | Hàng đợi kiểm duyệt và giám sát |

Index FK còn thiếu sẽ bổ sung theo query plan, không index mọi cột text. Các ngưỡng PF-01–PF-05, RPO/RTO và realtime phải được đo riêng; sơ đồ không chứng minh đạt p95 hay khả năng chịu tải. Backup phải khôi phục cùng cả movement, purchase, scope và các khóa chống lặp.

## 10. Ma trận truy vết

| UC/cơ chế | FR / BR / GT tiêu biểu | Story hiện hành | Dữ liệu và ca kiểm tra |
|---|---|---|---|
| UC-01 | FR-26; GT-01 | ST-01 | ACCOUNT/PROFILE/SCOPE; DB-T01 |
| UC-02 | FR-26, NFR-06; BR-01 | ST-02 | ACCESS_SESSION/account; DB-T02 |
| UC-03 | FR-26, FR-17; GT-02, GT-15 | ST-03–ST-04 | USER_CONSTRAINT, grant, last_scope; DB-T03, DB-T15 |
| UC-04 | FR-21; BR-10; GT-03, GT-21 | ST-05–ST-07 | GROUP/MEMBER/INVITATION; DB-T02, DB-T16 |
| UC-05 | FR-01–FR-04; BR-10, BR-12; GT-04, GT-25–GT-26 | ST-08–ST-13 | LIST/ITEM, notification assignment; DB-T04, DB-T05, DB-T17 |
| UC-06 | FR-05–FR-06; BR-03; GT-05 | ST-14–ST-15 | CHANGE/PURCHASE/LINE/LOT/MOVEMENT; DB-T04–DB-T07 |
| UC-07 | FR-06–FR-07, FR-09–FR-10; BR-02, BR-05; GT-06, GT-08, GT-17, GT-22 | ST-16–ST-18, ST-20–ST-22 | LOT/MOVEMENT/catalog; DB-T06–DB-T10 |
| UC-08 | FR-11–FR-12; GT-09, GT-16 | ST-32–ST-33 | PLAN/SLOT/DISH; DB-T11, DB-T14 |
| UC-09 | FR-13; BR-06, BR-11 | ST-34 | MISSING_GENERATION, ITEM.source_plan; DB-T11–DB-T13 |
| UC-10 | FR-14, FR-16–FR-17; BR-05, BR-07 | ST-23–ST-24 | RECIPE_VERSION/ingredient/step/rule; DB-T14–DB-T15 |
| UC-11 | FR-12, FR-17, NFR-04; BR-07; GT-10 | ST-27–ST-31 | AI_REQUEST/CANDIDATE, constraints; DB-T14–DB-T15, AI-T01–AI-T08 |
| UC-12 | FR-15; GT-11, GT-18 | ST-25–ST-26 | FAVORITE/POPULAR, recipe nguồn AI; DB-T14 |
| UC-13 | FR-18–FR-20; BR-08; GT-12 | ST-35–ST-37 | Truy vấn purchase/movement; DB-T09–DB-T10 |
| UC-14 | FR-23–FR-24, NFR-03; BR-09; GT-19, GT-27 | ST-39–ST-41 | Catalog/conversion/recipe/case/audit; DB-T10, DB-T18 |
| UC-15 | FR-22; GT-01, GT-20 | ST-38 | Account/session/group; DB-T16 |
| UC-16 | FR-25, NFR-05; GT-13 | ST-42 | SAMPLE/ALERT/ACTION/RUN; DB-T19 |
| INT-01 | FR-08, NFR-02; BR-04; GT-07 | ST-19 | TASK/RUN/REMINDER/NOTIFICATION; DB-T08, DB-T20 |

| Kiến trúc / FURPS+ | Cách đáp ứng tại mô hình dữ liệu |
|---|---|
| DC-01, DC-02; kiến trúc §4.3 | Một CSDL, Repository kho dùng chung LOT/MOVEMENT; UI không truy cập bảng trực tiếp |
| DC-03, FN-04, RL-04, SP-02 | AI Facade ghi candidate, hậu kiểm, fallback; không có đường provider ghi kho |
| DC-04, FN-06, RL-01, SP-03 | Task bền vững, dedup (lot,expiry), inbox nhiều người, nhật ký lượt chạy |
| DC-05, FN-03, SP-01 | Catalog chuẩn, conversion revision bất biến, lịch sử giữ đúng FK |
| FN-01–FN-02, NFR-06 | Hash mật khẩu/token, kiểm account + membership + scope, grant hồ sơ tối thiểu |
| RL-02–RL-03, BR-12, NFR-01 | Transaction/idempotency/version, đồng bộ sau commit; schema hỗ trợ nhưng không bảo đảm latency mạng |
| FN-05, RL-05, SP-04 | Audit đã lọc, xóa mềm, ledger không hồi tố; không log secret/prompt nhạy cảm |
| NFR-07, US-01–US-03 | Miền trạng thái có ánh xạ nhãn đúng Glossary, lỗi lượng/phiên bản rõ; thiết kế UI tiếp tục ở tài liệu giao diện, không tạo bảng cho màn hình |
| PF-01–PF-05, RL-06–RL-07, SP-05 | Index đề xuất, metrics, bộ test và yêu cầu backup; chưa tuyên bố đạt trước triển khai |

## 11. Kiểm tra thiết kế và ca kiểm thử khi triển khai

### 11.1. Bộ ca từ yêu cầu

Các ca dưới đây là **đặc tả kiểm thử**, không được hiểu là đã chạy ứng dụng/DB sản phẩm. Dùng partition, boundary value, tổ hợp điều kiện và use-case-based test theo AGENTS.md; E2E-01–E2E-06 là kịch bản tích hợp ở báo cáo nguồn.

| Mã | Dữ liệu/thao tác | Kết quả phải kiểm chứng |
|---|---|---|
| DB-T01 | Hai đăng ký đồng thời cùng email; một ghi lỗi giữa account/profile/scope | Tối đa một email; rollback không để account USER thiếu scope/profile; không tạo ADMIN |
| DB-T02 | Member vừa bị loại, account locked, invitation chưa chấp nhận, session revoked | Mọi đọc/ghi bị kiểm quyền hiện tại; chỉ người nhận đọc được lời mời của mình; ADMIN không tự đọc kho |
| DB-T03 | Chuyển scope; ràng buộc tự do; đọc hồ sơ người ăn khác không grant | Không chuyển dữ liệu; giữ raw constraint; chặn kết luận an toàn và truy cập hồ sơ ngoài quyền |
| DB-T04 | Mua 300 g từ 500 g; mua đủ; mua vượt có/không xác nhận | Dòng đã mua 300 và mở 200; đúng một lô 300; không tồn 500 giả; vượt chỉ khi xác nhận |
| DB-T05 | Retry cùng key/hash, cùng key khác hash, mất phản hồi sau commit, hai người mua cùng version | Một kết quả nguyên tử; khác hash conflict; không tạo lô thứ hai; ghi version cũ thất bại |
| DB-T06 | Tiêm lỗi trước commit mua/giảm nhiều lô; sửa số 0, âm, hơn tồn | Rollback toàn bộ; lượng nhập >0; SUM tồn không âm; key thất bại không ngăn retry hợp lệ |
| DB-T07 | Nhập thủ công hai lần cùng tên; mua có hạn quá khứ; nhập quá khứ để đối soát | Hai lô khác; UC-06 từ chối quá khứ; UC-07 cho đối soát có xác nhận, không là tồn khả dụng/mua giả |
| DB-T08 | Hạn còn 4, 3, 0, -1 ngày; số dư 0; hai scheduler; A→B→A | Chỉ 3 và 0 nhắc nếu còn lượng; một sự kiện mỗi (lot,expiry), nhiều recipient không trùng; A không nhắc lại |
| DB-T09 | Nhập 500 g, USE -200, EXPIRED_DISCARD -100, CORRECTION +50 | Tồn 250, tiêu thụ 200, lãng phí hết hạn 100; correction không vào ba báo cáo mua/dùng/lãng phí |
| DB-T10 | Thay tỷ lệ conversion và nhóm danh mục sau mua; g↔kg, gói→kg | Bản cũ vẫn dùng FK revision cũ; phân loại lịch sử giữ nguyên; gói→kg bị từ chối; đơn vị khác đại lượng không cộng |
| DB-T11 | Hai bữa cần 500 g, kho 300 g; lô hết hạn trước ngày bữa sau; lặp UC-09 | Tối đa phân bổ 300 một lần; thiếu ít nhất 200 theo hạn; không cộng dồn; không trừ kho |
| DB-T12 | Có dòng tay/dòng mua, đổi nhu cầu về 0, đổi đích danh sách | Chỉ phần mở nguồn được thay/ẩn; giữ tay/mua; xác nhận chuyển phần nguồn đích cũ để tránh hai bộ nhu cầu |
| DB-T13 | Kho thêm lô sau preview; plan/list version đổi; cùng key sinh danh sách retry | inventory_version bắt cả phantom lô mới; yêu cầu xem/xác nhận lại; không lưu thiếu dựa snapshot cũ |
| DB-T14 | Chọn AI vào plan, lưu AI hai lần, hai người lưu cùng candidate, sửa/ngừng recipe version | Chọn plan không tạo recipe cá nhân; lưu cùng người duy nhất; khác người bản riêng; plan giữ version; inactive không dùng mới |
| DB-T15 | Dị ứng hard, thiếu dữ liệu, AI thiếu 300/500 g, lỗi provider, phản hồi xin ghi DB | Đúng AI-T01–AI-T08; loại vi phạm/chưa xác minh; thiếu không thành tồn; fallback qua cùng kiểm tra; không thực thi lệnh |
| DB-T16 | Vô hiệu hóa trưởng có người kế nhiệm/không còn người; lỗi lúc chuyển quyền | Chọn người ACTIVE tham gia sớm nhất hoặc INACTIVE nhóm; revoke session; rollback cả quyết định nếu lỗi |
| DB-T17 | Chia sẻ trước/sau mua, danh sách nguồn plan khác scope, member rời khi đang giao | Sau mua cấm đổi; trước mua kiểm quyền/tách nguồn có xác nhận; gỡ phân công mở, không sửa lịch sử mua |
| DB-T18 | Duyệt dữ liệu riêng; target đã sửa; đơn vị lạ; xóa catalog tham chiếu | Không công khai; version conflict; đơn vị lạ không vào phép tính; RESTRICT/INACTIVE giữ lịch sử |
| DB-T19 | Mất nguồn metrics; đọc cảnh báo; lỗi lưu action | Báo thiếu dữ liệu, không 0 giả; đọc không tự RESOLVED; ghi action+audit nguyên tử |
| DB-T20 | Chết tiến trình sau commit lô; lỗi inbox; không có người nhận; mất lịch đến quá hạn | Task còn để retry; không ghi dedup khi inbox lỗi/không người nhận; không đảo mua; báo lịch trễ, không lãng phí giả |

### 11.2. Phạm vi kiểm chứng của deliverable

- Kiểm tra mọi bảng có PK, mọi FK chỉ đúng bảng/cột, FK ghép đúng số cột, các bảng nối không giấu danh sách trong text. FK ghép PURCHASE_LINE→INVENTORY_MOVEMENT bảo đảm đã có movement tương ứng; khi dựng DDL, tạo các bảng trước rồi ADD CONSTRAINT nếu thứ tự khai báo chưa cho phép tham chiếu tiến.
- Kiểm tra entity/quan hệ trong các ERD đối chiếu cùng lược đồ, render PlantUML để phát hiện lỗi cú pháp.
- Kiểm tra ma trận đủ UC-01–UC-16, FR-01–FR-26, BR-01–BR-12, INT-01; đối chiếu trạng thái với GT-04/GT-16–GT-21.
- Kiểm tra ví dụ số lượng, mua một phần, thiếu không cộng dồn, khóa nhắc A→B→A và quy đổi giữ revision bằng mô phỏng tính toán nhỏ. Đây chỉ là kiểm tra logic tài liệu, **không thay** integration test với khóa/transaction DB thực.
- Chưa có migration, backend, unit/integration test phần mềm, thử tải, backup/restore hoặc cấu hình phân quyền DB sản phẩm. Những phần này thuộc bước triển khai sau thiết kế; không phải sản phẩm được yêu cầu trong lần giao tài liệu này.

### 11.3. Kết quả kiểm chứng tài liệu

| Kiểm tra đã thực hiện | Kết quả / giới hạn |
|---|---|
| Parse Markdown bằng markdown-it; kiểm tra fence và placeholder | Đạt; không còn khối ERD chờ bổ sung |
| Trích lược đồ, kiểm tra PK, cột/kiểu đích và khóa tham chiếu của FK | **50 bảng miền** (47 bảng thiết kế ban đầu + 2 bảng `[BT-R02]` + 1 bảng `PUSH_SUBSCRIPTION` `[BT-R04]`), khớp `src/adapters/sql/migrations` (51 bảng tính cả `schema_migrations`); FK hợp lệ về cấu trúc; không suy ra rằng DB đã thực thi các CHECK/transaction |
| Đối chiếu entity và cột PK/FK trên ERD với lược đồ | Đủ 49 bảng trong 6 view ERD + `PUSH_SUBSCRIPTION` (`[BT-R04]`) khai báo chi tiết tại §5.6 thành **50 bảng miền**; các liên kết phụ không vẽ đã được khai báo ở mục 5 |
| PlantUML 1.2026.2: kiểm cú pháp và render SVG bằng Smetana | 6/6 sơ đồ render thành công; đã xem bản render hai view nhiều quan hệ (mua–kho và công thức–kế hoạch). SVG/PNG chỉ dùng kiểm tra tạm, không phải file nộp thêm |
| Mã truy vết và đường dẫn nguồn | Đủ bộ UC/FR/BR/GT/ST trong phạm vi, mã có ở báo cáo nguồn; đường dẫn tài liệu/slide/practice được kiểm tra tồn tại |
| Mô phỏng decimal và giá trị biên | Đạt cho tách 500→300+200, tồn 250 sau sử dụng/loại bỏ/điều chỉnh, quy đổi giữ bản cũ, cửa sổ 4/3/0/-1, khóa A→B→A, FEFO theo ngày và sinh lại không cộng lượng |
| Kiểm thử ứng dụng/DB, hiệu năng, phục hồi | Chưa thực hiện vì đây là deliverable thiết kế, chưa có triển khai tương ứng |

Chỉ thêm `docs/Thiet_Ke_Co_So_Du_Lieu.md`, không sửa đề bài, báo cáo yêu cầu, kiến trúc, backlog hoặc bài thực hành. Thư mục làm việc hiện không phải Git repository, nên không có kết quả `git diff`/commit để báo cáo.

## 12. Kết luận và quyết định cần chốt trước coding

Thiết kế bám theo persistent concepts, kiến trúc phân lớp và các giả định hiện hành; bảng nghiệp vụ tách danh tính, chi tiết và lịch sử, có chứng minh FD/khóa đến 3NF. Snapshot nhãn lịch sử, lượng nhập lặp qua chứng từ–sổ kho và snapshot AI đã được giải trình, không ngụy trang thành dữ liệu chuẩn hóa hoàn toàn.

Các lựa chọn chi tiết (hợp đồng repository/transaction, kiểu decimal, lịch/retry nhắc hạn, DBMS PostgreSQL ≥ 15) đã chốt tại `Thiet_Ke_Chi_Tiet/Thiet_ke_chi_tiet_hop_nhat_de_xuat/Quyet_Dinh.md` và đã hiện thực trong `src/adapters/sql/migrations`.

**Nguồn sự thật:** mua = PURCHASE_LINE + dòng đã chốt; số dư = SUM(INVENTORY_MOVEMENT); định lượng = conversion revision bất biến; lịch sử kế hoạch = phiên bản/candidate đã chọn; trạng thái hạn = số dư + ngày lịch; nhắc đã thành công = EXPIRY_REMINDER + recipient cùng commit. Không lấy kết quả AI, thông báo hay audit làm nguồn thay thế để ghi lượng tồn.
