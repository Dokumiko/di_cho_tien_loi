# Realization TV2

[Hồ sơ thiết kế](../README.md) · [Bản hợp nhất gốc](../../Thiet_Ke_Chi_Tiet_Hop_Nhat_De_Xuat.md) · **TKCT-BT-1.0 · HIỆU LỰC BẢN THỬ**

[Chỉ mục realization](README.md) · [Class view](../Mo_Hinh_Lop/CD-02.md) · [API](../API_Backend.md) · [H1–H5](../Hop_Dong_Noi_Bo.md)

### 4.2. Danh sách, mua, kho và INT-01

**SQ-05/06/07c — phần giữ nguyên có điều kiện.** Dùng lớp/message map TV2 §4.1–4.4/5.7; alias `AccessPort` và `CatalogPort` trỏ H1/H2 (không có signature cạnh tranh). SQ-05: ghi list/item/audit và thông báo nếu phân công nằm trong một nhánh thành công; nếu bất kỳ save/notify lỗi thì rollback, không rơi qua commit. Dòng mua/tách/sửa theo CSDL §5.3. S00 trong §5.2 là preview thêm cho A3/A4: dùng cùng kiểm quyền/nguồn và snapshot/version của list nhưng không đổi dữ liệu, UI hiển thị đúng dòng bị tách; S09 xác nhận với version đã xem, khi 409 tải preview mới. Kho đích UC-06 cố định scope của list; guard ngoài quyền dừng trước key, không so `expectedVersion` trước retry. S11 receipt bất biến, không bao hàm dòng mở hiện tại; nếu mới ghi `receivePurchase(tx,access,purchased)` tạo lô/movement và task, ShoppingService ghi phần mua, một commit rồi wake; lỗi wake không quay lại nhánh rollback mua. SQ-07c: actual delta tính từ số dư khóa lô; EXPIRED_DISCARD khi hạn < ngày nghiệp vụ, OTHER_DISCARD riêng; correction xác nhận delta khác 0, target ≥0, lý do bắt buộc, không ghi purchase/USE. Mọi lỗi ghi/guard trước commit của ba SQ trả lỗi, không báo thành công.

<a id="sq-07a"></a>

**SQ-07a — Thêm/sửa/tra cứu, mở từ inbox (thay TV2 §5.3).** Các operation của boundary/service/repo từ TV2 §4.1–4.3 với chuẩn H1/H2. Không truyền enum thay `StockChange`.

```plantuml
@startuml
actor "Người dùng" as U
boundary InventoryController as C
boundary InboxController as B
control InventoryService as S
control InboxService as I
participant IAccessGuard as A
participant InventoryReadRepository as R
participant FoodInventoryRepository as W
participant NotificationRepository as N
participant TransactionManager as T
alt mở thông báo N03
 U -> B : openNotification(id)
 B -> I : openNotification(caller,id)
 I -> N : findOwned(caller,id)
 I -> A : authorizeNotification(caller,target,tx)
 alt không phải recipient hoặc mất quyền
  I --> B : 404 chung, không lộ nội dung
  B --> U : dọn nội dung cũ
 else target hợp lệ
  I --> B : 200 NotificationTarget
  B --> U : mở đích từ response
  opt LOT: tải bản hiện tại, lại kiểm quyền
   U -> C : getLot(lotId)
   C -> S : getLot(caller,scopeId,lotId)
   S -> A : authorize(caller,scopeId,READ,tx)
   S -> R : getLot(access,lotId,tx)
   S --> C : LotView hiện tại hoặc lỗi quyền
   C --> U : không dùng body cũ
  end
 end
else đọc kho I01-I03/I11
 U -> C : listLots / getLot / getStorageGuide / listLotChanges
 C -> S : cùng operation(caller,scopeId,input)
 ref over S,R : Guard hiện tại -> đọc nhất quán; rỗng khác lỗi
else thêm hoặc sửa lô I04/I05
 U -> C : addLot / editLot
 C -> S : cùng operation(caller,scopeId,input)
 S -> T : begin()
 S -> A : authorize(caller,scopeId,WRITE,tx)
 ref over S,W : MANUAL_IN xét key/hash trước guard; sửa metadata so version
 alt sai quyền, key sai, field/hạn/version lỗi
  S -> T : rollback(tx)
  S --> C : 4xx
 else cùng key/hash và quyền hiện tại
  S -> T : commit(tx)
  S --> C : 200 receipt cũ; không ghi mới
 else lệnh mới hợp lệ
  alt thêm lô
   S -> W : insertLot(tx,lot)
   S -> W : appendChange(tx,change:StockChange,movements)
  else sửa metadata
   S -> W : updateMetadata(tx,lot,expectedVersion)
  end
  ref over S,W : bumpInventoryVersion; enqueue nếu thêm/đổi hạn; audit trong TX
  alt lỗi ở bất kỳ bước ghi
   S -> T : rollback(tx)
   S --> C : 409/503
  else toàn bộ ghi được
   S -> T : commit(tx)
   S --> C : 201 ChangeReceipt hoặc 200 LotView
  end
 end
 C --> U : kết quả; chỉ sau commit mới wake
end
@enduml
```

I04/I05 hạn quá khứ chỉ khi xác nhận và có lý do đối soát; không tính khả dụng. N01 `listInbox` lọc quyền trước title/body/count. N02 `markNotificationRead` own recipient + current target → set readAt lần đầu, không ghi lô; N03 lỗi dừng trước I02; target `ITEM` gọi S02, `INVITATION` gọi A13 (chỉ lời mời người nhận). Nếu quyền mất giữa N03 và I02/S02, đích vẫn trả 404; UI dọn nội dung cũ. N03 không tự mark read.

<a id="sq-07b"></a>

**SQ-07b — Sử dụng (thay TV2 §5.4).**

```plantuml
@startuml
actor "Người nấu" as U
boundary InventoryController as C
control InventoryService as S
participant IAccessGuard as A
participant InventoryReadRepository as R
participant FefoAllocator as F
participant FoodInventoryRepository as W
participant TransactionManager as T
U -> C : previewUse(needs)
C -> S : previewUse(caller,scopeId,needs)
S -> A : authorize(caller,scopeId,READ)
S -> R : snapshot(access,filter)
S -> F : allocate(needs,lots,businessDate)
S --> C : UseProposal hoặc lỗi; không ghi
C --> U : chỉnh lượng/lô, hoặc hủy
opt người dùng bấm xác nhận
 U -> C : confirmUse(cmd,key)
 C -> S : confirmUse(caller,scopeId,cmd,key)
 S -> T : begin()
 S -> A : authorize(caller,scopeId,WRITE,tx)
 alt không quyền
  S -> T : rollback(tx)
  S --> C : 401/404
 else có quyền
  S -> W : findChange(tx,actorId,key)
  alt khác hash
   S -> T : rollback(tx)
   S --> C : 409
  else cùng hash đã commit
   S -> T : commit(tx)
   S --> C : 200 receipt cũ
  else lệnh mới
   S -> W : lockLots(tx,scopeId,lotIds)
   S -> R : balances(tx,access,lotIds)
   alt ít nhất một version sai / lô sai quyền / thiếu lượng hoặc hết hạn
    S -> T : rollback(tx)
    S --> C : 409 / 404 / 422; không trừ lô nào
   else tất cả hợp lệ
    S -> W : appendChange(tx,change:StockChange,movements)
    ref over S,W : Một header USE; tất cả delta âm, bumpInventoryVersion và audit
    alt lỗi bất kỳ ghi nào
     S -> T : rollback(tx)
     S --> C : 409/503, không commit một phần
    else toàn bộ ghi được
     S -> T : commit(tx)
     S --> C : 201 ChangeReceipt
    end
   end
  end
 end
 C --> U : tải kho hoặc sửa theo mã lỗi
end
@enduml
```

<a id="sq-int"></a>

**SQ-INT — guard ghi đè cách đọc nhánh TV2 §5.6.** `ReminderScheduler.scheduledTick/wake/drainDueTasks` → `ExpiryReminderService.run` → `ReminderRepository.startRun`, chọn **đúng một** nguồn SCHEDULED (`scanLotIds`), LOT_CHANGED (ID nhận) hoặc RETRY (`due`, mỗi batch ≤100). Mỗi `processLot(runId,lotId,today)` dùng `today` nghiệp vụ lấy tại lúc đọc dưới khóa; dưới scope/lot/task, `getLot` lấy SUM tồn. Nếu scope ngừng: bỏ qua không phát; nếu balance≤0 hoặc ngoài 0–3: không gửi, đánh dấu task đã xét nếu còn cùng cặp version; quá hạn sau lịch trễ ghi cảnh báo riêng. Đủ điều kiện: `findReminder(tx,lotId,expiry)`; đã có thì không gửi; chưa có thì `recipients` rồi **`insertExpiry` + `markDone` trong cùng nhánh ghi có guard**. `markDone` false do task mới: giữ yêu cầu mới pending; nếu không có task, no-op. Nếu không có recipient hoặc lỗi insert/DB **kể cả lỗi lúc ghi sau guard**, rollback sự kiện/recipient/dedup, `recordFailure` TX riêng có CAS và retry. Unique race rollback rồi đọc lại; commit không rõ kết quả đối soát dedup trước thử mới. `finishRun` gộp trạng thái theo TV2 §6.5; sau `finishRun`, nếu có thông báo mới và không nằm trong giờ yên lặng `22:00–06:00` giờ VN, gửi push tóm tắt (1 push/người/lượt, `tag` tách `SCHEDULED`/`RETRY`/`LOT_CHANGED`, lỗi push không hỏng run, `[BT-R04]`). Wake chỉ sau nghiệp vụ commit; task drain 10 giây, retry 30 giây/2 phút/10 phút rồi 30 phút cấu hình, lịch mặc định `17:00` (`REMINDER_CRON=0 17 * * *`, `[BT-R04]`) + thu hồi `RUNNING` mồ côi khi khởi động + quét bù. Không API người dùng kích hoạt, không ghi movement/version lô, không loại bỏ. R01–03 TV2 chỉ là phương thức nội bộ, khác mã R1–7 HTTP công thức.

## Bảng bao phủ nhánh và hợp đồng bổ sung

| Use Case / nhánh | Nơi xử lý / ghi và lỗi |
|---|---|
| UC-05 A1/A2/A8/A9 | SQ-05 hoặc SQ-07c: mở/sửa/ẩn danh sách, đối soát mua không đảo. |
| UC-05 A3/A4/A5/E1–E3 | SQ-05: preview xác nhận tách nguồn, phân công giao dịch, version hoặc đã mua thì chặn. |
| UC-05 A6/A7; UC-06 A1–A4/E1–E4 | SQ-06: xác nhận và split, mua vượt cần xác nhận, kiểm quyền trước replay, lỗi wake không đảo mua. |
| UC-07 A1/A2/A7/A8, E1–E3 liên quan | SQ-07a: tra/thêm/hạn; N03 kiểm lại đích; nhập quá hạn phải xác nhận lý do. |
| UC-07 A3/A4/E2–E3 | SQ-07b: FEFO, chọn lô, kiểm nhiều version, rollback toàn bộ. |
| UC-07 A5/A6/E2–E3 | SQ-07c: discard/correction tách lý do, không sửa lịch sử. |
| INT-01 | SQ-INT + R01–R03 nội bộ: 0–3, dedup, task retry, không tạo movement. |

## Sơ đồ mở rộng và đối chiếu thông điệp

<a id="sq-05"></a>

### SQ-05 · Danh sách và cộng tác

```plantuml
@startuml
skinparam defaultFontName Arial
actor "Người dùng" as U
boundary "ShoppingController" as B
control "ShoppingService" as S
participant "IAccessGuard" as A
participant "ShoppingRepository" as R
participant "TransactionManager" as T
U -> B : chọn danh sách / sửa / chuyển scope / phân công
B -> S : getList / previewListScopeChange / lệnh ghi tương ứng
alt đọc hoặc xem trước S00
 S -> A : authorize(caller, scopeId, mục đích)
 S -> R : load danh sách thuộc scope nếu đủ quyền
 S --> B : 200 view/preview hoặc 404/409
else lệnh ghi đã xác nhận
 S -> T : begin()
 ref over S,R : Guard H1/H3, khóa list/dòng, kiểm version và scope đích nếu chuyển
 alt phiên bản đổi / đã mua / ngoài quyền / chưa xác nhận tách
  S -> T : rollback(tx)
  S --> B : 404/409/422
 else hợp lệ
  ref over S,R : saveList/saveItems và audit; thông báo phân công cùng tx
  alt lỗi ghi
   S -> T : rollback(tx)
   S --> B : 409/503
  else lưu đủ phần
   S -> T : commit(tx)
   S --> B : 200/201 kết quả mới
  end
 end
end
B --> U : đọc lại hoặc đối soát
@enduml
```

| Thông điệp chính | Lớp nhận · hợp đồng và tác động |
|---|---|
| `chọn danh sách / sửa / chuyển scope / phân công` | `ShoppingController` · Điểm vào boundary hoặc service; body/query/response theo [API](../API_Backend.md). |
| `getList / previewListScopeChange / lệnh ghi tương ứng` | `ShoppingService` · Điểm vào boundary hoặc service; body/query/response theo [API](../API_Backend.md). |
| `authorize(caller, scopeId, mục đích)` | `IAccessGuard` · Chữ ký, phiên bản và TX theo [hợp đồng nội bộ](../Hop_Dong_Noi_Bo.md) và bảng lớp nhận ở trên. |
| `load danh sách thuộc scope nếu đủ quyền` | `ShoppingRepository` · Chữ ký, phiên bản và TX theo [hợp đồng nội bộ](../Hop_Dong_Noi_Bo.md) và bảng lớp nhận ở trên. |
| `begin()` | `TransactionManager` · Chữ ký, phiên bản và TX theo [hợp đồng nội bộ](../Hop_Dong_Noi_Bo.md) và bảng lớp nhận ở trên. |
| `rollback(tx)` | `TransactionManager` · Chữ ký, phiên bản và TX theo [hợp đồng nội bộ](../Hop_Dong_Noi_Bo.md) và bảng lớp nhận ở trên. |
| `commit(tx)` | `TransactionManager` · Chữ ký, phiên bản và TX theo [hợp đồng nội bộ](../Hop_Dong_Noi_Bo.md) và bảng lớp nhận ở trên. |

<a id="sq-06"></a>

### SQ-06 · Xác nhận mua

```plantuml
@startuml
skinparam defaultFontName Arial
actor "Người mua" as U
boundary "ShoppingController" as B
control "ShoppingService" as S
participant "IAccessGuard" as A
participant "FoodInventoryRepository" as R
participant "TransactionManager" as T
participant "InventoryService" as I
participant "ReminderScheduler" as J
U -> B : confirmPurchase(body, Idempotency-Key)
B -> S : confirmPurchase(caller,scopeId,listId,body,key)
S -> T : begin()
S -> A : authorize và quyền list hiện tại
alt không có quyền hiện tại
 S -> T : rollback(tx)
 S --> B : 401/404 không trả receipt
else có quyền
 S -> R : findChange(tx, caller.accountId, key)
 alt cùng key và hash
  S -> T : commit(tx đọc)
  S --> B : 200 cùng ChangeReceipt
 else cùng key nhưng khác hash
  S -> T : rollback(tx)
  S --> B : 409 IDEMPOTENCY_MISMATCH
 else lệnh mới
  ref over S,I : Khóa list/item, kiểm version, lượng/hạn/vị trí và xác nhận mua vượt
  opt qua guard (ví dụ 300 g / 500 g)
   S -> I : receivePurchase(tx,access,purchased)
   I -> R : appendChange(tx,change,movements)
   ref over S,I : Cùng tx: tách phần mở 200 g, lưu chứng từ, lô, task và audit
  end
  alt guard hoặc ghi lỗi
   S -> T : rollback(tx)
   S --> B : 409/422/503
  else ghi thành công
   S -> T : commit(tx)
   S -> J : wake(lotId) sau commit
   note right of J : Thức tiến trình lỗi thì task còn, không đảo mua
   S --> B : 201 ChangeReceipt
  end
 end
end
B --> U : nhận receipt hoặc thử lại cùng key/body nếu mất phản hồi
@enduml
```

| Thông điệp chính | Lớp nhận · hợp đồng và tác động |
|---|---|
| `confirmPurchase(body, Idempotency-Key)` | `ShoppingController` · Điểm vào boundary hoặc service; body/query/response theo [API](../API_Backend.md). |
| `confirmPurchase(caller,scopeId,listId,body,key)` | `ShoppingService` · Điểm vào boundary hoặc service; body/query/response theo [API](../API_Backend.md). |
| `begin()` | `TransactionManager` · Chữ ký, phiên bản và TX theo [hợp đồng nội bộ](../Hop_Dong_Noi_Bo.md) và bảng lớp nhận ở trên. |
| `authorize và quyền list hiện tại` | `IAccessGuard` · Chữ ký, phiên bản và TX theo [hợp đồng nội bộ](../Hop_Dong_Noi_Bo.md) và bảng lớp nhận ở trên. |
| `rollback(tx)` | `TransactionManager` · Chữ ký, phiên bản và TX theo [hợp đồng nội bộ](../Hop_Dong_Noi_Bo.md) và bảng lớp nhận ở trên. |
| `findChange(tx, caller.accountId, key)` | `FoodInventoryRepository` · Chữ ký, phiên bản và TX theo [hợp đồng nội bộ](../Hop_Dong_Noi_Bo.md) và bảng lớp nhận ở trên. |
| `commit(tx đọc)` | `TransactionManager` · Chữ ký, phiên bản và TX theo [hợp đồng nội bộ](../Hop_Dong_Noi_Bo.md) và bảng lớp nhận ở trên. |
| `receivePurchase(tx,access,purchased)` | `InventoryService` · Chữ ký, phiên bản và TX theo [hợp đồng nội bộ](../Hop_Dong_Noi_Bo.md) và bảng lớp nhận ở trên. |
| `appendChange(tx,change,movements)` | `FoodInventoryRepository` · Chữ ký, phiên bản và TX theo [hợp đồng nội bộ](../Hop_Dong_Noi_Bo.md) và bảng lớp nhận ở trên. |
| `commit(tx)` | `TransactionManager` · Chữ ký, phiên bản và TX theo [hợp đồng nội bộ](../Hop_Dong_Noi_Bo.md) và bảng lớp nhận ở trên. |
| `wake(lotId) sau commit` | `ReminderScheduler` · Chữ ký, phiên bản và TX theo [hợp đồng nội bộ](../Hop_Dong_Noi_Bo.md) và bảng lớp nhận ở trên. |

<a id="sq-07c"></a>

### SQ-07c · Loại bỏ, đối chiếu và điều chỉnh

```plantuml
@startuml
skinparam defaultFontName Arial
actor "Người dùng" as U
boundary "InventoryController" as B
control "InventoryService" as S
participant "IAccessGuard" as A
participant "FoodInventoryRepository" as R
participant "TransactionManager" as T
U -> B : discard / correct / getChange / listLotChanges
B -> S : gọi operation tương ứng
alt đối soát đã commit
 S -> A : authorize(caller, scopeId, READ)
 S -> R : đọc chứng từ thuộc scope nếu được phép
 S --> B : 200 hoặc 404; không ghi
else xác nhận ghi
 S -> T : begin()
 ref over S,R : Quyền hiện tại → key/hash → khóa tất cả lô và đọc balances
 alt replay hợp lệ
  S -> T : commit(tx đọc)
  S --> B : 200 receipt cũ
 else input/version/key/phân quyền sai hoặc lý do không phù hợp
  S -> T : rollback(tx)
  S --> B : 401/404/409/422
 else ghi biến động hợp lệ
  S -> R : appendChange(tx,change,movements)
  alt append/audit lỗi
   S -> T : rollback(tx)
   S --> B : 409/503
  else ghi đủ
   S -> T : commit(tx)
   S --> B : 201 ChangeReceipt
  end
 end
end
B --> U : đối soát hoặc sửa lượng/lý do
@enduml
```

| Thông điệp chính | Lớp nhận · hợp đồng và tác động |
|---|---|
| `discard / correct / getChange / listLotChanges` | `InventoryController` · Điểm vào boundary hoặc service; body/query/response theo [API](../API_Backend.md). |
| `gọi operation tương ứng` | `InventoryService` · Điểm vào boundary hoặc service; body/query/response theo [API](../API_Backend.md). |
| `authorize(caller, scopeId, READ)` | `IAccessGuard` · Chữ ký, phiên bản và TX theo [hợp đồng nội bộ](../Hop_Dong_Noi_Bo.md) và bảng lớp nhận ở trên. |
| `đọc chứng từ thuộc scope nếu được phép` | `FoodInventoryRepository` · Chữ ký, phiên bản và TX theo [hợp đồng nội bộ](../Hop_Dong_Noi_Bo.md) và bảng lớp nhận ở trên. |
| `begin()` | `TransactionManager` · Chữ ký, phiên bản và TX theo [hợp đồng nội bộ](../Hop_Dong_Noi_Bo.md) và bảng lớp nhận ở trên. |
| `commit(tx đọc)` | `TransactionManager` · Chữ ký, phiên bản và TX theo [hợp đồng nội bộ](../Hop_Dong_Noi_Bo.md) và bảng lớp nhận ở trên. |
| `rollback(tx)` | `TransactionManager` · Chữ ký, phiên bản và TX theo [hợp đồng nội bộ](../Hop_Dong_Noi_Bo.md) và bảng lớp nhận ở trên. |
| `appendChange(tx,change,movements)` | `FoodInventoryRepository` · Chữ ký, phiên bản và TX theo [hợp đồng nội bộ](../Hop_Dong_Noi_Bo.md) và bảng lớp nhận ở trên. |
| `commit(tx)` | `TransactionManager` · Chữ ký, phiên bản và TX theo [hợp đồng nội bộ](../Hop_Dong_Noi_Bo.md) và bảng lớp nhận ở trên. |

<a id="sq-int-uml"></a>

### SQ-INT · Nhắc hạn tự động

```plantuml
@startuml
skinparam defaultFontName Arial
participant "ReminderScheduler" as U
control "ExpiryReminderService" as S
participant "InventoryReadRepository" as A
participant "ReminderRepository" as R
participant "TransactionManager" as T
participant "NotificationRepository" as I
U -> S : run(trigger,now,lotId?)
S -> R : startRun(trigger,date,correlationId)
ref over S,R : Chọn scanLotIds / lotId / due theo trigger, không trộn
loop mỗi lô
 S -> T : begin()
 ref over S,R : Khóa scope rồi lô rồi task, lấy ngày nghiệp vụ sau khóa
 S -> A : getLot(access,lotId,tx)
 S -> R : readTask(tx,lotId)
 alt đủ điều kiện, chưa có cặp lotId/expiry, có recipient
  S -> I : insertExpiry(tx, lô, expiry, recipients)
  S -> R : markDone(tx,lotId,requestedVersion,taskVersion)
  alt ghi đồng bộ thành công
   S -> T : commit(tx)
  else lỗi lưu hoặc UQ đua
   S -> T : rollback(tx)
   S -> R : recordFailure hoặc đối soát dedup, tùy lỗi
  end
 else không đủ điều kiện hoặc đã dedup
  ref over S,R : Xét task hiện hành theo CAS, không thêm sự kiện
  alt đọc/ghi task lỗi
   S -> T : rollback(tx)
   S -> R : recordFailure trong TX riêng
  else ổn
   S -> T : commit(tx)
  end
 else lỗi nguồn/thiếu người nhận
  S -> T : rollback(tx)
  S -> R : recordFailure theo CAS
 end
end
S -> R : finishRun(runId,summary)
S --> U : RunSummary nội bộ
@enduml
```

| Thông điệp chính | Lớp nhận · hợp đồng và tác động |
|---|---|
| `run(trigger,now,lotId?)` | `ExpiryReminderService` · Điểm vào boundary hoặc service; body/query/response theo [API](../API_Backend.md). |
| `startRun(trigger,date,correlationId)` | `ReminderRepository` · Chữ ký, phiên bản và TX theo [hợp đồng nội bộ](../Hop_Dong_Noi_Bo.md) và bảng lớp nhận ở trên. |
| `begin()` | `TransactionManager` · Chữ ký, phiên bản và TX theo [hợp đồng nội bộ](../Hop_Dong_Noi_Bo.md) và bảng lớp nhận ở trên. |
| `getLot(access,lotId,tx)` | `InventoryReadRepository` · Chữ ký, phiên bản và TX theo [hợp đồng nội bộ](../Hop_Dong_Noi_Bo.md) và bảng lớp nhận ở trên. |
| `readTask(tx,lotId)` | `ReminderRepository` · Chữ ký, phiên bản và TX theo [hợp đồng nội bộ](../Hop_Dong_Noi_Bo.md) và bảng lớp nhận ở trên. |
| `insertExpiry(tx, lô, expiry, recipients)` | `NotificationRepository` · Chữ ký, phiên bản và TX theo [hợp đồng nội bộ](../Hop_Dong_Noi_Bo.md) và bảng lớp nhận ở trên. |
| `markDone(tx,lotId,requestedVersion,taskVersion)` | `ReminderRepository` · Chữ ký, phiên bản và TX theo [hợp đồng nội bộ](../Hop_Dong_Noi_Bo.md) và bảng lớp nhận ở trên. |
| `commit(tx)` | `TransactionManager` · Chữ ký, phiên bản và TX theo [hợp đồng nội bộ](../Hop_Dong_Noi_Bo.md) và bảng lớp nhận ở trên. |
| `rollback(tx)` | `TransactionManager` · Chữ ký, phiên bản và TX theo [hợp đồng nội bộ](../Hop_Dong_Noi_Bo.md) và bảng lớp nhận ở trên. |
| `recordFailure hoặc đối soát dedup, tùy lỗi` | `ReminderRepository` · Chữ ký, phiên bản và TX theo [hợp đồng nội bộ](../Hop_Dong_Noi_Bo.md) và bảng lớp nhận ở trên. |
| `recordFailure trong TX riêng` | `ReminderRepository` · Chữ ký, phiên bản và TX theo [hợp đồng nội bộ](../Hop_Dong_Noi_Bo.md) và bảng lớp nhận ở trên. |
| `recordFailure theo CAS` | `ReminderRepository` · Chữ ký, phiên bản và TX theo [hợp đồng nội bộ](../Hop_Dong_Noi_Bo.md) và bảng lớp nhận ở trên. |
| `finishRun(runId,summary)` | `ReminderRepository` · Chốt trạng thái `REMINDER_RUN` **trước** khi gửi Web Push (`[BT-R04]`) để mạng không giữ trạng thái `RUNNING`. |
| `notifyAccounts([accountId], digest)` | `PushNotifier` (`WebPushGateway`) · Gửi 1 push tóm tắt/người sau `finishRun()` nếu ngoài giờ yên lặng `22:00–06:00` (`tag` tách `SCHEDULED`/`RETRY`/`LOT_CHANGED`), lỗi không ảnh hưởng kết quả lượt chạy. |


### Chữ ký lớp nhận của TV2

| Lớp/thuộc tính private | Operation public, kết quả; lỗi thêm |
|---|---|
| ShoppingService: shoppingRepo, stockRepo, inventoryService, inboxService, access, catalog, txManager, audit | `listLists(caller,scopeId,filter): Page<ListSummary>`; `getList(caller,scopeId,listId,filter:ItemFilter={}): ShoppingListView`; `createList(caller,scopeId,cmd: CreateList): ListWriteResult`; `updateList(caller,scopeId,listId,cmd: EditList): ListWriteResult`; `hideList(caller,scopeId,listId,cmd: ListVersion): HiddenResult`. |
| ShoppingService (tiếp) | `addItem(caller,scopeId,listId,cmd: AddItem): ItemWriteResult`; `updateItem(caller,scopeId,listId,itemId,cmd: EditItem): ItemWriteResult`; `hideItem(caller,scopeId,listId,itemId,cmd: ItemVersion): ItemWriteResult`; `changeListScope(caller,scopeId,listId,cmd: ChangeScope): ScopeWriteResult`; `assignItem(caller,scopeId,listId,itemId,cmd: AssignItem): ItemWriteResult`; lỗi `AlreadyPurchased`, `DetachConfirmationRequired`. |
| ShoppingService (mua) | `confirmPurchase(caller,scopeId,listId,cmd: PurchaseCommand,key): ChangeReceipt`; private `applyPurchase(tx,list:ShoppingList,item:ShoppingItem,cmd:PurchaseCommand,change:StockChange): PurchasedItem`; lỗi `IdempotencyMismatch`, `ExcessConfirmationRequired`. |
| InventoryService: readRepo, writeRepo, access, catalog, txManager, reminderRepo, audit, allocator | `listLots(caller,scopeId,filter): Page<LotView>`; `getLot(caller,scopeId,lotId): LotView`; `getStorageGuide(caller,scopeId,lotId): StorageGuide`; `addLot(caller,scopeId,cmd: ManualLot,key): ChangeReceipt`; `editLot(caller,scopeId,lotId,cmd: EditLot): LotView`. |
| InventoryService (biến động) | `previewUse(caller,scopeId,cmd: UseNeed): UseProposal`; `confirmUse(caller,scopeId,cmd: UseCommand,key): ChangeReceipt`; `discard(caller,scopeId,cmd: DiscardCommand,key): ChangeReceipt`; `correct(caller,scopeId,cmd: CorrectionCommand,key): ChangeReceipt`; `getChange(caller,scopeId,changeId): ChangeReceipt`; `listLotChanges(caller,scopeId,lotId,page): Page<ChangeReceipt>`; lỗi `InsufficientStock`, `ExpiredLot`, `ConversionUnavailable`. |
| InventoryService (chỉ gọi trong server) | `receivePurchase(tx,access,input: PurchasedItem): ReceivedLot`; không mở/commit transaction; caller phải ShoppingService và có tx. Trả lotId, movement, lotVersionAfter; thiếu tx là lỗi lập trình. |
| FefoAllocator: không trạng thái | `allocate(needs: List<Need>, lots: List<LotView>, date: Date): AllocationResult`; `Need` là phần tử needs trong UseNeed. AllocationResult chỉ gồm allocations/shortages; InventoryService bổ sung lots/inventoryVersion/capturedAt/businessDate từ snapshot để tạo UseProposal. Tính thuần theo §2.3, không truy DB, không tự ghi khi còn thiếu. |
| InboxService: access, notificationRepo, txManager | `listInbox(caller,filter): Page<InboxEntry>`; `markNotificationRead(caller,id): ReadResult`; `openNotification(caller,id): NotificationTarget`; `notifyAssignment(tx,access,item,recipientId): UUID` nội bộ. Không nhận recipientId từ người đánh dấu đã đọc. |
| ReminderScheduler: reminderService, reminderRepo, clock | `scheduledTick(now): RunSummary`; `drainDueTasks(now): RunSummary`; `runStartupCatchUp(now)` gọi `abandonStaleRunningRuns` thu hồi dòng `RUNNING` mồ côi trước khi kiểm quét bù; `wake(lotId): void` là tín hiệu tối ưu sau commit, mất tín hiệu không mất task. |
| ExpiryReminderService: readRepo, reminderRepo, notificationRepo, access, txManager, clock, audit, pushNotifier? | `run(trigger: TriggerType, now: Instant, lotId: UUID?): RunSummary` gọi `finishRun()` rồi gửi push tóm tắt qua `PushNotifier` (`[BT-R04]`); `processLot(runId,lotId,today: Date): ReminderOutcome`; private `retryAt(attempts,now): Instant`. Không có Caller từ phiên dùng. |
| PushSubscriptionService: store?, publicKey? (`[BT-R04]`) | `getPublicKey(): string?`; `subscribe(caller, input): void` (allowlist chống SSRF, giới hạn 10 dòng/tài khoản); `unsubscribe(caller, endpoint): void`. |

InventoryReadRepository, FoodInventoryRepository và port ghi danh sách lấy theo [H2–H3](../Hop_Dong_Noi_Bo.md#hop-dong); nghiệp vụ lỗi và DTO HTTP theo [API §5.2](../API_Backend.md#api-stock). Map lớp repository `ShoppingRepository`, `ReminderRepository` và `NotificationRepository` đọc phần không thay ở TV2 §4.3; alias AccessPort/CatalogPort không phải interface thứ hai.


## Đối chiếu message từ boundary đến control

Chữ ký công khai của boundary là `operationId(HttpRequest):HttpResponse`; thẻ chứa mẫu request/response/lỗi. Bảng lớp nhận ở trên mô tả message phía trong tới repository/port, đặc biệt khi truyền `tx`.

| Message ở biên | Operation nhận | Realization / nhánh |
|---|---|---|
| [S01 `listLists`](../API/stock.md#s01) | `ShoppingService.listLists` | [SQ-05](#sq-05) · UC-05 A1 |
| [S02 `getList`](../API/stock.md#s02) | `ShoppingService.getList` | [SQ-05](#sq-05) · UC-05 A1/E3 |
| [S03 `createList`](../API/stock.md#s03) | `ShoppingService.createList` | [SQ-05](#sq-05) · UC-05 chính/E1/E2 |
| [S04 `updateList`](../API/stock.md#s04) | `ShoppingService.updateList` | [SQ-05](#sq-05) · UC-05 A2 |
| [S05 `hideList`](../API/stock.md#s05) | `ShoppingService.hideList` | [SQ-05](#sq-05) · UC-05 A8 |
| [S06 `addItem`](../API/stock.md#s06) | `ShoppingService.addItem` | [SQ-05](#sq-05) · UC-05 A2 |
| [S07 `updateItem`](../API/stock.md#s07) | `ShoppingService.updateItem` | [SQ-05](#sq-05) · UC-05 A2/E3 |
| [S08 `hideItem`](../API/stock.md#s08) | `ShoppingService.hideItem` | [SQ-05](#sq-05) · UC-05 A2/A8 |
| [S00 `previewListScopeChange`](../API/stock.md#s00) | `ShoppingService.previewListScopeChange` | [SQ-05](#sq-05) · UC-05 A3/A4 |
| [S09 `changeListScope`](../API/stock.md#s09) | `ShoppingService.changeListScope` | [SQ-05](#sq-05) · UC-05 A3/A4 |
| [S10 `assignItem`](../API/stock.md#s10) | `ShoppingService.assignItem` | [SQ-05](#sq-05) · UC-05 A5 |
| [S11 `confirmPurchase`](../API/stock.md#s11) | `ShoppingService.confirmPurchase` | [SQ-06](#sq-06) · UC-06 chính/A1–A4/E1–E4 |
| [I01 `listLots`](../API/stock.md#i01) | `InventoryService.listLots` | [SQ-07a](#sq-07a) · UC-07 A1 |
| [I02 `getLot`](../API/stock.md#i02) | `InventoryService.getLot` | [SQ-07a](#sq-07a) · UC-07 A1/A8 |
| [I03 `getStorageGuide`](../API/stock.md#i03) | `InventoryService.getStorageGuide` | [SQ-07a](#sq-07a) · UC-07 A7 |
| [I04 `addLot`](../API/stock.md#i04) | `InventoryService.addLot` | [SQ-07a](#sq-07a) · UC-07 chính |
| [I05 `editLot`](../API/stock.md#i05) | `InventoryService.editLot` | [SQ-07a](#sq-07a) · UC-07 A2 |
| [I06 `previewUse`](../API/stock.md#i06) | `InventoryService.previewUse` | [SQ-07b](#sq-07b) · UC-07 A3–A4/E2–E3 |
| [I07 `confirmUse`](../API/stock.md#i07) | `InventoryService.confirmUse` | [SQ-07b](#sq-07b) · UC-07 A3–A4/E2–E3 |
| [I08 `discard`](../API/stock.md#i08) | `InventoryService.discard` | [SQ-07c](#sq-07c) · UC-07 A5 |
| [I09 `correct`](../API/stock.md#i09) | `InventoryService.correct` | [SQ-07c](#sq-07c) · UC-07 A6 |
| [I10 `getChange`](../API/stock.md#i10) | `InventoryService.getChange` | [SQ-07c](#sq-07c) · UC-07 A5–A6/A8 và UC-05 A9 |
| [I11 `listLotChanges`](../API/stock.md#i11) | `InventoryService.listLotChanges` | [SQ-07a](#sq-07a) · UC-07 A5–A6/A8 và UC-05 A9 |
| [N01 `listInbox`](../API/stock.md#n01) | `InboxService.listInbox` | [SQ-07a](#sq-07a) · UC-07 A8; UC-04 A1/A2; INT-01 |
| [N02 `markNotificationRead`](../API/stock.md#n02) | `InboxService.markNotificationRead` | [SQ-07a](#sq-07a) · UC-07 A8; UC-04 A1/A2; INT-01 |
| [N03 `openNotification`](../API/stock.md#n03) | `InboxService.openNotification` | [SQ-07a](#sq-07a) · UC-07 A8; UC-04 A1/A2; INT-01 |
| [P01 `getPushPublicKey`](../API/push.md#p01) (`[BT-R04]`) | `PushSubscriptionService.getPublicKey` | PWA Web Push · UI-10 |
| [P02 `subscribePush`](../API/push.md#p02) (`[BT-R04]`) | `PushSubscriptionService.subscribe` | PWA Web Push · UI-10 |
| [P03 `unsubscribePush`](../API/push.md#p03) (`[BT-R04]`) | `PushSubscriptionService.unsubscribe` | PWA Web Push · UI-10 / Đăng xuất |
