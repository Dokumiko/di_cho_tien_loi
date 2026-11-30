# Realization TV5

[Hồ sơ thiết kế](../README.md) · [Bản hợp nhất gốc](../../Thiet_Ke_Chi_Tiet_Hop_Nhat_De_Xuat.md) · **TKCT-BT-1.0 · HIỆU LỰC BẢN THỬ**

[Chỉ mục realization](README.md) · [Class view](../Mo_Hinh_Lop/CD-05.md) · [API](../API_Backend.md) · [H1–H5](../Hop_Dong_Noi_Bo.md)

### 4.4. Dữ liệu nền, kiểm duyệt và giám sát

**Bảng lớp nhận bổ sung TV5:** các method giữ theo TV5 `lớp/sequence` §2 và bảng message SD-14A/B; `CatalogAdminService.listRecords/getRecord/previewChange/createRecord/updateRecord/deactivate/deleteUnreferenced` nhận `(admin,path,inputOrQuery?)` trả C01–07 DTO; `RecipeLibraryService.listRecipes/getRecipe/previewRecipe/publishRevision/deactivateRecipe/deleteUnreferenced` tương ứng C08–14; `ModerationService.listCases/getCase/decide` theo M01–03; `MonitoringService.getDashboard/getAlertDetail/recordAction` theo O01–03. Mọi public entry quản trị gọi `requireAdmin` kể cả GET detail; lệnh ghi lặp kiểm trong TX. Các operation nhận message:

| Lớp/port | Chữ ký/guard |
|---|---|
| `ModerationRepository` | `getCase(admin,caseId,tx?): ModerationCaseDetail`, `lockCase(tx,caseId): ModerationCase`; `updateDecision(tx,decision,expectedVersion):Boolean`. Update `WHERE version_no=expected AND status=PENDING`; false ⇒ 409. |
| `ModerationTargetHandler` | `loadSnippet(admin,targetRef,tx?): SafeSnippet` (chỉ đoạn đã gắn cờ và version), `validateTarget(tx,ref,expectedTargetVersion):Boolean`, `applyStandardization(tx,ref,standard,expectedTargetVersion):Boolean`. Registry chọn theo allowlist, gọi control/port của **chủ** target; false là conflict, domain violation ném 422, cả hai không commit. `ActiveRef` kiểm mục chuẩn dưới khóa catalog qua `CatalogLookup.validateStandard(ref,tx):Boolean`. |
| `MonitoringRepository` | `readSamples(from,to):MetricSamples`, `findAlerts(filter,page):Page<AlertSummary>`, `getAlertDetail(alertId,tx?):AlertDetail`, `lockAlert(tx,alertId):SystemAlert`, `updateStatus(tx,alertId,nextStatus,expectedVersion):Boolean`, `insertAction(tx,action):Id`. `updateStatus` luôn tăng version cho action thành công, ngay cả ghi chú nextStatus bằng status cũ; 0 hàng ⇒ false. `MonitoringSink.recordSample(sample):void`/`raiseAlert(safeEvent):Id` theo TV5 API §4; thu thập lỗi không phá TX mua. |

**SD-14A/B giữ TV5 với bổ sung:** đối tượng đúng loại, ADMIN từng request. Preview chỉ đọc. `createRecord/updateRecord` đóng một TX với audit, kiểm lại version và active references; conversion đổi revision tắt bản hiện hành và insert revision mới cùng TX, không sửa factor cũ. Không gọi delete nếu có tham chiếu hoặc case mở; kiểm lại trong TX (FK hàng rào cuối) → 409 `REFERENCED`; người dùng chủ động chọn ngừng dùng, không fallback ghi khác tự động. `deactivate` kiểm version, tăng khi đổi, không cascade; catalog revision/vùng gợi ý không sửa expiry. SD-14A/B không nhận key, lỗi bất kỳ update/insert/audit rollback, giữ contract C01–07 thay ID cũ.

<a id="sq-14c"></a>

**SQ-14c — Publish (thay SD-14C).**

```plantuml
@startuml
actor "Quản trị" as U
boundary RecipeLibraryController as C
control RecipeLibraryService as S
participant IAccessGuard as A
participant CatalogLookup as L
participant RecipeLibraryWritePort as R
participant TransactionManager as T
U -> C : publishLibraryRecipe / publishLibraryRevision
C -> S : publishRevision(admin,recipeId,input)
S -> T : begin()
S -> A : requireAdmin(admin,tx)
ref over S,L : Khóa catalog cho ghi; guard lỗi thì dừng, không gọi port ghi
opt sửa recipe hiện có
 S -> R : lockRecipe(tx,admin,recipeId)
end
S -> L : validateRecipeDraft(draft,tx)
alt không admin / version lệch / food hoặc unit đã ngừng / draft sai
 S -> T : rollback(tx)
 S --> C : 403/409/422; không tạo revision
else đủ guard
 S -> R : insertRevision(tx,admin,recipeId,expectedVersion,validated)
 ref over S,R : Audit cùng TX; bản cũ bất biến
 alt ghi/audit lỗi
  S -> T : rollback(tx)
  S --> C : 409/503
 else thành công
  S -> T : commit(tx)
  S --> C : 201 RecipeVersionView
 end
end
C --> U : tải revision hoặc sửa dữ liệu
@enduml
```

<a id="sq-14d"></a>

**SQ-14d — Kiểm duyệt (thay SD-14D).** GET M01/M02 → `requireAdmin` → query case/detail qua repo và `loadSnippet`; không truy kho/profile thô, không đánh dấu. Khi M03 đi qua các bước sau; xử lý tuần tự, guard nào sai dừng ngay.

| Bước | Message → guard → kết quả |
|---|---|
| 1 | `ModerationController.moderation.decide` → `ModerationService.decide(admin,caseId,cmd)` → begin/`requireAdmin`/khóa catalog và scope target → `lockCase`; snapshot version/case PENDING + version target (`validateTarget`). Sai version/đã xử lý/target đổi ⇒ rollback, 409 (nếu không thấy/quyền ⇒ 404/403). |
| 2 | Nếu STANDARDIZED → `CatalogLookup.validateStandard(standard,tx)` phải `active=true`, đúng loại và đại lượng → `ModerationTargetHandler.applyStandardization(...)` phải `applied=true`; inactive/sai đích ⇒ rollback 422, false ⇒ rollback 409. Nếu APPROVED → không ghi đích, giữ scope. Nếu REJECTED → lý do bắt buộc, trạng thái hạn chế dựa case, không tự ghi/công khai công thức. |
| 3 | `ModerationRepository.updateDecision(...,expectedVersion)` phải `updated=true`; nếu false ⇒ rollback kể cả đích đã apply, không chèn audit. Chỉ sau true mới `AuditPort.append`; audit lỗi rollback toàn bộ. Mọi bước đạt → commit → 200 case mới. UI-18 409 tải detail, 422 sửa đích/lý do, không đóng vụ khi chuẩn hóa thất bại. |

```plantuml
@startuml
actor "Quản trị" as U
boundary ModerationController as C
control ModerationService as S
participant TransactionManager as T
participant IAccessGuard as A
participant ModerationRepository as R
participant CatalogLookup as L
participant ModerationTargetHandler as H
U -> C : decideModerationCase(cmd)
C -> S : decide(admin,caseId,cmd)
S -> T : begin()
S -> A : requireAdmin(admin,tx)
ref over S,R : Nếu đủ quyền, lockCase và validateTarget
alt không quyền hoặc stale/đã xử lý
 S -> T : rollback(tx)
 S --> C : 401/403/404/409
else đúng quyền/phiên bản
 opt STANDARDIZED
  S -> L : validateStandard(standard,tx)
  opt active và đúng đại lượng
   S -> H : applyStandardization(tx,ref,standard,targetVersion)
  end
 end
 alt đích không hợp lệ / applied=false / thiếu lý do từ chối
  S -> T : rollback(tx)
  S --> C : 422/409; giữ vụ mở
 else guard hợp lệ
  S -> R : updateDecision(tx,decision,expectedVersion)
  ref over S,R : Chỉ append audit sau updated=true
  alt updated=false hoặc lỗi ghi
   S -> T : rollback(tx)
   S --> C : 409/503; rollback cả đích
  else tất cả được ghi
   S -> T : commit(tx)
   S --> C : 200 ModerationCaseDetail
  end
 end
end
C --> U : kết quả hoặc phục hồi theo mã lỗi
@enduml
```

Handler chỉ sửa liên kết chưa khóa lịch sử: `SHOPPING_ITEM` phần mở, `USER_CONSTRAINT` rule match (tăng profile.version, xóa mốc xác nhận nếu nội dung đổi); `RECIPE_VERSION` chỉ qua revision mới **cùng owner**, không publish riêng ra thư viện; `INVENTORY_LOT` không đổi lượng/đơn vị/food của lô đã ghi ledger, dùng đối soát bằng chủ qua UC-07; `FAMILY_GROUP` không có đích chuẩn hợp lệ thì chỉ duyệt/từ chối. Với APPROVED/REJECTED một case, không cấp quyền mới; khi chưa đủ chứng cứ, không cho phép dùng kiểm dị ứng/quy đổi kể cả đã duyệt. UI không gửi target scope mới hoặc admin tùy ý ghi movement.

<a id="sq-16a"></a>

**SQ-16a — Đọc nguồn (thay SD-16A):** UI-20 → O01/O02 → `MonitoringService.getDashboard/getAlertDetail` → `requireAdmin` mỗi lần. Dashboard → `MonitoringRepository.readSamples/findAlerts`, `AiUsageReader.fallbackStats`, `ReminderRunReader.readRuns`; mỗi nguồn có `status`; nguồn thiếu → `MISSING` kèm mốc cuối, kỳ rỗng → `EMPTY`, không bao giờ suy tỷ lệ 0 từ nguồn thiếu. O02 → repo `getAlertDetail` + projection tác động từ run an toàn, không sửa status; O02 mất quyền → 403 (hoặc 401 phiên), không lộ dữ liệu. Dashboard lỗi toàn bộ không truy được cả danh tính/DB thì 503 thay vì giả dashboard rỗng. Links nghiệp vụ chỉ qua UC-14/15, không mở kho hoặc chạy lại INT-01 từ dashboard.

<a id="sq-16b"></a>

**SQ-16b — Ghi nhận (thay SD-16B).** Guard cập nhật và chứng cứ tách ba hành vi. Không dùng `resolve` cho ghi chú hoặc xác nhận.

```plantuml
@startuml
actor "Quản trị" as U
boundary MonitoringController as C
control MonitoringService as S
participant IAccessGuard as G
participant MonitoringRepository as R
participant AuditPort as A
participant TransactionManager as T
U -> C : recordAlertAction(cmd)
C -> S : recordAction(admin,alertId,cmd)
S -> T : begin()
S -> G : requireAdmin(admin,tx)
ref over S,G : Không admin: dừng, rollback, không đọc alert
S -> R : lockAlert(tx,alertId)
alt version sai / input không hợp lệ / thiếu bằng chứng khi resolve
 S -> T : rollback(tx)
 S --> C : 409 / 422
else hợp lệ
 alt newStatus null
  note right of S : nextStatus = status hiện tại
 else ACKNOWLEDGED (từ OPEN)
  note right of S : nextStatus = ACKNOWLEDGED
 else RESOLVED (OPEN hoặc ACKNOWLEDGED, có bằng chứng)
  note right of S : nextStatus = RESOLVED
 end
 S -> R : updateStatus(tx,alertId,nextStatus,expectedVersion)
 alt updated=false hoặc lỗi ghi
  S -> T : rollback(tx)
  S --> C : 409/503, không chèn action
 else updated=true
  S -> R : insertAction(tx,action)
  S -> A : append(tx,safeAudit)
  alt action/audit lỗi
   S -> T : rollback(tx)
   S --> C : 503, status/version cũ
  else tất cả được ghi
   S -> T : commit(tx)
   S --> C : 200 AlertDetail
  end
 end
end
C --> U : ghi chú mới hoặc tải lại
@enduml
```

RESOLVED chỉ chấp nhận ghi chú bổ sung (`newStatus=null`) sau khi đã đóng; không mở lại ngầm. `note` không rỗng; `verificationEvidence` chỉ bắt buộc khi RESOLVED, không nhận token/secret làm chứng cứ. Đọc dashboard/detail không tự ACK/resolve.

## Bảng bao phủ nhánh và hợp đồng bổ sung

| Use Case / nhánh | Nơi xử lý / ghi và lỗi |
|---|---|
| UC-14 chính/A1/A2/E1–E3 | SD-14A: preview không ghi, revision, version/audit. |
| UC-14 A3/A4 | SQ-14c + SD-14B: recheck active, xóa chỉ khi chưa dùng, ngừng giữ lịch sử. |
| UC-14 A5/A6/E2/E3 | SQ-14d: `active/applied/updated`, PENDING nếu lỗi, APPROVED không công khai. |
| UC-16 chính/A1–A4/E1 | SQ-16a: tải riêng nguồn, chỉ điều hướng sang nghiệp vụ, thiếu không 0. |
| UC-16 E2/E3 | SQ-16b: note-only, chứng cứ khi giải quyết, version stale/không quyền dừng, rollback action/audit. |

## Sơ đồ mở rộng và đối chiếu thông điệp

<a id="sd-14a-uml"></a>

### SD-14A · Xem trước và sửa dữ liệu nền

```plantuml
@startuml
skinparam defaultFontName Arial
actor "Quản trị" as U
boundary "CatalogController" as B
control "CatalogAdminService" as S
participant "IAccessGuard" as A
participant "CatalogUnitRepository" as R
participant "TransactionManager" as T
participant "CatalogLookup" as I
U -> B : previewCatalogChange / createCatalogRecord / updateCatalogRecord
B -> S : previewChange / createRecord / updateRecord
alt xem trước C03
 S -> A : requireAdmin(admin)
 ref over S,I : Validate loại, active và đại lượng; countReferences, không ghi
 S --> B : 200 tác động hoặc 403/409/422
else xác nhận tạo/sửa
 S -> T : begin()
 S -> A : requireAdmin(admin,tx)
 ref over S,R : Khóa catalog, đọc lại version/tham chiếu/đại lượng
 alt guard lỗi
  S -> T : rollback(tx)
  S --> B : 403/404/409/422
 else hợp lệ
  ref over S,R : Insert/update loại thường; quy đổi: ngừng bản cũ + chèn revision mới; audit
  alt ghi lỗi
   S -> T : rollback(tx)
   S --> B : 409/503
  else ghi đủ
   S -> T : commit(tx)
   S --> B : 201/200 CatalogRecordDetail
  end
 end
end
B --> U : hiển thị tác động hoặc kết quả thực
@enduml
```

| Thông điệp chính | Lớp nhận · hợp đồng và tác động |
|---|---|
| `previewCatalogChange / createCatalogRecord / updateCatalogRecord` | `CatalogController` · Điểm vào boundary hoặc service; body/query/response theo [API](../API_Backend.md). |
| `previewChange / createRecord / updateRecord` | `CatalogAdminService` · Điểm vào boundary hoặc service; body/query/response theo [API](../API_Backend.md). |
| `requireAdmin(admin)` | `IAccessGuard` · Chữ ký, phiên bản và TX theo [hợp đồng nội bộ](../Hop_Dong_Noi_Bo.md) và bảng lớp nhận ở trên. |
| `begin()` | `TransactionManager` · Chữ ký, phiên bản và TX theo [hợp đồng nội bộ](../Hop_Dong_Noi_Bo.md) và bảng lớp nhận ở trên. |
| `requireAdmin(admin,tx)` | `IAccessGuard` · Chữ ký, phiên bản và TX theo [hợp đồng nội bộ](../Hop_Dong_Noi_Bo.md) và bảng lớp nhận ở trên. |
| `rollback(tx)` | `TransactionManager` · Chữ ký, phiên bản và TX theo [hợp đồng nội bộ](../Hop_Dong_Noi_Bo.md) và bảng lớp nhận ở trên. |
| `commit(tx)` | `TransactionManager` · Chữ ký, phiên bản và TX theo [hợp đồng nội bộ](../Hop_Dong_Noi_Bo.md) và bảng lớp nhận ở trên. |

<a id="sd-14b-uml"></a>

### SD-14B · Xóa hay ngừng sử dụng

```plantuml
@startuml
skinparam defaultFontName Arial
actor "Quản trị" as U
boundary "CatalogController" as B
control "CatalogAdminService" as S
participant "IAccessGuard" as A
participant "CatalogUnitRepository" as R
participant "TransactionManager" as T
U -> B : deleteCatalogRecord hoặc deactivateCatalogRecord
B -> S : deleteUnreferenced hoặc deactivate
S -> T : begin()
S -> A : requireAdmin(admin,tx)
ref over S,R : Khóa catalog, kiểm version, tham chiếu và vụ mở
alt ngoài quyền/stale hoặc xóa bản đã tham chiếu
 S -> T : rollback(tx)
 S --> B : 403/404/409 REFERENCED nếu còn tham chiếu
else được xóa hoặc đã xác nhận ngừng
 ref over S,R : Ghi lệnh đã chọn và audit, không tự đổi sang lệnh khác
 alt ghi hoặc FK lỗi
  S -> T : rollback(tx)
  S --> B : 409/503
 else thành công
  S -> T : commit(tx)
  S --> B : 204 xóa hoặc 200 ngừng
 end
end
B --> U : nếu REFERENCED mời chủ động chọn Ngừng sử dụng
@enduml
```

| Thông điệp chính | Lớp nhận · hợp đồng và tác động |
|---|---|
| `deleteCatalogRecord hoặc deactivateCatalogRecord` | `CatalogController` · Điểm vào boundary hoặc service; body/query/response theo [API](../API_Backend.md). |
| `deleteUnreferenced hoặc deactivate` | `CatalogAdminService` · Điểm vào boundary hoặc service; body/query/response theo [API](../API_Backend.md). |
| `begin()` | `TransactionManager` · Chữ ký, phiên bản và TX theo [hợp đồng nội bộ](../Hop_Dong_Noi_Bo.md) và bảng lớp nhận ở trên. |
| `requireAdmin(admin,tx)` | `IAccessGuard` · Chữ ký, phiên bản và TX theo [hợp đồng nội bộ](../Hop_Dong_Noi_Bo.md) và bảng lớp nhận ở trên. |
| `rollback(tx)` | `TransactionManager` · Chữ ký, phiên bản và TX theo [hợp đồng nội bộ](../Hop_Dong_Noi_Bo.md) và bảng lớp nhận ở trên. |
| `commit(tx)` | `TransactionManager` · Chữ ký, phiên bản và TX theo [hợp đồng nội bộ](../Hop_Dong_Noi_Bo.md) và bảng lớp nhận ở trên. |

<a id="sq-16a-uml"></a>

### SQ-16a · Đọc giám sát

```plantuml
@startuml
skinparam defaultFontName Arial
actor "Quản trị" as U
boundary "MonitoringController" as B
control "MonitoringService" as S
participant "IAccessGuard" as A
participant "MonitoringRepository" as R
participant "ReminderRunReader" as T
participant "AiUsageReader" as I
U -> B : getMonitoringDashboard / getMonitoringAlert
B -> S : getDashboard / getAlertDetail
S -> A : requireAdmin(admin)
alt không đủ quyền hoặc khoảng sai
 S --> B : 401/403/422
else xem chi tiết
 S -> R : getAlertDetail(alertId)
 S --> B : 200 hoặc 404, không đổi trạng thái
else xem dashboard
 S -> R : readSamples / findAlerts
 S -> T : readRuns(from,to,page)
 S -> I : fallbackStats(from,to)
 alt lỗi toàn bộ / không đọc được quyền
  S --> B : 503 nguồn thiết yếu (hoặc lỗi quyền tương ứng)
 else có kết quả nguồn tách biệt
  S --> B : 200 AVAILABLE / EMPTY / MISSING; null nếu không mẫu
 end
end
B --> U : trạng thái và mốc; không có nút chạy INT-01
@enduml
```

| Thông điệp chính | Lớp nhận · hợp đồng và tác động |
|---|---|
| `getMonitoringDashboard / getMonitoringAlert` | `MonitoringController` · Điểm vào boundary hoặc service; body/query/response theo [API](../API_Backend.md). |
| `getDashboard / getAlertDetail` | `MonitoringService` · Điểm vào boundary hoặc service; body/query/response theo [API](../API_Backend.md). |
| `requireAdmin(admin)` | `IAccessGuard` · Chữ ký, phiên bản và TX theo [hợp đồng nội bộ](../Hop_Dong_Noi_Bo.md) và bảng lớp nhận ở trên. |
| `getAlertDetail(alertId)` | `MonitoringRepository` · Chữ ký, phiên bản và TX theo [hợp đồng nội bộ](../Hop_Dong_Noi_Bo.md) và bảng lớp nhận ở trên. |
| `readSamples / findAlerts` | `MonitoringRepository` · Chữ ký, phiên bản và TX theo [hợp đồng nội bộ](../Hop_Dong_Noi_Bo.md) và bảng lớp nhận ở trên. |
| `readRuns(from,to,page)` | `ReminderRunReader` · Chữ ký, phiên bản và TX theo [hợp đồng nội bộ](../Hop_Dong_Noi_Bo.md) và bảng lớp nhận ở trên. |
| `fallbackStats(from,to)` | `AiUsageReader` · Chữ ký, phiên bản và TX theo [hợp đồng nội bộ](../Hop_Dong_Noi_Bo.md) và bảng lớp nhận ở trên. |



## Đối chiếu message từ boundary đến control

Chữ ký công khai của boundary là `operationId(HttpRequest):HttpResponse`; thẻ chứa mẫu request/response/lỗi. Bảng lớp nhận ở trên mô tả message phía trong tới repository/port, đặc biệt khi truyền `tx`.

| Message ở biên | Operation nhận | Realization / nhánh |
|---|---|---|
| [C01 `listCatalog`](../API/admin.md#c01) | `CatalogAdminService.listRecords` | [SD-14A](#sd-14a-uml) · UC-14 chính/A1–A2/A4/E1–E3 |
| [C02 `getCatalogRecord`](../API/admin.md#c02) | `CatalogAdminService.getRecord` | [SD-14A](#sd-14a-uml) · UC-14 chính/A1–A2/A4/E1–E3 |
| [C03 `previewCatalogChange`](../API/admin.md#c03) | `CatalogAdminService.previewChange` | [SD-14A](#sd-14a-uml) · UC-14 chính/A1–A2/A4/E1–E3 |
| [C04 `createCatalogRecord`](../API/admin.md#c04) | `CatalogAdminService.createRecord` | [SD-14A](#sd-14a-uml) · UC-14 chính/A1–A2/A4/E1–E3 |
| [C05 `updateCatalogRecord`](../API/admin.md#c05) | `CatalogAdminService.updateRecord` | [SD-14A](#sd-14a-uml) · UC-14 chính/A1–A2/A4/E1–E3 |
| [C06 `deactivateCatalogRecord`](../API/admin.md#c06) | `CatalogAdminService.deactivate` | [SD-14B](#sd-14b-uml) · UC-14 chính/A1–A2/A4/E1–E3 |
| [C07 `deleteCatalogRecord`](../API/admin.md#c07) | `CatalogAdminService.deleteUnreferenced` | [SD-14B](#sd-14b-uml) · UC-14 chính/A1–A2/A4/E1–E3 |
| [C08 `listLibraryRecipes`](../API/admin.md#c08) | `RecipeLibraryService.listRecipes` | [SQ-14c](#sq-14c) · UC-14 A3–A4/E1–E3 |
| [C09 `getLibraryRecipe`](../API/admin.md#c09) | `RecipeLibraryService.getRecipe` | [SQ-14c](#sq-14c) · UC-14 A3–A4/E1–E3 |
| [C10 `previewLibraryRecipe`](../API/admin.md#c10) | `RecipeLibraryService.previewRecipe` | [SQ-14c](#sq-14c) · UC-14 A3–A4/E1–E3 |
| [C11 `publishLibraryRecipe`](../API/admin.md#c11) | `RecipeLibraryService.publishRevision` | [SQ-14c](#sq-14c) · UC-14 A3–A4/E1–E3 |
| [C12 `publishLibraryRevision`](../API/admin.md#c12) | `RecipeLibraryService.publishRevision` | [SQ-14c](#sq-14c) · UC-14 A3–A4/E1–E3 |
| [C13 `deactivateLibraryRecipe`](../API/admin.md#c13) | `RecipeLibraryService.deactivateRecipe` | [SQ-14c](#sq-14c) · UC-14 A3–A4/E1–E3 |
| [C14 `deleteLibraryRecipe`](../API/admin.md#c14) | `RecipeLibraryService.deleteUnreferenced` | [SQ-14c](#sq-14c) · UC-14 A3–A4/E1–E3 |
| [M01 `listModerationCases`](../API/admin.md#m01) | `ModerationService.listCases` | [SQ-14d](#sq-14d) · UC-14 A5–A6/E2–E3 |
| [M02 `getModerationCase`](../API/admin.md#m02) | `ModerationService.getCase` | [SQ-14d](#sq-14d) · UC-14 A5–A6/E2–E3 |
| [M03 `decideModerationCase`](../API/admin.md#m03) | `ModerationService.decide` | [SQ-14d](#sq-14d) · UC-14 A5–A6/E2–E3 |
| [O01 `getMonitoringDashboard`](../API/admin.md#o01) | `MonitoringService.getDashboard` | [SQ-16a](#sq-16a) · UC-16 chính/A1–A4/E1–E3 |
| [O02 `getMonitoringAlert`](../API/admin.md#o02) | `MonitoringService.getAlertDetail` | [SQ-16a](#sq-16a) · UC-16 chính/A1–A4/E1–E3 |
| [O03 `recordAlertAction`](../API/admin.md#o03) | `MonitoringService.recordAction` | [SQ-16b](#sq-16b) · UC-16 chính/A1–A4/E1–E3 |
