# Realization TV4

[Hồ sơ thiết kế](../README.md) · [Bản hợp nhất gốc](../../Thiet_Ke_Chi_Tiet_Hop_Nhat_De_Xuat.md) · **TKCT-BT-1.0 · HIỆU LỰC BẢN THỬ**

[Chỉ mục realization](README.md) · [Class view](../Mo_Hinh_Lop/CD-04.md) · [API](../API_Backend.md) · [H1–H5](../Hop_Dong_Noi_Bo.md)

### 4.3. Công thức, AI, kế hoạch và báo cáo

| Lớp nhận | Operation của các sequence và authority |
|---|---|
| `MealPlanningService` / `MealPlanRepository` | `listInScope(caller,scopeId,query):Page<MealPlanSummary>`, `get(caller,scopeId,planId):MealPlanView`, `create(caller,scopeId,draft):MealPlanView`, `replace(caller,scopeId,planId,draft):MealPlanView`, `hide(caller,scopeId,planId,expectedVersion):void`, `getRequirements(caller,scopeId,planId):RequirementsView`; `load(access,planId,tx?):MealPlan`, `lock(tx,access,planId):MealPlan`, `save(tx,plan,expectedVersion?):MealPlanView` ở repo. |
| `MissingGenerationService` / `MissingGenerationRepository` | `preview(caller,scopeId,planId,target):ShortagePreview`, `confirm(caller,scopeId,planId,cmd,key):GenerationReceipt`; `findCommitted(tx,actorId,key):StoredGeneration?`, `insertCommitted(tx,stored):void` ở repo (StoredGeneration=receipt+scope suy từ plan, requestHash và CSDL §5.3). TV4 điều phối, H3 của TV2 ghi dòng. |
| `RecipeService` / `RecipeRepository` | `search(caller,scopeId,query):RecipeSearchView`, `getDetail(caller,scopeId,recipeId,query):RecipeView`; `RecipeSourcePort` do `RecipeSourceReader` hiện thực (dùng cùng CatalogLookup, AIRecipeContextService và RecipeValidationService khi kiểm candidate); repo `searchInScope(access,query,tx?):RecipeRef[]`, `findReference` H4. Read chỉ trả recipe visible/active, nếu vào từ lịch sử plan xác minh ID plan/dish, lấy đúng nguồn bất biến; không dùng query `versionId` để mở private recipe ở scope khác. |
| `AIRecipeFacade` / `AIRecipeContextService` / `RecipeValidationService` | `suggestRecipes(caller,scopeId,input:SuggestCommand):SuggestionView`; `buildContext(caller,scopeId,input,tx?):AiContext`, `refreshContext(caller,scopeId,input,before,tx):AiContext`; `validateCandidates(raw:RawCandidate[],context:AiContext,tx):ValidationBatch`. Context nội bộ chứa `access, ConstraintBundle, InventorySnapshot, cookDate, servings, extras, prioritizeExpiry`; refresh gọi H1/H2, từ chối thay đổi consent/membership và nếu profile/catalog/kho đổi thì dùng dữ liệu mới để hậu kiểm. Không gửi context nguyên vẹn ra ngoài. |
| `AIRecipeProvider` / `RecipeRepository` / `AiRequestRepository` | `suggest(payload:ProviderPayload,deadlineMs:Int): ProviderResult` (sync/hạn chờ tối đa 10000 ms; return `OK(raw[])` hoặc `TIMEOUT/UNAVAILABLE/INVALID_RESPONSE`, không ghi DB); `findFallback(access,context,tx):RawCandidate[]` chỉ thư viện CURATED còn dùng, lọc theo food khả dụng, giữ revision ID. `start(input:SafeAiRequest):Id`, `finish(tx,requestId,batch,context,usedFallback):SuggestionView`, `fail(requestId,errorCode,usedFallback):void` theo CSDL §5.5. Metadata/tối thiểu, ghi start độc lập không giữ khóa khi gọi provider; fail dùng TX riêng chỉ mã lỗi, không lưu raw output nhạy cảm. |
| `RecipeCollectionService` | `listCollection(caller,scopeId,query):Page<CollectionItem>`; `saveCandidate` theo H4, `setFavorite(caller,scopeId,recipeId,desired,expectedVersion):FlagView`, `setPopular(caller,scopeId,recipeId,desired,expectedVersion):FlagView`. Lưu qua `CollectionRepository.setFavorite(tx,accountId,recipeId,desired)`, `.setPopular(tx,scopeId,recipeId,desired,expectedVersion)`; `insertPersonalRecipe(tx,candidate,ownerScopeId):SavedRecipe` ở RecipeRepository; thêm favorite qua `CollectionRepository.setFavorite` trong cùng TX. |
| `ReportQueryService` / `FoodReportReadRepository` | `get(caller,scopeId,filter:ReportFilter):ReportView`; `read(access,filter,asOf):ReportRows` projection trong snapshot đọc, cả phiên/quyền cùng thời điểm, source lỗi nội bộ `QUERY_FAILED`. |

<a id="sq-08"></a>

**SQ-08 — Lập/sửa kế hoạch (TV4 §3.1 SQ-08 với thay thế A2/form).** `MealPlanController` → `MealPlanningService.create/replace` → begin → `authorize` và `lock` (sửa) → `resolveForPlan` cho từng món mới/đổi; món giữ nguyên được đọc lịch sử H4 → `save` plan/slot/dish + audit → commit → 201/200. Lỗi permission/version/source hoặc ghi bất kỳ → rollback + mã lỗi; không gọi gen khi chưa có xác nhận. A1 đọc `listInScope/get`; A3 `hide` chỉ ẩn, giữ tham chiếu và danh sách đã sinh; A4 chọn recipe không AI; A5 `getRequirements` chỉ tính H2, sang UI-12; E3 nếu sinh thất bại, bản kế hoạch commit trước vẫn có. Bản sửa dùng PUT thay bộ slots; `CONFIRMED` được sửa nhưng không chuyển ngược `DRAFT`, chế độ mới bắt đầu Nháp, xác nhận qua PUT giữ nội dung hoặc sửa kèm; không tạo trạng thái mới. Không đụng ledger.

<a id="sq-09"></a>

**SQ-09 — Sinh danh sách (thay TV4 §3.2.2).** Preview: `MissingGenerationController.previewMissingGeneration` → `MissingGenerationService.preview` → guard scope/plan/đích → `MealPlanRepository.load`, `RecipeSourcePort.resolveForPlan`, snapshot H2, `getTargetSnapshot` trong một snapshot quyền/dữ liệu → `ShortageCalculator.calculate` và so change set H3 → 200 (kể cả 0) hoặc 422/404/503. Không update DB và không yêu cầu key. Confirm dưới đây; mọi lỗi trong `ref` đi vào nhánh lỗi tương ứng, không gọi operation kế tiếp với access null.

```plantuml
@startuml
actor "Người lập kế hoạch" as U
boundary MissingGenerationController as C
control MissingGenerationService as S
participant TransactionManager as T
participant IAccessGuard as A
participant MissingGenerationRepository as G
participant InventoryReadRepository as I
participant ShoppingListWritePort as W
U -> C : confirmMissingGeneration(cmd,key)
C -> S : confirm(caller,scopeId,planId,cmd,key)
S -> T : begin()
S -> A : authorize(caller,scopeId,WRITE,tx)
ref over S,A : Kiểm quyền plan/đích trước replay (H3)
alt mất quyền hoặc ngoài scope
 S -> T : rollback(tx)
 S --> C : 401/403/404; không có receipt cũ
else đủ quyền
 S -> G : findCommitted(tx,actorId,key)
 alt hash khác
  S -> T : rollback(tx)
  S --> C : 409 IDEMPOTENCY_MISMATCH
 else đã commit cùng hash, đích lưu vẫn thuộc quyền
  S -> T : commit(tx)
  S --> C : 200 receipt cũ
 else lệnh mới
  S -> W : getTargetSnapshot(access,planId,target,tx)
  S -> I : snapshot(access,filter,tx)
  ref over S,W : Khóa plan/list theo H3, đọc lại; resolveForPlan + calculate + fingerprint
  alt version / fingerprint lệch hoặc không tính được
   S -> T : rollback(tx)
   S --> C : 409 PREVIEW_CHANGED / 422 hoặc lỗi nguồn
  else xem trước còn đúng
   S -> W : applyPlanShortagesInTx(tx,access,planId,target,desiredLines,checked)
   ref over S,G : Kể cả desiredLines rỗng; insertCommitted + audit chỉ khi apply OK
   alt lỗi ghi dòng hoặc receipt/audit
    S -> T : rollback(tx)
    S --> C : 409/503; giữ kế hoạch
   else ghi thành công
    S -> T : commit(tx)
    S --> C : 201 UPDATED hoặc 200 NO_SHORTAGE
   end
  end
 end
end
C --> U : cập nhật list hoặc preview/xác nhận mới
@enduml
```

Việc kiểm quyền đích từ receipt cùng hash là guard đọc hiện tại trong nhánh replay; nếu đích mất quyền trả 404 và rollback/đóng TX đọc (không đi nhánh mới). `listId=null` cho `NO_SHORTAGE`, kể cả vừa ẩn dòng, không suy từ đó rằng “không ghi gì”. MERGE **cùng scope**; nếu có dòng tay tương tự chỉ cảnh báo. Một inventory version mới bắt cả lô thêm sau preview; ngày lịch trong fingerprint bắt qua nửa đêm ngay cả khi kho không ghi.

<a id="sq-13"></a>

**SQ-13 — Báo cáo (thay TV4 §3.3.2 và F1 ví dụ).** `ReportController.getFoodReport` → `ReportQueryService.get` → `authorize` → `FoodReportReadRepository.read(access,filter,asOf)` → projection. Trong kỳ lịch Việt Nam `[from 00:00, ngày sau to 00:00)` đọc chứng từ mua hợp lệ, USE, EXPIRED_DISCARD; riêng OTHER_DISCARD, MANUAL_IN, CORRECTION có loại riêng (không cộng vào báo cáo chính). Dùng category_at_entry_id/revision của từng lô theo CSDL §6.3, không lệch vì danh mục ngừng. Quá hạn còn tồn tại **asOf hiện tại**, không phụ thuộc from/to; nếu muốn biết số phát sinh trong kỳ dùng `hasPeriodData`, khác tình trạng quá hạn hiện tại. Dùng groupBy category/food (food null vẫn giữ tên gốc), standardUnitId, kỳ; không cộng chéo đại lượng/mã ngay cả khi cùng danh mục, khi thiếu quy đổi chiếu lượng gốc và cảnh báo. `QUERY_FAILED` → 503 `REPORT_SOURCE_UNAVAILABLE`, không `hasData:false`; mất quyền → 404; khoảng ngày sai → 422. Không TX ghi.

## Bảng bao phủ nhánh và hợp đồng bổ sung

| Use Case / nhánh | Nơi xử lý / ghi và lỗi |
|---|---|
| UC-08 A1–A5/E1–E3 | SQ-08/D1–D6: đọc, PUT, ẩn, chọn nguồn và tính nhu cầu; sinh lỗi không đảo plan đã lưu. |
| UC-09 A1–A4/E1–E3 | SQ-09/H3: MERGE/NEW, tập rỗng, rerun, không quy đổi, version/hash, rollback. |
| UC-13 A1–A4/E1–E3 | SQ-13: đúng kỳ và loại số, không cộng chéo đơn vị, rỗng khác lỗi, dữ liệu quá hạn tại asOf. |

## Sơ đồ mở rộng và đối chiếu thông điệp

<a id="sq-08-uml"></a>

### SQ-08 · Lưu kế hoạch

```plantuml
@startuml
skinparam defaultFontName Arial
actor "Người dùng" as U
boundary "MealPlanController" as B
control "MealPlanningService" as S
participant "IAccessGuard" as A
participant "MealPlanRepository" as R
participant "TransactionManager" as T
participant "RecipeSourcePort" as I
U -> B : createMealPlan / replaceMealPlan
B -> S : create / replace(caller,scopeId,...,cmd)
S -> T : begin()
S -> A : authorize(caller,scopeId,WRITE,tx)
ref over S,R : PUT khóa plan, kiểm expectedVersion và chống lùi từ CONFIRMED
alt lỗi quyền/version/kỳ hoặc nguồn
 S -> T : rollback(tx)
 S --> B : 401/404/409/422
else hợp lệ
 loop món mới hoặc đã đổi
  S -> I : resolveForPlan(access,source,NEW_USE,tx,usage)
 end
 opt mọi nguồn hợp lệ
  S -> R : save(tx, plan/slot/dish)
  ref over S,R : audit cùng tx, không có writer kho
 end
 alt lỗi resolve/ghi
  S -> T : rollback(tx)
  S --> B : 422/503
 else lưu thành công
  S -> T : commit(tx)
  S --> B : 201/200 MealPlanView
 end
end
B --> U : hiển thị bản plan, chưa sinh danh sách
@enduml
```

| Thông điệp chính | Lớp nhận · hợp đồng và tác động |
|---|---|
| `createMealPlan / replaceMealPlan` | `MealPlanController` · Điểm vào boundary hoặc service; body/query/response theo [API](../API_Backend.md). |
| `create / replace(caller,scopeId,...,cmd)` | `MealPlanningService` · Điểm vào boundary hoặc service; body/query/response theo [API](../API_Backend.md). |
| `begin()` | `TransactionManager` · Chữ ký, phiên bản và TX theo [hợp đồng nội bộ](../Hop_Dong_Noi_Bo.md) và bảng lớp nhận ở trên. |
| `authorize(caller,scopeId,WRITE,tx)` | `IAccessGuard` · Chữ ký, phiên bản và TX theo [hợp đồng nội bộ](../Hop_Dong_Noi_Bo.md) và bảng lớp nhận ở trên. |
| `rollback(tx)` | `TransactionManager` · Chữ ký, phiên bản và TX theo [hợp đồng nội bộ](../Hop_Dong_Noi_Bo.md) và bảng lớp nhận ở trên. |
| `resolveForPlan(access,source,NEW_USE,tx,usage)` | `RecipeSourcePort` · Chữ ký, phiên bản và TX theo [hợp đồng nội bộ](../Hop_Dong_Noi_Bo.md) và bảng lớp nhận ở trên. |
| `save(tx, plan/slot/dish)` | `MealPlanRepository` · Chữ ký, phiên bản và TX theo [hợp đồng nội bộ](../Hop_Dong_Noi_Bo.md) và bảng lớp nhận ở trên. |
| `commit(tx)` | `TransactionManager` · Chữ ký, phiên bản và TX theo [hợp đồng nội bộ](../Hop_Dong_Noi_Bo.md) và bảng lớp nhận ở trên. |

<a id="sq-13-uml"></a>

### SQ-13 · Đọc báo cáo thực phẩm

```plantuml
@startuml
skinparam defaultFontName Arial
actor "Người dùng" as U
boundary "ReportController" as B
control "ReportQueryService" as S
participant "IAccessGuard" as A
participant "FoodReportReadRepository" as R
participant "Clock" as T
U -> B : getFoodReport(query)
B -> S : get(caller,scopeId,filter)
S -> A : authorize(caller,scopeId,READ)
alt ngoài quyền hoặc kỳ sai
 S --> B : 401/404/422
else hợp lệ
 S -> T : now()
 S -> R : read(access,filter,asOf)
 alt QUERY_FAILED
  S --> B : 503 REPORT_SOURCE_UNAVAILABLE
 else nguồn đọc được
  ref over S,R : Tách mua/USE/EXPIRED_DISCARD và khác; quá hạn tại asOf
  S --> B : 200 ReportView, rỗng hợp lệ khác lỗi nguồn
 end
end
B --> U : hiển thị đúng đơn vị/loại số, hoặc Thử tải lại
@enduml
```

| Thông điệp chính | Lớp nhận · hợp đồng và tác động |
|---|---|
| `getFoodReport(query)` | `ReportController` · Điểm vào boundary hoặc service; body/query/response theo [API](../API_Backend.md). |
| `get(caller,scopeId,filter)` | `ReportQueryService` · Điểm vào boundary hoặc service; body/query/response theo [API](../API_Backend.md). |
| `authorize(caller,scopeId,READ)` | `IAccessGuard` · Chữ ký, phiên bản và TX theo [hợp đồng nội bộ](../Hop_Dong_Noi_Bo.md) và bảng lớp nhận ở trên. |
| `now()` | `Clock` · Chữ ký, phiên bản và TX theo [hợp đồng nội bộ](../Hop_Dong_Noi_Bo.md) và bảng lớp nhận ở trên. |
| `read(access,filter,asOf)` | `FoodReportReadRepository` · Chữ ký, phiên bản và TX theo [hợp đồng nội bộ](../Hop_Dong_Noi_Bo.md) và bảng lớp nhận ở trên. |



## Đối chiếu message từ boundary đến control

Chữ ký công khai của boundary là `operationId(HttpRequest):HttpResponse`; thẻ chứa mẫu request/response/lỗi. Bảng lớp nhận ở trên mô tả message phía trong tới repository/port, đặc biệt khi truyền `tx`.

| Message ở biên | Operation nhận | Realization / nhánh |
|---|---|---|
| [D1 `listMealPlans`](../API/plan.md#d1) | `MealPlanningService.listInScope` | [SQ-08](#sq-08) · UC-08 chính/A1–A5/E1–E3 |
| [D3 `getMealPlan`](../API/plan.md#d3) | `MealPlanningService.get` | [SQ-08](#sq-08) · UC-08 chính/A1–A5/E1–E3 |
| [D2 `createMealPlan`](../API/plan.md#d2) | `MealPlanningService.create` | [SQ-08](#sq-08) · UC-08 chính/A1–A5/E1–E3 |
| [D4 `replaceMealPlan`](../API/plan.md#d4) | `MealPlanningService.replace` | [SQ-08](#sq-08) · UC-08 chính/A1–A5/E1–E3 |
| [D5 `hideMealPlan`](../API/plan.md#d5) | `MealPlanningService.hide` | [SQ-08](#sq-08) · UC-08 chính/A1–A5/E1–E3 |
| [D6 `getPlanRequirements`](../API/plan.md#d6) | `MealPlanningService.getRequirements` | [SQ-08](#sq-08) · UC-08 chính/A1–A5/E1–E3 |
| [E1 `previewMissingGeneration`](../API/plan.md#e1) | `MissingGenerationService.preview` | [SQ-09](#sq-09) · UC-09 chính/A1–A4/E1–E3 |
| [E2 `confirmMissingGeneration`](../API/plan.md#e2) | `MissingGenerationService.confirm` | [SQ-09](#sq-09) · UC-09 chính/A1–A4/E1–E3 |
| [F1 `getFoodReport`](../API/plan.md#f1) | `ReportQueryService.get` | [SQ-13](#sq-13) · UC-13 chính/A1–A4/E1–E3 |
