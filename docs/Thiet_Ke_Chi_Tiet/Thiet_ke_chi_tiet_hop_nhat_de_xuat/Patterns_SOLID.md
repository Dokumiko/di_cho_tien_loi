# Mẫu thiết kế và SOLID

[Hồ sơ thiết kế](README.md) · [Bản hợp nhất gốc](../Thiet_Ke_Chi_Tiet_Hop_Nhat_De_Xuat.md) · **TKCT-BT-1.0 · HIỆU LỰC BẢN THỬ**

### 7.1. Lý do phân lớp và các mẫu

**Repository kho (DC-02):** thay vì để UC-06/07, AI và kế hoạch tự đọc `SUM(delta)` theo biến thể, TV2 cấp `InventoryReadRepository.snapshot/getLot/balances` và `FoodInventoryRepository.appendChange/findChange` để giữ cùng kiểu, scope, revision, transaction. SQL là một implementation dùng một DB; service vẫn quản lý quyền, FEFO, dấu lượng và TX. Chi phí: fixture/fake phải mô phỏng ít nhất version, ledger và lỗi; fake không chứng minh rollback/unique của DB thật. Mẫu Repository truy cập dữ liệu, không gọi là GoF; SQL không biết UI.

**Facade (DC-03):** thay vì mỗi màn tự gọi LLM/tự xử lý fallback, UI chỉ R3 → `AIRecipeFacade.suggestRecipes`; `AIRecipeContextService` nhận H1/H2, `AIRecipeProvider.suggest` làm giao tiếp, `RecipeValidationService.validateCandidates` lọc, `RecipeRepository.findFallback` cung cấp thư viện. Nếu cần adapter, `adapters.ai` map `catalogName,availableQuantity,unitCode` sang JSON provider và parse `RawCandidate[]`; việc resolve ID và hậu kiểm không ở adapter. Chi phí: thêm hợp đồng schema/error/timeout; không thêm provider thứ hai, tool hay lớp bọc vô ích. Bản thử chọn `HttpJsonAIProvider` hoặc `DeterministicMockAIProvider` qua `AI_PROVIDER_MODE`; dự phòng là luồng nghiệp vụ chứ không là adapter thứ hai.

**Hàng đợi + bộ lập lịch nhắc hạn (gợi ý kỹ thuật của đề bài):** `ReminderScheduler` (`src/adapters/schedule/reminder-scheduler.ts`) quét lúc 08:00 Asia/Ho_Chi_Minh, đưa các lô 0–3 ngày tới hạn vào bảng hàng đợi `REMINDER_TASK` (trạng thái PENDING); vòng drain mỗi 10 giây gọi `ExpiryReminderService` (`src/application/reminders/expiry-reminder-service.ts`) để gửi vào hộp thư. Lỗi được thử lại với backoff 30 → 120 → 600 → 1800 giây, quá 4 lần thì sinh cảnh báo cho quản trị viên. Khóa duy nhất `(lot_id, expiry_date)` chống gửi trùng. Vì hàng đợi nằm trong cùng CSDL nên không cần message broker, và nhắc hạn lỗi không làm rollback giao dịch mua/nhập kho.

**Strategy (chọn nhà cung cấp AI):** `AIRecipeProvider` (`src/contracts/ai-recipes.ts`) có hai chiến lược `HttpJsonAIProvider` (gọi LLM tương thích OpenAI) và `DeterministicMockAIProvider` (offline, dùng cho test và demo không mạng); `bootstrap/container.ts` chọn theo `AI_PROVIDER_MODE`. `AIRecipeFacade` không biết đang dùng chiến lược nào.

**Vị trí mã nguồn của các mẫu:** Repository – `src/contracts/inventory.ts` (interface) và `src/adapters/sql/pg-food-inventory-repository.ts` (hiện thực); Facade – `src/application/recipes/ai-recipe-facade.ts`; Composition root – `src/bootstrap/container.ts`.

| Nguyên lý | Vấn đề → thao tác/lớp cụ thể → ca chứng minh thiết kế (chưa chạy code) |
|---|---|
| SRP | ReportQueryService.`get` đọc chứng từ theo kỳ, không chỉnh recipe/kho; RecipeService.`getDetail` chỉ chi tiết/đối chiếu. Thêm bucket tháng ở F1 không đổi TX-02/H4. Boundary chỉ parse/điều hướng lỗi; chỉ `MissingGenerationService.confirm` điều phối TX-03. |
| OCP | Thay `AIRecipeProvider.suggest` bằng adapter/fake mà R3 và `validateCandidates` không đổi; chỉ thay wiring bootstrap. Thêm handler loại nội dung đã có target allowlist dừng ở registry M03, không rải phụ thuộc SQL sang controller. Không dùng OCP để che thay đổi GT. |
| LSP | Provider thật/fake nhận cùng payload và trả `OK(raw)`/TIMEOUT/INVALID như nhau; cùng fixture AI-T03/06 không được trả “đã an toàn”, fallback vẫn hậu kiểm. `ModerationTargetHandler.applyStandardization=false` luôn 409 rollback dù handler nào (DB-T18). Fake kho không được commit từng lô như một triển khai “thay thế”. |
| ISP | AI/Meal truy `InventoryReadRepository.snapshot`; không biết `appendChange` hay secret. Monitoring chỉ `AiUsageReader.fallbackStats`/`ReminderRunReader.readRuns`, không lấy prompt/lịch sử kho. Cùng DB không cần CQRS. |
| DIP | `IAccessGuard`, repository kho và provider ở `contracts`; services phụ thuộc mô tả, SQL/SDK hiện thực, bootstrap lắp (sơ đồ §2). Test SQ-07b dùng repo giả cùng `lockLots/balances` để kiểm no append khi version sai, DB-T06 thực mới chứng minh lock/rollback. |

## Cộng tác và điểm thay thế khi kiểm thử

```plantuml
@startuml
class InventoryService
class AIRecipeFacade
class MissingGenerationService
interface InventoryReadRepository
interface FoodInventoryRepository
class PostgresFoodInventoryRepository
interface AIRecipeProvider
class HttpJsonAIProvider
class DeterministicMockAIProvider
class RecipeValidationService
InventoryService ..> FoodInventoryRepository : ghi trong tx
AIRecipeFacade ..> InventoryReadRepository : snapshot qua ContextService
MissingGenerationService ..> InventoryReadRepository
PostgresFoodInventoryRepository ..|> InventoryReadRepository
PostgresFoodInventoryRepository ..|> FoodInventoryRepository
AIRecipeFacade ..> AIRecipeProvider
AIRecipeFacade ..> RecipeValidationService : luôn hậu kiểm
HttpJsonAIProvider ..|> AIRecipeProvider
DeterministicMockAIProvider ..|> AIRecipeProvider
@enduml
```

`PostgresFoodInventoryRepository`, `HttpJsonAIProvider` và `DeterministicMockAIProvider` là implementation đã chốt cho bản thử (Q7) ở điểm lắp ghép `bootstrap`; mặc định `AI_PROVIDER_MODE=mock`. Khi thay provider bằng fake trả TIMEOUT, ví dụ **AI-T06** vẫn đi `findFallback → validateCandidates`, không trả thẳng món; nếu kho đổi, AI-T07 vẫn dùng snapshot mới. Fake repository kiểm đường gọi/rollback theo yêu cầu nhưng DB-T05/06 sau coding mới kiểm khóa, UQ và tính nguyên tử của DB thật.

Dẫn chứng: [UC-06/07/INT-01](Sequence/TV2.md), [UC-11](Sequence/TV3.md#sq-11), [Class TV2](Mo_Hinh_Lop/CD-02.md), [Class TV3](Mo_Hinh_Lop/CD-03.md), [ca kiểm](Kiem_Chung_Thiet_Ke.md).
