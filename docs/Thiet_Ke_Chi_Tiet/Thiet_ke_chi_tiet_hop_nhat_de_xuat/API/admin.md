# Quản trị dữ liệu và giám sát

[Hồ sơ thiết kế](../README.md) · [Bản hợp nhất gốc](../../Thiet_Ke_Chi_Tiet_Hop_Nhat_De_Xuat.md) · **TKCT-BT-1.0 · HIỆU LỰC BẢN THỬ**

[Chuẩn và DTO](../API_Backend.md#api-admin) · [Fixture](fixtures.json). Mỗi ví dụ độc lập. `Path ID` là ngữ cảnh request, không phải body. Cookie/CSRF/headers dùng theo H5.

<a id="c01"></a>

## C01 · `listCatalog`

**`GET /api/v1/admin/catalog/{type}`** · [Realization SD-14A](../Sequence/TV5.md#sd-14a-uml) · UI 17  
**Lớp nhận:** `CatalogAdminService.listRecords` · **Truy vết:** ST-39 · UC-14 chính/A1–A2/A4/E1–E3.

Revision quy đổi mới; kiểm lại phiên bản và tham chiếu; luôn ghi audit cùng TX.

**Điều kiện chung của nhóm hợp đồng** ([§5](../API_Backend.md#api-admin)): q/status/categoryId/dimensionCode/page / — → 200 Page<CatalogRecordDetail>/detail; type ∈ category/food/unit/conversion/dietary-rule; 404 type/id..

**Mẫu request:** `GET /api/v1/admin/catalog/category?page=1&pageSize=20`. Path placeholder thay bằng UUID/type hợp lệ của fixture.

Không có JSON body.

**Thành công mẫu · 200** (`CatalogPage` trong [fixtures.json](fixtures.json))

```json
{
  "items": [
    {
      "ref": {
        "type": "CATEGORY",
        "id": "60000000-0000-4000-8000-000000000005"
      },
      "code": "VEGETABLE",
      "name": "Rau củ",
      "status": "ACTIVE",
      "version": 1,
      "referenceCount": 0,
      "storageGuide": null
    }
  ],
  "page": 1,
  "pageSize": 20,
  "total": 1,
  "capturedAt": "2026-11-20T03:04:00Z"
}
```

**Lỗi đáng chú ý · 403**

```json
{
  "code": "FORBIDDEN",
  "message": "Bạn không có quyền thực hiện thao tác này.",
  "correlationId": "demo-c01"
}
```

<a id="c02"></a>

## C02 · `getCatalogRecord`

**`GET /api/v1/admin/catalog/{type}/{id}`** · [Realization SD-14A](../Sequence/TV5.md#sd-14a-uml) · UI 17  
**Lớp nhận:** `CatalogAdminService.getRecord` · **Truy vết:** ST-39 · UC-14 chính/A1–A2/A4/E1–E3.

Revision quy đổi mới; kiểm lại phiên bản và tham chiếu; luôn ghi audit cùng TX.

**Điều kiện chung của nhóm hợp đồng** ([§5](../API_Backend.md#api-admin)): q/status/categoryId/dimensionCode/page / — → 200 Page<CatalogRecordDetail>/detail; type ∈ category/food/unit/conversion/dietary-rule; 404 type/id..

**Mẫu request:** `GET /api/v1/admin/catalog/category/{id}`. Path placeholder thay bằng UUID/type hợp lệ của fixture.

Không có JSON body.

**Thành công mẫu · 200** (`Catalog` trong [fixtures.json](fixtures.json))

```json
{
  "ref": {
    "type": "CATEGORY",
    "id": "60000000-0000-4000-8000-000000000005"
  },
  "code": "VEGETABLE",
  "name": "Rau củ",
  "status": "ACTIVE",
  "version": 1,
  "referenceCount": 0,
  "storageGuide": null
}
```

**Lỗi đáng chú ý · 404**

```json
{
  "code": "NOT_FOUND",
  "message": "Không tìm thấy dữ liệu hoặc bạn không còn quyền truy cập.",
  "correlationId": "demo-c02"
}
```

<a id="c03"></a>

## C03 · `previewCatalogChange`

**`POST /api/v1/admin/catalog/{type}/preview`** · [Realization SD-14A](../Sequence/TV5.md#sd-14a-uml) · UI 17  
**Lớp nhận:** `CatalogAdminService.previewChange` · **Truy vết:** ST-39 · UC-14 chính/A1–A2/A4/E1–E3.

Revision quy đổi mới; kiểm lại phiên bản và tham chiếu; luôn ghi audit cùng TX. Mẫu path thay `{type}` bằng `conversion`; hai unit active cùng đại lượng. `canDelete:false` vì revision cũ còn tham chiếu.

**Điều kiện chung của nhóm hợp đồng** ([§5](../API_Backend.md#api-admin)): CatalogChangeCommand + `targetId?,expectedVersion?` → 200 `{referenceCount,newRevision,canDelete,warnings[]}`; 422 sai đại lượng/hệ số, 409 version; không ghi..

**Mẫu request:** `POST /api/v1/admin/catalog/conversion/preview`. Path placeholder thay bằng UUID/type hợp lệ của fixture.

```json
{
  "fromUnitId": "60000000-0000-4000-8000-000000000032",
  "toUnitId": "60000000-0000-4000-8000-000000000033",
  "factor": "1000"
}
```

**Thành công mẫu · 200** (`demo-conversionImpact` trong [fixtures.json](fixtures.json))

```json
{
  "referenceCount": 128,
  "newRevision": true,
  "canDelete": false,
  "warnings": []
}
```

**Lỗi đáng chú ý · 422**

```json
{
  "code": "DIMENSION_MISMATCH",
  "message": "Hai đơn vị phải cùng đại lượng.",
  "correlationId": "demo-c03",
  "fieldErrors": [
    {
      "field": "toUnitId",
      "code": "INVALID",
      "message": "Hai đơn vị phải cùng đại lượng."
    }
  ]
}
```

<a id="c04"></a>

## C04 · `createCatalogRecord`

**`POST /api/v1/admin/catalog/{type}`** · [Realization SD-14A](../Sequence/TV5.md#sd-14a-uml) · UI 17  
**Lớp nhận:** `CatalogAdminService.createRecord` · **Truy vết:** ST-39 · UC-14 chính/A1–A2/A4/E1–E3.

Revision quy đổi mới; kiểm lại phiên bản và tham chiếu; luôn ghi audit cùng TX.

**Điều kiện chung của nhóm hợp đồng** ([§5](../API_Backend.md#api-admin)): CatalogChangeCommand / + expectedVersion → 201/200 CatalogRecordDetail; 409 `DUPLICATE_CODE`/version; 422 reference/unit; TX-05, conversion revision mới và tắt cũ..

**Mẫu request:** `POST /api/v1/admin/catalog/category`. Path placeholder thay bằng UUID/type hợp lệ của fixture.

```json
{
  "code": "VEGETABLE",
  "name": "Rau củ",
  "storageGuide": null
}
```

**Thành công mẫu · 201** (`Catalog` trong [fixtures.json](fixtures.json))

```json
{
  "ref": {
    "type": "CATEGORY",
    "id": "60000000-0000-4000-8000-000000000005"
  },
  "code": "VEGETABLE",
  "name": "Rau củ",
  "status": "ACTIVE",
  "version": 1,
  "referenceCount": 0,
  "storageGuide": null
}
```

**Lỗi đáng chú ý · 409**

```json
{
  "code": "DUPLICATE_CODE",
  "message": "Mã này đã được dùng.",
  "correlationId": "demo-c04",
  "fieldErrors": [
    {
      "field": "code",
      "code": "INVALID",
      "message": "Mã này đã được dùng."
    }
  ]
}
```

<a id="c05"></a>

## C05 · `updateCatalogRecord`

**`PUT /api/v1/admin/catalog/{type}/{id}`** · [Realization SD-14A](../Sequence/TV5.md#sd-14a-uml) · UI 17  
**Lớp nhận:** `CatalogAdminService.updateRecord` · **Truy vết:** ST-39 · UC-14 chính/A1–A2/A4/E1–E3.

Revision quy đổi mới; kiểm lại phiên bản và tham chiếu; luôn ghi audit cùng TX.

**Điều kiện chung của nhóm hợp đồng** ([§5](../API_Backend.md#api-admin)): CatalogChangeCommand / + expectedVersion → 201/200 CatalogRecordDetail; 409 `DUPLICATE_CODE`/version; 422 reference/unit; TX-05, conversion revision mới và tắt cũ..

**Mẫu request:** `PUT /api/v1/admin/catalog/category/{id}`. Path placeholder thay bằng UUID/type hợp lệ của fixture.

```json
{
  "name": "Rau củ theo mùa",
  "expectedVersion": 1,
  "code": "VEGETABLE",
  "storageGuide": null
}
```

**Thành công mẫu · 200** (`demo-categoryEdited` trong [fixtures.json](fixtures.json))

```json
{
  "ref": {
    "type": "CATEGORY",
    "id": "60000000-0000-4000-8000-000000000005"
  },
  "code": "VEGETABLE",
  "name": "Rau củ theo mùa",
  "status": "ACTIVE",
  "version": 2,
  "referenceCount": 0,
  "storageGuide": null
}
```

**Lỗi đáng chú ý · 409**

```json
{
  "code": "VERSION_CONFLICT",
  "message": "Dữ liệu đã thay đổi. Tải lại trước khi xác nhận.",
  "correlationId": "demo-c05"
}
```

<a id="c06"></a>

## C06 · `deactivateCatalogRecord`

**`POST /api/v1/admin/catalog/{type}/{id}/deactivate`** · [Realization SD-14B](../Sequence/TV5.md#sd-14b-uml) · UI 17  
**Lớp nhận:** `CatalogAdminService.deactivate` · **Truy vết:** ST-39 · UC-14 chính/A1–A2/A4/E1–E3.

Revision quy đổi mới; kiểm lại phiên bản và tham chiếu; luôn ghi audit cùng TX.

**Điều kiện chung của nhóm hợp đồng** ([§5](../API_Backend.md#api-admin)): `{expectedVersion,reason}` / `?expectedVersion=...` (xác nhận tại UI) → 200 detail/204; 409 stale/REFERENCED xóa, giữ lịch sử; ghi audit..

**Mẫu request:** `POST /api/v1/admin/catalog/category/{id}/deactivate`. Path placeholder thay bằng UUID/type hợp lệ của fixture.

```json
{
  "expectedVersion": 1,
  "reason": "Không còn dùng cho dữ liệu mới"
}
```

**Thành công mẫu · 200** (`CatalogInactive` trong [fixtures.json](fixtures.json))

```json
{
  "ref": {
    "type": "CATEGORY",
    "id": "60000000-0000-4000-8000-000000000005"
  },
  "code": "VEGETABLE",
  "name": "Rau củ",
  "status": "INACTIVE",
  "version": 2,
  "referenceCount": 0,
  "storageGuide": null
}
```

**Lỗi đáng chú ý · 409**

```json
{
  "code": "VERSION_CONFLICT",
  "message": "Dữ liệu đã thay đổi. Tải lại trước khi xác nhận.",
  "correlationId": "demo-c06"
}
```

<a id="c07"></a>

## C07 · `deleteCatalogRecord`

**`DELETE /api/v1/admin/catalog/{type}/{id}`** · [Realization SD-14B](../Sequence/TV5.md#sd-14b-uml) · UI 17  
**Lớp nhận:** `CatalogAdminService.deleteUnreferenced` · **Truy vết:** ST-39 · UC-14 chính/A1–A2/A4/E1–E3.

Revision quy đổi mới; kiểm lại phiên bản và tham chiếu; luôn ghi audit cùng TX.

**Điều kiện chung của nhóm hợp đồng** ([§5](../API_Backend.md#api-admin)): `{expectedVersion,reason}` / `?expectedVersion=...` (xác nhận tại UI) → 200 detail/204; 409 stale/REFERENCED xóa, giữ lịch sử; ghi audit..

**Mẫu request:** `DELETE /api/v1/admin/catalog/category/{id}?expectedVersion=1`. Path placeholder thay bằng UUID/type hợp lệ của fixture.

Không có JSON body.

**Thành công mẫu · 204**

Không body.

**Lỗi đáng chú ý · 409**

```json
{
  "code": "REFERENCED",
  "message": "Mục còn tham chiếu. Có thể chọn Ngừng sử dụng.",
  "correlationId": "demo-c07"
}
```

<a id="c08"></a>

## C08 · `listLibraryRecipes`

**`GET /api/v1/admin/recipes`** · [Realization SQ-14c](../Sequence/TV5.md#sq-14c) · UI 17  
**Lớp nhận:** `RecipeLibraryService.listRecipes` · **Truy vết:** ST-40 · UC-14 A3–A4/E1–E3.

Chỉ CURATED, publish recheck ACTIVE; lịch sử giữ revision.

**Điều kiện chung của nhóm hợp đồng** ([§5](../API_Backend.md#api-admin)): Filter + page / revisionId? → 200 Page<RecipeLibrarySummary> / RecipeLibraryDetail; 404 không CURATED/không thấy revision, chỉ đọc..

**Mẫu request:** `GET /api/v1/admin/recipes?q=c%C3%A0&page=1`. Path placeholder thay bằng UUID/type hợp lệ của fixture.

Không có JSON body.

**Thành công mẫu · 200** (`demo-libraries` trong [fixtures.json](fixtures.json))

```json
{
  "items": [
    {
      "recipeId": "50000000-0000-4000-8000-000000000001",
      "title": "Cà chua nướng",
      "currentRevisionId": "50000000-0000-4000-8000-000000000002",
      "revisionNo": 1,
      "status": "ACTIVE",
      "version": 1
    }
  ],
  "page": 1,
  "pageSize": 20,
  "total": 1,
  "capturedAt": "2026-11-20T03:04:00Z"
}
```

**Lỗi đáng chú ý · 403**

```json
{
  "code": "FORBIDDEN",
  "message": "Bạn không có quyền thực hiện thao tác này.",
  "correlationId": "demo-c08"
}
```

<a id="c09"></a>

## C09 · `getLibraryRecipe`

**`GET /api/v1/admin/recipes/{recipeId}`** · [Realization SQ-14c](../Sequence/TV5.md#sq-14c) · UI 17  
**Lớp nhận:** `RecipeLibraryService.getRecipe` · **Truy vết:** ST-40 · UC-14 A3–A4/E1–E3.

Chỉ CURATED, publish recheck ACTIVE; lịch sử giữ revision.

**Điều kiện chung của nhóm hợp đồng** ([§5](../API_Backend.md#api-admin)): Filter + page / revisionId? → 200 Page<RecipeLibrarySummary> / RecipeLibraryDetail; 404 không CURATED/không thấy revision, chỉ đọc..

**Mẫu request:** `GET /api/v1/admin/recipes/{recipeId}`. Path placeholder thay bằng UUID/type hợp lệ của fixture.

Không có JSON body.

**Thành công mẫu · 200** (`libraryDetail` trong [fixtures.json](fixtures.json))

```json
{
  "recipeId": "50000000-0000-4000-8000-000000000001",
  "title": "Cà chua nướng",
  "currentRevisionId": "50000000-0000-4000-8000-000000000002",
  "revisionNo": 1,
  "status": "ACTIVE",
  "version": 1,
  "createdAt": "2026-11-18T01:00:00Z",
  "baseServings": "2",
  "ingredients": [
    {
      "foodId": "30000000-0000-4000-8000-000000000003",
      "quantity": "500",
      "conversionId": "50000000-0000-4000-8000-000000000003"
    }
  ],
  "steps": [
    {
      "stepNo": 1,
      "instruction": "Rửa, cắt và nướng cà chua."
    }
  ],
  "ruleTags": [],
  "referenceCount": 1,
  "revisions": [
    {
      "recipeVersionId": "50000000-0000-4000-8000-000000000002",
      "revisionNo": 1,
      "createdAt": "2026-11-18T01:00:00Z"
    }
  ]
}
```

**Lỗi đáng chú ý · 404**

```json
{
  "code": "NOT_FOUND",
  "message": "Không tìm thấy dữ liệu hoặc bạn không còn quyền truy cập.",
  "correlationId": "demo-c09"
}
```

<a id="c10"></a>

## C10 · `previewLibraryRecipe`

**`POST /api/v1/admin/recipes/preview`** · [Realization SQ-14c](../Sequence/TV5.md#sq-14c) · UI 17  
**Lớp nhận:** `RecipeLibraryService.previewRecipe` · **Truy vết:** ST-40 · UC-14 A3–A4/E1–E3.

Chỉ CURATED, publish recheck ACTIVE; lịch sử giữ revision.

**Điều kiện chung của nhóm hợp đồng** ([§5](../API_Backend.md#api-admin)): RecipeDraft + `targetId?,expectedVersion?` → 200 `{valid:true,normalizedIngredients:[{foodId,quantity,conversionId,standardUnitId}],warnings:[]}`; sai nguyên liệu/đơn vị 422; không ghi..

**Mẫu request:** `POST /api/v1/admin/recipes/preview`. Path placeholder thay bằng UUID/type hợp lệ của fixture.

```json
{
  "title": "Cà chua nướng",
  "baseServings": "2",
  "ingredients": [
    {
      "foodId": "60000000-0000-4000-8000-000000000004",
      "quantity": "500",
      "conversionId": "60000000-0000-4000-8000-000000000006"
    }
  ],
  "steps": [
    {
      "stepNo": 1,
      "instruction": "Rửa, cắt và nướng cà chua."
    }
  ],
  "ruleTags": []
}
```

**Thành công mẫu · 200** (`demo-libraryCheck` trong [fixtures.json](fixtures.json))

```json
{
  "valid": true,
  "normalizedIngredients": [
    {
      "foodId": "60000000-0000-4000-8000-000000000004",
      "quantity": "500",
      "conversionId": "60000000-0000-4000-8000-000000000006",
      "standardUnitId": "60000000-0000-4000-8000-000000000005"
    }
  ],
  "warnings": []
}
```

**Lỗi đáng chú ý · 422**

```json
{
  "code": "VALIDATION_FAILED",
  "message": "Kiểm tra lại giá trị trong yêu cầu.",
  "correlationId": "demo-c10",
  "fieldErrors": [
    {
      "field": "ingredients",
      "code": "INVALID",
      "message": "Kiểm tra lại giá trị trong yêu cầu."
    }
  ]
}
```

<a id="c11"></a>

## C11 · `publishLibraryRecipe`

**`POST /api/v1/admin/recipes`** · [Realization SQ-14c](../Sequence/TV5.md#sq-14c) · UI 17  
**Lớp nhận:** `RecipeLibraryService.publishRevision` · **Truy vết:** ST-40 · UC-14 A3–A4/E1–E3.

Chỉ CURATED, publish recheck ACTIVE; lịch sử giữ revision.

**Điều kiện chung của nhóm hợp đồng** ([§5](../API_Backend.md#api-admin)): RecipeDraft / + expectedVersion → 201 RecipeVersionView; 409 version/UQ, 422 draft/active thay đổi; validation trong TX như SQ-14c..

**Mẫu request:** `POST /api/v1/admin/recipes`. Path placeholder thay bằng UUID/type hợp lệ của fixture.

```json
{
  "title": "Cà chua nướng",
  "baseServings": "2",
  "ingredients": [
    {
      "foodId": "60000000-0000-4000-8000-000000000004",
      "quantity": "500",
      "conversionId": "60000000-0000-4000-8000-000000000006"
    }
  ],
  "steps": [
    {
      "stepNo": 1,
      "instruction": "Rửa, cắt và nướng cà chua."
    }
  ],
  "ruleTags": []
}
```

**Thành công mẫu · 201** (`LibraryVersion` trong [fixtures.json](fixtures.json))

```json
{
  "title": "Cà chua nướng",
  "baseServings": "2",
  "ingredients": [
    {
      "foodId": "60000000-0000-4000-8000-000000000004",
      "quantity": "500",
      "conversionId": "60000000-0000-4000-8000-000000000006"
    }
  ],
  "steps": [
    {
      "stepNo": 1,
      "instruction": "Rửa, cắt và nướng cà chua."
    }
  ],
  "ruleTags": [],
  "recipeId": "60000000-0000-4000-8000-000000000007",
  "currentRevisionId": "60000000-0000-4000-8000-000000000008",
  "revisionNo": 1,
  "status": "ACTIVE",
  "version": 1,
  "createdAt": "2026-11-20T03:04:00Z"
}
```

**Lỗi đáng chú ý · 422**

```json
{
  "code": "VALIDATION_FAILED",
  "message": "Kiểm tra lại giá trị trong yêu cầu.",
  "correlationId": "demo-c11",
  "fieldErrors": [
    {
      "field": "steps",
      "code": "INVALID",
      "message": "Kiểm tra lại giá trị trong yêu cầu."
    }
  ]
}
```

<a id="c12"></a>

## C12 · `publishLibraryRevision`

**`POST /api/v1/admin/recipes/{recipeId}/revisions`** · [Realization SQ-14c](../Sequence/TV5.md#sq-14c) · UI 17  
**Lớp nhận:** `RecipeLibraryService.publishRevision` · **Truy vết:** ST-40 · UC-14 A3–A4/E1–E3.

Chỉ CURATED, publish recheck ACTIVE; lịch sử giữ revision.

**Điều kiện chung của nhóm hợp đồng** ([§5](../API_Backend.md#api-admin)): RecipeDraft / + expectedVersion → 201 RecipeVersionView; 409 version/UQ, 422 draft/active thay đổi; validation trong TX như SQ-14c..

**Mẫu request:** `POST /api/v1/admin/recipes/{recipeId}/revisions`. Path placeholder thay bằng UUID/type hợp lệ của fixture.

```json
{
  "title": "Cà chua nướng",
  "baseServings": "2",
  "ingredients": [
    {
      "foodId": "60000000-0000-4000-8000-000000000004",
      "quantity": "500",
      "conversionId": "60000000-0000-4000-8000-000000000006"
    }
  ],
  "steps": [
    {
      "stepNo": 1,
      "instruction": "Rửa, cắt và nướng cà chua."
    }
  ],
  "ruleTags": [],
  "expectedVersion": 1
}
```

**Thành công mẫu · 201** (`demo-published` trong [fixtures.json](fixtures.json))

```json
{
  "title": "Cà chua nướng",
  "baseServings": "2",
  "ingredients": [
    {
      "foodId": "60000000-0000-4000-8000-000000000004",
      "quantity": "500",
      "conversionId": "60000000-0000-4000-8000-000000000006"
    }
  ],
  "steps": [
    {
      "stepNo": 1,
      "instruction": "Rửa, cắt và nướng cà chua."
    }
  ],
  "ruleTags": [],
  "recipeId": "60000000-0000-4000-8000-000000000007",
  "currentRevisionId": "60000000-0000-4000-8000-000000000024",
  "revisionNo": 2,
  "status": "ACTIVE",
  "version": 2,
  "createdAt": "2026-11-20T03:04:00Z"
}
```

**Lỗi đáng chú ý · 409**

```json
{
  "code": "VERSION_CONFLICT",
  "message": "Dữ liệu đã thay đổi. Tải lại trước khi xác nhận.",
  "correlationId": "demo-c12"
}
```

<a id="c13"></a>

## C13 · `deactivateLibraryRecipe`

**`POST /api/v1/admin/recipes/{recipeId}/deactivate`** · [Realization SQ-14c](../Sequence/TV5.md#sq-14c) · UI 17  
**Lớp nhận:** `RecipeLibraryService.deactivateRecipe` · **Truy vết:** ST-40 · UC-14 A3–A4/E1–E3.

Chỉ CURATED, publish recheck ACTIVE; lịch sử giữ revision.

**Điều kiện chung của nhóm hợp đồng** ([§5](../API_Backend.md#api-admin)): `{expectedVersion,reason}` / query expectedVersion (xác nhận UI) → 200 RecipeLibrarySummary/204; 409 REFERENCED/version; H4/BR-09, audit..

**Mẫu request:** `POST /api/v1/admin/recipes/{recipeId}/deactivate`. Path placeholder thay bằng UUID/type hợp lệ của fixture.

```json
{
  "expectedVersion": 1,
  "reason": "Không còn dùng cho dữ liệu mới"
}
```

**Thành công mẫu · 200** (`LibraryInactive` trong [fixtures.json](fixtures.json))

```json
{
  "recipeId": "60000000-0000-4000-8000-000000000007",
  "title": "Cà chua nướng",
  "currentRevisionId": "60000000-0000-4000-8000-000000000008",
  "revisionNo": 1,
  "status": "INACTIVE",
  "version": 2
}
```

**Lỗi đáng chú ý · 409**

```json
{
  "code": "VERSION_CONFLICT",
  "message": "Dữ liệu đã thay đổi. Tải lại trước khi xác nhận.",
  "correlationId": "demo-c13"
}
```

<a id="c14"></a>

## C14 · `deleteLibraryRecipe`

**`DELETE /api/v1/admin/recipes/{recipeId}`** · [Realization SQ-14c](../Sequence/TV5.md#sq-14c) · UI 17  
**Lớp nhận:** `RecipeLibraryService.deleteUnreferenced` · **Truy vết:** ST-40 · UC-14 A3–A4/E1–E3.

Chỉ CURATED, publish recheck ACTIVE; lịch sử giữ revision.

**Điều kiện chung của nhóm hợp đồng** ([§5](../API_Backend.md#api-admin)): `{expectedVersion,reason}` / query expectedVersion (xác nhận UI) → 200 RecipeLibrarySummary/204; 409 REFERENCED/version; H4/BR-09, audit..

**Mẫu request:** `DELETE /api/v1/admin/recipes/{recipeId}?expectedVersion=1`. Path placeholder thay bằng UUID/type hợp lệ của fixture.

Không có JSON body.

**Thành công mẫu · 204**

Không body.

**Lỗi đáng chú ý · 409**

```json
{
  "code": "REFERENCED",
  "message": "Mục còn tham chiếu. Có thể chọn Ngừng sử dụng.",
  "correlationId": "demo-c14"
}
```

<a id="m01"></a>

## M01 · `listModerationCases`

**`GET /api/v1/admin/moderation-cases`** · [Realization SQ-14d](../Sequence/TV5.md#sq-14d) · UI 18  
**Lớp nhận:** `ModerationService.listCases` · **Truy vết:** ST-41 · UC-14 A5–A6/E2–E3.

Chỉ sửa đích đúng loại/version; false rollback và giữ vụ mở.

**Điều kiện chung của nhóm hợp đồng** ([§5](../API_Backend.md#api-admin)): status=PENDING mặc định, targetType?,from/to?,page / — → 200 Page<ModerationCaseView> (createdAt ASC,id)/ModerationCaseDetail; không trả hồ sơ raw..

**Mẫu request:** `GET /api/v1/admin/moderation-cases?status=PENDING`. Path placeholder thay bằng UUID/type hợp lệ của fixture.

Không có JSON body.

**Thành công mẫu · 200** (`CasePage` trong [fixtures.json](fixtures.json))

```json
{
  "items": [
    {
      "caseId": "60000000-0000-4000-8000-000000000012",
      "targetType": "SHOPPING_ITEM",
      "rawValue": "Cà chau",
      "status": "PENDING",
      "submittedAt": "2026-11-20T03:04:00Z",
      "version": 1
    }
  ],
  "page": 1,
  "pageSize": 20,
  "total": 1,
  "capturedAt": "2026-11-20T03:04:00Z"
}
```

**Lỗi đáng chú ý · 403**

```json
{
  "code": "FORBIDDEN",
  "message": "Bạn không có quyền thực hiện thao tác này.",
  "correlationId": "demo-m01"
}
```

<a id="m02"></a>

## M02 · `getModerationCase`

**`GET /api/v1/admin/moderation-cases/{caseId}`** · [Realization SQ-14d](../Sequence/TV5.md#sq-14d) · UI 18  
**Lớp nhận:** `ModerationService.getCase` · **Truy vết:** ST-41 · UC-14 A5–A6/E2–E3.

Chỉ sửa đích đúng loại/version; false rollback và giữ vụ mở.

**Điều kiện chung của nhóm hợp đồng** ([§5](../API_Backend.md#api-admin)): status=PENDING mặc định, targetType?,from/to?,page / — → 200 Page<ModerationCaseView> (createdAt ASC,id)/ModerationCaseDetail; không trả hồ sơ raw..

**Mẫu request:** `GET /api/v1/admin/moderation-cases/{caseId}`. Path placeholder thay bằng UUID/type hợp lệ của fixture.

Không có JSON body.

**Thành công mẫu · 200** (`Case` trong [fixtures.json](fixtures.json))

```json
{
  "caseId": "60000000-0000-4000-8000-000000000012",
  "targetType": "SHOPPING_ITEM",
  "targetVersion": 1,
  "rawValue": "Cà chau",
  "status": "PENDING",
  "submittedBy": "60000000-0000-4000-8000-000000000001",
  "submittedAt": "2026-11-20T03:04:00Z",
  "version": 1,
  "snippet": "Cà chau",
  "suggestions": []
}
```

**Lỗi đáng chú ý · 404**

```json
{
  "code": "NOT_FOUND",
  "message": "Không tìm thấy dữ liệu hoặc bạn không còn quyền truy cập.",
  "correlationId": "demo-m02"
}
```

<a id="m03"></a>

## M03 · `decideModerationCase`

**`POST /api/v1/admin/moderation-cases/{caseId}/decision`** · [Realization SQ-14d](../Sequence/TV5.md#sq-14d) · UI 18  
**Lớp nhận:** `ModerationService.decide` · **Truy vết:** ST-41 · UC-14 A5–A6/E2–E3.

Chỉ sửa đích đúng loại/version; false rollback và giữ vụ mở.

**Điều kiện chung của nhóm hợp đồng** ([§5](../API_Backend.md#api-admin)): ModerationDecision → 200 ModerationCaseDetail; 409 `CASE_ALREADY_PROCESSED`/`TARGET_CHANGED`/version, 422 `STANDARD_REQUIRED`/`REASON_REQUIRED`/`DIMENSION_MISMATCH`; SQ-14d..

**Mẫu request:** `POST /api/v1/admin/moderation-cases/{caseId}/decision`. Path placeholder thay bằng UUID/type hợp lệ của fixture.

```json
{
  "expectedVersion": 1,
  "decision": "STANDARDIZED",
  "standard": {
    "type": "FOOD",
    "id": "60000000-0000-4000-8000-000000000004"
  }
}
```

**Thành công mẫu · 200** (`CaseResolved` trong [fixtures.json](fixtures.json))

```json
{
  "caseId": "60000000-0000-4000-8000-000000000012",
  "targetType": "SHOPPING_ITEM",
  "targetVersion": 1,
  "rawValue": "Cà chau",
  "status": "STANDARDIZED",
  "submittedBy": "60000000-0000-4000-8000-000000000001",
  "submittedAt": "2026-11-20T03:04:00Z",
  "version": 2,
  "snippet": "Cà chau",
  "suggestions": []
}
```

**Lỗi đáng chú ý · 409**

```json
{
  "code": "TARGET_CHANGED",
  "message": "Đối tượng đã thay đổi. Vụ vẫn chờ xử lý.",
  "correlationId": "demo-m03"
}
```

<a id="o01"></a>

## O01 · `getMonitoringDashboard`

**`GET /api/v1/admin/monitoring/dashboard`** · [Realization SQ-16a](../Sequence/TV5.md#sq-16a) · UI 20  
**Lớp nhận:** `MonitoringService.getDashboard` · **Truy vết:** ST-42 · UC-16 chính/A1–A4/E1–E3.

Chỉ projection; thao tác admin không kích hoạt scheduler hoặc đổi tồn.

**Điều kiện chung của nhóm hợp đồng** ([§5](../API_Backend.md#api-admin)): MonitoringFilter / — → 200 MonitoringSnapshot/AlertDetail; 422 kỳ sai, 403 không admin, 404 alert không thấy; nguồn riêng MISSING..

**Mẫu request:** `GET /api/v1/admin/monitoring/dashboard?from=2026-11-20T00%3A00%3A00Z&to=2026-11-21T00%3A00%3A00Z`. Path placeholder thay bằng UUID/type hợp lệ của fixture.

Không có JSON body.

**Thành công mẫu · 200** (`Dashboard` trong [fixtures.json](fixtures.json))

```json
{
  "generatedAt": "2026-11-20T03:04:00Z",
  "metrics": [
    {
      "code": "API_P95",
      "value": null,
      "unit": "ms",
      "status": "EMPTY",
      "lastCollectedAt": null,
      "source": "OPERATION_SAMPLE"
    }
  ],
  "ai": {
    "status": "MISSING",
    "requests": null,
    "fallbackRequests": null,
    "rate": null,
    "lastCollectedAt": null
  },
  "reminder": {
    "status": "EMPTY",
    "runs": {
      "items": [],
      "page": 1,
      "pageSize": 20,
      "total": 0,
      "capturedAt": "2026-11-20T03:04:00Z"
    },
    "lastCollectedAt": null,
    "pendingTaskCount": 0
  },
  "alerts": {
    "items": [
      {
        "alertId": "60000000-0000-4000-8000-000000000011",
        "subsystem": "REMINDER",
        "severity": "WARNING",
        "summary": "Một lượt nhắc chưa xử lý hết",
        "status": "OPEN",
        "version": 2,
        "occurredAt": "2026-11-20T03:04:00Z"
      }
    ],
    "page": 1,
    "pageSize": 20,
    "total": 1,
    "capturedAt": "2026-11-20T03:04:00Z"
  }
}
```

**Lỗi đáng chú ý · 422**

```json
{
  "code": "VALIDATION_FAILED",
  "message": "Kiểm tra lại giá trị trong yêu cầu.",
  "correlationId": "demo-o01",
  "fieldErrors": [
    {
      "field": "from",
      "code": "INVALID",
      "message": "Kiểm tra lại giá trị trong yêu cầu."
    }
  ]
}
```

<a id="o02"></a>

## O02 · `getMonitoringAlert`

**`GET /api/v1/admin/monitoring/alerts/{alertId}`** · [Realization SQ-16a](../Sequence/TV5.md#sq-16a) · UI 20  
**Lớp nhận:** `MonitoringService.getAlertDetail` · **Truy vết:** ST-42 · UC-16 chính/A1–A4/E1–E3.

Chỉ projection; thao tác admin không kích hoạt scheduler hoặc đổi tồn.

**Điều kiện chung của nhóm hợp đồng** ([§5](../API_Backend.md#api-admin)): MonitoringFilter / — → 200 MonitoringSnapshot/AlertDetail; 422 kỳ sai, 403 không admin, 404 alert không thấy; nguồn riêng MISSING..

**Mẫu request:** `GET /api/v1/admin/monitoring/alerts/{alertId}`. Path placeholder thay bằng UUID/type hợp lệ của fixture.

Không có JSON body.

**Thành công mẫu · 200** (`Alert` trong [fixtures.json](fixtures.json))

```json
{
  "alert": {
    "alertId": "60000000-0000-4000-8000-000000000011",
    "subsystem": "REMINDER",
    "severity": "WARNING",
    "summary": "Một lượt nhắc chưa xử lý hết",
    "status": "OPEN",
    "version": 2,
    "occurredAt": "2026-11-20T03:04:00Z"
  },
  "actions": [],
  "affected": {
    "runId": "60000000-0000-4000-8000-000000000016",
    "lotCount": 1,
    "retryStatus": "PENDING"
  }
}
```

**Lỗi đáng chú ý · 403**

```json
{
  "code": "FORBIDDEN",
  "message": "Bạn không có quyền thực hiện thao tác này.",
  "correlationId": "demo-o02"
}
```

<a id="o03"></a>

## O03 · `recordAlertAction`

**`POST /api/v1/admin/monitoring/alerts/{alertId}/actions`** · [Realization SQ-16b](../Sequence/TV5.md#sq-16b) · UI 20  
**Lớp nhận:** `MonitoringService.recordAction` · **Truy vết:** ST-42 · UC-16 chính/A1–A4/E1–E3.

Chỉ projection; thao tác admin không kích hoạt scheduler hoặc đổi tồn. `newStatus:null` ghi chú và tăng version, không giải quyết. Ca 422 bên dưới là request độc lập đổi `newStatus` sang `RESOLVED` nhưng thiếu bằng chứng.

**Điều kiện chung của nhóm hợp đồng** ([§5](../API_Backend.md#api-admin)): AlertActionCommand → 200 AlertDetail; 409 VERSION_CONFLICT, 422 `EVIDENCE_REQUIRED`/invalid transition; SQ-16b, version+1 cho ghi chú..

**Mẫu request:** `POST /api/v1/admin/monitoring/alerts/{alertId}/actions`. Path placeholder thay bằng UUID/type hợp lệ của fixture.

```json
{
  "expectedVersion": 2,
  "note": "Đã đối chiếu lượt chạy, tiếp tục theo dõi.",
  "newStatus": null
}
```

**Thành công mẫu · 200** (`AlertNote` trong [fixtures.json](fixtures.json))

```json
{
  "alert": {
    "alertId": "60000000-0000-4000-8000-000000000011",
    "subsystem": "REMINDER",
    "severity": "WARNING",
    "summary": "Một lượt nhắc chưa xử lý hết",
    "status": "OPEN",
    "version": 3,
    "occurredAt": "2026-11-20T03:04:00Z"
  },
  "actions": [
    {
      "actionId": "60000000-0000-4000-8000-000000000014",
      "note": "Đã đối chiếu lượt chạy, tiếp tục theo dõi.",
      "verificationEvidence": null,
      "createdAt": "2026-11-20T03:04:00Z"
    }
  ],
  "affected": {
    "runId": "60000000-0000-4000-8000-000000000016",
    "lotCount": 1,
    "retryStatus": "PENDING"
  }
}
```

**Lỗi đáng chú ý · 422**

```json
{
  "code": "EVIDENCE_REQUIRED",
  "message": "Nhập bằng chứng trước khi đánh dấu đã giải quyết.",
  "correlationId": "demo-o03",
  "fieldErrors": [
    {
      "field": "verificationEvidence",
      "code": "INVALID",
      "message": "Nhập bằng chứng trước khi đánh dấu đã giải quyết."
    }
  ]
}
```
