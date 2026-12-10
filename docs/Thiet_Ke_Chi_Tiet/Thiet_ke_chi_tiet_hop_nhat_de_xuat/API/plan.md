# Kế hoạch, sinh danh sách và báo cáo

[Hồ sơ thiết kế](../README.md) · [Bản hợp nhất gốc](../../Thiet_Ke_Chi_Tiet_Hop_Nhat_De_Xuat.md) · **TKCT-BT-1.0 · HIỆU LỰC BẢN THỬ**

[Chuẩn và DTO](../API_Backend.md#api-plan) · [Fixture](fixtures.json). Mỗi ví dụ độc lập. `Path ID` là ngữ cảnh request, không phải body. Cookie/CSRF/headers dùng theo H5.

<a id="d1"></a>

## D1 · `listMealPlans`

**`GET /api/v1/scopes/{scopeId}/meal-plans`** · [Realization SQ-08](../Sequence/TV4.md#sq-08) · UI 11  
**Lớp nhận:** `MealPlanningService.listInScope` · **Truy vết:** ST-32, ST-33 · UC-08 chính/A1–A5/E1–E3.

PUT thay toàn bộ slots; DRAFT→CONFIRMED, không trừ hoặc giữ chỗ kho.

**Điều kiện chung của nhóm hợp đồng** ([§5](../API_Backend.md#api-plan)): Scope đọc · startDate/endDate/status/page / — → 200 Page<MealPlanSummary>/MealPlanView; 404 ẩn/ngoài quyền; chỉ đọc..

**Mẫu request:** `GET /api/v1/scopes/{scopeId}/meal-plans?status=DRAFT`. Path placeholder thay bằng UUID/type hợp lệ của fixture.

Không có JSON body.

**Thành công mẫu · 200** (`PlanPage` trong [fixtures.json](fixtures.json))

```json
{
  "items": [
    {
      "planId": "60000000-0000-4000-8000-000000000009",
      "scopeId": "60000000-0000-4000-8000-000000000003",
      "planType": "DAY",
      "startDate": "2026-11-20",
      "endDate": "2026-11-20",
      "status": "DRAFT",
      "version": 1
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
  "correlationId": "demo-d1"
}
```

<a id="d3"></a>

## D3 · `getMealPlan`

**`GET /api/v1/scopes/{scopeId}/meal-plans/{planId}`** · [Realization SQ-08](../Sequence/TV4.md#sq-08) · UI 11  
**Lớp nhận:** `MealPlanningService.get` · **Truy vết:** ST-32, ST-33 · UC-08 chính/A1–A5/E1–E3.

PUT thay toàn bộ slots; DRAFT→CONFIRMED, không trừ hoặc giữ chỗ kho.

**Điều kiện chung của nhóm hợp đồng** ([§5](../API_Backend.md#api-plan)): Scope đọc · startDate/endDate/status/page / — → 200 Page<MealPlanSummary>/MealPlanView; 404 ẩn/ngoài quyền; chỉ đọc..

**Mẫu request:** `GET /api/v1/scopes/{scopeId}/meal-plans/{planId}`. Path placeholder thay bằng UUID/type hợp lệ của fixture.

Không có JSON body.

**Thành công mẫu · 200** (`PlanView` trong [fixtures.json](fixtures.json))

```json
{
  "planId": "60000000-0000-4000-8000-000000000009",
  "scopeId": "60000000-0000-4000-8000-000000000003",
  "planType": "DAY",
  "startDate": "2026-11-20",
  "endDate": "2026-11-20",
  "status": "DRAFT",
  "version": 1,
  "isHidden": false,
  "slots": [
    {
      "mealDate": "2026-11-20",
      "mealType": "DINNER",
      "dishes": [
        {
          "dishId": "60000000-0000-4000-8000-000000000022",
          "title": "Cà chua nướng",
          "recipeVersionId": "60000000-0000-4000-8000-000000000008",
          "candidateId": null,
          "servings": "2",
          "usableForNew": true
        }
      ]
    }
  ]
}
```

**Lỗi đáng chú ý · 404**

```json
{
  "code": "NOT_FOUND",
  "message": "Không tìm thấy dữ liệu hoặc bạn không còn quyền truy cập.",
  "correlationId": "demo-d3"
}
```

<a id="d2"></a>

## D2 · `createMealPlan`

**`POST /api/v1/scopes/{scopeId}/meal-plans`** · [Realization SQ-08](../Sequence/TV4.md#sq-08) · UI 11  
**Lớp nhận:** `MealPlanningService.create` · **Truy vết:** ST-32, ST-33 · UC-08 chính/A1–A5/E1–E3.

PUT thay toàn bộ slots; DRAFT→CONFIRMED, không trừ hoặc giữ chỗ kho.

**Điều kiện chung của nhóm hợp đồng** ([§5](../API_Backend.md#api-plan)): Scope ghi · MealPlanWrite / kèm `expectedVersion,status` → 201/200 MealPlanView; 422 nguồn/servings/kỳ, 409 version; chỉ plan+bữa+món, không kho..

**Mẫu request:** `POST /api/v1/scopes/{scopeId}/meal-plans`. Path placeholder thay bằng UUID/type hợp lệ của fixture.

```json
{
  "planType": "DAY",
  "startDate": "2026-11-20",
  "endDate": "2026-11-20",
  "slots": [
    {
      "mealDate": "2026-11-20",
      "mealType": "DINNER",
      "dishes": [
        {
          "recipeVersionId": "60000000-0000-4000-8000-000000000008",
          "candidateId": null,
          "servings": "2"
        }
      ]
    }
  ]
}
```

**Thành công mẫu · 201** (`PlanView` trong [fixtures.json](fixtures.json))

```json
{
  "planId": "60000000-0000-4000-8000-000000000009",
  "scopeId": "60000000-0000-4000-8000-000000000003",
  "planType": "DAY",
  "startDate": "2026-11-20",
  "endDate": "2026-11-20",
  "status": "DRAFT",
  "version": 1,
  "isHidden": false,
  "slots": [
    {
      "mealDate": "2026-11-20",
      "mealType": "DINNER",
      "dishes": [
        {
          "dishId": "60000000-0000-4000-8000-000000000022",
          "title": "Cà chua nướng",
          "recipeVersionId": "60000000-0000-4000-8000-000000000008",
          "candidateId": null,
          "servings": "2",
          "usableForNew": true
        }
      ]
    }
  ]
}
```

**Lỗi đáng chú ý · 422**

```json
{
  "code": "VALIDATION_FAILED",
  "message": "Kiểm tra lại giá trị trong yêu cầu.",
  "correlationId": "demo-d2",
  "fieldErrors": [
    {
      "field": "slots[0].dishes[0].servings",
      "code": "INVALID",
      "message": "Kiểm tra lại giá trị trong yêu cầu."
    }
  ]
}
```

<a id="d4"></a>

## D4 · `replaceMealPlan`

**`PUT /api/v1/scopes/{scopeId}/meal-plans/{planId}`** · [Realization SQ-08](../Sequence/TV4.md#sq-08) · UI 11  
**Lớp nhận:** `MealPlanningService.replace` · **Truy vết:** ST-32, ST-33 · UC-08 chính/A1–A5/E1–E3.

PUT thay toàn bộ slots; DRAFT→CONFIRMED, không trừ hoặc giữ chỗ kho.

**Điều kiện chung của nhóm hợp đồng** ([§5](../API_Backend.md#api-plan)): Scope ghi · MealPlanWrite / kèm `expectedVersion,status` → 201/200 MealPlanView; 422 nguồn/servings/kỳ, 409 version; chỉ plan+bữa+món, không kho..

**Mẫu request:** `PUT /api/v1/scopes/{scopeId}/meal-plans/{planId}`. Path placeholder thay bằng UUID/type hợp lệ của fixture.

```json
{
  "planType": "DAY",
  "startDate": "2026-11-20",
  "endDate": "2026-11-20",
  "slots": [
    {
      "mealDate": "2026-11-20",
      "mealType": "DINNER",
      "dishes": [
        {
          "recipeVersionId": "60000000-0000-4000-8000-000000000008",
          "candidateId": null,
          "servings": "2"
        }
      ]
    }
  ],
  "status": "CONFIRMED",
  "expectedVersion": 1
}
```

**Thành công mẫu · 200** (`PlanConfirmed` trong [fixtures.json](fixtures.json))

```json
{
  "planId": "60000000-0000-4000-8000-000000000009",
  "scopeId": "60000000-0000-4000-8000-000000000003",
  "planType": "DAY",
  "startDate": "2026-11-20",
  "endDate": "2026-11-20",
  "status": "CONFIRMED",
  "version": 2,
  "isHidden": false,
  "slots": [
    {
      "mealDate": "2026-11-20",
      "mealType": "DINNER",
      "dishes": [
        {
          "dishId": "60000000-0000-4000-8000-000000000022",
          "title": "Cà chua nướng",
          "recipeVersionId": "60000000-0000-4000-8000-000000000008",
          "candidateId": null,
          "servings": "2",
          "usableForNew": true
        }
      ]
    }
  ]
}
```

**Lỗi đáng chú ý · 409**

```json
{
  "code": "VERSION_CONFLICT",
  "message": "Dữ liệu đã thay đổi. Tải lại trước khi xác nhận.",
  "correlationId": "demo-d4"
}
```

<a id="d5"></a>

## D5 · `hideMealPlan`

**`DELETE /api/v1/scopes/{scopeId}/meal-plans/{planId}`** · [Realization SQ-08](../Sequence/TV4.md#sq-08) · UI 11/12  
**Lớp nhận:** `MealPlanningService.hide` · **Truy vết:** ST-32, ST-33 · UC-08 chính/A1–A5/E1–E3.

PUT thay toàn bộ slots; DRAFT→CONFIRMED, không trừ hoặc giữ chỗ kho.

**Điều kiện chung của nhóm hợp đồng** ([§5](../API_Backend.md#api-plan)): Scope ghi / đọc · `?expectedVersion=...` / — → 204/200 RequirementsView; 409 stale / 422 `UNCONVERTIBLE_INGREDIENT` hoặc H4; chỉ D5 ẩn, giữ lịch sử, không giữ chỗ..

**Mẫu request:** `DELETE /api/v1/scopes/{scopeId}/meal-plans/{planId}?expectedVersion=1`. Path placeholder thay bằng UUID/type hợp lệ của fixture.

Không có JSON body.

**Thành công mẫu · 204**

Không body.

**Lỗi đáng chú ý · 409**

```json
{
  "code": "VERSION_CONFLICT",
  "message": "Dữ liệu đã thay đổi. Tải lại trước khi xác nhận.",
  "correlationId": "demo-d5"
}
```

<a id="d6"></a>

## D6 · `getPlanRequirements`

**`GET /api/v1/scopes/{scopeId}/meal-plans/{planId}/requirements`** · [Realization SQ-08](../Sequence/TV4.md#sq-08) · UI 11/12  
**Lớp nhận:** `MealPlanningService.getRequirements` · **Truy vết:** ST-32, ST-33 · UC-08 chính/A1–A5/E1–E3.

PUT thay toàn bộ slots; DRAFT→CONFIRMED, không trừ hoặc giữ chỗ kho. Bữa có `mealDate < businessDate` được bỏ qua khi tính nhu cầu/thiếu (đồng nhất với `E1–E2`).

**Điều kiện chung của nhóm hợp đồng** ([§5](../API_Backend.md#api-plan)): Scope ghi / đọc · `?expectedVersion=...` / — → 204/200 RequirementsView; 409 stale / 422 `UNCONVERTIBLE_INGREDIENT` hoặc H4; chỉ D5 ẩn, giữ lịch sử, không giữ chỗ..

**Mẫu request:** `GET /api/v1/scopes/{scopeId}/meal-plans/{planId}/requirements`. Path placeholder thay bằng UUID/type hợp lệ của fixture.

Không có JSON body.

**Thành công mẫu · 200** (`Requirements` trong [fixtures.json](fixtures.json))

```json
{
  "planId": "60000000-0000-4000-8000-000000000009",
  "planVersion": 2,
  "inventoryVersion": 18,
  "asOf": "2026-11-20T03:04:00Z",
  "businessDate": "2026-11-20",
  "lines": [
    {
      "foodId": "60000000-0000-4000-8000-000000000004",
      "needDate": "2026-11-20",
      "standardUnitId": "60000000-0000-4000-8000-000000000005",
      "requiredQuantity": "500",
      "allocatedQuantity": "300",
      "missingQuantity": "200",
      "proposedPurchaseQuantity": "200"
    }
  ],
  "warnings": []
}
```

**Lỗi đáng chú ý · 422**

```json
{
  "code": "UNCONVERTIBLE_INGREDIENT",
  "message": "Có nguyên liệu chưa quy đổi được.",
  "correlationId": "demo-d6"
}
```

<a id="e1"></a>

## E1 · `previewMissingGeneration`

**`POST /api/v1/scopes/{scopeId}/meal-plans/{planId}/missing-preview`** · [Realization SQ-09](../Sequence/TV4.md#sq-09) · UI 12  
**Lớp nhận:** `MissingGenerationService.preview` · **Truy vết:** ST-34 · UC-09 chính/A1–A4/E1–E3.

Preview chỉ đọc; confirm TX-03 cả tập rỗng; replay receipt bất biến. Bữa có `mealDate < businessDate` được bỏ qua (đồng nhất với `D6`).

**Điều kiện chung của nhóm hợp đồng** ([§5](../API_Backend.md#api-plan)): Có quyền ghi scope, plan và đích · TargetSelection → 200 ShortagePreview; 422 không quy đổi/invalid target, 404 ngoài; read-only..

**Mẫu request:** `POST /api/v1/scopes/{scopeId}/meal-plans/{planId}/missing-preview`. Path placeholder thay bằng UUID/type hợp lệ của fixture.

```json
{
  "mode": "MERGE",
  "targetListId": "60000000-0000-4000-8000-000000000010"
}
```

**Thành công mẫu · 200** (`Preview` trong [fixtures.json](fixtures.json))

```json
{
  "planId": "60000000-0000-4000-8000-000000000009",
  "target": {
    "mode": "MERGE",
    "targetListId": "60000000-0000-4000-8000-000000000010"
  },
  "lines": [
    {
      "foodId": "60000000-0000-4000-8000-000000000004",
      "needDate": "2026-11-20",
      "standardUnitId": "60000000-0000-4000-8000-000000000005",
      "requiredQuantity": "500",
      "allocatedQuantity": "300",
      "missingQuantity": "200",
      "proposedPurchaseQuantity": "200"
    }
  ],
  "changes": [
    {
      "action": "CREATE",
      "listId": "60000000-0000-4000-8000-000000000010",
      "itemId": null,
      "foodId": "60000000-0000-4000-8000-000000000004",
      "needDate": "2026-11-20",
      "standardUnitId": "60000000-0000-4000-8000-000000000005",
      "before": null,
      "after": "200"
    }
  ],
  "warnings": [],
  "snapshot": {
    "planVersion": 2,
    "inventoryVersion": 18,
    "businessDate": "2026-11-20",
    "targetListVersion": 3,
    "sourceListVersions": []
  },
  "previewFingerprint": "sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
}
```

**Lỗi đáng chú ý · 422**

```json
{
  "code": "UNCONVERTIBLE_INGREDIENT",
  "message": "Có nguyên liệu chưa quy đổi được.",
  "correlationId": "demo-e1"
}
```

<a id="e2"></a>

## E2 · `confirmMissingGeneration`

**`POST /api/v1/scopes/{scopeId}/meal-plans/{planId}/missing-generations`** · [Realization SQ-09](../Sequence/TV4.md#sq-09) · UI 12  
**Lớp nhận:** `MissingGenerationService.confirm` · **Truy vết:** ST-34 · UC-09 chính/A1–A4/E1–E3.

Preview chỉ đọc; confirm TX-03 cả tập rỗng; replay receipt bất biến. Bữa có `mealDate < businessDate` được bỏ qua (đồng nhất với `D6`). Ví dụ sau khi tính lại đủ: vẫn ẩn dòng nguồn nếu còn, không tạo list rỗng; fingerprint minh họa đúng dạng, không phải hash tính sẵn.

**Điều kiện chung của nhóm hợp đồng** ([§5](../API_Backend.md#api-plan)): Quyền hiện tại H3 · `{target,snapshot,previewFingerprint,confirmed:true}` + key → 201 UPDATED mới, 200 NO_SHORTAGE mới hoặc replay; 409 `PREVIEW_CHANGED`/key, 422 nguồn; TX-03 delta **cả** tập rỗng..

**Mẫu request:** `POST /api/v1/scopes/{scopeId}/meal-plans/{planId}/missing-generations` · `Idempotency-Key: demo-e2`. Path placeholder thay bằng UUID/type hợp lệ của fixture.

```json
{
  "target": {
    "mode": "MERGE",
    "targetListId": "40000000-0000-4000-8000-000000000002"
  },
  "snapshot": {
    "planVersion": 2,
    "inventoryVersion": 19,
    "businessDate": "2026-11-20",
    "targetListVersion": 3,
    "sourceListVersions": [
      {
        "listId": "40000000-0000-4000-8000-000000000002",
        "version": 3
      }
    ]
  },
  "previewFingerprint": "sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
  "confirmed": true
}
```

**Thành công mẫu · 200** (`receipt` trong [fixtures.json](fixtures.json))

```json
{
  "generationId": "40000000-0000-4000-8000-000000000003",
  "resultCode": "NO_SHORTAGE",
  "listId": null,
  "committedAt": "2026-11-20T03:05:00Z"
}
```

**Lỗi đáng chú ý · 409**

```json
{
  "code": "PREVIEW_CHANGED",
  "message": "Kế hoạch, kho hoặc danh sách đã thay đổi. Xem lại phần thiếu.",
  "correlationId": "demo-e2"
}
```

<a id="f1"></a>

## F1 · `getFoodReport`

**`GET /api/v1/scopes/{scopeId}/reports/food`** · [Realization SQ-13](../Sequence/TV4.md#sq-13) · UI 16  
**Lớp nhận:** `ReportQueryService.get` · **Truy vết:** ST-35, ST-36, ST-37 · UC-13 chính/A1–A4/E1–E3.

Không cộng đơn vị khác; asOf hiện tại, khác kỳ thống kê.

**Điều kiện chung của nhóm hợp đồng** ([§5](../API_Backend.md#api-plan)): Scope đọc · ReportFilter → 200 ReportView; 422 khoảng sai, 503 `REPORT_SOURCE_UNAVAILABLE` khi repo `QUERY_FAILED`; không ghi..

**Mẫu request:** `GET /api/v1/scopes/{scopeId}/reports/food?fromDate=2026-11-01&toDate=2026-11-30&bucket=MONTH`. Path placeholder thay bằng UUID/type hợp lệ của fixture.

Không có JSON body.

**Thành công mẫu · 200** (`ReportExample` trong [fixtures.json](fixtures.json))

```json
{
  "scopeId": "40000000-0000-4000-8000-000000000001",
  "fromDate": "2026-11-01",
  "toDate": "2026-11-30",
  "asOf": "2026-11-22T03:00:00Z",
  "hasPeriodData": true,
  "purchases": [
    {
      "foodId": "30000000-0000-4000-8000-000000000003",
      "name": "Cà chua",
      "categoryId": "40000000-0000-4000-8000-000000000004",
      "standardUnitId": "30000000-0000-4000-8000-000000000004",
      "unitId": "30000000-0000-4000-8000-000000000004",
      "quantity": "500",
      "periodStart": "2026-11-01"
    }
  ],
  "used": [
    {
      "foodId": "30000000-0000-4000-8000-000000000003",
      "name": "Cà chua",
      "categoryId": "40000000-0000-4000-8000-000000000004",
      "standardUnitId": "30000000-0000-4000-8000-000000000004",
      "unitId": "30000000-0000-4000-8000-000000000004",
      "quantity": "200",
      "periodStart": "2026-11-01"
    }
  ],
  "expiredDiscard": [
    {
      "foodId": "30000000-0000-4000-8000-000000000003",
      "name": "Cà chua",
      "categoryId": "40000000-0000-4000-8000-000000000004",
      "standardUnitId": "30000000-0000-4000-8000-000000000004",
      "unitId": "30000000-0000-4000-8000-000000000004",
      "quantity": "100",
      "periodStart": "2026-11-01"
    }
  ],
  "overdueStillInStock": [
    {
      "lotId": "40000000-0000-4000-8000-000000000005",
      "foodId": "30000000-0000-4000-8000-000000000003",
      "categoryId": "40000000-0000-4000-8000-000000000004",
      "expiryDate": "2026-11-21",
      "standardUnitId": "30000000-0000-4000-8000-000000000004",
      "unitId": "30000000-0000-4000-8000-000000000004",
      "remainingQuantity": "250"
    }
  ],
  "otherMovements": [
    {
      "type": "CORRECTION",
      "foodId": "30000000-0000-4000-8000-000000000003",
      "name": "Cà chua",
      "categoryId": "40000000-0000-4000-8000-000000000004",
      "standardUnitId": "30000000-0000-4000-8000-000000000004",
      "unitId": "30000000-0000-4000-8000-000000000004",
      "quantity": "50",
      "periodStart": "2026-11-01"
    }
  ],
  "warnings": []
}
```

**Lỗi đáng chú ý · 503**

```json
{
  "code": "REPORT_SOURCE_UNAVAILABLE",
  "message": "Chưa tải được báo cáo.",
  "correlationId": "demo-f1"
}
```
