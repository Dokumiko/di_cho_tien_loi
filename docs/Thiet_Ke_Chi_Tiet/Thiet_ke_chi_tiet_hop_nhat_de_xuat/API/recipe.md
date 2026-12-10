# Công thức và AI

[Hồ sơ thiết kế](../README.md) · [Bản hợp nhất gốc](../../Thiet_Ke_Chi_Tiet_Hop_Nhat_De_Xuat.md) · **TKCT-BT-1.0 · HIỆU LỰC BẢN THỬ**

[Chuẩn và DTO](../API_Backend.md#api-recipe) · [Fixture](fixtures.json). Mỗi ví dụ độc lập. `Path ID` là ngữ cảnh request, không phải body. Cookie/CSRF/headers dùng theo H5.

<a id="r1"></a>

## R1 · `searchRecipes`

**`GET /api/v1/scopes/{scopeId}/recipes`** · [Realization SQ-10](../Sequence/TV3.md#sq-10) · UI 13  
**Lớp nhận:** `RecipeService.search` · **Truy vết:** ST-24 · UC-10 chính/E1.

Không ghi kho; UNKNOWN không phải 0; đổi khẩu phần chỉ tính lại.

**Điều kiện chung của nhóm hợp đồng** ([§5](../API_Backend.md#api-recipe)): Scope đọc · q,foodIds? (CSV UUID ≤100),useInventory?=false,servings? (nếu không có dùng khẩu phần gốc từng món),cookDate?,page → 200 RecipeSearchView; 503 nguồn kho khi filter dựa kho, rỗng E1; chỉ đọc..

**Mẫu request:** `GET /api/v1/scopes/{scopeId}/recipes?useInventory=true&servings=2`. Path placeholder thay bằng UUID/type hợp lệ của fixture.

Không có JSON body.

**Thành công mẫu · 200** (`RecipeSearch` trong [fixtures.json](fixtures.json))

```json
{
  "items": [
    {
      "recipeId": "60000000-0000-4000-8000-000000000007",
      "recipeVersionId": "60000000-0000-4000-8000-000000000008",
      "title": "Cà chua nướng",
      "baseServings": "2",
      "status": "ACTIVE",
      "sourceKind": "CURATED",
      "coverageRatio": "0.4",
      "canCookNow": false,
      "ingredients": [
        {
          "foodId": "60000000-0000-4000-8000-000000000004",
          "standardUnitId": "60000000-0000-4000-8000-000000000005",
          "foodName": "Cà chua",
          "unitLabel": "g",
          "requiredQuantity": "500",
          "availableQuantity": "200",
          "missingQuantity": "300",
          "availability": "INSUFFICIENT"
        }
      ]
    }
  ],
  "page": 1,
  "pageSize": 20,
  "total": 1,
  "capturedAt": "2026-11-20T03:04:00Z",
  "inventoryCheckStatus": "COMPLETED",
  "inventoryVersion": 18,
  "warnings": []
}
```

**Lỗi đáng chú ý · 503**

```json
{
  "code": "SERVICE_UNAVAILABLE",
  "message": "Chưa tải được nguồn cần thiết. Vui lòng thử lại.",
  "correlationId": "demo-r1"
}
```

<a id="r2"></a>

## R2 · `getRecipe`

**`GET /api/v1/scopes/{scopeId}/recipes/{recipeId}`** · [Realization SQ-10](../Sequence/TV3.md#sq-10) · UI 13  
**Lớp nhận:** `RecipeService.getDetail` · **Truy vết:** ST-23 · UC-10 A1/A2/E2/E3.

Không ghi kho; UNKNOWN không phải 0; đổi khẩu phần chỉ tính lại.

**Điều kiện chung của nhóm hợp đồng** ([§5](../API_Backend.md#api-recipe)): Scope đọc · servings?,cookDate? → 200 RecipeView; 404 ngoài quyền/không dùng mới nếu ngừng, chỉ đọc; từ plan lấy dish/projection qua D3 để thấy lịch sử chính xác, không ép GET bản active..

**Mẫu request:** `GET /api/v1/scopes/{scopeId}/recipes/{recipeId}?servings=2&cookDate=2026-11-20`. Path placeholder thay bằng UUID/type hợp lệ của fixture.

Không có JSON body.

**Thành công mẫu · 200** (`RecipeView` trong [fixtures.json](fixtures.json))

```json
{
  "recipeId": "60000000-0000-4000-8000-000000000007",
  "recipeVersionId": "60000000-0000-4000-8000-000000000008",
  "title": "Cà chua nướng",
  "baseServings": "2",
  "status": "ACTIVE",
  "sourceKind": "CURATED",
  "coverageRatio": "0.4",
  "canCookNow": false,
  "ingredients": [
    {
      "foodId": "60000000-0000-4000-8000-000000000004",
      "standardUnitId": "60000000-0000-4000-8000-000000000005",
      "foodName": "Cà chua",
      "unitLabel": "g",
      "requiredQuantity": "500",
      "availableQuantity": "200",
      "missingQuantity": "300",
      "availability": "INSUFFICIENT"
    }
  ],
  "servings": "2",
  "steps": [
    "Rửa, cắt và nướng."
  ],
  "cookDate": "2026-11-20",
  "inventoryCheckStatus": "COMPLETED",
  "inventoryVersion": 18,
  "capturedAt": "2026-11-20T03:04:00Z",
  "warnings": []
}
```

**Lỗi đáng chú ý · 404**

```json
{
  "code": "NOT_FOUND",
  "message": "Không tìm thấy dữ liệu hoặc bạn không còn quyền truy cập.",
  "correlationId": "demo-r2"
}
```

<a id="r3"></a>

## R3 · `suggestRecipes`

**Nhãn `[BT-R02]`:** ghi metadata hậu kiểm vào `AI_REQUEST_DINER` (`profile_version`, `grant_version`, `membership_version`), `AI_REQUEST_RULE`, `AI_REQUEST_EXCLUDED_FOOD`; không lưu prompt thô. Hạn chờ provider 10000 ms; giới hạn 10 yêu cầu/60 s theo (accountId, scopeId) → 429 + `Retry-After`.

**`POST /api/v1/scopes/{scopeId}/recipes/suggestions`** · [Realization SQ-11](../Sequence/TV3.md#sq-11) · UI 14  
**Lớp nhận:** `AIRecipeFacade.suggestRecipes` · **Truy vết:** ST-27, ST-28, ST-29, ST-30, ST-31 · UC-11 chính/A1–A3/E1–E4.

Chỉ ứng viên đã hậu kiểm; dự phòng cùng hậu kiểm; không ghi nghiệp vụ. Ca timeout mẫu lấy từ thư viện; mọi điều kiện người ăn phải còn hợp lệ sau chờ.

**Điều kiện chung của nhóm hợp đồng** ([§5](../API_Backend.md#api-recipe)): Scope `AI_SUGGEST` · SuggestCommand → 200 SuggestionView, kể cả fallback/rỗng; 422 `DINER_CONSTRAINTS_UNAVAILABLE`, 429, 503 nguồn; không key, chỉ metadata H4/SQ-11..

**Mẫu request:** `POST /api/v1/scopes/{scopeId}/recipes/suggestions`. Path placeholder thay bằng UUID/type hợp lệ của fixture.

```json
{
  "dinerIds": [
    "20000000-0000-4000-8000-000000000002"
  ],
  "servings": "2",
  "cookDate": "2026-11-20",
  "prioritizeExpiry": true
}
```

Trường tùy chọn `allowMissingIngredients` (boolean, mặc định `false`): `false` = chỉ gợi ý món nấu từ đồ có sẵn (kho trống trả `EMPTY_INVENTORY`); `true` = prompt LLM hướng dẫn mỗi món được thêm tối đa 3 nguyên liệu cần mua lấy từ `purchasableFoodNames` (danh mục chuẩn đã lọc sẵn thực phẩm đang có, thực phẩm loại trừ, tên chứa `@`/UUID và thực phẩm vi phạm/thiếu bằng chứng cho `effectiveHardRules`), chạy được cả khi kho trống. Ở cả hai chế độ, server luôn chạy hậu kiểm an toàn cứng (`HARD`/`FOOD_RULE`) và tính lại lượng "đã có/thiếu" từ kho thật theo FEFO, không loại món chỉ vì thiếu nguyên liệu (`AI-T01`, `CSDL §5.5`). Giá trị không phải boolean trả `400 MALFORMED_REQUEST`.

**Thành công mẫu · 200** (`response` trong [fixtures.json](fixtures.json))

```json
{
  "requestId": "30000000-0000-4000-8000-000000000001",
  "sourceKind": "FALLBACK",
  "usedFallback": true,
  "resultCode": "OK",
  "inventoryVersion": 5,
  "capturedAt": "2026-11-20T03:04:00Z",
  "cookDate": "2026-11-20",
  "candidates": [
    {
      "candidateId": "30000000-0000-4000-8000-000000000002",
      "sourceKind": "FALLBACK",
      "title": "Cà chua nướng",
      "baseServings": "2",
      "servings": "2",
      "steps": [
        "Rửa, cắt và nướng cà chua."
      ],
      "ingredients": [
        {
          "foodId": "30000000-0000-4000-8000-000000000003",
          "standardUnitId": "30000000-0000-4000-8000-000000000004",
          "foodName": "Cà chua",
          "unitLabel": "g",
          "requiredQuantity": "500",
          "availableQuantity": "200",
          "missingQuantity": "300",
          "availability": "INSUFFICIENT"
        }
      ],
      "reason": "Dùng 200 g cà chua sắp hết hạn",
      "checkedAt": "2026-11-20T03:04:00Z"
    }
  ],
  "warnings": [
    "Chế độ dự phòng"
  ]
}
```

**Lỗi đáng chú ý · 422**

```json
{
  "code": "DINER_CONSTRAINTS_UNAVAILABLE",
  "message": "Chưa thể kiểm tra đủ người ăn đã chọn.",
  "correlationId": "demo-r3"
}
```

<a id="r4"></a>

## R4 · `saveCandidate`

**Nhãn `[BT-R02]`:** hậu kiểm lại bằng `AI_REQUEST_DINER`, `AI_REQUEST_RULE`, `AI_REQUEST_EXCLUDED_FOOD` cùng grant/hồ sơ/rule hiện hành; `AI_CANDIDATE.instructions` là JSON `string[]` được tách thành RECIPE_STEP khi lưu.

**`POST /api/v1/scopes/{scopeId}/recipes/saved-candidates`** · [Realization SQ-12](../Sequence/TV3.md#sq-12) · UI 14/15  
**Lớp nhận:** `RecipeCollectionService.saveCandidate` · **Truy vết:** ST-25 · UC-12 chính/A4/E2.

Xác nhận trước lưu AI; cờ theo scope, yêu thích theo tài khoản, không toggle.

**Điều kiện chung của nhóm hợp đồng** ([§5](../API_Backend.md#api-recipe)): Caller đã yêu cầu/còn quyền · `{candidateId,confirmed:true}` → 201 SavedRecipe; 200 cùng owner/candidate; 422 `RECIPE_UNAVAILABLE`/grant, 404 ngoài quyền; TX riêng, chỉ personal..

**Mẫu request:** `POST /api/v1/scopes/{scopeId}/recipes/saved-candidates`. Path placeholder thay bằng UUID/type hợp lệ của fixture.

```json
{
  "candidateId": "30000000-0000-4000-8000-000000000002",
  "confirmed": true
}
```

**Thành công mẫu · 201** (`Saved` trong [fixtures.json](fixtures.json))

```json
{
  "recipeId": "60000000-0000-4000-8000-000000000007",
  "recipeVersionId": "60000000-0000-4000-8000-000000000008",
  "scopeId": "60000000-0000-4000-8000-000000000002",
  "title": "Cà chua nướng"
}
```

**Lỗi đáng chú ý · 422**

```json
{
  "code": "RECIPE_UNAVAILABLE",
  "message": "Không thể dùng công thức này ở thời điểm hiện tại.",
  "correlationId": "demo-r4"
}
```

<a id="r5"></a>

## R5 · `listRecipeCollection`

**`GET /api/v1/scopes/{scopeId}/recipes/collection`** · [Realization SQ-12](../Sequence/TV3.md#sq-12) · UI 15  
**Lớp nhận:** `RecipeCollectionService.listCollection` · **Truy vết:** ST-25, ST-26 · UC-12 A3.

Xác nhận trước lưu AI; cờ theo scope, yêu thích theo tài khoản, không toggle.

**Điều kiện chung của nhóm hợp đồng** ([§5](../API_Backend.md#api-recipe)): Scope/recipe đọc · kind=FAVORITE hoặc POPULAR, recipeId?, page → 200 Page<CollectionItem>; favorite theo account, popular theo scope. Nếu có recipeId, kiểm quyền recipe và trả đúng trạng thái đích (kể cả false/chưa cờ); version là profile hoặc version cờ/null theo FlagView. Không có filter thì chỉ liệt kê món đã đánh dấu; rỗng hợp lệ, ngoài quyền 404..

**Mẫu request:** `GET /api/v1/scopes/{scopeId}/recipes/collection?kind=FAVORITE`. Path placeholder thay bằng UUID/type hợp lệ của fixture.

Không có JSON body.

**Thành công mẫu · 200** (`Collection` trong [fixtures.json](fixtures.json))

```json
{
  "items": [
    {
      "recipeId": "60000000-0000-4000-8000-000000000007",
      "recipeVersionId": "60000000-0000-4000-8000-000000000008",
      "title": "Cà chua nướng",
      "status": "ACTIVE",
      "marked": true,
      "version": 2
    }
  ],
  "page": 1,
  "pageSize": 20,
  "total": 1,
  "capturedAt": "2026-11-20T03:04:00Z"
}
```

**Lỗi đáng chú ý · 404**

```json
{
  "code": "NOT_FOUND",
  "message": "Không tìm thấy dữ liệu hoặc bạn không còn quyền truy cập.",
  "correlationId": "demo-r5"
}
```

<a id="r6"></a>

## R6 · `setRecipeFavorite`

**`PUT /api/v1/scopes/{scopeId}/recipes/{recipeId}/favorite`** · [Realization SQ-12](../Sequence/TV3.md#sq-12) · UI 13/15  
**Lớp nhận:** `RecipeCollectionService.setFavorite` · **Truy vết:** ST-25 · UC-12 A1/A4/E3.

Xác nhận trước lưu AI; cờ theo scope, yêu thích theo tài khoản, không toggle.

**Điều kiện chung của nhóm hợp đồng** ([§5](../API_Backend.md#api-recipe)): Phiên + quyền recipe · `{marked:Boolean,expectedVersion:V}` (profile) → 200 FlagView; 409 stale, no toggle; favorite không thêm scope vào khóa..

**Mẫu request:** `PUT /api/v1/scopes/{scopeId}/recipes/{recipeId}/favorite`. Path placeholder thay bằng UUID/type hợp lệ của fixture.

```json
{
  "marked": true,
  "expectedVersion": 1
}
```

**Thành công mẫu · 200** (`Favorite` trong [fixtures.json](fixtures.json))

```json
{
  "recipeId": "60000000-0000-4000-8000-000000000007",
  "marked": true,
  "version": 2
}
```

**Lỗi đáng chú ý · 409**

```json
{
  "code": "VERSION_CONFLICT",
  "message": "Dữ liệu đã thay đổi. Tải lại trước khi xác nhận.",
  "correlationId": "demo-r6"
}
```

<a id="r7"></a>

## R7 · `setRecipePopular`

**`PUT /api/v1/scopes/{scopeId}/recipes/{recipeId}/popular`** · [Realization SQ-12](../Sequence/TV3.md#sq-12) · UI 13/15  
**Lớp nhận:** `RecipeCollectionService.setPopular` · **Truy vết:** ST-26 · UC-12 A2/E3.

Xác nhận trước lưu AI; cờ theo scope, yêu thích theo tài khoản, không toggle.

**Điều kiện chung của nhóm hợp đồng** ([§5](../API_Backend.md#api-recipe)): Scope ghi + quyền recipe · `{marked:Boolean,expectedVersion:V?}` → 200 FlagView; 409 stale, khóa `(scope,recipe)`, không thay favorite..

**Mẫu request:** `PUT /api/v1/scopes/{scopeId}/recipes/{recipeId}/popular`. Path placeholder thay bằng UUID/type hợp lệ của fixture.

```json
{
  "marked": true,
  "expectedVersion": null
}
```

**Thành công mẫu · 200** (`Popular` trong [fixtures.json](fixtures.json))

```json
{
  "recipeId": "60000000-0000-4000-8000-000000000007",
  "marked": true,
  "version": 1
}
```

**Lỗi đáng chú ý · 409**

```json
{
  "code": "VERSION_CONFLICT",
  "message": "Dữ liệu đã thay đổi. Tải lại trước khi xác nhận.",
  "correlationId": "demo-r7"
}
```
