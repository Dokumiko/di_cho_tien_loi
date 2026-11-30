# Realization TV3

[Hồ sơ thiết kế](../README.md) · [Bản hợp nhất gốc](../../Thiet_Ke_Chi_Tiet_Hop_Nhat_De_Xuat.md) · **TKCT-BT-1.0 · HIỆU LỰC BẢN THỬ**

[Chỉ mục realization](README.md) · [Class view](../Mo_Hinh_Lop/CD-03.md) · [API](../API_Backend.md) · [H1–H5](../Hop_Dong_Noi_Bo.md)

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

<a id="sq-10"></a>

**SQ-10 — Tra cứu (thay TV3 UC-10 & A.5).** `RecipeController.searchRecipes/getRecipe` → `RecipeService.search/getDetail` → `authorize` → `RecipeRepository.searchInScope/findReference` → CatalogLookup chuẩn hóa/`checkRuleEvidence` → `InventoryReadRepository.snapshot` → FefoAllocator.`allocate` cho khẩu phần thực và ngày nấu → 200. Tìm theo tên/nguyên liệu chọn hoặc đang có; nếu kho truy cập được, món nấu được đứng trước, sau đó tỷ lệ tổng các tỷ lệ phủ `min(có,cần)/cần` tính theo nguyên liệu đã gộp (không cộng g/ml), hòa theo recipeId. Không kho nguồn → phép đối chiếu `UNKNOWN`, GET công thức vẫn có bản với cảnh báo; tìm **chỉ theo kho** mà không đọc được → 503, không giả kết quả rỗng. Không có món (E1) → 200 rỗng, đổi bộ lọc hoặc chủ động gọi AI. Đổi khẩu phần chỉ tính lại; chương trình không kết luận “an toàn” nếu thiếu chứng cứ/không chọn ràng buộc, không hiện món được xác minh từ data cũ; lịch sử inactive chỉ đọc ở source đã có quyền. Nút Đã nấu đi UI-09 để xác nhận riêng; nút Lập kế hoạch sang UI-11, không tự sinh mua.

<a id="sq-11"></a>

**SQ-11 — AI (thay cả TV3 §2.2.2 và A.8).** `ProviderPayload{servings,ingredients:[{catalogName,availableQuantity,unitCode}],hardRuleCodes[],softRuleCodes[],preferFoodNames[],excludeFoodNames[],prioritizeExpiry}`: định lượng tổng từ lô dùng được, truyền danh mục chuẩn/nhãn đơn vị, **không** account/scope/diner IDs, ngày sinh, tên người, raw hồ sơ, raw notes, secret, ID lô. Mô hình nhận dữ liệu theo schema; trả `{title,baseServings,ingredients:[{name,quantity,unitCode}],steps[]}` hữu hạn; adapter kiểm kiểu/giới hạn/cho phép đúng schema, cấu trúc sai, code/lệnh yêu cầu ghi kho, quyền hoặc bí mật → `INVALID_RESPONSE`, không thực thi nội dung; server tự map tên/đơn vị, dữ liệu không xác minh **loại**. Optional yêu cầu thêm chỉ dùng ID rule/food chuẩn (không cho hạ HARD; không free-text gửi provider). Giữ ID rule bổ sung/strength chuẩn cho recheck lúc dùng candidate, không lưu prompt: `[BT-R02]` `AI_REQUEST_RULE(request_id,rule_id,strength)` ở §8; prefer là ưu tiên mềm không cần lưu, exclude là loại nguyên liệu cứng lưu dưới `AI_REQUEST_EXCLUDED_FOOD` (§8). `additionalRules` không được làm yếu HARD hiện có, áp strength mạnh hơn nếu trùng, đọc lại rule theo ID khi dùng lại. Dùng `cookDate` từ input hoặc ngày nghiệp vụ server; khi chọn vào bữa `resolveForPlan` nhận `DishUse` H4 để hậu kiểm ngày, khẩu phần hiện tại (khi lưu recipe dùng ngày/servings của yêu cầu, lô thay đổi chỉ đổi có–thiếu). Giới hạn raw response đề xuất ≤10 ứng viên, ≤100 nguyên liệu và bước/món, bước ≤2000 ký tự; sai giới hạn đi contract `INVALID_RESPONSE`. Nếu không muốn lưu thêm điều kiện hard này, không thể tái kiểm đúng cùng ứng viên; lưu **tham chiếu chuẩn** nhỏ thay vì log hồ sơ, không đổi phạm vi.

```plantuml
@startuml
actor "Người nội trợ" as U
boundary RecipeController as C
control AIRecipeFacade as S
control AIRecipeContextService as X
participant IAccessGuard as A
participant AiRateLimiter as L
participant AIRecipeProvider as P
participant TransactionManager as T
participant RecipeRepository as R
control RecipeValidationService as V
participant AiRequestRepository as Q
U -> C : suggestRecipes(input)
C -> S : suggestRecipes(caller,scopeId,input)
S -> A : authorize(caller,scopeId,AI_SUGGEST)
S -> L : check(caller,scopeId)
alt từ chối quyền hoặc vượt ngưỡng
 S --> C : 401/404 hoặc 429; dừng, không gọi ngoài
else qua guard
 S -> X : buildContext(caller,scopeId,input)
 ref over X : readForDiners + snapshot + catalog (H1/H2)
 alt thiếu quyền/hồ sơ/kho hoặc lỗi nguồn
  S --> C : 4xx/503 hoặc 200 EMPTY_INVENTORY; không gửi ra ngoài
 else context hợp lệ
  S -> Q : start(safeAiRequest)
  S -> P : suggest(payload,10000)
  P --> S : ứng viên thô hoặc lỗi/timeout
  S -> T : begin()
  S -> X : refreshContext(caller,scopeId,input,before,tx)
  alt quyền mất hoặc grant/membership đổi; context không đọc được
   S -> T : rollback(tx)
   S -> Q : fail(requestId,errorCode,false)
   S --> C : 401/404/422/503; không hiển thị kết quả
  else context hiện tại hợp lệ
   opt provider trả cấu trúc hợp lệ
    S -> V : validateCandidates(raw,currentContext,tx)
   end
   opt lỗi provider hoặc không có món qua hậu kiểm
    S -> R : findFallback(access,currentContext,tx)
    S -> V : validateCandidates(fallback,currentContext,tx)
   end
   opt đọc/hậu kiểm xong (có thể rỗng)
    S -> Q : finish(tx,requestId,batch,currentContext,usedFallback)
   end
   alt đọc/hậu kiểm hoặc finish lỗi
    S -> T : rollback(tx)
    S -> Q : fail(requestId,errorCode,usedFallback)
    S --> C : 503, không trả món chưa chốt
   else finish ghi được metadata
    S -> T : commit(tx)
    S --> C : 200 SuggestionView + checkedAt/source
   end
  end
 end
end
C --> U : kết quả / dự phòng / hướng khôi phục
@enduml
```

`AiRateLimiter.check(caller,scopeId):void`; lỗi `start` dừng trước provider. Refresh khóa ngắn theo §3, đọc `profileVersion`, grant version, membership version, rule/revision và kho **mới**; nếu kho trở thành rỗng thì kết thúc 200 `EMPTY_INVENTORY` với bản mới, không chạy fallback trên snapshot cũ (ghi kết quả kỹ thuật, không candidates). Nếu provider lỗi và quyền còn đúng, `usedFallback` set khi bắt đầu đọc thư viện; mọi batch qua **cùng** validation. `validateCandidates` yêu cầu bằng chứng thành phần + kiểm từng HARD (UNKNOWN không tương đương hợp lệ); dị ứng ưu tiên loại trước; map gộp trùng food/unit, FEFO theo ngày, `available=min(có,cần)`, `missing=max(0,cần−có)`; món đủ dữ liệu nhưng thiếu kho vẫn ACCEPTED. Sau lọc cứng, nếu người dùng bật `prioritizeExpiry` thì món tận dụng lô còn 0–3 ngày Việt Nam và dùng được cho ngày nấu đứng trước (nêu nguyên liệu được tận dụng), rồi điểm ưu tiên mềm, độ phủ, thứ tự stable. Không hiện lý do theo từng người; cảnh báo “Đã đối chiếu theo dữ liệu khai báo; kiểm tra nhãn/thành phần trước khi nấu”, không cam kết y tế. Timeout/sai cấu trúc/toàn bộ bị loại dùng thư viện; không món từ thư viện → `NO_MATCH` cùng nhãn dự phòng, không nới ràng buộc. Log lỗi đã lọc. Không ghi kho, plan hay recipe; chỉ kỹ thuật AI. Khi UI chuyển scope/phiên trong lúc chờ, hủy hoặc bỏ response theo scope và token yêu cầu UI ngay cả nếu response đã được tạo trước khi thu hồi.

<a id="sq-12"></a>

**SQ-12 — Bộ sưu tập (thay TV3 SQ-12 và A.5/A.6).**

```plantuml
@startuml
actor "Người dùng" as U
boundary RecipeController as C
control RecipeCollectionService as S
participant IAccessGuard as A
participant RecipeSourcePort as P
participant RecipeRepository as R
participant CollectionRepository as F
participant TransactionManager as T
U -> C : saveCandidate / setFavorite / setPopular
C -> S : cùng operation(caller,scopeId,input)
S -> T : begin()
S -> A : authorize(caller,scopeId,permission,tx)
ref over S,R : Quyền recipe/candidate, guard version, tra bản AI đã lưu
alt đã mất quyền / stale / candidate không hợp lệ
 S -> T : rollback(tx)
 S --> C : 401/404/409/422
else cùng nguồn đã lưu, còn quyền
 S -> T : commit(tx)
 S --> C : 200 SavedRecipe hiện có
else lệnh hợp lệ
 alt lưu AI mới đã xác nhận
  S -> P : resolveForPlan(access,source,NEW_USE,tx,usage)
  S -> R : insertPersonalRecipe(tx,candidate,ownerScopeId)
 else yêu thích cá nhân
  S -> F : setFavorite(tx,accountId,recipeId,desired)
 else cờ phổ biến scope
  S -> F : setPopular(tx,scopeId,recipeId,desired,expectedVersion)
 end
 alt guard lúc hậu kiểm hoặc ghi/audit lỗi
  S -> T : rollback(tx)
  S --> C : lỗi; không có bản ghi nửa chừng
 else thành công
  S -> T : commit(tx)
  S --> C : 201 bản riêng mới hoặc 200 FlagView
 end
end
C --> U : tải bộ sưu tập theo scope
@enduml
```

Không thay cờ favorite khi đổi scope, không vote/rank; đọc bộ sưu tập favorite actor + quyền sống của recipe/scope; mục lịch sử vẫn có nhãn khi ngừng. Kỳ vọng version favorite ở profile; `popular` có version của cờ, null nghĩa kỳ vọng chưa có, chưa có và đặt false thì no-op; cờ giữ row false để không reset version. Cùng desired với version đúng không đổi version/audit; version cũ → tải giá trị hiện hành, không toggle. UQ lưu candidate race → rollback, kiểm quyền và trả bản đã commit như H4. Nếu scope nhóm, recipe riêng không bộc lộ qua flag phổ biến; nút lưu bản AI → personal, có thông báo đổi ngữ cảnh thủ công.

## Bảng bao phủ nhánh và hợp đồng bổ sung

**`[BT-R02]` cho SQ-11/SQ-12:** `AiRequestRepository` lưu `AI_REQUEST_DINER` (`profile_version`, `grant_version`, `membership_version`), `AI_REQUEST_RULE`, `AI_REQUEST_EXCLUDED_FOOD`; `AI_CANDIDATE.instructions` là JSON `string[]` (1..100 bước, mỗi bước ≤2000 ký tự) tách sang RECIPE_STEP khi lưu; hạn chờ provider 10000 ms rồi chuyển CURATED cùng hậu kiểm.

| Use Case / nhánh | Nơi xử lý / ghi và lỗi |
|---|---|
| UC-10 A1–A2/E1–E3 | SQ-10: đọc/đổi khẩu phần; rỗng E1, lịch sử khi ngừng, UNKNOWN không phải lượng 0. |
| UC-10 A3–A5 | UI-13 → R4–7, I06, D2/D4 phù hợp; không ghi do xem. |
| UC-11 A1–A3/E1–E4 | SQ-11/H1/H4: fallback, kho rỗng, dị ứng/HARD, ai response sai; refresh dữ liệu/mất grant dừng, không dùng fallback để bỏ kiểm. |
| UC-12 A1–A4/E1–E3 | SQ-12: yêu thích, cờ scope, duyệt lưu cá nhân, no-op cùng nguồn; version xung đột và candidate chưa hậu kiểm không lưu. |

## Sơ đồ mở rộng và đối chiếu thông điệp

<a id="sq-10-uml"></a>

### SQ-10 · Tra cứu công thức

```plantuml
@startuml
skinparam defaultFontName Arial
actor "Người dùng" as U
boundary "RecipeController" as B
control "RecipeService" as S
participant "IAccessGuard" as A
participant "RecipeRepository" as R
participant "InventoryReadRepository" as T
participant "FefoAllocator" as I
U -> B : searchRecipes / getRecipe
B -> S : search / getDetail(caller,scopeId,query)
S -> A : authorize(caller,scopeId,READ)
alt ngoài quyền hoặc recipe không dùng mới được
 S --> B : 401/404 (lịch sử riêng qua D3)
else hợp lệ
 S -> R : searchInScope / findReference
 opt có kết quả cần đối chiếu
  S -> T : snapshot(access)
  alt snapshot lỗi, tìm dựa vào kho
   S --> B : 503 nguồn
  else có nguồn tính được
   S -> I : allocate(lô,nhu cầu theo khẩu phần,ngày nấu)
   S --> B : 200 view có có/thiếu
  else snapshot lỗi, xem công thức không phụ thuộc kho
   S --> B : 200 công thức với UNKNOWN và cảnh báo
  end
 end
 opt tìm không có kết quả
  S --> B : 200 tập rỗng E1
 end
end
B --> U : xem hoặc đổi lọc, không ngầm gọi AI
@enduml
```

| Thông điệp chính | Lớp nhận · hợp đồng và tác động |
|---|---|
| `searchRecipes / getRecipe` | `RecipeController` · Điểm vào boundary hoặc service; body/query/response theo [API](../API_Backend.md). |
| `search / getDetail(caller,scopeId,query)` | `RecipeService` · Điểm vào boundary hoặc service; body/query/response theo [API](../API_Backend.md). |
| `authorize(caller,scopeId,READ)` | `IAccessGuard` · Chữ ký, phiên bản và TX theo [hợp đồng nội bộ](../Hop_Dong_Noi_Bo.md) và bảng lớp nhận ở trên. |
| `searchInScope / findReference` | `RecipeRepository` · Chữ ký, phiên bản và TX theo [hợp đồng nội bộ](../Hop_Dong_Noi_Bo.md) và bảng lớp nhận ở trên. |
| `snapshot(access)` | `InventoryReadRepository` · Chữ ký, phiên bản và TX theo [hợp đồng nội bộ](../Hop_Dong_Noi_Bo.md) và bảng lớp nhận ở trên. |
| `allocate(lô,nhu cầu theo khẩu phần,ngày nấu)` | `FefoAllocator` · Chữ ký, phiên bản và TX theo [hợp đồng nội bộ](../Hop_Dong_Noi_Bo.md) và bảng lớp nhận ở trên. |



## Đối chiếu message từ boundary đến control

Chữ ký công khai của boundary là `operationId(HttpRequest):HttpResponse`; thẻ chứa mẫu request/response/lỗi. Bảng lớp nhận ở trên mô tả message phía trong tới repository/port, đặc biệt khi truyền `tx`.

| Message ở biên | Operation nhận | Realization / nhánh |
|---|---|---|
| [R1 `searchRecipes`](../API/recipe.md#r1) | `RecipeService.search` | [SQ-10](#sq-10) · UC-10 chính/E1 |
| [R2 `getRecipe`](../API/recipe.md#r2) | `RecipeService.getDetail` | [SQ-10](#sq-10) · UC-10 A1/A2/E2/E3 |
| [R3 `suggestRecipes`](../API/recipe.md#r3) | `AIRecipeFacade.suggestRecipes` | [SQ-11](#sq-11) · UC-11 chính/A1–A3/E1–E4 |
| [R4 `saveCandidate`](../API/recipe.md#r4) | `RecipeCollectionService.saveCandidate` | [SQ-12](#sq-12) · UC-12 chính/A4/E2 |
| [R5 `listRecipeCollection`](../API/recipe.md#r5) | `RecipeCollectionService.listCollection` | [SQ-12](#sq-12) · UC-12 A3 |
| [R6 `setRecipeFavorite`](../API/recipe.md#r6) | `RecipeCollectionService.setFavorite` | [SQ-12](#sq-12) · UC-12 A1/A4/E3 |
| [R7 `setRecipePopular`](../API/recipe.md#r7) | `RecipeCollectionService.setPopular` | [SQ-12](#sq-12) · UC-12 A2/E3 |
