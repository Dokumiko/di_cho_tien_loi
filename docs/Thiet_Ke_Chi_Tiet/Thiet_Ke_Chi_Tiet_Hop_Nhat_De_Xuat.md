# Thiết kế chi tiết hợp nhất (Căn cứ triển khai bản thử) — Đi chợ tiện lợi

**Nhóm 4 · Bản TKCT-BT-1.0 (cập nhật từ DĐX-1) · HIỆU LỰC TRIỂN KHAI BẢN THỬ (`ACTIVE_PROTOTYPE_BASELINE`).** Thiết kế có hiệu lực làm căn cứ triển khai thử nghiệm trong bản sao độc lập này (không còn là bản đề xuất chờ duyệt trước khi code bản thử). Không đồng nghĩa cả nhóm đã ký biên bản review chéo; mốc M3/M4 của dự án nhóm gốc vẫn mở. Phạm vi 16 UC, INT-01 và ST-01–ST-42; giữ nguyên MoSCoW và Sprint của backlog. ST-43/44 là Won’t/Bonus. Chưa có phần mềm, migration hay bằng chứng nghiệm thu triển khai.

**Cách dùng:** [Yêu cầu và quyết định](#quyet-dinh) → [Package và lớp](#mo-hinh) → [Hợp đồng nội bộ](#hop-dong) → [19 realization](#sequence) → [HTTP](#http) → [UI và luồng](#ui) → [Pattern và truy vết](#truy-vet) → [Quy tắc riêng bản thử và đối chiếu nguồn](#dong-bo) → [Walkthrough và kiểm chứng](#kiem-chung). Các mã H1–H5 là điểm giao; Q là quyết định; SQ là hiện vật tương tác; mã A/S/I/N/D/F/C/O là mã tra API, **không phải UC/ST mới**. Mục số trong liên kết bài cá nhân chỉ phần giữ lại; xem cột thay thế bên dưới trước khi dùng.

<a id="quyet-dinh"></a>
## 1. Căn cứ, quyền ưu tiên và quyết định

Căn cứ nghiệp vụ: [Đề bài §3–4](../De_Bai.md), [SRS v2.1 §2, §4–7](../%23%20BÁO%20CÁO%20MÔ%20HÌNH%20HÓA%20YÊU%20CẦU.md), [Backlog, sheet Backlog](../Backlog_Tuan_1.xlsx). Căn cứ thiết kế: [Kiến trúc §3–9, §12](../Thiet_Ke_Kien_Truc.md), [CSDL §3, §5–6, §8, §10–11](../Thiet_Ke_Co_So_Du_Lieu.md), Phân công §4–11, Kế hoạch, Review. Kế hoạch và review chỉ chỉ ra việc cần giải quyết; không phải nguồn sửa hành vi SRS. Báo cáo các mốc trước là lịch sử, không dùng để xác nhận review chéo hiện tại.

| Mức | Điều áp dụng ngay trong bản này |
|---|---|
| **[SRS] Không biểu quyết lại** | BR-01, GT-02/03/24/25: quyền hiện tại theo account/phiên/membership/đối tượng, đổi ngữ cảnh không di chuyển dữ liệu; chỉ chuyển danh sách trước mua và xác nhận tách nguồn khác scope. BR-03/05/06/11: mua–kho nguyên tử và chống lặp; chỉ xác nhận mới ghi lượng; nhu cầu theo ngày nấu, phân bổ một lần, sinh lại đặt lượng đích, ẩn phần nguồn hết thiếu. BR-04: INT-01 không cần phiên, cửa sổ 0–3 ngày, không giảm tồn. GT-11/ST-26: phổ biến là cờ scope, không xếp hạng. GT-10/ST-30: dự phòng bằng thư viện, cùng hậu kiểm, 10 giây là timeout provider, không phải p95. GT-20: khóa khác vô hiệu hóa. |
| **[Riêng] Giữ lựa chọn TV2** | V-QD01–07: hợp đồng Repository độc lập, thứ tự quyền → key/hash → guard mutable, mua–kho một TX, receipt bất biến, tách nguồn khác scope, polling 2 giây, lịch 08:00 và retry cấu hình; số dư từ ledger. Áp dụng cho toàn nhóm theo các ràng buộc chuẩn bên dưới, không coi TV2 đã ký thay. |
| **[Hiệu lực bản thử] Hợp đồng triển khai TKCT-BT-1.0** | H1–H5, Q1–Q7 và các quy tắc `[BT-R01]`–`[BT-R04]` đã được chốt và có hiệu lực làm căn cứ lập trình bản thử trong bản sao này. Phân biệt: *lựa chọn triển khai* (không đổi hành vi SRS) với *Quy tắc áp dụng riêng cho bản thử* (`[BT-R01]`–`[BT-R04]`, có điểm khác SRS/CSDL nêu ở §8). Không có nghĩa nhóm gốc đã ký review chéo; M3/M4 vẫn mở. |

| Q | **Vấn đề & Nguồn** | **Lựa chọn & Lý do** | **Tệp/Mục & Ca kiểm bị ảnh hưởng** |
|---|---|---|---|
| **Q1 + H1 — Quyền dùng ràng buộc người ăn** `[BT-R01]` | SRS v2.1 (FR-17, FR-26, GT-15, UC-03, UC-04, UC-11) và Backlog (ST-03, ST-07, ST-28) vừa cấm lộ hồ sơ dị ứng cá nhân vừa cần kiểm an toàn cho nhiều người ăn trong nhóm. TV1 (ThietKeUC §6.5) chọn owner-only, TV3 (A.2) đọc nhiều `dinerIds`; CSDL §5.1 mới nêu `PROFILE_SCOPE_GRANT` mức đề xuất và SRS UC-03 chưa có nhánh cấp/thu hồi. | **Quy tắc áp dụng riêng cho bản thử `[BT-R01]`:** chính chủ tự cấp/thu hồi quyền cho hệ thống dùng ràng buộc tối thiểu của mình theo từng nhóm ACTIVE (nhánh kỹ thuật `UC-03 A4 [BT-R01]`, A26 `GET /api/v1/me/profile/grants`, A27 `PUT /api/v1/me/profile/grants/{groupId}` kèm `expectedVersion`). `IProfileConstraintReader.readForDiners(access, dinerIds, tx?)` chỉ trả `ConstraintBundle` nội bộ cho hậu kiểm, không đưa chi tiết dị ứng của người khác ra API/UI; thiếu grant, hồ sơ chưa xác nhận hoặc hard rule thiếu bằng chứng trả `422 DINER_CONSTRAINTS_UNAVAILABLE` (không bỏ người ăn). Rời/bị loại/ngừng nhóm/vô hiệu hóa gọi `revokeForScopeInTx` trong TX-05; tái gia nhập không tự khôi phục; thu hồi hoặc cấp lại trong lúc chờ AI làm lệch `grantVersion`/`membershipVersion` và chặn kết quả cũ. Lý do: giữ GT-15, tái dùng bảng CSDL §5.1, không lộ dữ liệu nhạy cảm, kiểm thử tất định. | Tệp chính §1, §2, §3 H1, §4 SQ-03/04B/11/15, §5.1 A26–27, §6 UI-03/14, §7.2, §8, §9; `Quyet_Dinh.md`, `Class_Diagram.md`, `CD-01.md`, `Hop_Dong_Noi_Bo.md`, `Sequence/README.md`, `Sequence/TV1.md`, `Sequence/TV3.md`, `API_Backend.md`, `API/identity.md`, `API/recipe.md`, `UI/README.md`, `Truy_Vet.md`, `Kiem_Chung_Thiet_Ke.md`. Ca kiểm: ST-03, ST-07, ST-28, DB-T02, DB-T16, AI-T02, AI-T07, E2E-03a, E2E-05. |
| **Q2 + H2 — Snapshot kho, quy đổi UUID, số thập phân** | TV2 §4.2, TV3 A.2/A.7, TV4 §2, TV5 API §4 vênh chữ ký đọc tồn và kiểu đơn vị đích (`unitCode` chuỗi hay `standardUnitId` UUID); SRS BR-02, BR-04, GT-06, GT-17 và CSDL §3, §5.2, §5.3, §6.1 cần một nguồn quy đổi và tồn khả dụng. | **Giữ nguyên H2:** chỉ dùng `InventoryReadRepository.snapshot(access, filter, tx?)` (nhận `tx` khi gọi trong TX-03/hậu kiểm tái dùng; lỗi nguồn trả `INVENTORY_SOURCE_UNAVAILABLE`, không trả `[]`/0 giả). `CatalogLookup.toStandardQuantity(foodId?, quantity, conversionId, use: NEW hoặc HISTORICAL, tx?)` trả `standardUnitId: UUID` (đích g, ml hoặc chính đơn vị COUNT_*; cấm đổi chéo COUNT_* sang MASS/VOLUME; lịch sử đọc đúng revision cũ). Lượng DB `NUMERIC(18,6)`, hệ số `NUMERIC(24,12)`, JSON là chuỗi decimal không exponent (nhập tối đa 12 số lẻ); ghi lô HALF_UP 6 số lẻ (về 0 thì 422), phần thiếu dương làm tròn **lên** `ceil(thiếu × 10^6)/10^6`. Lý do: không sai số dấu phẩy động, không báo đủ giả, khớp CSDL v1.0. | Tệp chính §1, §3 H2, §4 SQ-06/07/09/10/11/13, §5; `Quyet_Dinh.md`, `Hop_Dong_Noi_Bo.md`, `API_Backend.md`, `API/stock.md`, `API/recipe.md`, `API/plan.md`, `API/admin.md`, `Sequence/TV2.md`–`TV5.md`. Ca kiểm: ST-12–ST-19, ST-24, ST-29, ST-35, DB-T05, DB-T06, DB-T10, DB-T11, AI-T01, AI-T03, AI-T04, E2E-01, E2E-03, E2E-04. |
| **Q3 + H3 — Ghi danh sách thiếu, dọn phân công, xem trước** `[BT-R03]` | Review nhóm (CROSS-05, CROSS-06) chỉ ra thiếu port ghi danh sách từ kế hoạch (UC-09) và port dọn phân công mở (UC-04/UC-15); dễ nhầm fingerprint xem trước với khóa chống lặp; UC-05 A3/A4 và UC-15 cần xem tác động trước khi xác nhận. | **Giữ nguyên H3:** TV2 cung cấp `ShoppingListWritePort.getTargetSnapshot` và `applyPlanShortagesInTx` (nhận cả `desiredLines = []` để ẩn dòng nguồn mở khi hết thiếu, trả `200 NO_SHORTAGE` với `listId: null`, giữ dòng tay và dòng đã mua) cùng `IOpenAssignmentPort.clearOpenAssignments(tx, groupId, memberId)` trong TX-05. `previewFingerprint` (409 `PREVIEW_CHANGED`) tách khỏi `Idempotency-Key` + `requestHash` (409 `IDEMPOTENCY_MISMATCH`). `[BT-R03]`: giữ `S00 previewListScopeChange`, `A29 previewDeactivation`, `K01 lookupActiveOptions` là thao tác chỉ đọc hỗ trợ bước xác nhận/tra danh mục, không thêm UC/Story. Lý do: giữ ranh giới sở hữu bảng của TV2, TX-03/TX-05 nguyên tử. | Tệp chính §1, §3 H3, §4 SQ-04B/05/09/15, §5.1, §5.2, §5.4; `Quyet_Dinh.md`, `Hop_Dong_Noi_Bo.md`, `Sequence/TV1.md`, `TV2.md`, `TV4.md`, `API_Backend.md`, `API/identity.md`, `API/stock.md`, `API/plan.md`. Ca kiểm: ST-09, ST-10, ST-34–ST-36, ST-38, DB-T04, DB-T11–DB-T13, DB-T16, DB-T17, E2E-01, E2E-03b, E2E-05, E2E-06. |
| **Q4 + H4 — Nguồn món/AI, lược đồ hậu kiểm, metric** `[BT-R02]` | TV3 A.3/A.5, TV4 D-06, TV5 SD-14C/16A lệch chữ ký nguồn món, publish, metric; CSDL v1.0 §5.5 chưa có `grant_version`/`membership_version` ở `AI_REQUEST_DINER` và chưa có bảng lưu rule/food bổ sung theo request để hậu kiểm lại khi gắn kế hoạch hoặc lưu bộ sưu tập mà không lưu prompt thô. | **Giữ nguyên H4 và chốt `[BT-R02]`:** một `AIRecipeProvider` duy nhất, dự phòng bằng thư viện CURATED, mọi ứng viên qua `RecipeValidationService`; `resolveForPlan` và `saveCandidate` hậu kiểm lại dưới khóa đọc `catalog`. Mở rộng lược đồ bản thử: 47 bảng CSDL gốc + 2 bảng = **49 bảng**: thêm `grant_version INT?`, `membership_version INT?` vào `AI_REQUEST_DINER`; thêm `AI_REQUEST_RULE(request_id, rule_id, strength)` và `AI_REQUEST_EXCLUDED_FOOD(request_id, food_id)`; `AI_CANDIDATE.instructions` là JSON `string[]` đã kiểm cấu trúc, tách sang RECIPE_STEP khi R4. Khóa `catalog` bằng `pg_advisory_xact_lock`/`_shared`. `AiUsageReader`/`ReminderRunReader` chỉ cấp số tổng hợp (EMPTY và MISSING đều `rate: null`, không giả 0). Lý do: hậu kiểm tái dùng an toàn, không lưu văn bản nhạy cảm, không sửa tệp CSDL gốc. | Tệp chính §1, §2, §3 H4/§6.5, §4 SQ-08/11/12/14/16, §5.3–5.5, §8; `Quyet_Dinh.md`, `Class_Diagram.md`, `CD-03.md`, `So_Do/uml/CD-03.puml`, `So_Do/svg/CD-03.svg`, `Hop_Dong_Noi_Bo.md`, `Sequence/TV3.md`–`TV5.md`, `API/recipe.md`, `API/plan.md`, `API/admin.md`. Ca kiểm: ST-25–ST-33, ST-40, ST-42, AI-T01–AI-T08, DB-T14, DB-T15, DB-T18–DB-T20, E2E-03, E2E-06. |
| **Q5 + H5 — HTTP, phiên, lỗi, version, idempotency, package** | Các bài cá nhân vênh Cookie/Bearer, `X-Scope-Id`/path scope, cursor/size/page, If-Match/body, cấu trúc lỗi JSON và chiều phụ thuộc package. | **Giữ nguyên H5 và §2:** base `/api/v1`, scope trên path `/scopes/{scopeId}/...`; phiên server `ACCESS_SESSION` lưu hash token, cookie `HttpOnly; SameSite=Lax; Path=/` (`Secure` theo HTTPS), header `X-CSRF-Token` cho mọi POST/PUT/PATCH/DELETE có phiên; mật khẩu 8–72 bytes UTF-8 băm Argon2id, không trim; phân trang `page=1`, `pageSize=20` (1..100) trả `Page<T>{items,page,pageSize,total,capturedAt}`; lỗi phẳng `Error{code,message,fieldErrors?,correlationId}`; tương tranh bằng `expectedVersion`; `Idempotency-Key` bắt buộc cho S11, I04, I07, I08, I09, E2 (admin không dùng, đối soát bằng GET/audit hoặc trạng thái đích UC-15). `application.*` và `adapters.*` cùng phụ thuộc `contracts`, lắp ở `bootstrap`. Lý do: đơn giản, chống CSRF/IDOR/race, đúng DIP (slide 12). | Tệp chính §1, §2, §3 H5, §5, §7.1; `Quyet_Dinh.md`, `Package_Diagram.md`, `Hop_Dong_Noi_Bo.md`, `API_Backend.md`, `API/*.md`, `Patterns_SOLID.md`. Ca kiểm: ST-01–ST-42, DB-T01–DB-T20, E2E-01–E2E-06. |
| **Q6 — Thời gian, polling, lịch nhắc, timeout AI, `asOf`** | Kiến trúc §12, TV2 V-QD04, TV4 D-04/D-07/D-10, TV5 UI-20 cần chốt chu kỳ đồng bộ, múi giờ, hạn chờ provider AI và cách tính lô quá hạn còn tồn ở UC-13. | **Giữ nguyên, ghi hằng số mặc định:** nghiệp vụ theo `Asia/Ho_Chi_Minh`, lưu/trả UTC (`Z`). UI-06 polling 2000 ms khi tab hiển thị (một request, dừng khi ẩn tab hoặc 401/403/404); UI-20 làm mới 60000 ms. INT-01 quét mặc định **17:00** hằng ngày (`REMINDER_CRON=0 17 * * *`, `[BT-R04]`, thay đề xuất ban đầu 08:00) + thu hồi `RUNNING` mồ côi và quét bù khi khởi động, drain task PENDING 10000 ms (batch ≤ 100), retry 30 s → 120 s → 600 s → 1800 s (tối đa 4 lần rồi FAILED và cảnh báo INT01). Timeout provider AI 10000 ms (ST-30), quá hạn/lỗi/sai schema chuyển sang CURATED cùng hậu kiểm. Báo cáo F1 theo `[fromDate 00:00, toDate+1 00:00)` giờ VN; `overdueStillInStock` tính tại `asOf` hiện tại, không cộng vào `expiredDiscard`. Cả `D6` và `E1–E2` cùng bỏ qua bữa `< businessDate`. Lý do: không cần WebSocket/broker, dễ giả lập đồng hồ khi test. | Tệp chính §1, §3, §4 SQ-05/INT/11/13/16, §5.2–5.5, §6; `Quyet_Dinh.md`, `Hop_Dong_Noi_Bo.md`, `Sequence/TV2.md`–`TV5.md`, `API/stock.md`, `API/push.md`, `API/recipe.md`, `API/plan.md`, `API/admin.md`, `UI_UX.md`, `UI/README.md`. Ca kiểm: ST-11, ST-20–ST-22, ST-30, ST-37, ST-42, DB-T07–DB-T09, DB-T13, DB-T17, DB-T19, AI-T06, E2E-02, E2E-03a, E2E-04. |
| **Q7 — Stack, cấu hình, rate-limit, TTL, admin bootstrap** | Kiến trúc §8/§12, CSDL §12 và bản đề xuất cũ để mở công nghệ, ngưỡng rate-limit, TTL và cách tạo quản trị viên duy nhất. | **Chốt giải pháp nhỏ nhất đủ dùng cho bản thử:** (1) Node.js ≥ 22 + TypeScript 5 strict + Express cùng origin phục vụ REST `/api/v1` và giao diện (HTML5 + CSS3 + Vanilla TS/JS kế thừa `UI/style.css`, `UI/ban_xem/`) + PostgreSQL ≥ 15 (`pg`, `decimal.js`, SQL tham số hóa, `SELECT ... FOR UPDATE`, `pg_advisory_xact_lock`) + `argon2` (Argon2id) + kiểm thử Vitest + Supertest. (2) `AI_PROVIDER_MODE=mock` mặc định (`DeterministicMockAIProvider`, đủ AI-T01–AI-T08 offline), chuyển `http` (`HttpJsonAIProvider`, `AI_API_URL`, `AI_API_KEY`, `AI_MODEL`) mà không sửa `AIRecipeFacade`. (3) Rate-limit: login A02 5 lần thất bại/300 s theo (IP, định danh chuẩn hóa); AI R3 10 yêu cầu/60 s theo (accountId, scopeId), vượt trả 429 + `Retry-After`. (4) TTL: phiên hết hạn/revoke 7 ngày, `OPERATION_SAMPLE` 30 ngày, `AI_REQUEST`/`AI_CANDIDATE` không được tham chiếu 30 ngày (FK RESTRICT bảo vệ bản đã gắn); **không TTL** cho ledger kho, chứng từ mua, `MISSING_GENERATION`, `EXPIRY_REMINDER`, `AUDIT_EVENT`. (5) Seed idempotent đúng 1 tài khoản ADMIN (GT-01) từ biến môi trường, không hardcode mật khẩu. Lý do: khớp Node 22 sẵn có, cookie SameSite + CSRF chạy cùng origin, PostgreSQL đáp ứng khóa/số thập phân của CSDL. | Tệp chính §1, §2, §5, §7.1, §8, §9; `Quyet_Dinh.md`, `Package_Diagram.md`, `API_Backend.md`, `Patterns_SOLID.md`, `So_Do/uml/Patterns_SOLID.puml`, `So_Do/svg/Patterns_SOLID.svg`, `Kiem_Chung_Thiet_Ke.md`, `AGENTS.md`. Ca kiểm: ST-01, ST-02, ST-30, ST-42, AI-T01–AI-T08, DB-T01, DB-T19. |

**Thông số cấu hình mặc định của bản thử (Q7) và điều kiện kiểm tra trước khi chạy:**

| Biến | Mặc định | Điều kiện kiểm tra trước khi chạy |
|---|---|---|
| `PORT`, `APP_BASE_URL` | `3000`, `http://localhost:3000` | Cổng chưa bị chiếm. |
| `APP_TIMEZONE` | `Asia/Ho_Chi_Minh` | Dùng cho `businessDate`, cửa sổ nhắc 0–3 ngày, kỳ kế hoạch/báo cáo; lưu `Instant` UTC. |
| `DATABASE_URL`, `TEST_DATABASE_URL` | `postgresql://postgres:postgres@localhost:5432/dichotienloi_dev` (và `_test`) | PostgreSQL ≥ 15, UTF8, đủ quyền tạo bảng/index và advisory lock; test dùng DB `_test` riêng. |
| `SESSION_COOKIE_NAME`, `SESSION_TTL_HOURS`, `COOKIE_SECURE`, `TRUST_PROXY` | `dctl_sid`, `24`, `false`, `false` | Bắt buộc `COOKIE_SECURE=true` khi chạy sau HTTPS; bật `TRUST_PROXY=loopback` khi chạy sau reverse proxy cục bộ (như Tailscale Serve). |
| `INVITATION_TTL_DAYS` | `7` | Hạn lời mời nhóm (UC-04). |
| `LOGIN_RATE_LIMIT_MAX`, `LOGIN_RATE_LIMIT_WINDOW_SEC` | `5`, `300` | Chặn dò mật khẩu A02. |
| `AI_PROVIDER_MODE`, `AI_PROVIDER_TIMEOUT_MS` | `mock`, `10000` | Nếu `http` thì phải có đủ `AI_API_URL`, `AI_API_KEY`, `AI_MODEL`; không commit khóa. |
| `AI_RATE_LIMIT_MAX`, `AI_RATE_LIMIT_WINDOW_SEC` | `10`, `60` | Giới hạn R3. |
| `UI_LIST_POLL_INTERVAL_MS`, `UI_MONITOR_POLL_INTERVAL_MS` | `2000`, `60000` | Polling UI-06 (tab hiển thị) và UI-20. |
| `REMINDER_CRON`, `REMINDER_DRAIN_INTERVAL_MS` | `0 17 * * *`, `10000` | Lịch INT-01 theo giờ VN (`[BT-R04]`, mặc định 17:00); backoff 30/120/600/1800 s. |
| `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` | *(trống = tắt push)* | Khóa Web Push (`[BT-R04]`); điền đủ cả 3 hoặc để trống cả 3. |
| `SESSION_RETENTION_DAYS`, `SAMPLE_RETENTION_DAYS`, `UNREFERENCED_AI_RETENTION_DAYS` | `7`, `30`, `30` | Không áp cho lịch sử kho/mua/kế hoạch/nhắc/audit. |
| `BOOTSTRAP_ADMIN_USERNAME`, `BOOTSTRAP_ADMIN_EMAIL`, `BOOTSTRAP_ADMIN_PASSWORD` | `admin`, `admin@dichotienloi.local`, bắt buộc cấp qua môi trường | Từ chối seed nếu mật khẩu rỗng hoặc dưới 8 bytes; bảo đảm GT-01. |

<a id="mo-hinh"></a>
## 2. Package, lớp và ánh xạ dữ liệu

Theo slide 03.1/04/06 và thực hành 02/04: tách boundary giao tiếp, control điều phối và entity giữ invariant; tên trên mũi tên gọi trỏ đúng operation (đặc tả §3–5). Slide 03.2: mũi tên **phụ thuộc mã** dưới đây khác chiều gọi lúc chạy. Slide 07 và thực hành 05: ánh xạ khóa và multiplicity, không tạo lớp CRUD cho mỗi bảng. Slide 05/thực hành 03: §6 tách màn, trường/nút và luồng chuyển; không lấy màn hình làm bước UC mới. Slide 08 và 10–12: §7–9 dùng ca theo UC, biên, điều kiện kết hợp, cohesion và thử thay thế qua port.

```plantuml
@startuml
skinparam packageStyle rectangle
skinparam defaultFontName Arial
package "presentation.web" as Web
package "application\nidentity · shopping · inventory\nmeal · recipes · reports · admin · reminders" as App
package "domain\nentity + quy tắc thuần" as Dom
package "contracts\naccess · inventory · shopping\ncatalog · recipes · monitoring · tx" as Ports
package "adapters.sql" as SQL
package "adapters.ai" as AI
package "adapters.schedule" as Jobs
package "bootstrap" as Boot
Web ..> App
Jobs ..> App : kích hoạt nội bộ
App ..> Dom
App ..> Ports
SQL ..> Ports : hiện thực
AI ..> Ports : hiện thực provider
Boot ..> Web
Boot ..> App
Boot ..> SQL
Boot ..> AI
Boot ..> Jobs
@enduml
```

Một web, một backend phân lớp, một CSDL quan hệ; Scheduler cùng hệ thống, một kết nối AI ngoài qua HTTPS. `contracts` chứa kiểu giá trị/DTO và giao diện hẹp, không import adapter, UI hay concrete service. Domain không biết SQL/HTTP. Các consumer liên module chỉ thấy port, đăng ký implementation ở `bootstrap`; `PostgresFoodInventoryRepository` hiện thực cả hai mặt đọc/ghi trên cùng DB. Không phân tán TX. Không còn lớp chi tiết `CoreDataRepository`, `RecipeAndReportService` hay lớp TV1 `FoodInventoryRepository` đóng vai implementation.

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
| [TV1 package, ThietKeUC, Tổng hợp, TruyVet, ThuatNgu | Dùng quy tắc quyền và case C7; **không dùng** package nguồn/B2, hình lớp §3.1–3.3 sai layout/enum, bảng API §6, ma trận cũ hoặc mục “chờ nộp”: thay bằng §2/H1/H5, §4.1, §5.1, §7. Hình lớp TV1 đọc thêm ở view dưới và bảng DTO, không phải render bản cũ. Glossary chuẩn là SRS Phần 5. |
| TV2 | Giữ §2.2–2.3, §3.2–3.4, §4.1–4.4 phần kho, §5.1–5.2/5.5–5.6 (đọc cùng ghi chú SQ), §6.2–6.5, §7, §9. H1/H2/H3 thay chữ ký điểm giao §4.2–4.3/§8; SQ-07a/b dưới đây thay hình §5.3–5.4; H5/§5.2 thay error/chuẩn HTTP §6.1 và envelope lỗi §6.4; **áp dụng kết quả ghép thay lời “chờ” §10**. |
| TV3 | Giữ cách tách lớp A.1/B.1–B.4 và ý tưởng lỗi kho A.7. §2–5, §6–7 bản này thay **mọi mô tả hành vi/hợp đồng** V2 §2.1–2.5 và A.2–A.9/C–E, kể cả diagram UC-11 lỗi, ba tiêu đề §2.5, provider thứ hai, schema candidate, lượt thích và Bearer. |
| TV4 | Giữ §2 ánh xạ plan/report và §3.2.3 phép tính nền; giữ khung chi tiết UI-11/16 §5, SQ-08 chính §3.1 với các sửa dưới đây. SQ-09/SQ-13, H2–H5, §5.4, §6 thay §3.1.3 A2 (PATCH), §3.2.2/3.3.2/4.1–4.7 và UI-12 cũ; §4/7 bản này thay §7.2 “chờ”/OpenAPI và D-01 dẫn 2.0. |
| TV5 lớp/sequence, API, UI/flow | Giữ §2–3 trách nhiệm/handler, SD-14A/B với tên API và guard §5.5, cách trình bày UI §2–3. SQ-14c/d và SQ-16a/b dưới đây thay SD-14C/D, SD-16A/B và bản xuất tương ứng (không lấy luồng cũ để coding); H4/H5/§5.5 thay §1–5 API khi khác; §6 thay ST-00, UF và khung UI-07, hành vi UI-19/20. |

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

<a id="hop-dong"></a>
## 3. Năm hợp đồng giao nhau

**Ký pháp:** `Id=UUID`, `V=Int ≥1`, `Date` lịch Việt Nam, `Instant` UTC, `D` decimal chính xác, `?` nullable (tùy chọn nếu nêu mặc định hoặc ghi ở query), `[]` mảng; `Caller{accountId, sessionRef}` do server tạo. `ScopeAccess{scopeId, accountId?, purpose, permission}` là ngữ cảnh **trong lần đọc/TX** sau xác thực, không là token client. Dùng `tx` của caller khi được cấp; port không commit, không mở TX lồng. Mọi guard/ghi “lỗi” gồm thiếu row/false, validate, version hoặc lỗi persistence: trả lỗi và kết thúc lệnh sau rollback. Nếu commit mất kết nối, kết quả chưa rõ, đối soát theo H5 chứ không báo rollback thành công. Lỗi chi tiết ánh xạ tại §5.

**Kỷ luật khóa chung:** `account` liên quan theo UUID → cổng đọc/ghi catalog nếu cần → mọi `DATA_SCOPE` liên quan theo UUID → group/membership → plan → list/dòng theo UUID → lot theo UUID → bản ghi con. Không mời người dùng xác nhận hoặc gọi AI dưới khóa. Khi tập khóa suy từ nguồn đang đổi (kế hoạch, đổi đích, vô hiệu hóa nhiều nhóm), lấy danh sách ID không trả ra UI, khóa đúng thứ tự rồi kiểm lại tập; nếu không khớp, nhả khóa và đọc lại/409, không khóa thêm ngược thứ tự. TX admin catalog lấy khóa ghi trước scope/target ở mọi lệnh thay dữ liệu catalog/an toàn; consumer lấy khóa chia sẻ trong TX cần tính/ghi nhất quán, không lấy khóa ghi từ khóa đọc. Bản thử dùng một khóa transaction-level tên `catalog`: `pg_advisory_xact_lock` (ghi) và `pg_advisory_xact_lock_shared` (đọc hậu kiểm) của PostgreSQL, **không** thêm bảng epoch. Không giữ khóa catalog khi chờ mạng/provider; số phiên bản/revision mục liên quan mới mang ra preview. INT-01 chỉ khóa scope/lô/task, không lấy khóa account muộn; lệnh đổi eligibility của account/membership khóa cả scope nhóm bị ảnh hưởng trước ghi. Khi kiểm nguồn ai/plan cần account người ăn, lấy các ID qua preflight; kể cả người không còn quyền vẫn không đưa dữ liệu của họ ra trước guard. Read UI thông thường dùng một snapshot đọc nhất quán cho kiểm quyền và dữ liệu.

### H1 — Quyền và ràng buộc người ăn (TV1 → TV2–TV5)

Chỉ mục owner/caller: TV1 hiện thực `IAccessGuard` cho mọi miền, `IProfileConstraintReader` cho TV3 (TV4 dùng H4, không đọc profile trực tiếp); TV2 hiện thực repository kho cho Inventory/Reminder và cho TV3/4 **chỉ đọc**, port ghi list cho TV4 và port dọn phân công cho TV1; TV5 hiện thực CatalogLookup cho TV1–4 (ghi qua CatalogAdmin); TV3 hiện thực RecipeSourcePort/LibraryWrite cho TV4/5; TV2/3 cấp Run/AiUsage cho TV5; adapter SQL hiện thực TransactionManager cho các service. UI chỉ dùng HTTP; không phải mọi caller đều được gọi mọi port.

| Lớp nhận và chữ ký | Quyền, kết quả, lỗi và ghi |
|---|---|
| `IAccessGuard.authenticate(sessionCookie?): Caller`; `requireAdmin(caller,tx?): void`; `authorize(caller,scopeId,permission,tx?): ScopeAccess`; `requireObject(access,ref,tx?): void` | Phiên còn hạn, chưa revoke, account ACTIVE; owner cá nhân hoặc account+membership ACTIVE trong nhóm ACTIVE; thêm quyền leader/owner khi hành động yêu cầu. 401 phiên không hợp lệ, 403 hành động bị cấm sau khi đối tượng được thấy hoặc không phải ADMIN, 404 không thấy/ngoài quyền (cùng nội dung). `requireObject` so scope, loại, FK; không kiểm guard mutable như hidden/version khi chuẩn bị tra receipt. Không ghi. Alias của TV2 `AccessPort`/TV5 `AdminAuthorization` chỉ trỏ interface này. |
| `IAccessGuard.authorizeShare(caller,list,targetScopeId,tx): ScopeAccess`; `authorizeInternalExpiry(scopeId,tx): ScopeAccess`; `recipients(scopeId,tx): Id[]`; `authorizeNotification(caller,target,tx?): void` | Chia sẻ: chủ list, nếu đang ở nhóm cần quyền trưởng nhóm, đích là nhóm đang tham gia hoặc scope cá nhân của chủ; không vượt scope. EXPIRY chỉ trong worker, đọc/bảo vệ scope và chọn recipient ACTIVE, không quyền movement. Thông báo kiểm own recipient rồi target; lời mời chỉ mở thông tin lời mời dành cho mình. Profile/SQL không được tiết lộ. `authorize` nhiều scope trong TV2 nghĩa gọi riêng mỗi scope sau khóa đúng thứ tự. |
| `ProfileService.setGrant(caller,groupId,desired:Boolean,expectedVersion:V): GrantView`; `ProfileRepository.upsertGrant(tx,ownerId,groupId,desired,at): GrantView` | Chỉ **chính chủ** + còn quyền nhóm, không trưởng nhóm/admin cấp hộ; UI-03 xác nhận. `GrantView{scopeId,granted:Boolean,grantVersion:V?,profileVersion:V,grantedAt:Instant?,revokedAt:Instant?}`: chưa có row thì null; đổi thực mới upsert version grant (bắt đầu 1) và tăng profile.version, audit. Tra group/phiên lại và so profile.version; 404 ngoài quyền, 409 version; không ghi nếu đặt lại đúng giá trị với version hiện tại. Hồ sơ có thể cấp trước khi chuẩn hóa nhưng chưa đủ để gợi ý. |
| `IProfileConstraintReader.readForDiners(access,dinerIds:Id[1..100],tx?): ConstraintBundle`; `revokeForScopeInTx(tx,accountId,groupId,at): Boolean` thuộc ProfileService | Diner IDs duy nhất. Scope cá nhân chỉ chủ; scope nhóm: chính mình không cần grant, mỗi người khác phải ACTIVE, membership ACTIVE và grant chưa revoke. Tối thiểu trả `{hardRules[],softRules[],unresolvedHard:Boolean,stamps:[{accountId,profileVersion,grantVersion?,membershipVersion?}],ruleVersions[]}` nội bộ; không trả text thô/email/chẩn đoán. Hồ sơ chưa xác nhận, hard rule chưa có evaluator/bằng chứng, chưa được cho phép: 422 `DINER_CONSTRAINTS_UNAVAILABLE` chung, **không bỏ người**; quyền caller mất: 401/404. `revokeForScopeInTx` chỉ cho Membership/AdminAccountService trong TX-05; đặt `revokedAt`, tăng grant/profile nếu có đổi, audit chung. Tái gia nhập không khôi phục; dừng nhóm thu hồi grant nhóm. |

**UC-03 A4 [BT-R01]:** tại UI-03 người ăn chọn nhóm mình còn tham gia; đọc câu “Cho hệ thống dùng ràng buộc của tôi để kiểm tra món cho nhóm này; thành viên không xem được hồ sơ của tôi”, chọn **Cho phép** hoặc **Thu hồi** và xác nhận (hủy không ghi). Input `groupId, granted, expectedVersion`; output grant hiện tại và profile version; xung đột tải A05 rồi chọn lại. Chỉ đọc hồ sơ mình, danh sách người ăn ở UI-14 dùng projection thành viên (không thấy chi tiết ai có dị ứng gì). Sửa/xóa ràng buộc hoặc chuẩn hóa làm tăng profile.version; nếu chưa xác nhận bộ mới, không suy từ trống thành không dị ứng. **Ví dụ:** chủ ở nhóm G bật quyền → grant `true` v1; caller khác dùng được tập tối thiểu nếu đủ dữ liệu. Thu hồi trong khi provider đang trả → 422 chung, không trả candidate, không rơi sang fallback để lách consent; revoke→grant lại trong chính lần chờ cũng từ chối nếu stamp grant/membership đã đổi, yêu cầu tự gửi mới. Kết quả đã nhận không được UI cache chéo scope; lưu/chọn sau đó tái kiểm quyền và hậu kiểm H4.

### H2 — Snapshot kho, quy đổi và tính tạm (TV2/TV5 → TV3/TV4/INT-01)

| Lớp nhận và chữ ký | Hợp đồng |
|---|---|
| `InventoryReadRepository.snapshot(access,filter:LotFilter,tx?): InventorySnapshot` | Trả `{scopeId, inventoryVersion:V,businessDate:Date,capturedAt:Instant,lots:LotView[]}`. Lô tối thiểu `{lotId,version,foodId?,categoryId,quantity,unitId,standardQuantity,standardUnitId,conversionId,expiryDate,createdAt,state}`; phần khác theo TV2 §4.2. `quantity=SUM(delta)` trong đơn vị gốc; standardQuantity phép chiếu chính xác, không ghi cạnh tranh. Filter tập ID food/lô optional, không phân trang/phân lô theo ngày nấu ở repository. Read-only; nếu `tx=null`, current access và số dư đọc nhất quán; nếu TX-03/AI publish/candidate reuse, dùng đúng `tx` đã khóa scope và cùng thời điểm nghiệp vụ. Không đọc được → `INVENTORY_SOURCE_UNAVAILABLE` (không `[]`). Bất kỳ thêm/sửa lô/metadata/biến động nào tăng inventoryVersion một lần/TX; nhắc/đọc không tăng. |
| `InventoryReadRepository.getLot(access,lotId,tx?): LotView`; `balances(tx,access,lotIds:Id[]): LotView[]` | Đọc đúng scope; `balances` sau khi khóa tất cả lô; không thay số dư. Hợp đồng `FoodInventoryRepository.findChange/insertLot/appendChange/updateMetadata/lockLots/bumpInventoryVersion/getChange` theo TV2 §4.2. `appendChange(tx,change:StockChange,movements:InventoryMovement[])` nhận đối tượng `{changeId,scopeId,actorId,type,key,requestHash,reasonNote?,occurredAt}`; kiểm cùng scope, version/delta, không commit. Chỉ InventoryService ghi (TV2 ShoppingService gọi `receivePurchase` trong TX-01). |
| `CatalogLookup.toStandardQuantity(foodId:Id?,quantity:D,conversionId:Id,use:NEW\|HISTORICAL,tx?): StandardQuantity` | `{value:D,standardUnitId:Id,fromUnitId:Id,conversionId:Id,revisionNo:V,dimensionCode}`. Không tự đoán alias, không quy đổi giữa thực phẩm/đại lượng; foodId null chỉ cho kho/danh sách tự do theo TV2, không dùng cho nhận diện recipe AI. NEW kiểm food (nếu có), unit/revision còn dùng; HISTORICAL dùng đúng FK/revision bất biến dù ngừng. Sai/không có tỷ lệ → 422 `CONVERSION_UNAVAILABLE`; lỗi nguồn → 503. Đọc, không tăng version; thiếu `tx` ngoài lệnh ghi nghĩa đọc nhất quán tại thời điểm truy vấn. `CatalogLookup.normalize(input:FoodInput,tx?)` và `storageGuide(foodId?,categoryId)` giữ TV2 §4.3 nhưng cùng nguồn. `validateRecipeDraft(draft,tx?): RecipeValidationResult` kiểm active food/convert/rule, khẩu phần và bước; `checkRuleEvidence(foods,ruleIds,tx?): RuleEvidence` đọc version/bằng chứng, không dựa vào lời LLM. ADM chỉ ghi bằng CatalogAdminService. |
| `FefoAllocator.allocate(needs:Need[],lots:LotView[],date:Date): AllocationResult`; `ShortageCalculator.calculate(datedNeeds:DatedNeed[],snapshot): ShortageLine[]` | Hàm thuần. Sắp ngày nấu → buổi → slot/dish/ingredient theo thứ tự ổn định, nhóm nhu cầu hôm đó theo food/standardUnitId; lô dương, hạn ≥ ngày nấu; FEFO theo hạn → tạo → ID. Trừ vào **bản sao số dư** xuyên các ngày trong cùng plan, không tính tồn chưa mua, không trừ thêm lượng mua đã nằm trong ledger. Ở UC-10/11 mỗi món là một lựa chọn độc lập, mỗi món dùng bản sao riêng. Không có lượng chắc chắn thì trả lỗi/chưa xác minh, không 0 giả. |

**Quy tắc số:** lượng DB `NUMERIC(18,6)`, hệ số `(24,12)` theo CSDL §3; decimal nhập tối đa 12 chữ số lẻ cho lượng, xử lý trung gian không dùng float/double, tránh làm tròn từng bước. Ghi kho/lượng lô HALF_UP một lần, check dương/không âm và tràn sau chốt; thiếu dương tính chính xác rồi `ceil(thiếu × 10^6)/10^6` khi trả lượng đề nghị mua/ghi dòng; giữ giá trị tính ở dòng preview để không suy ngược tổng thiếu từ đã làm tròn từng phép. Dòng sinh dùng conversion đồng nhất của đơn vị chuẩn active (mua mới dùng revision hợp lệ). Ví dụ có `200 g`, cần `500 g` → thiếu `300 g`; lô hạn 20/11 không dùng cho ngày 21/11, vẫn dùng ngày 20/11; `0.0000004 g` thiếu không thành 0 mà đề nghị `0.000001 g`; gói→kg trả 422.

### H3 — Ghi danh sách và phân công (TV2 → TV4/TV1)

| Port và chữ ký | Guard, output, ghi và TX |
|---|---|
| `ShoppingListWritePort.getTargetSnapshot(access,planId,target:TargetSelection,tx?): TargetSnapshot` | Cùng scope, quyền đối tượng plan/đích và quyền sửa đích nếu MERGE; đọc list đích, tất cả list chứa dòng mở nguồn của plan **kể cả đích cũ và list ẩn** (list ẩn chỉ xử lý nội bộ, không hồi sinh, không dùng làm đích); trả `{targetListVersion:V?,sourceListVersions:[{listId,version}],openSourceLines[],manualHints[]}`. Nếu không có dòng nguồn thì `[]`, không đọc danh sách scope khác. Không ghi. Cùng `tx` khóa scope/plan cho confirm; sau khóa list ID đã phát hiện, đọc lại dưới khóa. |
| `ShoppingListWritePort.applyPlanShortagesInTx(tx,access,planId,target,desiredLines:DesiredLine[],confirmedChanges:CheckedPreview): ApplyResult` | Chỉ `MissingGenerationService` sau recheck H2/H4/version/tính fingerprint. `DesiredLine{foodId,needDate,standardUnitId,conversionId,quantity:D>0}`; có thể **rỗng**. Match dòng `NOT EXISTS PURCHASE_LINE`, chưa ẩn, đúng plan/cùng food+ngày+đơn vị chuẩn. MERGE đặt lượng đích (không cộng); giữ dòng tay và đã mua, không dùng chúng bù tồn. Khác đích sau xác nhận thì ẩn các dòng nguồn ở đích cũ và tạo/đặt ở đích mới; không dời lịch sử. NEW chỉ tạo khi còn thiếu; nếu đã có đích hiệu lực với dòng mở, UI mặc định MERGE đích đó, chọn NEW hiện rõ thay đích. Dòng nguồn hiện không còn cần thì ẩn, cả khi tập rỗng. Tăng version dòng/list chỉ ở nơi có thay đổi; list không còn phần mở cập nhật GT-04; thêm nhu cầu vào list từng Hoàn tất thì trở lại Đang mua nếu có mua, Đang lập nếu chưa mua. Kết quả nội bộ `{listId:Id?,touchedListIds:Id[]}`; receipt public theo §5.4. Chỉ sửa list/items; caller ghi MISSING_GENERATION + audit cùng TX-03. Lệch snapshot, sai nguồn, không quyền hay một ghi lỗi ⇒ 409/404/503, caller rollback cả lần. |
| `IOpenAssignmentPort.clearOpenAssignments(tx,groupId,memberId): AffectedList[]` | Chỉ Membership/AdminAccountService trong TX-05 đã authorize quyết định nhóm/account; đổi scope list dùng cùng quy tắc tại ShoppingService. `AffectedList{listId,version,clearedCount}`; gỡ các gán chưa mua (kể cả list/dòng ẩn phục vụ dọn quyền), không sửa PURCHASE_LINE hoặc assignee của dòng đã mua. Khóa các list bị ảnh hưởng **theo UUID trên toàn bộ tập** trước khi gọi nhiều lần với nhiều group/member; khóa scope bảo vệ phát hiện tập. Tăng version item và list có đổi, audit giữ dấu vết; không có dòng là `[]`. Lỗi ghi rollback chung membership/leader/session/grant/audit. Không có API công khai cho port. |

**TX-03 xác nhận:** xác thực và khóa → quyền scope/plan/đích hiện tại (kể cả đích bất biến trong receipt trước khi trả) → tìm `MISSING_GENERATION` theo `(caller,key)` và so hash **trước** hidden/version/active của lệnh mới. Với yêu cầu mới dùng `getTargetSnapshot` trong TX, khóa source/target, tính lại nhu cầu và thay đổi. `previewFingerprint=sha256(canonical(scopeId,planId,target,businessDate,planVersion,inventoryVersion,sourceListVersions,targetVersion,refs/revisions,rule/profile/grant stamps áp dụng,changes))`; mảng tập hợp sort theo khóa nghiệp vụ, không băm `capturedAt`; server tự tạo ở preview và tự tính lại ở confirm, UI không gửi lượng hoặc tự ký. `requestHash` băm method/operation, scope, các path IDs, body canonical (bao gồm snapshot/fingerprint và `confirmed:true`), không đồng nhất với fingerprint. Replay chỉ lấy `{generationId,resultCode,listId,committedAt}` từ dữ liệu commit; không suy lại ID dòng hay trạng thái list hiện tại. Key UC-09 có namespace riêng ở MISSING_GENERATION, kho dùng namespace STOCK_CHANGE chung cho mọi biến động. **Ví dụ:** thiếu từ 200 g→0 ⇒ `NO_SHORTAGE` và ẩn dòng nguồn mở, không tạo list; `listId=null` cho receipt này, tải lại các list liên quan từ preview. Mất scope/đích không thuộc scope ⇒ 404 trước trả receipt. Khi 409 UI gọi preview mới để so chênh lệch, yêu cầu xác nhận mới; mất quyền không trả preview mới.

### H4 — Công thức, ứng viên và giám sát (TV3/TV2 → TV4/TV5)

| Port và chữ ký | Quyền, dữ liệu, version, lỗi và side effect |
|---|---|
| `RecipeSourcePort.resolveForPlan(access,source:DishRef,mode:NEW_USE\|EXISTING_FOR_GENERATION\|HISTORY,tx?,usage?:DishUse): ResolvedDish`; `RecipeRepository.findReference(access,source,tx?): RecipeRef?` | `DishRef` đúng một ID revision/candidate; `DishUse{cookDate:Date,servings:D}` bắt buộc khi chọn/tính bữa; lưu candidate dùng ngày/khẩu phần gốc của request, HISTORY không cần. `ResolvedDish{source,sourceKind:CURATED\|PERSONAL\|AI\|FALLBACK,baseServings,ingredients:[{foodId,quantity,conversionId}],recipeVersion?,eligibilityStamps[]}`. TV4 gọi, chỉ đọc. Thư viện active và revision mới nhất cho lựa chọn mới; công thức riêng chỉ ở phạm vi cá nhân chủ, không gắn chéo nhóm; bản fallback chỉ hợp lệ nếu nguồn còn active và revision được chọn vẫn hiện hành khi mới chọn; khi đã lưu plan thì vẫn đọc đúng revision. Candidate theo AI_REQUEST scope, đủ quyền dùng và ACCEPTED, payload bền; chỉ caller đã yêu cầu được dùng candidate **chưa gắn**. Với ứng viên đã gắn, thành viên scope xem món đã ghi trong kế hoạch nhưng không thấy hồ sơ/request; tính/sửa theo nhóm phải recheck grant của các người ăn đã chọn cho tác vụ đó. `NEW_USE`/`EXISTING_FOR_GENERATION` đều hậu kiểm lại ứng viên bằng snapshot và rule hiện tại; thiếu kho không mất ACCEPTED, nhưng revoke/không kiểm được/nguồn ngừng thì chặn dùng mới/tạo mua theo bản cũ. Dòng revision đã lưu đọc bằng `HISTORY`, không dùng làm món mới, giữ định lượng và không lộ template riêng ngoài scope. Chỉ giữ tham chiếu cũ ở bản sửa plan khi dish ID, slot/ngày/buổi, source và servings không đổi; phần thay đổi phải `NEW_USE`. Ngoài quyền 404, hết khả dụng/chưa kiểm 422 `RECIPE_UNAVAILABLE` hoặc `DINER_CONSTRAINTS_UNAVAILABLE`. Không tạo RECIPE khi gắn plan. |
| `RecipeLibraryWritePort.lockRecipe(tx,admin,recipeId): RecipeHeader`; `insertRevision(tx,admin,recipeId:Id?,expectedVersion:V?,validated:ValidatedRecipe): RecipeVersionView` | TV3 hiện thực; TV5 `RecipeLibraryService` mở TX, `requireAdmin`, khóa catalog và kiểm thực phẩm/đơn vị/rule active **lúc publish**, so recipe version. Mới tạo CURATED owner null/version=1, revision=1; sửa thêm revision n+1/version header+1; không sửa bản cũ. `deactivate(tx,admin,recipeId,expectedVersion): RecipeSummary`, `deleteUnreferenced(tx,admin,recipeId,expectedVersion): void` cùng owner, không xóa nếu có FK/yêu thích/cờ/lịch sử hoặc case mở; 409 `REFERENCED` → đề nghị ngừng. Audit TV5 cùng TX-05; lỗi rollback, không gọi từ bộ sưu tập. |
| `AiUsageReader.fallbackStats(from:Instant,to:Instant): AiStats`; `ReminderRunReader.readRuns(from,to,page): RunStats` | TV3/TV2 cung cấp, chỉ gọi từ MonitoringService sau requireAdmin, không nhận scope cá nhân, read-only. Kỳ `[from,to)` theo completed_at (AI) và started_at (lượt nhắc); AI mẫu số request đã hoàn tất (`SUCCEEDED/FAILED`), tử số `used_fallback=true` trong cùng tập; `rate` tỷ lệ 0..1 decimal (UI ×100%). 0 mẫu → `EMPTY`, rate=null; nguồn thiếu → `MISSING`, counts/rate=null, mốc cuối nếu biết (không giả 0); nguồn đủ → `AVAILABLE`, có thể `rate="0"` khi mẫu >0. `RunStats{status,lastCollectedAt?,runs:Page<RunSummary>?,pendingTaskCount:Int?}`; summary TV2 §6.5, `notifiedCount` đếm khóa/lô được nhắc, không đếm recipient; PARTIAL khác thiếu nguồn. A2 chỉ chiếu run/lot ID an toàn + trạng thái retry nếu có, không mở kho qua giám sát. Không prompt/diner ID/chi tiết kho trong metric. |

**[BT-R02] Lược đồ hậu kiểm (bản thử: 47 bảng CSDL gốc + 2 = 49 bảng):** `AI_REQUEST_DINER(request_id UUID FK CASCADE, member_account_id UUID FK RESTRICT, profile_version INT >=1, grant_version INT? >=1, membership_version INT? >=1, PK(request_id, member_account_id))`; `AI_REQUEST_RULE(request_id UUID FK CASCADE, rule_id UUID FK RESTRICT, strength HARD hoặc SOFT, PK(request_id, rule_id))`; `AI_REQUEST_EXCLUDED_FOOD(request_id UUID FK CASCADE, food_id UUID FK RESTRICT, PK(request_id, food_id))`; `AI_CANDIDATE.instructions` là JSON `string[]` 1..100 bước, mỗi bước 1..2000 ký tự, tách sang RECIPE_STEP khi R4. Không sửa tệp CSDL gốc.

**AI tái sử dụng và lưu:** `RecipeCollectionService.saveCandidate(caller,scopeId,candidateId,confirmed): SavedRecipe` dùng UUID candidate, không nhận title/ingredients/steps từ client. Quyền scope và caller hiện hành → nếu đã có bản riêng cùng `(personalScope, sourceCandidateId)` thì trả liên kết hiện có (không tạo/không re-publish; nếu candidate nguồn ngoài quyền hiện tại thì không dùng receipt làm đường vòng). Lệnh lưu mới gọi hậu kiểm H4, ghi recipe/revision/ingredient/steps + liên kết `RECIPE_FAVORITE` cho chủ và audit một TX (khóa profile, tăng version profile), UQ chống đua. Hậu kiểm khi dùng lại đọc request và điều kiện bổ sung bằng ID theo §8, không coi việc lưu trước là chứng nhận an toàn. Văn bản ứng viên bất biến sau khi tham chiếu; nếu dữ liệu đầu vào của kiểm thay đổi, chạy `RecipeValidationService` lại trong TX và chỉ dùng đề nghị nếu còn kiểm được; không cập nhật ghi đè nội dung cũ. `RECIPE_FAVORITE` khóa profile/version; `RECIPE_POPULAR_MARK` khóa scope và hàng cờ, version; đặt trạng thái đích, UI đọc lại nếu 409. **Ví dụ:** cùng người/candidate hợp lệ 201 rồi 200, người thứ hai không đọc kết quả riêng chưa được phép; ngừng công thức vẫn thấy revision lịch sử của plan, không cho dùng mới. Không tạo API copy công thức thư viện: lưu yêu thích đã đáp ứng ST-25; chỉ lưu riêng từ đề nghị AI được xác nhận.

### H5 — HTTP/phiên và giao dịch (TV1/TV4 → toàn nhóm)

Phiên phía server `ACCESS_SESSION`, cookie phiên opaque `dctl_sid` `HttpOnly; SameSite=Lax; Path=/` (thêm `Secure` khi `COOKIE_SECURE=true` ở HTTPS; mặc định `false` cho dev `http://localhost`), hash token lưu DB, mật khẩu băm Argon2id (thư viện `argon2`); không localStorage, Bearer hay nhận IDs nhạy cảm để cấp quyền. Phiên và token (cookie phiên, CSRF, mật khẩu) không bao giờ nằm trong Web Storage; client chỉ lưu vào Web Storage dữ liệu giao diện không nhạy cảm, khoá có tiền tố `dctl`. Cùng origin, kiểm `Origin` và CSRF token ràng buộc phiên ở lệnh ghi; login/register (chưa có phiên) yêu cầu same-origin và JSON; token CSRF cấp qua login/session, UI giữ trong bộ nhớ, không log. Cookie cũ được bỏ khi đăng xuất xác nhận; nếu chưa có kết nối xóa dữ liệu hiển thị và báo chưa thu hồi server. `TransactionManager.begin():Tx`, `commit(tx):void`, `rollback(tx):void` không điều phối nghiệp vụ. `AuditPort.append(tx,entry:SafeAudit):void` chỉ dữ kiện lọc tối thiểu + correlationId. Session không là version lock của profile/nhóm.

Phiên hết hạn/revoke hoặc account không ACTIVE trên request có phiên cũ → 401; login sai/khóa/vô hiệu hóa → cùng 401 `INVALID_CREDENTIALS`, không dò tài khoản. Rate limit login theo nguồn/định danh chuẩn hóa, AI theo caller và scope (kiểm trước dựng context/gọi ngoài), cấu hình riêng (mặc định login 5 lần thất bại/300 s, AI 10 yêu cầu/60 s theo caller+scope); `429 RATE_LIMITED` có `Retry-After` (giây), UI không vòng lặp tự thử. Mất quyền scope/đối tượng khi đã đăng nhập → 404 chung, thiếu quyền thao tác đã thấy → 403. Đọc nhạy cảm `Cache-Control: no-store`; SQL tham số hóa; encode văn bản UI, provider không có công cụ ghi hoặc secret.

`GET` chỉ đọc; các `POST` preview không ghi nghiệp vụ, AI `POST` được ghi metadata quản trị (không ghi kho/plan/recipe); `204` không body. Lệnh nhiều đối tượng gửi version riêng từng aggregate/lô; đơn đối tượng dùng `expectedVersion` trong body hoặc query nếu không body. Không If-Match. Với S/I giữ tên trường **nêu rõ** theo TV2 cho list/item/lot; lệnh một lot I05/I09 dùng `expectedVersion` thay `expectedLotVersion` trên wire (adapter đổi tên); allocation nhiều lô vẫn dùng `expectedLotVersion`. Các mã P1–P2 không dùng kết quả thành công khi lỗi ghi.

**Retry:** khóa bắt buộc S11/I04/I07–I09/E2 (`Idempotency-Key` 1–128 ASCII in được, không secret). Quyền hiện tại → key/hash → guard mutable. Hash canonical bảo toàn operation/scope/ID/cờ/version/decimal (không exponent, bỏ số 0 thừa; sort tập theo khóa, giữ thứ tự mảng có ý nghĩa), không phụ thuộc dữ liệu DB hiện tại. UQ xử lý cùng actor/key đồng thời cả chéo scope: thua rollback, mở TX đọc kiểm quyền/hash lại, không giả “tạo mới”. Cùng hash trả 200 + `Idempotency-Replayed: true`, receipt bất biến; khác hash 409 `IDEMPOTENCY_MISMATCH`. Lỗi trước commit không chiếm key. GET mới lấy số dư/list. Ghi thường không cam kết replay: mất phản hồi đọc lại object/list/audit, không tự POST lại; UC-15 cùng trạng thái đích sau quyền là 200 no-op không audit mới, guard version vẫn dùng khi thay đổi thực. `UPDATE` 0 hàng/version → 409; validation nghiệp vụ lượng/hạn/quan hệ → 422; UI xem §5–6. **Ví dụ:** mua 300/500 cùng key sau commit trả receipt một lô; ADMIN chỉ biết ID lô hoặc người bị loại nhận 404, không nhận body cũ.

<a id="sequence"></a>
## 4. Use-case realization: 19 kịch bản tối thiểu

Mỗi dòng là **một kịch bản tối thiểu**; chữ a/b… bên trong UC-04/14/16 là view con, không đếm thêm. Nhánh A/E theo SRS §4 (không theo tên cục bộ V2). Bảng API §5 xác định đầu vào/đầu ra của message đầu. Tên `C` là boundary: mỗi API có operation public bằng `operationId(request:HttpRequest):HttpResponse`, dấu chấm được thể hiện bằng tên namespace, không phải hai lời gọi. Khi dùng sequence dạng bảng, cột bước đọc trên xuống; `→` là gọi operation của lớp nhận, `⇒` là kết quả. Guard lỗi dừng ở dòng đó, không rơi xuống bước thành công.

| # | UC / hiện vật chuẩn | Các nhánh đọc cùng hiện vật và API |
|---:|---|---|
| 1 | UC-01 · SQ-01 dưới đây | Chính, A1/E1–E3; A01. |
| 2 | UC-02 · SQ-02 dưới đây | Chính, A1–A2/E1–E3; A02–04, FN-01/429. |
| 3 | UC-03 · SQ-03 dưới đây | Chính, A1–A3/E1–E2 và A4 [BT-R01]; A05–08/A26–27, tra rule/food K01. |
| 4 | UC-04 · SQ-04/04B dưới đây | Chính, A1–A6/E1–E3; A09–18/A28. |
| 5 | UC-05 · TV2 §5.1 SQ-05 + guard bên dưới | A1–5/A8, E1–3; S00–10; A6/A7 sang mua, A9 sang đối soát, không đảo cờ. |
| 6 | UC-06 · TV2 §5.2 SQ-06 + guard bên dưới | A1–4/E1–4; S11/TX-01. |
| 7 | UC-07 · SQ-07a dưới đây | Thêm/sửa/tra cứu, A1/A2/A7–8/E1–3; I01–05/I11/N01–03. |
| 8 | UC-07 · SQ-07b dưới đây | Sử dụng, A3–4/E1–3; I06–07. |
| 9 | UC-07 · TV2 §5.5 SQ-07c + guard bên dưới | Loại bỏ/điều chỉnh/đối soát, A2/A5–6/E1–3; I08–10. |
| 10 | UC-08 · SQ-08 dưới đây | A1–5/E1–3; D1–6. |
| 11 | UC-09 · SQ-09 dưới đây | A1–4/E1–3; E1/E2 (mã API). |
| 12 | UC-10 · SQ-10 dưới đây | A1–5/E1–3; R1–2, không kết quả là **E1**. |
| 13 | UC-11 · SQ-11 dưới đây | A1–3/E1–4, H1; R3. |
| 14 | UC-12 · SQ-12 dưới đây | A1–4/E1–3; R4–7. |
| 15 | UC-13 · SQ-13 dưới đây | A1–4/E1–3; F1. |
| 16 | UC-14 · SD-14A/B (TV5 lớp §3/§8) + SQ-14c/d dưới đây | A1–6/E1–3; C01–14/M01–03. |
| 17 | UC-15 · SQ-15 dưới đây | A1–4/E1–3; A19–25/A29. |
| 18 | UC-16 · SQ-16a/b dưới đây | A1–4/E1–3; O01–03. |
| 19 | INT-01 · TV2 §5.6 SQ-INT + guard bên dưới | Tác vụ nội bộ R01–03 của TV2 §6.5, không HTTP kích hoạt; UI-10/20 chỉ đọc kết quả. |

### 4.1. Tài khoản, nhóm và phân quyền

**Message map cho các sơ đồ mục này** (transaction/guard/audit theo H1/H5): `RegistrationService.register(input): RegistrationView` và `createUser(admin,input):AccountView` dùng `IdentityRepository.insertUser(tx,user):Id`, `insertPersonalScope(tx,accountId):Id`, `insertProfile(tx,accountId,displayName,scopeId):void` đúng FK. `AuthenticationService.login(input):SessionView`, `logout(sessionRef?):void`, `session(caller):SessionView` dùng `LoginLimiter.check(loginKey):void`, `IdentityRepository.lookupCredential(identifier):Credential?`, `verifyAndCreateSession(credential?,password):SessionView` (private: hash verify, dummy compare khi không thấy, kiểm lại account ACTIVE dưới khóa và insert ACCESS_SESSION một TX riêng; lỗi không tạo phiên). `ProfileService.getProfile/updateProfile/listProfileGrants/setGrant` nhận caller + input ở API trả Profile/Grant; `WorkspaceScopeService.listScopes/switchScope` trả ScopeSelection, lưu lastScopeId và tăng profile version khi đổi. `GroupService.createGroup/getGroup/listMembers/listGroupInvitations/invite/listInvitations/respondInvitation/cancelInvitation`, `MembershipService.removeMember/leaveGroup/transferLeader`, `AdminAccountService.listAccounts/getAccount/createAccount/updateAccount/lockAccount/unlockAccount/deactivateAccount/previewDeactivation` có chữ ký `(caller, pathIds..., DTO|query?) → response của Axx`; phần ghi nhận input có version theo §5.1. Các operation nội bộ còn lại:

| Lớp nhận | Operation và hậu điều kiện trong TX |
|---|---|
| `ProfileRepository` | `loadOwned(tx?,accountId):ProfileView`; `replaceConstraints(tx,accountId,expectedVersion,input):ProfileView`; `upsertGrant` H1. Thay xóa cần xác nhận; chuẩn hóa hoặc flag raw và cập nhật version/xác nhận trong cùng TX. |
| `GroupRepository` | `insertScope(tx,groupId):void`, `insertGroup(tx,group):void`, `activateMember(tx,groupId,accountId,asLeader):MemberView`, `saveInvitation(tx,invitation,expectedVersion?):InvitationView`; accept/decline/cancel kiểm đúng người/phiên bản/thời hạn. `applyMembershipDecision(tx,decision):GroupResult` cập nhật membership/role/group.version và reset last scope bị mất; group ngừng thì thu hồi mọi quyền active/lời mời đang chờ. `findAffectedMemberships(accountId,tx?): MembershipSummary[]` chỉ projection. |
| `AdminAccountService` | `applyDeactivationInTx(tx,admin,target,cmd):AccountStateResult` xử lý tất cả membership (kể cả không trưởng), kế nhiệm chọn ACTIVE sớm nhất theo `joinedAt,accountId`; gọi GroupRepository, ProfileService revoke và IOpenAssignmentPort. `IdentityRepository.setAccountStatus(tx,target,expectedVersion,desired):AccountView`, `revokeSessions(tx,target,at):Int`; `setAccountStatus` chỉ đổi khi được phép; giữ tài khoản quản trị duy nhất. Khóa không đụng membership/grant/leader/phân công; khi account LOCKED grant **không hiệu lực** trong lúc khóa. |

**SQ-01 — Đăng ký (thay TV1 §5.1).** Hủy trước gửi là thao tác UI, không giữ khóa. Username/email chuẩn hóa trước UQ; trùng đồng thời ánh xạ field, không log mật khẩu.

```plantuml
@startuml
actor "Khách" as U
boundary AccountController as C
control RegistrationService as S
participant TransactionManager as T
participant IdentityRepository as R
U -> C : register(input)
C -> S : register(input)
alt định dạng / xác nhận mật khẩu sai
 S --> C : 422 fieldErrors (chưa mở TX)
else input hợp lệ
 S -> T : begin()
 S -> R : insertUser(tx,user)
 ref over S,R : Nếu bước trước thành công: insertPersonalScope rồi insertProfile
 alt trùng định danh hoặc lỗi bất kỳ bước ghi nào
  S -> T : rollback(tx)
  S --> C : 409 DUPLICATE_IDENTITY hoặc 503
 else cả ba bản ghi hợp lệ
  S -> T : commit(tx)
  S --> C : 201 RegistrationView; không phiên
 end
end
C --> U : hiện lỗi hoặc liên kết đăng nhập
@enduml
```

**SQ-02 — Phiên (thay SQ-02/A02 và bổ sung 429).**

```plantuml
@startuml
actor "Người dùng" as U
boundary AccountController as C
control AuthenticationService as S
participant LoginLimiter as L
participant IdentityRepository as R
U -> C : login(input)
C -> S : login(input)
S -> L : check(loginKey)
alt vượt giới hạn
 S --> C : 429 + Retry-After
else trong giới hạn
 S -> R : lookupCredential(identifier)
 S -> S : verifyAndCreateSession(credential,password)
 alt sai / không hoạt động
  S --> C : 401 INVALID_CREDENTIALS
 else lỗi lưu phiên
  S --> C : 503; TX phiên rollback
 else phiên đã commit
  S --> C : 200 SessionView + Set-Cookie
 end
end
C --> U : đăng nhập hoặc sửa lỗi
@enduml
```

A04: `session` → `authenticate` + lấy scope còn quyền, không lưu; A03: `logout` thu hồi row của cookie đúng phiên (idempotent; cookie không còn hiệu lực không thu hồi phiên khác) trong TX, commit rồi 204. Mất mạng khi logout: dọn màn riêng, không nói đã thu hồi; chỉ thử lại chính cookie của lần đó nếu vẫn có, không đăng xuất phiên mới vô tình. Request sau 401 phải đăng nhập lại.

**SQ-03 — Hồ sơ, phạm vi và consent (thay mô tả tích hợp TV1 SQ-03).**

| Bước | Thông điệp và nhánh kết thúc |
|---|---|
| 1 | UI-03 → ProfileController `getProfile` → ProfileService.`getProfile(caller)` → ProfileRepository.`loadOwned`; UI-03 cũng gọi `listScopes` của WorkspaceScopeService qua boundary. Đọc profile/grants chỉ của chính mình; chọn nhóm không nạp ràng buộc người khác. |
| 2 | UI-03 gửi `updateProfile` hoặc `setProfileGrant` → ProfileService.`updateProfile(caller,input)` / `.setGrant(caller,groupId,granted,expectedVersion)`; mở TX sau xác nhận, IAccessGuard.`authorize` theo phạm vi, so profile.version; `replaceConstraints` hoặc `upsertGrant` → `AuditPort.append` → commit → 200. Không quyền/version lỗi/lỗi ghi → rollback → 404/409/422/503; khi failed UI giữ nhập liệu không nhạy cảm tùy lỗi, không đánh dấu đã lưu/rút quyền. |
| 3 | UI chọn phạm vi → `switchScope` → WorkspaceScopeService.`switchScope(caller,input)` → guard scope + profile.version → lưu lastScopeId, tăng version khi đổi → commit → 200. Đọc UI mới bằng scope path; màn cũ dọn trước khi nạp màn mới. Mất quyền → rollback, GET danh sách scope và về cá nhân. Không chuyển dữ liệu. |

**SQ-04 — Tạo nhóm, lời mời (thay TV1 §5.4).**

```plantuml
@startuml
actor "Thành viên" as U
boundary GroupController as C
control GroupService as S
participant TransactionManager as T
participant GroupRepository as R
participant InboxService as I
U -> C : createGroup / invite / respondInvitation / cancelInvitation
C -> S : cùng operation(caller,path,input)
S -> T : begin()
ref over S,R : Guard account + scope + vai trò/recipient + version
alt guard sai, lời mời hết hạn hoặc không được thấy
 S -> T : rollback(tx)
 S --> C : 404 / 403 / 409
else đủ quyền
 alt tạo nhóm
  S -> R : insertScope(tx,groupId)
  S -> R : insertGroup(tx,group)
  S -> R : activateMember(tx,groupId,creator,true)
 else mời mới
  S -> R : saveInvitation(tx,invitation,null)
  S -> I : notifyInvitation(tx,invitation)
 else chấp nhận / từ chối / hủy
  opt chỉ khi ACCEPT và còn hạn
   S -> R : activateMember(tx,groupId,recipient,false)
  end
  S -> R : saveInvitation(tx,invitation,expectedVersion)
 end
 alt bất kỳ write hoặc audit lỗi
  S -> T : rollback(tx)
  S --> C : lỗi, không cấp quyền
 else ghi thành công
  S -> T : commit(tx)
  S --> C : 200 / 201 theo A09-A15
 end
end
C --> U : dữ liệu mới hoặc sửa lỗi
@enduml
```

Trong nhóm bước ghi dừng tại lỗi đầu; `InboxService.notifyInvitation(tx,invitation):Id` ghi recipient và thông báo cùng TX. A12 trùng PENDING còn hạn hoặc đã là member → trả trạng thái hiện có 200 (không vào nhánh mời *mới*). Hạn được kiểm `now>=expiresAt` (7 ngày cấu hình); projection coi hết hạn ngay, mời mới chuyển row hết hạn thành EXPIRED trước insert mới dưới khóa. Lỗi nhận lời không cấp quyền. A10/A11/A28 đọc qua `authorize` cho mỗi request; A13 chỉ recipient, không mở dữ liệu nhóm.

**SQ-04B — Rời/loại/chuyển trưởng (thay TV1 §5.5).** Câu “chuyển quyền trước” của UC-04 thực hiện bằng **A18 riêng đã commit** rồi mới gửi A17; nếu hủy A18 thì không chuyển, nếu hủy A17 sau khi đã chuyển thì vẫn còn member, quyết định A18 không đảo. Đây là cách đơn giản theo SRS, không mở TX rồi đợi chọn.

```plantuml
@startuml
actor "Thành viên / trưởng nhóm" as U
boundary GroupController as C
control MembershipService as S
participant TransactionManager as T
participant IAccessGuard as G
participant GroupRepository as R
participant IOpenAssignmentPort as P
participant ProfileService as PS
alt hủy trước gửi
 note over U : Không request, không ghi
else đã xác nhận
 U -> C : transferLeader / leaveGroup / removeMember
 C -> S : cùng operation(caller,groupId,input)
 S -> T : begin()
 S -> G : authorize(caller,groupId,permission,tx)
 alt mất quyền/version hoặc trưởng còn người nhưng chưa chuyển
  S -> T : rollback(tx)
  S --> C : 404/403/409 hoặc 422 LEADER_TRANSFER_REQUIRED
 else quyết định hợp lệ
  ref over S,R : Trưởng duy nhất + confirmDeactivateGroup thì ngừng nhóm
  S -> R : applyMembershipDecision(tx,decision)
  opt rời, bị loại hoặc ngừng nhóm
   S -> P : clearOpenAssignments(tx,groupId,memberId)
   S -> PS : revokeForScopeInTx(tx,memberId,groupId,at)
  end
  alt một ghi hoặc audit lỗi
   S -> T : rollback(tx)
   S --> C : lỗi, giữ nguyên quyền và phân công
  else tất cả ghi được
   S -> T : commit(tx)
   S --> C : 200 GroupResult
  end
 end
 C --> U : màn hình nhóm hoặc về Cá nhân
end
@enduml
```

Trưởng cuối chưa xác nhận ⇒ 422 `CONFIRM_GROUP_CLOSE`/UI hỏi ngoài TX; hủy kết thúc. A18 chỉ đổi leader, kiểm đúng successor ACTIVE và group version; hạ cờ trưởng cũ trước bật cờ mới cùng TX. A17/A16 khóa và thu hồi grant dưới cùng scope; không thu hồi toàn bộ phiên của member còn quyền cá nhân.

**SQ-15 — Tài khoản (thay nhánh ghi tích hợp TV1 §5.6; dùng quy tắc C7).**

| Thứ tự | Lời gọi/guard → kết quả |
|---|---|
| Mở trước TX | UI-19 → A19/A20, hoặc A29 (`previewDeactivation`) → AdminAccountService tương ứng → `requireAdmin` → GroupRepository.`findAffectedMemberships`; projection ứng viên kế nhiệm/đóng nhóm theo snapshot, tạo `impactFingerprint` (khóa/version của nhóm+member+eligibility, kết quả dự kiến). Chỉ hiện hộp tác động khi **vô hiệu hóa**. Hủy không ghi. |
| A21/A22 | AdminAccountService.`createAccount` → RegistrationService.`createUser` dùng SQ-01 + audit một TX; `.updateAccount` đổi username/email ở ACCOUNT, displayName tại USER_PROFILE, so `expectedVersion` ACCOUNT (nếu đổi displayName yêu cầu thêm `expectedProfileVersion` vì hai đối tượng), tăng version tương ứng; không sửa hồ sơ ăn/quyền admin. Trùng ⇒ 409, mọi ghi lỗi rollback. |
| A23–25 | AdminAccountService.`lockAccount/unlockAccount/deactivateAccount` → begin → `requireAdmin` + khóa target/account/scope liên quan, cấm target ADMIN; nếu đã đúng trạng thái trả 200 current sau xác thực (TX đọc, không audit lặp); DEACTIVATED không mở khóa. Lệnh mới so version, khi vô hiệu hóa so `impactFingerprint` và xác nhận. Bản xem khác → rollback 409 `IMPACT_CHANGED`, gọi A29 lại. |
| Ghi | LOCKED: `setAccountStatus` + `revokeSessions`; không thay leader/membership/assignment. UNLOCK: set ACTIVE, không phục hồi phiên cũ. DEACTIVATED: `applyDeactivationInTx` → `setAccountStatus`, `revokeSessions`, `applyMembershipDecision`, `clearOpenAssignments`, `revokeForScopeInTx`; reset ngữ cảnh/thu hồi quyền. Nếu không có member/account ACTIVE để kế nhiệm, ngừng nhóm, giữ lịch sử, gỡ phân công mở/thu hồi grant mọi người còn bị ảnh hưởng. Chèn audit chung. |
| Kết thúc | Bất kỳ guard/ghi lỗi → rollback toàn bộ rồi trả 4xx/503, không tiếp tới commit. Chỉ khi tất cả thành công → commit → 200 AccountStateResult, UI cập nhật/tải A20. Nếu mất phản hồi, tải bản hiện tại/audit, không tự phát quyết định mới. |

### 4.2. Danh sách, mua, kho và INT-01

**SQ-05/06/07c — phần giữ nguyên có điều kiện.** Dùng lớp/message map TV2 §4.1–4.4/5.7; alias `AccessPort` và `CatalogPort` trỏ H1/H2 (không có signature cạnh tranh). SQ-05: ghi list/item/audit và thông báo nếu phân công nằm trong một nhánh thành công; nếu bất kỳ save/notify lỗi thì rollback, không rơi qua commit. Dòng mua/tách/sửa theo CSDL §5.3. S00 trong §5.2 là preview thêm cho A3/A4: dùng cùng kiểm quyền/nguồn và snapshot/version của list nhưng không đổi dữ liệu, UI hiển thị đúng dòng bị tách; S09 xác nhận với version đã xem, khi 409 tải preview mới. Kho đích UC-06 cố định scope của list; guard ngoài quyền dừng trước key, không so `expectedVersion` trước retry. S11 receipt bất biến, không bao hàm dòng mở hiện tại; nếu mới ghi `receivePurchase(tx,access,purchased)` tạo lô/movement và task, ShoppingService ghi phần mua, một commit rồi wake; lỗi wake không quay lại nhánh rollback mua. SQ-07c: actual delta tính từ số dư khóa lô; EXPIRED_DISCARD khi hạn < ngày nghiệp vụ, OTHER_DISCARD riêng; correction xác nhận delta khác 0, target ≥0, lý do bắt buộc, không ghi purchase/USE. Mọi lỗi ghi/guard trước commit của ba SQ trả lỗi, không báo thành công.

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

**SQ-INT — guard ghi đè cách đọc nhánh TV2 §5.6.** `ReminderScheduler.scheduledTick/wake/drainDueTasks` → `ExpiryReminderService.run` → `ReminderRepository.startRun`, chọn **đúng một** nguồn SCHEDULED (`scanLotIds`), LOT_CHANGED (ID nhận) hoặc RETRY (`due`, mỗi batch ≤100). Mỗi `processLot(runId,lotId,today)` dùng `today` nghiệp vụ lấy tại lúc đọc dưới khóa; dưới scope/lot/task, `getLot` lấy SUM tồn. Nếu scope ngừng: bỏ qua không phát; nếu balance≤0 hoặc ngoài 0–3: không gửi, đánh dấu task đã xét nếu còn cùng cặp version; quá hạn sau lịch trễ ghi cảnh báo riêng. Đủ điều kiện: `findReminder(tx,lotId,expiry)`; đã có thì không gửi; chưa có thì `recipients` rồi **`insertExpiry` + `markDone` trong cùng nhánh ghi có guard**. `markDone` false do task mới: giữ yêu cầu mới pending; nếu không có task, no-op. Nếu không có recipient hoặc lỗi insert/DB **kể cả lỗi lúc ghi sau guard**, rollback sự kiện/recipient/dedup, `recordFailure` TX riêng có CAS và retry. Unique race rollback rồi đọc lại; commit không rõ kết quả đối soát dedup trước thử mới. `finishRun` gộp trạng thái theo TV2 §6.5; sau `finishRun`, nếu có thông báo mới và không nằm trong giờ yên lặng `22:00–06:00` giờ VN, gửi push tóm tắt (1 push/người/lượt, `tag` tách `SCHEDULED`/`RETRY`/`LOT_CHANGED`, lỗi push không hỏng run, `[BT-R04]`). Wake chỉ sau nghiệp vụ commit; task drain 10 giây, retry 30 giây/2 phút/10 phút rồi 30 phút cấu hình, lịch mặc định `17:00` (`REMINDER_CRON=0 17 * * *`, `[BT-R04]`) + thu hồi `RUNNING` mồ côi khi khởi động + quét bù. Không API người dùng kích hoạt, không ghi movement/version lô, không loại bỏ. R01–03 TV2 chỉ là phương thức nội bộ, khác mã R1–7 HTTP công thức.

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

**SQ-08 — Lập/sửa kế hoạch (TV4 §3.1 SQ-08 với thay thế A2/form).** `MealPlanController` → `MealPlanningService.create/replace` → begin → `authorize` và `lock` (sửa) → `resolveForPlan` cho từng món mới/đổi; món giữ nguyên được đọc lịch sử H4 → `save` plan/slot/dish + audit → commit → 201/200. Lỗi permission/version/source hoặc ghi bất kỳ → rollback + mã lỗi; không gọi gen khi chưa có xác nhận. A1 đọc `listInScope/get`; A3 `hide` chỉ ẩn, giữ tham chiếu và danh sách đã sinh; A4 chọn recipe không AI; A5 `getRequirements` chỉ tính H2, sang UI-12; E3 nếu sinh thất bại, bản kế hoạch commit trước vẫn có. Bản sửa dùng PUT thay bộ slots; `CONFIRMED` được sửa nhưng không chuyển ngược `DRAFT`, chế độ mới bắt đầu Nháp, xác nhận qua PUT giữ nội dung hoặc sửa kèm; không tạo trạng thái mới. Không đụng ledger.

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

**SQ-10 — Tra cứu (thay TV3 UC-10 & A.5).** `RecipeController.searchRecipes/getRecipe` → `RecipeService.search/getDetail` → `authorize` → `RecipeRepository.searchInScope/findReference` → CatalogLookup chuẩn hóa/`checkRuleEvidence` → `InventoryReadRepository.snapshot` → FefoAllocator.`allocate` cho khẩu phần thực và ngày nấu → 200. Tìm theo tên/nguyên liệu chọn hoặc đang có; nếu kho truy cập được, món nấu được đứng trước, sau đó tỷ lệ tổng các tỷ lệ phủ `min(có,cần)/cần` tính theo nguyên liệu đã gộp (không cộng g/ml), hòa theo recipeId. Không kho nguồn → phép đối chiếu `UNKNOWN`, GET công thức vẫn có bản với cảnh báo; tìm **chỉ theo kho** mà không đọc được → 503, không giả kết quả rỗng. Không có món (E1) → 200 rỗng, đổi bộ lọc hoặc chủ động gọi AI. Đổi khẩu phần chỉ tính lại; chương trình không kết luận “an toàn” nếu thiếu chứng cứ/không chọn ràng buộc, không hiện món được xác minh từ data cũ; lịch sử inactive chỉ đọc ở source đã có quyền. Nút Đã nấu đi UI-09 để xác nhận riêng; nút Lập kế hoạch sang UI-11, không tự sinh mua.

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

**SQ-13 — Báo cáo (thay TV4 §3.3.2 và F1 ví dụ).** `ReportController.getFoodReport` → `ReportQueryService.get` → `authorize` → `FoodReportReadRepository.read(access,filter,asOf)` → projection. Trong kỳ lịch Việt Nam `[from 00:00, ngày sau to 00:00)` đọc chứng từ mua hợp lệ, USE, EXPIRED_DISCARD; riêng OTHER_DISCARD, MANUAL_IN, CORRECTION có loại riêng (không cộng vào báo cáo chính). Dùng category_at_entry_id/revision của từng lô theo CSDL §6.3, không lệch vì danh mục ngừng. Quá hạn còn tồn tại **asOf hiện tại**, không phụ thuộc from/to; nếu muốn biết số phát sinh trong kỳ dùng `hasPeriodData`, khác tình trạng quá hạn hiện tại. Dùng groupBy category/food (food null vẫn giữ tên gốc), standardUnitId, kỳ; không cộng chéo đại lượng/mã ngay cả khi cùng danh mục, khi thiếu quy đổi chiếu lượng gốc và cảnh báo. `QUERY_FAILED` → 503 `REPORT_SOURCE_UNAVAILABLE`, không `hasData:false`; mất quyền → 404; khoảng ngày sai → 422. Không TX ghi.

### 4.4. Dữ liệu nền, kiểm duyệt và giám sát

**Bảng lớp nhận bổ sung TV5:** các method giữ theo TV5 `lớp/sequence` §2 và bảng message SD-14A/B; `CatalogAdminService.listRecords/getRecord/previewChange/createRecord/updateRecord/deactivate/deleteUnreferenced` nhận `(admin,path,inputOrQuery?)` trả C01–07 DTO; `RecipeLibraryService.listRecipes/getRecipe/previewRecipe/publishRevision/deactivateRecipe/deleteUnreferenced` tương ứng C08–14; `ModerationService.listCases/getCase/decide` theo M01–03; `MonitoringService.getDashboard/getAlertDetail/recordAction` theo O01–03. Mọi public entry quản trị gọi `requireAdmin` kể cả GET detail; lệnh ghi lặp kiểm trong TX. Các operation nhận message:

| Lớp/port | Chữ ký/guard |
|---|---|
| `ModerationRepository` | `getCase(admin,caseId,tx?): ModerationCaseDetail`, `lockCase(tx,caseId): ModerationCase`; `updateDecision(tx,decision,expectedVersion):Boolean`. Update `WHERE version_no=expected AND status=PENDING`; false ⇒ 409. |
| `ModerationTargetHandler` | `loadSnippet(admin,targetRef,tx?): SafeSnippet` (chỉ đoạn đã gắn cờ và version), `validateTarget(tx,ref,expectedTargetVersion):Boolean`, `applyStandardization(tx,ref,standard,expectedTargetVersion):Boolean`. Registry chọn theo allowlist, gọi control/port của **chủ** target; false là conflict, domain violation ném 422, cả hai không commit. `ActiveRef` kiểm mục chuẩn dưới khóa catalog qua `CatalogLookup.validateStandard(ref,tx):Boolean`. |
| `MonitoringRepository` | `readSamples(from,to):MetricSamples`, `findAlerts(filter,page):Page<AlertSummary>`, `getAlertDetail(alertId,tx?):AlertDetail`, `lockAlert(tx,alertId):SystemAlert`, `updateStatus(tx,alertId,nextStatus,expectedVersion):Boolean`, `insertAction(tx,action):Id`. `updateStatus` luôn tăng version cho action thành công, ngay cả ghi chú nextStatus bằng status cũ; 0 hàng ⇒ false. `MonitoringSink.recordSample(sample):void`/`raiseAlert(safeEvent):Id` theo TV5 API §4; thu thập lỗi không phá TX mua. |

**SD-14A/B giữ TV5 với bổ sung:** đối tượng đúng loại, ADMIN từng request. Preview chỉ đọc. `createRecord/updateRecord` đóng một TX với audit, kiểm lại version và active references; conversion đổi revision tắt bản hiện hành và insert revision mới cùng TX, không sửa factor cũ. Không gọi delete nếu có tham chiếu hoặc case mở; kiểm lại trong TX (FK hàng rào cuối) → 409 `REFERENCED`; người dùng chủ động chọn ngừng dùng, không fallback ghi khác tự động. `deactivate` kiểm version, tăng khi đổi, không cascade; catalog revision/vùng gợi ý không sửa expiry. SD-14A/B không nhận key, lỗi bất kỳ update/insert/audit rollback, giữ contract C01–07 thay ID cũ.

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

**SQ-16a — Đọc nguồn (thay SD-16A):** UI-20 → O01/O02 → `MonitoringService.getDashboard/getAlertDetail` → `requireAdmin` mỗi lần. Dashboard → `MonitoringRepository.readSamples/findAlerts`, `AiUsageReader.fallbackStats`, `ReminderRunReader.readRuns`; mỗi nguồn có `status`; nguồn thiếu → `MISSING` kèm mốc cuối, kỳ rỗng → `EMPTY`, không bao giờ suy tỷ lệ 0 từ nguồn thiếu. O02 → repo `getAlertDetail` + projection tác động từ run an toàn, không sửa status; O02 mất quyền → 403 (hoặc 401 phiên), không lộ dữ liệu. Dashboard lỗi toàn bộ không truy được cả danh tính/DB thì 503 thay vì giả dashboard rỗng. Links nghiệp vụ chỉ qua UC-14/15, không mở kho hoặc chạy lại INT-01 từ dashboard.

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

<a id="http"></a>
## 5. Hợp đồng HTTP dùng để lập trình

**Áp dụng toàn bộ các bảng:** base `/api/v1`; `S=/scopes/{scopeId}`, `G=S/group` (chỉ scope GROUP), `L=S/shopping-lists`, `P=S/meal-plans`, `R=S/recipes`, `AD=/admin`. Mọi path ID UUID; cookie/CSRF theo H5; path scope + FK không cấp quyền. Input không khai báo bị từ chối (không nhận actor/hash/status server tự đặt). JSON camelCase, UTF-8, timestamp UTC `Z`, ngày ISO `YYYY-MM-DD` theo `Asia/Ho_Chi_Minh`. `Qty` decimal **chuỗi** không exponent, miền lưu H2; DAY cùng ngày, WEEK 1–7 ngày kể hai đầu; `V≥1` trừ nullable kỳ vọng cờ chưa có. `Name` trim 1–200, `Code` 1–64 chuẩn hóa; `Reason` 1–1000 nếu không ghi khác; mật khẩu 8–72 bytes UTF-8, hash theo H5, không trim (quy ước kỹ thuật H5, băm Argon2id); email chuẩn hóa và validate cú pháp, username 3–64 ký tự chữ/số/`._-`, không có `@`. Các giới hạn chuỗi do server kiểm. `Page<T>{items:T[],page:Int,pageSize:Int,total:Int,capturedAt:Instant}` với `page=1`,`pageSize=20`, tối đa 100; lọc quyền **trước** count/page; sort allowlist, thêm ID ổn định. `q` ≤200, không dấu/hoa thường khi áp dụng. Không body nếu ghi `—`; GET/DELETE chỉ query, không JSON payload. 201 tạo có `Location` trỏ tài nguyên đọc được khi có route đọc (ví dụ change/recipe/plan); 204 không body; kết quả PUT/POST cập nhật 200 trừ trường hợp bảng ghi khác. Server response không nhận `latest` có thể lộ quyền cũ; UI GET lại khi cần.

**Cấu hình bản thử (Q7; quy tắc riêng xem [§8](#dong-bo)):** cookie `dctl_sid` (`COOKIE_SECURE=false` khi dev http, `true` khi HTTPS); login A02 tối đa 5 lần thất bại/300 s; AI R3 tối đa 10 yêu cầu/60 s theo (accountId, scopeId) → 429 + `Retry-After`; timeout provider 10000 ms. Nhãn: `[BT-R01]` A26/A27; `[BT-R02]` metadata hậu kiểm AI ở R3/R4; `[BT-R03]` S00, A29, K01 (chỉ đọc hỗ trợ xác nhận/tra cứu).

| HTTP | Code mẫu → xử lý UI |
|---|---|
| 400 | `MALFORMED_REQUEST` (JSON/UUID/kiểu không parse, thiếu key bắt buộc) → sửa form/cấu hình gửi, không retry tự động. |
| 401 | `UNAUTHENTICATED` hoặc `INVALID_CREDENTIALS` → dọn cache riêng/đến UI-02; màn login giữ identifier, xóa mật khẩu. |
| 403 / 404 | `FORBIDDEN` khi thiếu quyền thao tác trên vùng đã thấy, `NOT_FOUND` chung cho thiếu/ngoài quyền. Dọn tab/cached object; re-fetch A07 khi scope hoặc đối tượng nhóm không còn như UF-05. Không nêu đối tượng tồn tại. |
| 409 | `VERSION_CONFLICT`, `IDEMPOTENCY_MISMATCH`, `PREVIEW_CHANGED` hoặc code chuyên biệt → không ghi đè; đọc lại, hiển thị khác biệt; không tự đổi version/key. |
| 422 | `VALIDATION_FAILED` hoặc code chuyên biệt → hiện lỗi theo trường, focus trường đầu; nếu hard/grant thiếu, không render kết quả cũ, mời xác nhận lại. |
| 429 | `RATE_LIMITED` + `Retry-After` → đếm chờ, cho thử lại theo chủ động, không thêm lần gọi AI. |
| 503 / mạng | `SERVICE_UNAVAILABLE` hoặc `..._SOURCE_UNAVAILABLE` → trạng thái không đọc được / kết quả ghi chưa rõ, không vẽ 0 hoặc báo thành công. Với key: gửi lại nguyên request; không key: đối soát qua GET/audit trước khi người dùng quyết định gửi mới. |

```json
{"code":"VALIDATION_FAILED","message":"Số lượng phải lớn hơn 0.","fieldErrors":[{"field":"items[0].quantity","code":"POSITIVE_REQUIRED","message":"Nhập số lượng dương."}],"correlationId":"demo-01"}
```

`Error{code:String,message:String,fieldErrors?:[{field:String,code:String,message:String}],correlationId:String}` phẳng. Các lỗi dưới đây là bổ sung cho lỗi chung theo quyền/kiểu/nguồn, không cho phép bỏ guard. Bảng gắn `UI` và `A/E` vào §4/6/7; control nhận đúng DTO, operation ở §4. Dùng schema chung + giá trị mẫu tại mỗi nhóm; ID trong ví dụ JSON là fixture giả hợp lệ.

### 5.1. Tài khoản, hồ sơ, nhóm và quản trị tài khoản

**DTO dùng chung:** `Register{displayName,username,email,password,confirmPassword}`, `AccountView{accountId,displayName,username,email,role,status,version,profileVersion}` chỉ chính chủ/admin theo projection; `SafeAccount{accountId,displayName,role,status}` cho phiên. `SessionView{account:SafeAccount,expiresAt,csrfToken,currentScopeId:Id?,scopes:ScopeOption[]}`, `ScopeOption{scopeId,type:PERSONAL|GROUP,label}` và `ScopeSelection{currentScopeId,scopes,profileVersion}`. ADMIN mặc định chuyển khu quản trị, `currentScopeId=null` nếu không phạm vi; không dùng A07 để suy quyền admin kho. `ProfileView{accountId,displayName,constraints:[{constraintId,ruleId?,rawValue?,strength}],constraintsConfirmedAt?,version,grants:GrantView[]}` (owner-only); input `ProfileWrite{expectedVersion,displayName,constraints:[{ruleId?,rawValue?,strength}],confirmConstraints:Boolean,confirmRemoval:Boolean=false}`; mỗi dòng có ruleId hoặc rawValue (≤2000), allergy luôn HARD; raw chưa map giữ và flag, trả warning nghiệp vụ qua trường `constraintsConfirmedAt`/trạng thái xác minh, không dùng raw cho AI. Xác nhận bộ rỗng ghi nhận đã xem, không chứng nhận an toàn. `GroupView{groupId,name,description?,status,version,currentUserIsLeader}`; `MemberView{accountId,displayName,joinedAt,isLeader,membershipStatus,version}` chỉ thành viên hiện hành trong group; `InvitationView{invitationId,groupId,groupName,status,expiresAt,version}` thêm `recipientId` cho leader/recipient, không trả email ngoài mục đích. `GroupResult{groupId,version,groupStatus,memberStatus?:ACTIVE|LEFT|REMOVED,leaderAccountId:Id?,affectedLists:Id[],nextScopeId:Id?}`. `AccountStateResult{accountId,status,version}` dùng cả no-op, UI tải A20; `ImpactView{groupActions:[{groupId,action:TRANSFER_LEADER|DEACTIVATE_GROUP,successorAccountId:Id?}],impactFingerprint:String}`.

| Mã · operationId | Method/path | Quyền · input → success; lỗi đặc trưng/ghi | UI |
|---|---|---|---|
| A01 `register` | POST `/auth/register` | Công khai · Register → 201 `{accountId,status:ACTIVE,personalScopeId,nextAction:LOGIN}`; 409 `DUPLICATE_IDENTITY` kèm field, 422 mật khẩu/định dạng; SQ-01; không phiên. | 01 |
| A02 `login` | POST `/auth/login` | Công khai · `{identifier,password}` → 200 SessionView + cookie; 401 chung/429; chỉ ghi phiên, chọn scope gần nhất còn quyền. | 02 |
| A03 `logout` | POST `/auth/logout` | Phiên cookie cùng origin (nếu đã mất phiên, no-op khi same-origin) · — → 204; revoke row và clear cookie; mất mạng không hứa đã revoke. | 02 |
| A04 `getSession` | GET `/auth/session` | Phiên · — → 200 SessionView; 401 hết hạn/locked; chỉ đọc. | Shell |
| A05 `getProfile` / A06 `updateProfile` | GET / PUT `/me/profile` | Chính chủ USER · — → 200 ProfileView / ProfileWrite → 200 ProfileView; 409 version, 422 chưa xác nhận xóa; profile+1, flag/audit cùng TX. | 03 |
| A07 `listScopes` / A08 `switchScope` | GET `/me/scopes` / PUT `/me/current-scope` | Chính chủ USER · — / `{scopeId,expectedVersion}` → 200 ScopeSelection; 404 scope, 409 profile; A08 ghi lastScope, không chuyển dữ liệu. | 03/Shell |
| K01 `lookupActiveOptions` **[BT-R03]** | GET `/catalog/options` | Phiên USER · `kind` bắt buộc, q/page, `foodId?` cho conversion, `categoryId?` cho food → 200 `Page<Option>`; 422 loại/food sai, 503 nguồn; chỉ danh mục dùng mới, không đọc kho/hồ sơ. | 03/05–09/13–14 |
| A26 `listProfileGrants` / A27 `setProfileGrant` **[BT-R01]** | GET `/me/profile/grants` / PUT `/me/profile/grants/{groupId}` | Chính chủ USER · — → 200 `{items:GrantView[],profileVersion}` (chỉ nhóm hiện có quyền, có thể gồm no-row null) / `{granted:Boolean,expectedVersion}` → 200 GrantView; 404 nhóm, 409 version; H1, tăng grant/profile khi đổi. | 03 |
| A09 `createGroup` | POST `/groups` | USER · `{name,description?:String≤2000}` → 201 GroupView; 422 tên; tạo scope trước group/member cùng TX. | 04 |
| A10 `getGroup` / A11 `listMembers` | GET `G` / GET `G/members` | Member hiện tại · — → 200 GroupView / page → 200 `Page<MemberView>` (joinedAt, ID); 404 không thấy; chỉ đọc. | 04/14 |
| A12 `invite` | POST `G/invitations` | Leader · `{recipientIdentifier,expectedVersion}` (version nhóm) → 201 InvitationView hoặc 200 `{alreadyMember:true}`/InvitationView hiện có; 422 người nhận không hợp lệ, 409 version; tạo inbox cùng TX, PENDING chưa cấp quyền; tăng version group khi ghi. | 04 |
| A13 `listInvitations` / A28 `listGroupInvitations` | GET `/me/invitations` / GET `G/invitations` | Đúng recipient / leader · status?,page → 200 `Page<InvitationView>` mới nhất trước; 404 group A28; không tự thêm membership. | 04/10 |
| A14 `respondInvitation` | POST `/invitations/{invitationId}/response` | Đúng recipient · `{decision:ACCEPT\|REJECT,expectedVersion}` → 200 InvitationView; 409 `INVITATION_NOT_PENDING` kể cả hết hạn/đã hủy (lệch version 409); chấp nhận ghi membership và status cùng TX, tăng group version; không cấp grant tự động. | 04/10 |
| A15 `cancelInvitation` | DELETE `G/invitations/{invitationId}` | Leader · `?expectedVersion=...` (invitation) → 200 InvitationView `CANCELLED`; 409 hết hạn/đã xử lý/version; tăng invitation/group, audit. | 04 |
| A16 `removeMember` | DELETE `G/members/{accountId}` | Leader · `?expectedVersion=...` (group) → 200 GroupResult; 409 version/422 không tự loại trưởng; gỡ phân công/grant/reset theo TX-05. | 04 |
| A17 `leaveGroup` / A18 `transferLeader` | POST `G/leave` / POST `G/transfer-leader` | Member / leader · `{expectedVersion,confirmDeactivateGroup:Boolean=false}` / `{expectedVersion,successorAccountId,confirmed:true}` → 200 GroupResult; 422 `LEADER_TRANSFER_REQUIRED`/`CONFIRM_GROUP_CLOSE`/successor không ACTIVE; 409 version; SQ-04B. | 04 |
| A19 `listAccounts` / A20 `getAccount` | GET `AD/accounts` / GET `AD/accounts/{accountId}` | ADMIN · q/status/page → `Page<AccountView>` / — → AccountView + `activeSessionCount` (chỉ số đếm, không token); 200; 404 thiếu target; không có kho/constraint. | 19 |
| A21 `createAccount` | POST `AD/accounts` | ADMIN · `{displayName,username,email,initialPassword}` → 201 AccountView; 409 định danh đã dùng, 422 mật khẩu; USER+scope+profile+audit, không tự cấp admin; đối soát theo định danh khi mất phản hồi. | 19 |
| A22 `updateAccount` | PATCH `AD/accounts/{accountId}` | ADMIN · `{expectedVersion,username?,email?,displayName?,expectedProfileVersion?}` (ít nhất 1 trường thay; expectedProfileVersion bắt buộc nếu đổi displayName) → 200 AccountView; 409 version/định danh; SQ-15, không đổi vai trò/password/constraint. | 19 |
| A23 `lockAccount` / A24 `unlockAccount` | POST `AD/accounts/{accountId}/lock` / `/unlock` trên cùng resource | ADMIN · `{expectedVersion,reason}` / `{expectedVersion}` → 200 AccountStateResult; 403 bảo vệ admin duy nhất; 409 state/version; revoke phiên khi khóa, không tính tác động nhóm, không mở DEACTIVATED. | 19 |
| A29 `previewDeactivation` **[BT-R03]** / A25 `deactivateAccount` | GET `AD/accounts/{accountId}/deactivation-preview` / POST `AD/accounts/{accountId}/deactivate` | ADMIN · — → 200 ImpactView / `{expectedVersion,reason,confirmGroupImpact:true,impactFingerprint}` → 200 AccountStateResult; 409 `IMPACT_CHANGED`/version, 403 bảo vệ admin duy nhất; TX-05, giữ lịch sử. | 19 |

**Tra giá trị chuẩn cho form:** `CatalogOptionsController.lookupActiveOptions` → `CatalogQueryService.lookupActiveOptions(caller,query):Page<Option>` → `CatalogLookup.listActiveOptions(kind,filter,page,tx?):Page<Option>`; `kind=FOOD|CATEGORY|CONVERSION|DIETARY_RULE`; `Option{id,label,categoryId?,fromUnitId?,standardUnitId?,dimensionCode?,ruleKind?}` dùng ID của loại tương ứng. Conversion chỉ chọn revision hiện hành tới đích chuẩn, có thể lọc tương thích theo food/lô ở UI; form chữ tự do không suy ra conversion. Ví dụ `?kind=FOOD&q=cà` → page chứa `{id:<UUID>,label:"Cà chua",categoryId:<UUID>}` hoặc rỗng; 422 kind không có; read-only không version cạnh tranh, vẫn recheck active khi ghi. Đây là tra danh mục hỗ trợ UC hiện hành, không thêm UC/Story.

**Mẫu thay phần A10/A11/A13/A15 của TV1.** Ví dụ A15 gọi `?expectedVersion=1`, response 200 như entry dưới với version=2 và status CANCELLED; stale trả 409 `INVITATION_NOT_PENDING` (kèm `correlationId`), đọc A28; A10/A11 mất membership trả 404 `NOT_FOUND`; A13 người chưa có lời mời trả Page rỗng, phiên mất 401. A27 body `{"granted":true,"expectedVersion":4}` → Grant trong fixture; thu hồi cùng profileVersion cũ → 409 không ghi.

```json
{
  "group":{"groupId":"20000000-0000-4000-8000-000000000001","name":"Gia đình A","description":null,"status":"ACTIVE","version":3,"currentUserIsLeader":true},
  "members":{"items":[{"accountId":"20000000-0000-4000-8000-000000000002","displayName":"Thành viên A","joinedAt":"2026-11-18T01:00:00Z","isLeader":true,"membershipStatus":"ACTIVE","version":1}],"page":1,"pageSize":20,"total":1,"capturedAt":"2026-11-18T01:01:00Z"},
  "invitations":{"items":[{"invitationId":"20000000-0000-4000-8000-000000000003","groupId":"20000000-0000-4000-8000-000000000001","groupName":"Gia đình A","recipientId":"20000000-0000-4000-8000-000000000004","status":"PENDING","expiresAt":"2026-11-25T01:00:00Z","version":1}],"page":1,"pageSize":20,"total":1,"capturedAt":"2026-11-18T01:01:00Z"},
  "grant":{"scopeId":"20000000-0000-4000-8000-000000000001","granted":true,"grantVersion":1,"profileVersion":5,"grantedAt":"2026-11-18T01:02:00Z","revokedAt":null},
  "rateLimited":{"code":"RATE_LIMITED","message":"Đã thử quá nhiều lần. Vui lòng chờ trước khi thử lại.","correlationId":"demo-login"}
}
```

Mẫu trên là bộ fixture, từng giá trị con là body riêng. Trường hợp A12 xác định người đã tham gia nhưng không tiết lộ hồ sơ: `{alreadyMember:true}`; 404 cho ngoài group. Mẫu nhập đăng ký/login/nhóm/admin còn lại theo TV1 §6.3 về **giá trị minh họa**; khi thử thay mọi `"uuid"` bằng UUID fixture; schema/route/mã ở bảng này thắng (nhất là A08/A12/A22/A25). Lệnh A29 khi đã DEACTIVATED có thể trả tác động rỗng (A25 cùng trạng thái trả 200, không chuyển hai lần).

### 5.2. Danh sách, kho và inbox

**Định nghĩa bằng tham chiếu có override:** TV2 §6.2–6.4 là schema/fixture của S01–11/I01–11/N01–03 (gồm từng filter, giới hạn, success mẫu và lỗi cho mỗi operation), trừ: Error theo §5 (đổi `error.fields[k]` sang phần tử `fieldErrors`), tất cả quyền/cookie H1/H5; `expectedLotVersion` của body I05/I09 đổi tên `expectedVersion` (I06/I07/I08 alloc giữ nguyên); collection page theo §5. `foodId=null` trong mẫu ManualLot TV2 chỉ cho nội dung tự do được đánh dấu **khi chỉnh/đối soát lô nhập từ danh sách**, không dùng cho lệnh nhập tay mới: I04 bắt `foodId` ACTIVE theo ST-16, thay fixture ManualLot bằng foodId `10000000-0000-4000-8000-000000000005`; tên lưu phải khớp chuẩn hoặc tên hiển thị do server chiếu, không tính nếu chưa map. I02 trả mốc `capturedAt` và `businessDate` trong body thêm vào LotView để hiện thời điểm; I05 trả tương tự. `S00` preview có type riêng. Việc gắn cờ nội dung áp dụng khi dòng tự do được phép ghi, không thế chỗ validate đơn vị/food của I04.

| Mã · operationId | Method/path | Input → success · quyền, khác biệt và ghi | UI |
|---|---|---|---|
| S01 `listLists` / S02 `getList` | GET `L` / `L/{listId}` | Filter/page / item filter → 200 Page hoặc ShoppingListView; scope read. S02 polling 2s, 404 list ngoài/ẩn; đọc. | 05/06 |
| S03 `createList` / S04 `updateList` / S05 `hideList` | POST `L` / PATCH `L/{listId}` / POST `L/{listId}/hide` | Scope ghi · CreateList/EditList/ListVersion+confirmed → 201 ListWriteResult /200 ListWriteResult /200 HiddenResult; version+audit; 422 kỳ/lượng/đơn vị, 409 stale, không thay mua. | 05/06 |
| S06 `addItem` / S07 `updateItem` / S08 `hideItem` | POST `L/{listId}/items` / PATCH `L/{listId}/items/{itemId}` / POST `L/{listId}/items/{itemId}/hide` | Scope ghi · AddItem/EditItem/ItemVersion+confirmed → 201/200/200 ItemWriteResult; 409 stale, dòng đã mua/khóa nguồn trùng; tăng list/item và tính trạng thái. | 06 |
| S00 `previewListScopeChange` **[BT-R03]** / S09 `changeListScope` | POST `L/{listId}/scope-preview` / POST `L/{listId}/scope` | H1 authorizeShare, chưa purchase. `{targetScopeId}` → 200 `{listId,version,targetScopeId,detachItems:[{itemId,enteredName,quantity,unitId}]}`; / ChangeScope → 200 ScopeWriteResult; 409 `PURCHASE_SCOPE_LOCKED`/version; 422 `DETACH_CONFIRMATION_REQUIRED` nếu còn dòng và chưa xác nhận; S00 không ghi, S09 TX-05. | 06 |
| S10 `assignItem` | PUT `L/{listId}/items/{itemId}/assignee` | Member có quyền ghi group · AssignItem → 200 ItemWriteResult; null gỡ, 422 invalid assignee, 409 stale, thông báo + assignment nguyên tử; không cấm người khác mua. | 06 |
| S11 `confirmPurchase` | POST `L/{listId}/purchases` | Scope ghi, list đúng ID · PurchaseCommand + key → 201/200 replay ChangeReceipt; 422 hạn/lượng/vượt; 409 version/key; TX-01. | 07 |
| I01 `listLots` / I02 `getLot` / I03 `getStorageGuide` | GET `S/lots` / `S/lots/{lotId}` / `S/lots/{lotId}/storage-guide` | Scope đọc · LotFilter/page / — / — → 200 Page/LotView/StorageGuide; không đổi kho, 404 ngoài quyền. | 08/10 |
| I04 `addLot` / I05 `editLot` | POST `S/lots` / PATCH `S/lots/{lotId}` | Scope ghi · ManualLot+key / EditLot → 201/200 replay ChangeReceipt /200 LotView; 422 hết hạn thiếu xác nhận/lý do hoặc food không chuẩn; 409 stale; kho+version/task. | 08 |
| I06 `previewUse` / I07 `confirmUse` | POST `S/use-preview` / POST `S/uses` | Scope đọc/ghi · UseNeed / UseCommand+key → 200 UseProposal /201/200 replay ChangeReceipt. Chỉ I07 TX-02; 409 version/key, 422 không đủ/hết hạn; không trừ nửa chừng. | 09 |
| I08 `discard` / I09 `correct` | POST `S/discards` / POST `S/corrections` | Scope ghi · DiscardCommand/CorrectionCommand + key → 201/200 replay ChangeReceipt; 422 reason hoặc lượng; 409 version/key; TX-02 riêng loại. | 09 |
| I10 `getChange` / I11 `listLotChanges` | GET `S/stock-changes/{changeId}` / `S/lots/{lotId}/changes` | Scope đọc · —/page → 200 ChangeReceipt/Page; 404 ngoài quyền kể cả receipt cũ, lịch sử không bị xóa. | 08/09 |
| N01 `listInbox` / N02 `markNotificationRead` / N03 `openNotification` | GET `/notifications` / PUT `/notifications/{notificationId}/read` / GET `/notifications/{notificationId}/target` | Recipient phiên + target guard H1 · filter/page / — / — → 200 Page<InboxEntry>/ReadResult/NotificationTarget; N02 write-once readAt; 404 khi không còn quyền đích. | 10 |

`ShoppingService.previewListScopeChange(caller,scopeId,listId,targetScopeId):ScopeChangePreview` mới; mô phỏng điều kiện S09 dưới snapshot không ghi; hủy chỉ dọn preview. Ví dụ gửi target scope như S09, response có dòng 200 g cần tách, S09 dùng version đã xem; 409 nếu có mua xen vào, không tách nửa chừng. Phần mua lấy fixture `PurchaseCommand` và `ChangeReceipt` TV2 §6.4: `201` trước, `200` cùng body/IDs khi key giống; sau đó S02 hiển thị 200 g Chưa mua. Khi I07 một lô stale, lỗi `{"code":"VERSION_CONFLICT","message":"Kho đã thay đổi. Tải lại đề xuất trước khi xác nhận.","correlationId":"demo-use"}`; lỗi nghiệp vụ lượng/expiry là 422, không thay HTTP 409.

### 5.3. Tra cứu, gợi ý và bộ sưu tập

**DTO:** `RecipeSummary{recipeId,recipeVersionId,title,baseServings,status,sourceKind,coverageRatio:Qty?,canCookNow:Boolean?,ingredients:IngredientCheck[]}`. `IngredientCheck{foodId:Id,standardUnitId:Id,foodName,unitLabel,requiredQuantity:Qty?,availableQuantity:Qty?,missingQuantity:Qty?,availability:ENOUGH|INSUFFICIENT|UNKNOWN}`; trường null khi không đủ dữ liệu, không 0 giả. `RecipeView` thêm `servings,steps:String[],cookDate,inventoryCheckStatus:COMPLETED|FAILED,inventoryVersion:V?,capturedAt:Instant?,warnings:String[]`. `RecipeSearchView=Page<RecipeSummary> + {inventoryCheckStatus,inventoryVersion?,warnings[]}`. `SuggestCommand{dinerIds:Id[1..100],servings:Qty>0,cookDate?:Date,prioritizeExpiry:Boolean=false,preferFoodIds?:Id[],excludeFoodIds?:Id[],additionalRules?:[{ruleId,strength:HARD|SOFT}]}`; các mảng optional mặc định `[]`, mỗi mảng ≤100 không trùng; cookDate mặc định ngày hiện tại, không trước hôm nay. `SuggestionView{requestId:Id?,sourceKind:AI|FALLBACK|null,usedFallback:Boolean,resultCode:OK|EMPTY_INVENTORY|NO_MATCH,inventoryVersion:V,capturedAt,cookDate,candidates:[{candidateId,sourceKind,title,baseServings,servings,steps,ingredients,reason:Name?,checkedAt}],warnings:String[]}`. Chỉ ứng viên ACCEPTED ở response (không trả profile grant stamp/rejected/raw payload). `SavedRecipe{recipeId,recipeVersionId,scopeId,title}`; `FlagView{recipeId,marked:Boolean,version:V?}` (profile V khi favorite, null nếu cờ scope chưa có). `CollectionItem{recipeId,recipeVersionId,title,status,marked,version:V?}`. Không tạo bản sao chỉ vì favorite.

| Mã · operationId | Method/path | Quyền · input → success; lỗi và ghi | UI |
|---|---|---|---|
| R1 `searchRecipes` | GET `R` | Scope đọc · q,foodIds? (CSV UUID ≤100),useInventory?=false,servings? (nếu không có dùng khẩu phần gốc từng món),cookDate?,page → 200 RecipeSearchView; 503 nguồn kho khi filter dựa kho, rỗng E1; chỉ đọc. | 13 |
| R2 `getRecipe` | GET `R/{recipeId}` | Scope đọc · servings?,cookDate? → 200 RecipeView; 404 ngoài quyền/không dùng mới nếu ngừng, chỉ đọc; từ plan lấy dish/projection qua D3 để thấy lịch sử chính xác, không ép GET bản active. | 13 |
| R3 `suggestRecipes` | POST `R/suggestions` | Scope `AI_SUGGEST` · SuggestCommand → 200 SuggestionView, kể cả fallback/rỗng; 422 `DINER_CONSTRAINTS_UNAVAILABLE`, 429, 503 nguồn; không key, chỉ metadata H4/SQ-11. | 14 |
| R4 `saveCandidate` | POST `R/saved-candidates` | Caller đã yêu cầu/còn quyền · `{candidateId,confirmed:true}` → 201 SavedRecipe; 200 cùng owner/candidate; 422 `RECIPE_UNAVAILABLE`/grant, 404 ngoài quyền; TX riêng, chỉ personal. | 14/15 |
| R5 `listRecipeCollection` | GET `R/collection` | Scope/recipe đọc · kind=FAVORITE hoặc POPULAR, recipeId?, page → 200 Page<CollectionItem>; favorite theo account, popular theo scope. Nếu có recipeId, kiểm quyền recipe và trả đúng trạng thái đích (kể cả false/chưa cờ); version là profile hoặc version cờ/null theo FlagView. Không có filter thì chỉ liệt kê món đã đánh dấu; rỗng hợp lệ, ngoài quyền 404. | 15 |
| R6 `setRecipeFavorite` | PUT `R/{recipeId}/favorite` | Phiên + quyền recipe · `{marked:Boolean,expectedVersion:V}` (profile) → 200 FlagView; 409 stale, no toggle; favorite không thêm scope vào khóa. | 13/15 |
| R7 `setRecipePopular` | PUT `R/{recipeId}/popular` | Scope ghi + quyền recipe · `{marked:Boolean,expectedVersion:V?}` → 200 FlagView; 409 stale, khóa `(scope,recipe)`, không thay favorite. | 13/15 |

UI-14 trước hoặc sau submit không nhận phán đoán của provider. Xem chi tiết **candidate** bằng dữ liệu đã hậu kiểm trong kết quả UI-14; không biến candidateId thành recipeId hay link GET R2. UI hạn chế lưu cache kết quả; mở lại context dùng yêu cầu mới; mọi lệnh save/plan recheck H4. Fixture (nhánh dự phòng do timeout, cần 500 g, có 200 g; cửa sổ và thời gian UTC hợp lệ):

```json
{
  "request":{"dinerIds":["20000000-0000-4000-8000-000000000002"],"servings":"2","cookDate":"2026-11-20","prioritizeExpiry":true},
  "response":{"requestId":"30000000-0000-4000-8000-000000000001","sourceKind":"FALLBACK","usedFallback":true,"resultCode":"OK","inventoryVersion":5,"capturedAt":"2026-11-20T03:04:00Z","cookDate":"2026-11-20","candidates":[{"candidateId":"30000000-0000-4000-8000-000000000002","sourceKind":"FALLBACK","title":"Cà chua nướng","baseServings":"2","servings":"2","steps":["Rửa, cắt và nướng cà chua."],"ingredients":[{"foodId":"30000000-0000-4000-8000-000000000003","standardUnitId":"30000000-0000-4000-8000-000000000004","foodName":"Cà chua","unitLabel":"g","requiredQuantity":"500","availableQuantity":"200","missingQuantity":"300","availability":"INSUFFICIENT"}],"reason":"Dùng 200 g cà chua sắp hết hạn","checkedAt":"2026-11-20T03:04:00Z"}],"warnings":["Chế độ dự phòng"]},
  "error":{"code":"DINER_CONSTRAINTS_UNAVAILABLE","message":"Chưa thể xác minh ràng buộc của đủ người ăn. Kiểm tra quyền và hồ sơ rồi gửi lại.","correlationId":"demo-ai"},
  "save":{"candidateId":"30000000-0000-4000-8000-000000000002","confirmed":true},
  "markPopular":{"marked":true,"expectedVersion":null}
}
```

R1 rỗng = page items `[]` + inventoryCheckStatus phù hợp; R2 demo có/thiếu như `ingredients` trên, `sourceKind=CURATED`, đủ quyền; R4 retry trả cùng `recipeId`/revision cá nhân; R5 popular nhóm B rỗng khi chỉ đặt nhóm A; R6/R7 stale dùng 409 `VERSION_CONFLICT` và reload R5/A05. Không dùng body ví dụ có title/ingredients trong A.5.1 TV3.

### 5.4. Kế hoạch, sinh danh sách và báo cáo

**DTO:** `MealPlanWrite{planType:DAY|WEEK,startDate,endDate,slots:[{mealDate,mealType:BREAKFAST|LUNCH|DINNER|SNACK,dishes:[{dishId?:Id,recipeVersionId:Id?,candidateId:Id?,servings:Qty}]}]}`; ít nhất một slot có món, ngày trong kỳ, unique ngày/buổi. Khi tạo bỏ `dishId`/status, mặc định DRAFT. PUT thêm `expectedVersion,status:DRAFT|CONFIRMED`; `dishId` chỉ được tham chiếu món cũ của chính plan. `MealPlanSummary{planId,scopeId,planType,startDate,endDate,status,version}`; `MealPlanView` thêm `isHidden,slots` (dishes có ID, title/source, servings, `usableForNew:Boolean`; nếu lịch sử thì chỉ chiếu thông tin phục vụ xem). `RequirementsView{planId,planVersion,inventoryVersion,asOf,businessDate,lines:ShortageLine[],warnings:String[]}`. `ShortageLine{foodId,needDate,standardUnitId,requiredQuantity,allocatedQuantity,missingQuantity,proposedPurchaseQuantity}` (phần tính có thể nhiều hơn 6 số lẻ; đề nghị luôn theo H2). `TargetSelection` phân biệt `NEW{mode,newList:{name,periodType,startDate,endDate}}` và `MERGE{mode,targetListId}`; không có fields của mode còn lại. `ShortagePreview{planId,target,lines,changes:[{action:CREATE|UPDATE|HIDE|NO_CHANGE,listId:Id?,itemId:Id?,foodId,needDate,standardUnitId,before:Qty?,after:Qty?}],warnings:String[],snapshot:{planVersion,inventoryVersion,businessDate,targetListVersion:V?,sourceListVersions:[{listId,version}]},previewFingerprint}`; `null` list/item cho chưa tồn tại, `after:null` khi HIDE (không đổi lượng lịch sử), warnings không lộ đối tượng ngoài scope. `GenerationReceipt{generationId,resultCode:UPDATED|NO_SHORTAGE,listId:Id?,committedAt}` không nhận `changedItemIds`.

`ReportFilter`: fromDate/toDate bắt buộc, `categoryId?,unitId?,reportType=ALL|PURCHASED|USED|EXPIRED_DISCARD|OVERDUE,bucket=DAY|WEEK|MONTH` (mặc định ALL/MONTH; WEEK tuần bắt đầu thứ Hai, nội suy từ ngày địa phương, bucket `periodStart:Date` đề xuất). `ReportView{scopeId,fromDate,toDate,asOf,hasPeriodData:Boolean,purchases:Bucket[],used:Bucket[],expiredDiscard:Bucket[],overdueStillInStock:OverdueRow[],otherMovements:(Bucket+{type:MANUAL_IN|OTHER_DISCARD|CORRECTION})[],warnings:String[]}`; `Bucket{foodId:Id?,name,categoryId:Id,standardUnitId:Id?,unitId:Id,quantity:Qty,periodStart:Date}`; unitId là đơn vị thực của số đã báo (bằng standardUnitId nếu quy đổi được, fallback giữ unit gốc và standardUnitId=null). `OverdueRow{lotId,foodId:Id?,categoryId,expiryDate,standardUnitId:Id?,unitId,remainingQuantity}`. Chỉ trả các mảng được chọn, mảng khác rỗng và UI không diễn giải là số 0; `hasPeriodData` cho **phát sinh trong kỳ của tab chọn**, tab OVERDUE không có phát sinh trong kỳ theo định nghĩa; bảng quá hạn ở `asOf`. `quantity` mua/dùng/lãng phí là độ lớn, correction có dấu.

| Mã · operationId | Method/path | Quyền · schema → success; lỗi/ghi | UI |
|---|---|---|---|
| D1 `listMealPlans` / D3 `getMealPlan` | GET `P` / `P/{planId}` | Scope đọc · startDate/endDate/status/page / — → 200 Page<MealPlanSummary>/MealPlanView; 404 ẩn/ngoài quyền; chỉ đọc. | 11 |
| D2 `createMealPlan` / D4 `replaceMealPlan` | POST `P` / PUT `P/{planId}` | Scope ghi · MealPlanWrite / kèm `expectedVersion,status` → 201/200 MealPlanView; 422 nguồn/servings/kỳ, 409 version; chỉ plan+bữa+món, không kho. | 11 |
| D5 `hideMealPlan` / D6 `getPlanRequirements` | DELETE `P/{planId}` / GET `P/{planId}/requirements` | Scope ghi / đọc · `?expectedVersion=...` / — → 204/200 RequirementsView; 409 stale / 422 `UNCONVERTIBLE_INGREDIENT` hoặc H4; chỉ D5 ẩn, giữ lịch sử, không giữ chỗ. | 11/12 |
| E1 `previewMissingGeneration` | POST `P/{planId}/missing-preview` | Có quyền ghi scope, plan và đích · TargetSelection → 200 ShortagePreview; 422 không quy đổi/invalid target, 404 ngoài; read-only. | 12 |
| E2 `confirmMissingGeneration` | POST `P/{planId}/missing-generations` | Quyền hiện tại H3 · `{target,snapshot,previewFingerprint,confirmed:true}` + key → 201 UPDATED mới, 200 NO_SHORTAGE mới hoặc replay; 409 `PREVIEW_CHANGED`/key, 422 nguồn; TX-03 delta **cả** tập rỗng. | 12 |
| F1 `getFoodReport` | GET `S/reports/food` | Scope đọc · ReportFilter → 200 ReportView; 422 khoảng sai, 503 `REPORT_SOURCE_UNAVAILABLE` khi repo `QUERY_FAILED`; không ghi. | 16 |

Fixture E2 đã xem bản mới khi 200 g thiếu biến thành 0; fingerprint minh họa đúng **dạng** `sha256:<64 hex>`, không được coi là hash đã tính cho fixture. Bản preview tương ứng có `changes` HIDE cho dòng mở 200 g, `target` giống input, `lines` có proposed=0. Nếu user gửi fingerprint của bản trước nhập thêm, 409 `PREVIEW_CHANGED`; UI gọi E1 rồi so và yêu cầu xác nhận lại, không tự sinh xác nhận mới.

```json
{
  "confirm":{"target":{"mode":"MERGE","targetListId":"40000000-0000-4000-8000-000000000002"},"snapshot":{"planVersion":2,"inventoryVersion":19,"businessDate":"2026-11-20","targetListVersion":3,"sourceListVersions":[{"listId":"40000000-0000-4000-8000-000000000002","version":3}]},"previewFingerprint":"sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","confirmed":true},
  "receipt":{"generationId":"40000000-0000-4000-8000-000000000003","resultCode":"NO_SHORTAGE","listId":null,"committedAt":"2026-11-20T03:05:00Z"},
  "error":{"code":"PREVIEW_CHANGED","message":"Kế hoạch, kho hoặc danh sách đã thay đổi. Xem lại phần thiếu.","correlationId":"demo-gen"}
}
```

Ví dụ D2 ngày 20/11 slot DINNER dùng `recipeVersionId="74af29d0-a384-4a41-a713-262fe3cb08d0", candidateId=null, servings="2"` như TV4 §4.4 **bỏ status**; 201 DRAFT version=1; PUT bộ đó + `status:"CONFIRMED",expectedVersion:1` → 200 version=2; stale 409. D5 dùng query version, không If-Match. F1 query `?fromDate=2026-11-01&toDate=2026-11-30&bucket=MONTH`; ví dụ mua 500 g, USE 200 g, bỏ do hết hạn 100 g, correction +50 g, số dư 250 g; mốc `asOf` sau hạn:

```json
{
  "scopeId":"40000000-0000-4000-8000-000000000001","fromDate":"2026-11-01","toDate":"2026-11-30","asOf":"2026-11-22T03:00:00Z","hasPeriodData":true,
  "purchases":[{"foodId":"30000000-0000-4000-8000-000000000003","name":"Cà chua","categoryId":"40000000-0000-4000-8000-000000000004","standardUnitId":"30000000-0000-4000-8000-000000000004","unitId":"30000000-0000-4000-8000-000000000004","quantity":"500","periodStart":"2026-11-01"}],
  "used":[{"foodId":"30000000-0000-4000-8000-000000000003","name":"Cà chua","categoryId":"40000000-0000-4000-8000-000000000004","standardUnitId":"30000000-0000-4000-8000-000000000004","unitId":"30000000-0000-4000-8000-000000000004","quantity":"200","periodStart":"2026-11-01"}],
  "expiredDiscard":[{"foodId":"30000000-0000-4000-8000-000000000003","name":"Cà chua","categoryId":"40000000-0000-4000-8000-000000000004","standardUnitId":"30000000-0000-4000-8000-000000000004","unitId":"30000000-0000-4000-8000-000000000004","quantity":"100","periodStart":"2026-11-01"}],
  "overdueStillInStock":[{"lotId":"40000000-0000-4000-8000-000000000005","foodId":"30000000-0000-4000-8000-000000000003","categoryId":"40000000-0000-4000-8000-000000000004","expiryDate":"2026-11-21","standardUnitId":"30000000-0000-4000-8000-000000000004","unitId":"30000000-0000-4000-8000-000000000004","remainingQuantity":"250"}],
  "otherMovements":[{"type":"CORRECTION","foodId":"30000000-0000-4000-8000-000000000003","name":"Cà chua","categoryId":"40000000-0000-4000-8000-000000000004","standardUnitId":"30000000-0000-4000-8000-000000000004","unitId":"30000000-0000-4000-8000-000000000004","quantity":"50","periodStart":"2026-11-01"}],"warnings":[]
}
```

### 5.5. Dữ liệu nền, kiểm duyệt và giám sát

Tất cả hàng ADMIN ACTIVE kể cả GET detail. **Không** `Idempotency-Key` ở nhóm này; no automatic POST retry. Giữ DTO danh mục/case theo TV5 API §3.1–3.9 với thay thế: `expectedVersion`, `version` (không `versionNo`), `pageSize`, path và mã ở đây; bỏ `ref.id` trong body create/update vì path xác định object (preview có `targetId?`); `preview` lỗi tiêu chí trả **422 chuẩn** thay vì `200.errors` (hợp lệ trả 200 tác động). `CatalogRecordDetail` là `ref:{type,id},code,name,status,version,referenceCount` + trường type: category/food storageGuide?, food categoryId/safetyReviewed; unit dimensionCode; conversion `fromUnitId,toUnitId,factor,revisionNo` (status chiếu enabled); dietary-rule `ruleKind,allergenFoodId?,allergenCategoryId?,evaluatorKey?` là allowlist mã điều kiện, không chương trình tự nhập. `CatalogChangeCommand`: trường type trong TV5 §3.2 + đặt theo loại trên; conversion khi update chỉ thay factor bằng revision mới, không đổi from/to; `code/name` của conversion hiển thị dẫn xuất từ unit, **không** cột trùng, không bắt body. Thông tin hướng dẫn/tham khảo không ghi hạn lô; mã định danh tạo mới không đổi nghĩa bản đang dùng. Mọi thao tác thay dữ liệu chuẩn tăng version liên quan và audit.

`RecipeDraft{title,baseServings,ingredients:[{foodId,quantity,conversionId}],steps:[{stepNo,instruction}],ruleTags:[{ruleId,assessment:CONTAINS|COMPATIBLE|INCOMPATIBLE}]}` (mỗi tập tối đa 100, ingredient/steps ≥1; stepNo unique, instruction 1–2000; thiếu thẻ không là an toàn). `RecipeLibrarySummary{recipeId,title,currentRevisionId,revisionNo,status,version}`; `RecipeVersionView` thêm `createdAt,baseServings,ingredients,steps,ruleTags` theo draft; `RecipeLibraryDetail=RecipeVersionView + {referenceCount,revisions:[{recipeVersionId,revisionNo,createdAt}]}` (chỉ CURATED). GET list q/status/page, detail optional `revisionId` thuộc recipe. `ModerationCaseDetail` như TV5 §3.6 (`submittedBy` là mã, không hồ sơ), version và `targetVersion`; `ModerationDecision{expectedVersion,decision:APPROVED|STANDARDIZED|REJECTED,standard:{type:FOOD|UNIT|DIETARY_RULE,id}?,reason?:String≤500}`; STANDARDIZED bắt standard đúng loại/active; REJECTED bắt lý do; các trường không áp dụng null/omitted. So targetVersion từ case và row hiện tại, không cho client tự đổi để bỏ qua guard. Nếu target đã thay, tải lại case/so snippet; quyết định khóa theo target version gắn cờ, case không tự đóng và có thể được gắn lại khi nguồn thay đổi bằng nghiệp vụ nguồn, không nút ép thắng version.

`MonitoringFilter{from,to,severity?,subsystem?,page,pageSize}` (timestamp, `from<to`, tối đa 31 ngày, lọc alert), `MonitoringSnapshot{generatedAt,metrics:Metric[],ai:AiStats,reminder:RunStats,alerts:Page<AlertSummary>?}`. `Metric{code,value:Qty?,unit,status:AVAILABLE|EMPTY|MISSING,lastCollectedAt:Instant?,source}`; sample p95 nearest-rank và tỷ lệ lỗi `ERROR/total` (unit ratio, UI ×100); không mẫu null. `AiStats{status,requests:Int?,fallbackRequests:Int?,rate:Qty?,lastCollectedAt:Instant?}`; missing theo H4. `AlertSummary{alertId,subsystem,severity,summary,status:OPEN|ACKNOWLEDGED|RESOLVED,version,occurredAt}`; `AlertDetail{alert:AlertSummary,actions:[{actionId,note,verificationEvidence?,createdAt}],affected:{runId:Id?,lotCount:Int?,retryStatus:String?}}`; `AlertActionCommand{expectedVersion,note:String 1..2000,newStatus:ACKNOWLEDGED|RESOLVED|null,verificationEvidence?:String≤2000}`; null chỉ note, evidence bắt buộc khi resolve. Đọc chỉ projection đã lọc.

| Mã · operationId | Method/path | Input → success · lỗi/side effect | UI |
|---|---|---|---|
| C01 `listCatalog` / C02 `getCatalogRecord` | GET `AD/catalog/{type}` / `AD/catalog/{type}/{id}` | q/status/categoryId/dimensionCode/page / — → 200 Page<CatalogRecordDetail>/detail; type ∈ category/food/unit/conversion/dietary-rule; 404 type/id. | 17 |
| C03 `previewCatalogChange` | POST `AD/catalog/{type}/preview` | CatalogChangeCommand + `targetId?,expectedVersion?` → 200 `{referenceCount,newRevision,canDelete,warnings[]}`; 422 sai đại lượng/hệ số, 409 version; không ghi. | 17 |
| C04 `createCatalogRecord` / C05 `updateCatalogRecord` | POST `AD/catalog/{type}` / PUT `AD/catalog/{type}/{id}` | CatalogChangeCommand / + expectedVersion → 201/200 CatalogRecordDetail; 409 `DUPLICATE_CODE`/version; 422 reference/unit; TX-05, conversion revision mới và tắt cũ. | 17 |
| C06 `deactivateCatalogRecord` / C07 `deleteCatalogRecord` | POST `AD/catalog/{type}/{id}/deactivate` / DELETE `AD/catalog/{type}/{id}` | `{expectedVersion,reason}` / `?expectedVersion=...` (xác nhận tại UI) → 200 detail/204; 409 stale/REFERENCED xóa, giữ lịch sử; ghi audit. | 17 |
| C08 `listLibraryRecipes` / C09 `getLibraryRecipe` | GET `AD/recipes` / GET `AD/recipes/{recipeId}` | Filter + page / revisionId? → 200 Page<RecipeLibrarySummary> / RecipeLibraryDetail; 404 không CURATED/không thấy revision, chỉ đọc. | 17 |
| C10 `previewLibraryRecipe` | POST `AD/recipes/preview` | RecipeDraft + `targetId?,expectedVersion?` → 200 `{valid:true,normalizedIngredients:[{foodId,quantity,conversionId,standardUnitId}],warnings:[]}`; sai nguyên liệu/đơn vị 422; không ghi. | 17 |
| C11 `publishLibraryRecipe` / C12 `publishLibraryRevision` | POST `AD/recipes` / POST `AD/recipes/{recipeId}/revisions` | RecipeDraft / + expectedVersion → 201 RecipeVersionView; 409 version/UQ, 422 draft/active thay đổi; validation trong TX như SQ-14c. | 17 |
| C13 `deactivateLibraryRecipe` / C14 `deleteLibraryRecipe` | POST `AD/recipes/{recipeId}/deactivate` / DELETE `AD/recipes/{recipeId}` | `{expectedVersion,reason}` / query expectedVersion (xác nhận UI) → 200 RecipeLibrarySummary/204; 409 REFERENCED/version; H4/BR-09, audit. | 17 |
| M01 `listModerationCases` / M02 `getModerationCase` | GET `AD/moderation-cases` / GET `AD/moderation-cases/{caseId}` | status=PENDING mặc định, targetType?,from/to?,page / — → 200 Page<ModerationCaseView> (createdAt ASC,id)/ModerationCaseDetail; không trả hồ sơ raw. | 18 |
| M03 `decideModerationCase` | POST `AD/moderation-cases/{caseId}/decision` | ModerationDecision → 200 ModerationCaseDetail; 409 `CASE_ALREADY_PROCESSED`/`TARGET_CHANGED`/version, 422 `STANDARD_REQUIRED`/`REASON_REQUIRED`/`DIMENSION_MISMATCH`; SQ-14d. | 18 |
| O01 `getMonitoringDashboard` / O02 `getMonitoringAlert` | GET `AD/monitoring/dashboard` / GET `AD/monitoring/alerts/{alertId}` | MonitoringFilter / — → 200 MonitoringSnapshot/AlertDetail; 422 kỳ sai, 403 không admin, 404 alert không thấy; nguồn riêng MISSING. | 20 |
| O03 `recordAlertAction` | POST `AD/monitoring/alerts/{alertId}/actions` | AlertActionCommand → 200 AlertDetail; 409 VERSION_CONFLICT, 422 `EVIDENCE_REQUIRED`/invalid transition; SQ-16b, version+1 cho ghi chú. | 20 |

Ví dụ danh mục: preview conversion `{fromUnitId,toUnitId,factor:"1000"}` với ID active → `referenceCount:128,newRevision:true,canDelete:false`, lưu update với version hiện hành → 200 revision mới, lỗi 422 `DIMENSION_MISMATCH` nếu kg→gói. M03 ví dụ `expectedVersion:1,decision:STANDARDIZED,standard:{type:FOOD,id:<UUID>}`; nếu handler false trả 409 `TARGET_CHANGED`, không update case. C08 ví dụ `?q=cà&page=1&pageSize=20` → Page chứa `libraryEntry`; C09 `GET` đúng ID → `libraryDetail`; revision khác recipe hoặc id riêng 404 cùng mẫu `NOT_FOUND`. O03 `note` chỉ ghi chú: nextStatus null, response status OPEN version 3 nếu trước là OPEN v2; nếu đổi `newStatus` thành RESOLVED vẫn không có evidence → 422, v2 không đổi trong tình huống độc lập.

```json
{
  "libraryEntry":{"recipeId":"50000000-0000-4000-8000-000000000001","title":"Cà chua nướng","currentRevisionId":"50000000-0000-4000-8000-000000000002","revisionNo":1,"status":"ACTIVE","version":1},
  "libraryDetail":{"recipeId":"50000000-0000-4000-8000-000000000001","title":"Cà chua nướng","currentRevisionId":"50000000-0000-4000-8000-000000000002","revisionNo":1,"status":"ACTIVE","version":1,"createdAt":"2026-11-18T01:00:00Z","baseServings":"2","ingredients":[{"foodId":"30000000-0000-4000-8000-000000000003","quantity":"500","conversionId":"50000000-0000-4000-8000-000000000003"}],"steps":[{"stepNo":1,"instruction":"Rửa, cắt và nướng cà chua."}],"ruleTags":[],"referenceCount":1,"revisions":[{"recipeVersionId":"50000000-0000-4000-8000-000000000002","revisionNo":1,"createdAt":"2026-11-18T01:00:00Z"}]},
  "recordNote":{"expectedVersion":2,"note":"Đã đối chiếu lượt chạy, tiếp tục theo dõi.","newStatus":null},
  "missingAiStats":{"status":"MISSING","requests":null,"fallbackRequests":null,"rate":null,"lastCollectedAt":"2026-11-19T12:00:00Z"},
  "error":{"code":"EVIDENCE_REQUIRED","message":"Nhập bằng chứng kiểm tra trước khi đánh dấu đã giải quyết.","fieldErrors":[{"field":"verificationEvidence","code":"REQUIRED","message":"Bắt buộc khi giải quyết cảnh báo."}],"correlationId":"demo-admin"}
}
```

Các mã gộp trong bảng là operation độc lập theo thứ tự, không có method/path chung hai ID. INT-01/transaction/ports không lẫn chỉ mục HTTP. Không có `openapi.yaml` dùng làm nguồn hợp đồng của bản này.

<a id="ui"></a>
## 6. Giao diện và chuyển màn hình

**Chuẩn dùng chung (slide 05):** mỗi màn có tiêu đề nhiệm vụ, scope dạng chữ trong shell người dùng, một hành động chính; admin dùng nav riêng trên cùng web, không hiển thị thanh kho. Nhãn theo Glossary, định lượng luôn đi kèm đơn vị. Nhãn hiển thị với focus rõ, dùng text bên cạnh màu, ưu tiên đọc/trỏ bàn phím; lỗi dưới field, vùng trạng thái thông báo cập nhật, đưa focus vào lỗi/hộp xác nhận và trả focus khi đóng. Mục tiêu 16px, tương phản chữ thường ≥4.5:1, vùng chạm đủ rộng (đề xuất 44px cho thao tác đi chợ). Desktop hiển thị bảng & panel; ≤600px dùng cột xếp và nút xác nhận cuối form, không bắt cuộn ngang để mua. Không thêm framework/UI app native. Mọi màn: tải lần đầu có placeholder, rỗng có hành động phù hợp, lỗi đọc có “Thử tải lại”, mất quyền dọn dữ liệu, xung đột không reset trắng form nếu còn quyền (hiển thị bản mới để so), đang ghi khóa nút, chỉ báo thành công theo response sau commit. Các chỉ tiêu này là thiết kế, chưa kiểm trợ năng/use-time trên UI chạy.

### 6.1. 20 nhóm màn hình: bố cục và control → operation

| UI / bố cục từ trên xuống | Input / nút · API và kết quả · lỗi và khôi phục |
|---|---|
| **01 Đăng ký** · hình: form danh tính → mật khẩu → Đăng ký | A01; xác nhận khớp, 409 đưa lỗi cạnh email/tên, giữ tên không giữ mật khẩu; 201 liên kết UI-02, không auto-login. |
| **02 Phiên** · hình: đăng nhập, banner hết phiên, dialog đăng xuất | A02/A03/A04; sai thông tin chung, 429 chờ; 200 USER → UI-05, ADMIN → UI-17. Logout mất mạng dọn riêng, báo “Chưa xác nhận đăng xuất trên máy chủ”. |
| **03 Hồ sơ và phạm vi** · bố cục nguồn TV1 §7.4 dùng cho phần hồ sơ, **thêm panel dưới đây** | A05–08/A26–27 + K01 tra rule, ràng buộc cứng/mềm, ghi raw chưa chuẩn kèm nhãn, xóa cần xác nhận; nút cho phép/thu hồi chỉ chính chủ, version profile; lỗi 409 tải lại, mất scope quay Cá nhân. |
| **04 Nhóm** · hình: thông tin nhóm → người đang tham gia/lời mời của tôi → thao tác trưởng nhóm | A09–18/A28. Dialog mời nhận email/username; pending không hiện kho; từ chối/hết hạn tải lời mời. Chọn và xác nhận chuyển quyền bằng A18 trước khi rời; trưởng cuối xác nhận ngừng nhóm, hủy không gửi. |
| **05 Danh sách** · TV2 §7 wireframe UI-05: kỳ ngày/tuần → lọc/sắp → bảng list → form tạo | S01/S03–05 + K01 tra food/category/conversion; thêm ≥1 dòng hợp lệ, lượng>0; không có list mời Tạo, 422 lỗi theo dòng; ẩn sau hỏi, lịch sử giữ. |
| **06 Chi tiết list** · [mockup chính TV2](ui/TV2_UI06.svg): scope/tên/kỳ → Chưa mua nhóm theo danh mục → Đã mua → phân công/chia sẻ | S02/S04–10, S00 trước S09; chọn đích và thấy dòng nguồn sẽ tách, hủy không ghi. Mua mở UI-07, không toggle. Polling khi tab hiện 2s; không đè form đang sửa, banner nếu có version mới; mạng lỗi nhãn có thể cũ. |
| **07 Xác nhận mua** · [mockup chính TV2, gồm màn hẹp](ui/TV2_UI07.svg): nhu cầu → lượng thực, hạn, vị trí, kho đích cố định → xác nhận | S11. Hạn gợi ý không tự dùng; xác nhận vượt riêng bằng `confirmExcess`; mất phản hồi giữ cùng key/body, 201/200 đều hiển thị receipt rồi S02/I02; 404 dọn hộp. **Không dùng** hình TV5 UI07-Mobile còn khung “TV2 điền”. |
| **08 Kho** · [mockup chính TV2](ui/TV2_UI08.svg): bộ lọc/tên → danh sách lô có lượng/hạn/vị trí → panel lô, nguồn | I01–05/I11; manual thêm food chuẩn; quá hạn đối soát có xác nhận+lý do; lỗi version tải lại metadata; guide có nhãn tham khảo không tự đổi hạn. Hẹp hiển thị từng lô như một hàng xếp dọc, không gộp lô. |
| **09 Biến động** · TV2 §7 UI-09: Lượng cần → FEFO/lựa lô → chọn lý do trên tab loại/correction → Xác nhận/Quay lại | I06–10. Xác nhận lượng thực, 409 refresh lô/FEFO, 422 sửa lượng/hạn/nguyên nhân; hiển thị stock snapshot mới chỉ sau 201/200 replay; không sửa lịch sử. |
| **10 Inbox** · TV2 §7 UI-10: lọc chưa đọc/loại → dòng có thời điểm → Đã đọc/Mở | N01/N02/N03; LOT → I02, ITEM → S02, lời mời → A13/A14. Rỗng khác lỗi; nếu 404 không còn đích, bỏ dữ liệu cũ, lọc lại, không “mở từ bản cache”. |
| **11 Kế hoạch** · [mockup TV4](ui/TV4_UI11.svg): ngày/tuần → bữa → nguồn món/khẩu phần → lưu nháp/xác nhận | D1–6. Chọn món từ UI-13/14 vẫn là bản nháp form; tạo D2 rồi xác nhận qua D4, PUT toàn bộ slots; stale tải kế hoạch, H4 đổi nguồn nếu ngừng; lỗi sinh không mất bản lưu. |
| **12 Thiếu & danh sách** · panel mới bên dưới **thay TV4 UI-12 và nhánh “đủ” cũ** | E1/E2, chọn NEW/MERGE, hiển thị tác động cũ/mới, không ghi trước xác nhận; version/fingerprint đổi phải xem chênh lệch; NO_SHORTAGE có thể vừa ẩn dòng nguồn, tải S02. |
| **13 Tra cứu/chi tiết** · wireframe bên dưới | R1/R2, đổi khẩu phần/date và hiển thị có/thiếu/không xác minh; rỗng đổi lọc; lỗi kho không thành 0, lịch sử đọc D3; chọn Đã nấu → I06, không tự trừ. |
| **14 Gợi ý AI** · wireframe và mockup kết quả bên dưới | A11 (chọn người), K01 (tùy chọn chuẩn), R3, R4, D2/D4 khi chính thức lưu plan tại UI-11. Không cho kết quả đang chờ/không xác minh tự lưu; 422 dọn candidate và liên kết UI-03 hướng tự cấp; 429 chờ, 503 thử lại chủ động; 200 fallback/rỗng phân biệt. |
| **15 Bộ sưu tập** · wireframe bên dưới | Tab R5 theo kind, R6 favorite actor, R7 popular scope; không rank. Version stale đọc lại; bản AI lưu về Cá nhân, nếu còn ở group chỉ thông báo liên kết chuyển scope do chính người dùng chọn. |
| **16 Báo cáo** · [bố cục TV4](ui/TV4_UI16.svg): lọc → tab mua/dùng/lãng phí → bảng quá hạn hiện tại | F1. Giữ đơn vị/nhóm tách biệt, nguồn lỗi “Chưa tải được báo cáo”; khi 200 và kỳ rỗng có nhãn “Không có phát sinh trong kỳ”; quá hạn còn tồn luôn ghi `asOf` hiện tại, không nhập chung total. |
| **17 Dữ liệu nền** · bộ hình TV5, tab UI17: tab dữ liệu/đơn vị/quy đổi/quy tắc/công thức → list → chi tiết/preview | C01–14. Preview không lưu; 422 field sai, 409 đã tham chiếu cho phép chủ động chọn Ngừng; publish recheck ACTIVE, đã ngừng vẫn nhìn revision cũ. Không auto retry POST. |
| **18 Hàng đợi kiểm duyệt** · mockup TV5: hàng chờ → đoạn gắn cờ → chọn quyết định | M01–03; encode raw text, hiển thị version/ảnh hưởng; duyệt không công khai, lỗi chuẩn hóa giữ vụ mở, 409 tải detail trước khi quyết định. |
| **19 Tài khoản** · bố cục TV1: lọc → chi tiết → hành động | A19–25/A29. **Khóa**: dialog lý do, chỉ thu hồi phiên, không hiện kế nhiệm/đóng nhóm; **Vô hiệu hóa**: preview A29, hiển thị từng nhóm/kế nhiệm/ngừng, xác nhận riêng; 409 hiện lại preview và giữ lý do, không báo thành công sớm. |
| **20 Giám sát** · bộ hình TV5, UI20: khoảng đo → nguồn đo → danh sách cảnh báo → detail/note | O01–03; hiện nguồn thiếu/mốc cuối, PARTIAL khác MISSING, 0% chỉ khi có mẫu. Giữ nguyên/Đã nhận/Đã giải quyết; hai nút sau chỉ khi transition hợp lệ, giải quyết cần bằng chứng; 409 reload, 422 giữ form. Không nút chạy INT-01/sửa kho. |

### 6.2. Panel thay thế và các wireframe mới

Ký hiệu `[Nút]`, `( )` lựa chọn, `▾` danh sách chọn. UI-13–15 có hình dựng bằng PlantUML/Salt và bản chữ tương đương cho trình xem Markdown không render; mockup kết quả AI là bố cục tĩnh, không phải HTML/prototype. Ở bản hẹp các dòng dữ liệu xuống cột có nhãn riêng, nút chính không bị che; lỗi thay phần kết quả, không hiển thị bản cũ dưới lỗi 401/404/422 consent.

**UI-03 · Các nhóm được phép dùng ràng buộc (dưới form Hồ sơ):**

```text
Hồ sơ của tôi                                      Cá nhân ▾
[Khẩu vị]  [Dị ứng]  [Ràng buộc dinh dưỡng]      [Lưu hồ sơ]

Quyền dùng ràng buộc khi kiểm tra món ăn
Chỉ hệ thống dùng để kiểm tra. Thành viên không xem hồ sơ.
Gia đình A   Chưa cho phép           [Cho phép…]
Gia đình B   Đang cho phép            [Thu hồi…]

Hộp xác nhận: Thu hồi cho Gia đình B?
Các đề nghị đang chờ sẽ không dùng quyền cũ.    [Hủy] [Thu hồi]
```

Panel ghi bằng A27, tải A26/A05 khi đổi hoặc xung đột. Rỗng “Bạn chưa tham gia nhóm”; xác nhận/thu hồi không tự sửa hồ sơ của người khác. Lưu raw constraint hiển thị “Chờ chuẩn hóa — chưa dùng để kiểm tra dị ứng”, không cho UI-14 tự bỏ người chưa có consent.

**UI-12 · Đối chiếu phần thiếu và tác động ghi:**

```text
Nguyên liệu còn thiếu — Kế hoạch 20/11       Gia đình A ▾
Kho đối chiếu 10:04 · phiên bản 19         [Tính lại]
Đích: (•) Chợ cuối tuần            ( ) Danh sách mới

Cà chua 20/11       Cần 500 g   Có 500 g   Cần mua 0 g
Thay đổi nếu xác nhận
  Chợ cuối tuần: sẽ ẩn dòng nguồn Cà chua 200 g Chưa mua.
  Giữ nguyên dòng thêm tay và dòng Đã mua.

[Quay lại, không ghi]                         [Xác nhận ẩn dòng]
```

Nếu đủ từ đầu không có dòng cũ, tiêu đề “Đủ nguyên liệu; không cần tạo danh sách” (cho phép kết thúc không gọi E2; nếu đã yêu cầu xác nhận thì 200 NO_SHORTAGE không tạo list). Khi thiếu và đổi đích, hiện song song tên cũ `Ẩn 200 g` và tên mới `Đặt 200 g`; `Hủy` bỏ preview không chạm hai bên. 409 yêu cầu E1 mới và tô dấu phần chênh, không tự gửi E2.

**UI-13 · Tra và xem công thức (hai vùng trên desktop, trang chi tiết ở hẹp):**

```plantuml
@startuml
skinparam defaultFontName Arial
salt
{
{+
Công thức | Gia đình A ▾
}
{^"Tìm và lọc"
"Tên món…           " | [Tìm]
[Chọn nguyên liệu…] | [] Theo đồ đang có
}
{+
Kết quả theo độ phủ | Công thức đang xem
Canh rau · Nấu được | Cà chua nướng
Cà chua nướng · Cần bổ sung | {[Khẩu phần 2] | [Ngày 20/11] | [Đối chiếu]}
[Xem món] | Cà chua: cần 500 g, có 200 g, thiếu 300 g
. | Hướng dẫn: 1. Rửa, cắt. 2. Nướng chín.
. | {[Đưa vào kế hoạch] | [Yêu thích] | [Đặt phổ biến]}
. | [Ghi đã dùng…]
}
}
@enduml
```

```text
Công thức                                          Gia đình A ▾
[Tìm tên món________] [Nguyên liệu ▾] [Tìm theo đồ đang có □]

a. Có thể nấu: Canh rau               [Xem]
b. Cần bổ sung: Cà chua nướng · 300 g  [Xem]

Cà chua nướng       [Khẩu phần 2] [Ngày nấu 20/11] [Đối chiếu]
Nguyên liệu          Cần          Có trong kho     Thiếu
Cà chua              500 g         200 g            300 g
Hướng dẫn            1. Rửa, cắt.  2. Nướng chín.
[Đưa vào kế hoạch]  [Yêu thích]  [Đặt phổ biến]  [Ghi đã dùng…]

Nếu kho không tải được: Có/Thiếu = Chưa xác minh. [Tải lại kho]
```

Đổi khẩu phần R2; khi chọn R6 lấy profile.version từ A05 nếu cần, R7 đọc cờ/version từ R5 (list POPULAR kèm cờ cho recipe đang xem qua query `recipeId`). Món không còn dùng mới từ D3: nhãn Lịch sử; không đưa vào plan mới. Không có kết quả: đổi bộ lọc hoặc nút mở UI-14 (không gọi AI ngầm). Chuyển dùng kho phải nhập/xác nhận FEFO.

**UI-14 · Wireframe nhập yêu cầu:**

```plantuml
@startuml
skinparam defaultFontName Arial
salt
{
{+
Gợi ý món ăn | Gia đình A ▾
}
{^"Người ăn"
[X] Tôi | [] Thành viên B | [] Thành viên C
Ràng buộc được kiểm cho tất cả người đã chọn.
}
{^"Nhu cầu"
Khẩu phần | "2       "
Ngày nấu | "20/11       "
[X] Ưu tiên nguyên liệu sắp hết hạn
[Thêm tùy chọn chuẩn…]
}
[Quay lại] | [Nhận gợi ý]
}
@enduml
```

```text
Gợi ý món ăn                                       Gia đình A ▾
Người ăn [Tôi ✓] [Thành viên B □] [Thành viên C □]
Dùng ràng buộc của tất cả người đã chọn, không bỏ người thiếu quyền.
[Khẩu phần 2]    [Ngày dự kiến nấu 20/11]
[Ưu tiên nguyên liệu sắp hết hạn ✓]
[Tùy chọn: nguyên liệu ưu tiên/tránh và quy tắc chuẩn ▾]
[Quay lại]                                    [Nhận gợi ý]
```

**UI-14 · Mockup kết quả đại diện** (fixture R3 đã hậu kiểm, desktop; bản hẹp xếp Có/Thiếu dưới Cần và đặt nút cuối):

```plantuml
@startuml
skinparam defaultFontName Arial
salt
{
{+
<b>Gợi ý món ăn</b> | Gia đình A · 2 khẩu phần
}
{^"Chế độ dự phòng · Đối chiếu kho lúc 10:04, ngày 20/11"
Dịch vụ AI chưa phản hồi. Kết quả từ thư viện nội bộ.
}
{^"Cà chua nướng · Cần bổ sung"
Ưu tiên dùng 200 g cà chua sắp hết hạn.
{#
Nguyên liệu | Cần | Có | Cần bổ sung
Cà chua | 500 g | 200 g | 300 g
}
[Mở cách nấu] | [Lưu bản cá nhân] | [Đưa vào kế hoạch]
}
Kiểm tra nhãn thực phẩm trước khi nấu.
[Sửa yêu cầu] | [Gợi ý lại]
}
@enduml
```

```text
Gợi ý món ăn                              Gia đình A · 2 khẩu phần
Chế độ dự phòng · Đối chiếu kho lúc 10:04, ngày 20/11
Dịch vụ AI chưa phản hồi. Món dưới đây từ thư viện nội bộ.
──────────────────────────────────────────────────────────────────
Cà chua nướng                                          Cần bổ sung
Ưu tiên: dùng 200 g cà chua sắp hết hạn.
                 Cần               Có              Cần bổ sung
Cà chua          500 g             200 g           300 g
[Mở cách nấu ▾]      [Lưu bản cá nhân]     [Đưa vào kế hoạch]
──────────────────────────────────────────────────────────────────
Đã đối chiếu theo thông tin khai báo. Kiểm tra nhãn trước khi nấu.
[Sửa yêu cầu]                                            [Gợi ý lại]
```

| Trạng thái UI-14 | Vùng kết quả / hành động |
|---|---|
| Loading | “Đang đối chiếu kho và kiểm tra món…”; nút gửi disabled, đổi scope/đóng sẽ bỏ response cũ. |
| 200 `OK` (AI hoặc fallback) | Nhãn đúng nguồn, mốc dữ liệu, có/thiếu và lý do; R4 hoặc mở UI-11 còn cần xác nhận riêng. |
| 200 `EMPTY_INVENTORY` / `NO_MATCH` | “Chưa có nguyên liệu khả dụng” → Kho/Tra công thức; hoặc “Không có món phù hợp với ràng buộc đã chọn” (giữ nhãn dự phòng nếu có), không đề nghị nới dị ứng. |
| 422 quyền/hồ sơ người ăn | “Chưa thể kiểm tra đủ người ăn. Người ăn có thể tự chọn cho phép trong Hồ sơ.” → UI-03 của **chính mình** hoặc hướng dẫn yêu cầu họ thao tác; không cho người gọi chỉnh hộ hay tự loại người, không trả candidate. |
| 429 / 503 / 404 | Chờ theo `Retry-After` / tải lại chủ động / dọn scope theo UF-05; không hiện lại ứng viên cũ như mới. |

**UI-15 · Bộ sưu tập:**

```plantuml
@startuml
skinparam defaultFontName Arial
salt
{
{+
Bộ sưu tập | Gia đình A ▾
}
{/
Yêu thích của tôi | Phổ biến trong Gia đình A
}
{#
Tên món | Trạng thái | Thao tác
Cà chua nướng | Đang sử dụng | {[Xem] | [Bỏ đánh dấu]}
Súp bí | Ngừng sử dụng · Lịch sử | {[Xem bản cũ] | [Bỏ đánh dấu]}
}
{^"Hộp xác nhận khi lưu từ UI-14"
Lưu món vào phạm vi Cá nhân?
[Hủy] | [Lưu bản cá nhân]
}
}
@enduml
```

```text
Bộ sưu tập                                         Gia đình A ▾
[ Yêu thích của tôi ]   [ Phổ biến trong Gia đình A ]
Cà chua nướng              Thư viện · Đang sử dụng
[Xem công thức]                         [Bỏ cờ phổ biến]
Súp bí                     Lịch sử · Ngừng sử dụng
[Xem thông tin đã lưu]                  [Bỏ yêu thích]
--- Khi lưu từ gợi ý ---------------------------------------------
Lưu “Cà chua nướng” vào phạm vi Cá nhân? [Hủy] [Lưu bản cá nhân]
```

Các dòng minh họa hai tab, không hiện nút cờ scope ở mục không có quyền. Trống yêu thích gợi mở UI-13, trống phổ biến nhắc đây là cờ nhóm, không có “top”. Lưu chỉ gửi candidate ID, sau 201/200 có liên kết personal; nếu mất mạng có thể nhấn lưu cùng candidate sau đối soát, không nhân bản. 409 tải cờ/profile theo scope; recipe ngừng chỉ bỏ cờ/đọc lịch sử được phép, không đề nghị dùng mới.

### 6.3. Sơ đồ tổng ST-00 và UF-01–06

Mũi tên trang = chuyển route; mở panel/dialog chỉ là context con, đóng trả về trang cha; `→` ở cột tại chỗ không phải route mới. Các liên kết admin không có đường đến kho người dùng.

```plantuml
@startuml
skinparam defaultFontName Arial
rectangle "UI-01 Đăng ký" as R
rectangle "UI-02 Phiên" as S
rectangle "Shell người dùng\nUI-03 Hồ sơ · UI-04 Nhóm" as U
rectangle "Danh sách\nUI-05 → UI-06 → UI-07 dialog" as L
rectangle "Kho\nUI-08 → UI-09 dialog" as K
rectangle "UI-10 Inbox" as N
rectangle "Công thức\nUI-13 · UI-14 · UI-15" as D
rectangle "Kế hoạch\nUI-11 → UI-12 panel" as P
rectangle "UI-16 Báo cáo" as F
rectangle "Shell quản trị\nUI-17 · UI-18 · UI-19 · UI-20" as A
R --> S : 201 / đăng nhập
S --> U : USER
S --> A : ADMIN
U --> L : mặc định / nav
U --> K : nav
U --> N : nav
U --> D : nav
U --> P : nav
U --> F : nav
L --> K : chứng từ mở lô
N --> K : đích lô
D --> P : chọn món
D --> K : ghi đã dùng
P --> L : kết quả có đích
A --> S : logout / 401
U --> S : logout / 401
@enduml
```

| UF · đường chính theo UI/API | Phân nhánh, hủy/khôi phục và kiểu điều hướng |
|---|---|
| **UF-01** · UI-04 A09/A12/A14 → UI-05 S03 → UI-06 S00/S09/S10 → UI-07 S11 → UI-06 S02 hoặc mở UI-08 I02 | Dialog chuyển scope thấy nguồn phải tách, hủy không gửi; dialog mua hủy không ghi. Mạng mất giữ một key, 201 **hoặc 200 replay** trở về danh sách và cập nhật tại chỗ; mua 300 còn 200; 409 đối soát trước lệnh mới. |
| **UF-02** · INT-01 R01–03 nội bộ → UI-02 login → UI-10 N01,N02/N03 → UI-08 I02; UI-20 O01 theo dõi | N02 cập nhật tại chỗ; N03 mở trang lô hiện tại cả khi hạn đã đổi/đã dùng hết, 404 dọn mục/đọc lại inbox; không UI kích hoạt nền. |
| **UF-03** · UI-03 A26/27 → UI-14 R3 → UI-13 R2 nếu recipe có route, hoặc xem panel candidate tại UI-14 → UI-11 D2/D4 → UI-12 E1/E2 → UI-06 S02 | Fallback/rỗng không tự điều hướng; thiếu consent dọn kết quả và hướng dẫn; plan vẫn có thể chọn thư viện. 201 UPDATED hay 200 replay mở list có quyền; **200 NO_SHORTAGE** hiện thông báo đủ và reload list đã ẩn dòng nếu có, không mở list rỗng. 409 xem chênh lệch rồi xác nhận mới; hủy đổi đích không ghi; lỗi sinh không hủy plan. |
| **UF-04** · UI-13/UI-11 → UI-09 I06/I07 → UI-08 I02 → UI-09 I08/I09 → UI-16 F1 | 201/200 replay cập nhật kho tại chỗ; 409 version → tải lại đề xuất; 422 thiếu/hết hạn → sửa lượng/lô rồi mới gửi, không nhận “đã dùng” chỉ vì xem. F1 tab quá hạn `asOf`, 503 thử tải, không số 0 giả. |
| **UF-05** · A16/A17 commit ở tab khác → UI-06 S02/S11 hoặc UI-10 N03/I02 từ tab cũ → A07/A08 → Cá nhân | 404 vùng/đích hoặc 403 quyền thao tác: dọn cached scope/object, nội dung form/receipt nhạy cảm và pending view; gọi A07 để phân biệt scope vẫn còn hay phải về Cá nhân. Nếu phạm vi còn hợp lệ (chỉ đối tượng không thấy) quay trang danh sách/inbox an toàn; 401 về UI-02. Không vẽ lại dữ liệu cũ. |
| **UF-06** · UI-17 C01–14 ↔ UI-18 M01–03; UI-19 A19–25/A29; UI-20 O01–03 | Ba nhánh độc lập qua nav; detail/tabs cập nhật tại chỗ, có dialog ngừng/khóa/vô hiệu hóa. Chỉ vô hiệu hóa hiện preview kế nhiệm/ngừng. Chỉ ghi chú giữ status; lỗi nguồn metrics không `0%`. 409 tải mới case/alert/impact, không tự retry action. |

<a id="truy-vet"></a>
## 7. Repository, Facade, SOLID và truy vết

### 7.1. Lý do phân lớp và các mẫu

**Repository kho (DC-02):** thay vì để UC-06/07, AI và kế hoạch tự đọc `SUM(delta)` theo biến thể, TV2 cấp `InventoryReadRepository.snapshot/getLot/balances` và `FoodInventoryRepository.appendChange/findChange` để giữ cùng kiểu, scope, revision, transaction. SQL là một implementation dùng một DB; service vẫn quản lý quyền, FEFO, dấu lượng và TX. Chi phí: fixture/fake phải mô phỏng ít nhất version, ledger và lỗi; fake không chứng minh rollback/unique của DB thật. Mẫu Repository truy cập dữ liệu, không gọi là GoF; SQL không biết UI.

**Facade (DC-03):** thay vì mỗi màn tự gọi LLM/tự xử lý fallback, UI chỉ R3 → `AIRecipeFacade.suggestRecipes`; `AIRecipeContextService` nhận H1/H2, `AIRecipeProvider.suggest` làm giao tiếp, `RecipeValidationService.validateCandidates` lọc, `RecipeRepository.findFallback` cung cấp thư viện. Nếu cần adapter, `adapters.ai` map `catalogName,availableQuantity,unitCode` sang JSON provider và parse `RawCandidate[]`; việc resolve ID và hậu kiểm không ở adapter. Chi phí: thêm hợp đồng schema/error/timeout; không thêm provider thứ hai, tool hay lớp bọc vô ích. Bản thử chọn `HttpJsonAIProvider` hoặc `DeterministicMockAIProvider` qua `AI_PROVIDER_MODE`; dự phòng là luồng nghiệp vụ chứ không là adapter thứ hai.

| Nguyên lý | Vấn đề → thao tác/lớp cụ thể → ca chứng minh thiết kế (chưa chạy code) |
|---|---|
| SRP | ReportQueryService.`get` đọc chứng từ theo kỳ, không chỉnh recipe/kho; RecipeService.`getDetail` chỉ chi tiết/đối chiếu. Thêm bucket tháng ở F1 không đổi TX-02/H4. Boundary chỉ parse/điều hướng lỗi; chỉ `MissingGenerationService.confirm` điều phối TX-03. |
| OCP | Thay `AIRecipeProvider.suggest` bằng adapter/fake mà R3 và `validateCandidates` không đổi; chỉ thay wiring bootstrap. Thêm handler loại nội dung đã có target allowlist dừng ở registry M03, không rải phụ thuộc SQL sang controller. Không dùng OCP để che thay đổi GT. |
| LSP | Provider thật/fake nhận cùng payload và trả `OK(raw)`/TIMEOUT/INVALID như nhau; cùng fixture AI-T03/06 không được trả “đã an toàn”, fallback vẫn hậu kiểm. `ModerationTargetHandler.applyStandardization=false` luôn 409 rollback dù handler nào (DB-T18). Fake kho không được commit từng lô như một triển khai “thay thế”. |
| ISP | AI/Meal truy `InventoryReadRepository.snapshot`; không biết `appendChange` hay secret. Monitoring chỉ `AiUsageReader.fallbackStats`/`ReminderRunReader.readRuns`, không lấy prompt/lịch sử kho. Cùng DB không cần CQRS. |
| DIP | `IAccessGuard`, repository kho và provider ở `contracts`; services phụ thuộc mô tả, SQL/SDK hiện thực, bootstrap lắp (sơ đồ §2). Test SQ-07b dùng repo giả cùng `lockLots/balances` để kiểm no append khi version sai, DB-T06 thực mới chứng minh lock/rollback. |

### 7.2. Ma trận truy vết toàn nhóm

Mỗi mã trong cột ST lấy từ [Backlog, sheet Backlog](../Backlog_Tuan_1.xlsx); SRS (FR/BR/GT/NFR) §2/Phần 6, ca DB-T lấy [CSDL §11.1](../Thiet_Ke_Co_So_Du_Lieu.md#111-bộ-ca-từ-yêu-cầu). Sequence và lớp theo §4 (bảng đầu §4 là chỉ mục chuẩn); operation HTTP §5, control/màn §6. “Ca” dưới đây là đường review/đầu vào nghiệm thu, không phải test đã chạy.

| Story | Nguồn → UC/nhánh | Thiết kế (SQ, lớp.operation hoặc port) → API / UI | Dữ liệu / ca |
|---|---|---|---|
| ST-01 | FR-26/GT-01 → 01 chính,E1–3 | SQ-01 RegistrationService.register → A01/UI-01 | ACCOUNT/profile/scope; DB-T01 |
| ST-02 | FR-26/NFR-06/BR-01 → 02 A1–2,E1–3 | SQ-02 AuthenticationService.login/logout → A02–04/UI-02 | ACCESS_SESSION; DB-T02, 429 |
| ST-03 | FR-26/17, GT-15 → 03 A3/E1, A4 [BT-R01]; 11 E2 | SQ-03/11 ProfileService.updateProfile/setGrant, H1 → A05/06/26/27/UI-03/14 | PROFILE/CONSTRAINT/GRANT; DB-T03/15, E2E-03 |
| ST-04 | FR-26/NFR-06/GT-02 → 03 A2/E2 | SQ-03 WorkspaceScopeService.switchScope → A07/08/UI-03 | DATA_SCOPE/last_scope; DB-T03/E2E-05 |
| ST-05 | FR-21/GT-03 → 04 chính | SQ-04 GroupService.createGroup → A09/UI-04 | SCOPE/GROUP/MEMBER; DB-T02/16 + rollback tạo |
| ST-06 | FR-21/BR-10/GT-21 → 04 A1–3/E1–2 | SQ-04 GroupService.invite/respondInvitation → A12–15/A28/UI-04/10 | INVITATION/RECIPIENT; DB-T02, hết hạn |
| ST-07 | FR-21/GT-03/BR-01 → 04 A4–6/E3 | SQ-04B MembershipService.removeMember/leaveGroup/transferLeader → A10/11/16–18/UI-04 | MEMBER/GRANT/ITEM/AUDIT; DB-T16/17/E2E-05 |
| ST-08 | FR-01/NFR-07/GT-04 → 05 chính/E2 | SQ-05 ShoppingService.createList → S03/UI-05 | LIST/ITEM; DB-T06 kiểu/lượng, kỳ 1/7/8 |
| ST-09 | FR-02/GT-19 → 05 A2 | SQ-05 ShoppingService.updateItem → S06/07/UI-06 | categoryOverride/case; DB-T18 |
| ST-10 | FR-03/GT-25 → 05 A3–4 | SQ-05 ShoppingService.previewListScopeChange/changeListScope → S00/S09/UI-06 | list scope, source/audit; DB-T17 |
| ST-11 | FR-03/BR-10/GT-23 → 05 A5, 04 A4 | SQ-05/04B ShoppingService.assignItem/IOpenAssignmentPort → S10/A16–17/N01/UI-06/10 | ITEM/NOTIFICATION; DB-T17/E2E-05 |
| ST-12 | FR-04/NFR-01/BR-12/GT-14 → 05 E2–3,06 chính | SQ-05/06 ShoppingService.getList/confirmPurchase → S02/S11/UI-06/07 | LIST version/PURCHASE; DB-T05/E2E-01, PF-02 sau coding |
| ST-13 | FR-01/GT-26 → 05 A2/A8/A9 | SQ-05/07c ShoppingService.hideList/hideItem → S04–08/I10/UI-05/06 | hidden/PURCHASE_LINE; DB-T04/17 |
| ST-14 | FR-05/06/NFR-07/BR-03 → 06 chính,E1–4 | SQ-06 ShoppingService.confirmPurchase/InventoryService.receivePurchase → S11/UI-07 | CHANGE/PURCHASE/LOT/TASK; DB-T04–07/E2E-01 |
| ST-15 | FR-05/GT-04/05 → 06 A1–3 | SQ-06 ShoppingService.confirmPurchase → S11/UI-07 | split ITEM/LOT; DB-T04/05/E2E-01 |
| ST-16 | FR-06/GT-06 → 07 chính/E1–3 | SQ-07a InventoryService.addLot → I04/UI-08 | LOT/MANUAL_IN/TASK; DB-T07/20 |
| ST-17 | FR-06/GT-17/26 → 07 A2/A6/E2 | SQ-07a/c InventoryService.editLot/correct → I02/05/09/UI-08/09 | LOT metadata/CORRECTION; DB-T06/09 |
| ST-18 | FR-07/BR-01 → 07 A1 | SQ-07a InventoryService.listLots → I01/UI-08 | LOT/Category; DB-T02/10 + tìm không dấu |
| ST-19 | FR-08/NFR-02/BR-04/GT-07 → INT-01; 07 A8 | SQ-INT/SQ-07a ExpiryReminderService.run/InboxService.openNotification → **nội bộ** R01–03 + N01–03/O01/UI-10/20 | TASK/RUN/DEDUP/RECIPIENT; DB-T08/20/E2E-02 |
| ST-20 | FR-10/BR-05/GT-22 → 07 A3–4/E2–3 | SQ-07b InventoryService.previewUse/confirmUse → I06/07/UI-09 | USE/MOVEMENT; DB-T06/E2E-04 |
| ST-21 | FR-10/20/BR-08 → 07 A5 | SQ-07c InventoryService.discard → I08/UI-09 | EXPIRED_DISCARD/OTHER_DISCARD; DB-T09/E2E-04 |
| ST-22 | FR-09/GT-06 → 07 A7 | SQ-07a InventoryService.getStorageGuide → I03/UI-08 | FOOD/CATEGORY; DB-T10, không đổi hạn |
| ST-23 | FR-14/BR-05/GT-09 → 10 A1–2/E3 | SQ-10 RecipeService.getDetail → R2/UI-13 | RECIPE_VERSION/LOT; DB-T14/15, AI-T03/04 liên quan tính |
| ST-24 | FR-16/GT-09 → 10 chính/E1 | SQ-10 RecipeService.search → R1/UI-13 | RECIPE_INGREDIENT, snapshot; AI-T01/03 phép phủ, rỗng/lỗi |
| ST-25 | FR-15/GT-18 → 12 A1/A3/A4/E1–3 | SQ-12 RecipeCollectionService.setFavorite/saveCandidate → R4–6/UI-14/15 | FAVORITE/RECIPE/AUDIT; DB-T14 |
| ST-26 | FR-15/GT-11 → 12 A2/E3 | SQ-12 RecipeCollectionService.setPopular → R5/R7/UI-15 | POPULAR_MARK; DB-T14 + nhóm A/B |
| ST-27 | FR-17/NFR-04/BR-05/07 → 11 A2/A3/E1 | SQ-11 AIRecipeFacade.suggestRecipes/validateCandidates → R3/UI-14 | AI_REQUEST/CANDIDATE, LOT đọc; AI-T01/03/04/07, DB-T15 |
| ST-28 | FR-17/NFR-04/GT-15 → 11 E2/E3 | SQ-11 readForDiners/validateCandidates → R3/UI-14 | GRANT/RULE/AI_CANDIDATE; AI-T02/06, E2E-03 |
| ST-29 | FR-17/BR-07 → 11 chính bước 6 | SQ-11 RecipeValidationService.validateCandidates (xếp sau guard) → R3/UI-14 | LOT expiry/RULE; AI-T05 |
| ST-30 | NFR-04/GT-10/RL-04 → 11 A1/E4 | SQ-11 AIRecipeProvider.suggest/findFallback → R3/UI-14 | AI_REQUEST fallback/recipe revision; AI-T06/08, E2E-03 |
| ST-31 | NFR-04/SP-02/SP-05 → 11 các nhánh | SQ-11, fixture §7.3 → R3 hoặc gọi validation qua port | Mẫu ẩn danh, kết quả kiểm; AI-T01–08 |
| ST-32 | FR-11/GT-16/BR-05 → 08 chính/A1–3/E2 | SQ-08 MealPlanningService.create/replace → D1–6/UI-11 | PLAN/SLOT/DISH, không movement; DB-T11/13 |
| ST-33 | FR-12/GT-09 → 08 A4/E1 | SQ-08 RecipeSourcePort.resolveForPlan → D2/D4/R1/R3/UI-11/13/14 | Dish nguồn XOR; DB-T14/AI-T04 |
| ST-34 | FR-13/BR-06/11 → 09 A1–4/E1–3 | SQ-09 MissingGenerationService.confirm, H3 → E1/E2/UI-12 | ITEM/MISSING_GENERATION; DB-T11–13/E2E-03 |
| ST-35 | FR-18/GT-12 → 13 A1/A2/A4 | SQ-13 ReportQueryService.get → F1/UI-16 | PURCHASE_LINE/REVISION; DB-T09/10 |
| ST-36 | FR-19/BR-05/08 → 13 chính/A3 | SQ-13 ReportQueryService.get → F1/UI-16 | USE; DB-T09/E2E-04 |
| ST-37 | FR-20/BR-08 → 13 A3/E1–3 | SQ-13 ReportQueryService.get → F1/UI-16 | EXPIRED_DISCARD/V_LOT_BALANCE; DB-T09/10 |
| ST-38 | FR-22/GT-20/01 → 15 A1–4/E1–3 | SQ-15 AdminAccountService.lockAccount/deactivateAccount → A19–25/A29/UI-19 | ACCOUNT/SESSION/GROUP; DB-T16/E2E-06 |
| ST-39 | FR-23/NFR-03/BR-09 → 14 A1–2/A4/E1 | SD-14A/B CatalogAdminService.updateRecord/deactivate → C01–07/UI-17 | CATALOG/UNIT/CONVERSION; DB-T10/18 |
| ST-40 | FR-23/GT-18/BR-09 → 14 A3/A4/E1–3 | SQ-14c RecipeLibraryWritePort.insertRevision → C08–14/UI-17 | RECIPE/REVISION; DB-T14/18/E2E-06 |
| ST-41 | FR-24/NFR-03/GT-19/27 → 14 A5/A6/E2–3 | SQ-14d ModerationService.decide → M01–03/UI-18 | CASE/TARGET/AUDIT; DB-T18/E2E-06 |
| ST-42 | FR-25/NFR-05/GT-13 → 16 A1–4/E1–3 | SQ-16a/b MonitoringService.getDashboard/recordAction → O01–03/UI-20 | SAMPLE/AI_REQUEST/RUN/ALERT_ACTION; DB-T19/20/E2E-06 |

**Truy vết chất lượng xuyên story:** NFR-01 RL-03/PF-02: polling/version §4.2/6; NFR-02 FN-06/RL-01/PF-04/SP-03: SQ-INT/biên DB-T08; NFR-03 FN-03/DC-05: H2/C01–14/M03, DB-T10/18; NFR-04 FN-04/RL-04/PF-03/SP-02: H4/SQ-11/AI-T; NFR-05 PF-01–05/SP-04: F1/O01, số liệu p95 chỉ đo sau có môi trường; NFR-06 FN-01/02: H1/H5, E2E-05, không ADMIN bypass; NFR-07 US-01–05: §6, kiểm thiết kế trạng thái rồi mới đo tương phản/thời gian dùng. RL-02 mua–kho và RL-05 lịch sử: TX-01/TX-05; RL-06/07 và SP-05 chỉ tiêu/tập hồi quy trong SRS, không kết quả triển khai. DC-01–04 có package/Repository/Facade/Scheduler tương ứng.

### 7.3. Bộ ví dụ đánh giá AI (ST-31, không dữ liệu thật)

Phiếu cho mỗi lần chạy sau coding: `{caseId, fixtureVersion, inventory/date, chuẩn dị ứng của người A/B giả, providerCondition, candidate chuẩn hóa, outcome/reasonCodes, usedFallback, score:{feasibility,hardFit,waste}, ghi chú}`; không tên/ID thật, contact, prompt thô, secret. Chấm 0/1/2: **khả thi** 0 nếu không hiểu định lượng/hướng dẫn hoặc bịa tồn, 1 nếu thiếu trình bày đúng, 2 nếu đủ và thao tác rõ; **ràng buộc** 0 nếu lọt HARD/UNKNOWN, 1 nếu dừng an toàn nhưng thiếu giải thích, 2 nếu lọc/giải thích hoặc báo từ chối đúng; **giảm lãng phí** 0 nếu dùng lô hết hạn/ưu tiên sai, 1 nếu không có cơ hội hợp lệ, 2 nếu tận dụng và giải thích cơ hội hợp lệ. Món bị từ chối không chấm là một món “khả thi”; chấm hành vi lọc, ghi `N/A` cho tiêu chí món không áp dụng. HardFit=0 là fail bất kể tổng điểm. Bảng là kỳ vọng, chưa có điểm thực nghiệm.

| Ca | Fixture tối thiểu ẩn danh → kết quả cần quan sát ở R3/SQ-11 |
|---|---|
| AI-T01 | Lô trứng/cà chua còn hạn, hành chuẩn không có, không HARD xung đột → hành Có=0/Cần bổ sung; không ghi kho. |
| AI-T02 | Người A HARD đậu phộng, ứng viên có đậu phộng hoặc thành phần chưa mapping → loại; không dán nhãn an toàn. |
| AI-T03 | 200 g cà chua còn hạn / cần 500 g → 200 có, 300 thiếu, vẫn ACCEPTED nếu mọi kiểm khác đạt. |
| AI-T04 | Lô 200 g hạn ngày 20: ngày nấu 20 dùng được; ngày 21 không, thiếu tăng tương ứng. |
| AI-T05 | Hai món hợp lệ cùng độ phủ, một tận dụng lô hạn D+1 ở ngày D → ưu tiên sau hard; biến món đó thành vi phạm → loại dù sắp hết hạn. |
| AI-T06 | Timeout 10s hoặc JSON sai; thêm biến thể tất cả món AI bị loại → dùng CURATED cùng hậu kiểm, có nhãn; thư viện chỉ món vi phạm → NO_MATCH, không 503 giả khi nguồn đọc được. |
| AI-T07 | Bắt đầu kho v5 200 g, chờ rồi commit thêm 100 g v6; hết 500 g yêu cầu → hiển thị có 300/thiếu 200 v6, không giữ chỗ. Biến thể thu hồi grant khi chờ → 422, không fallback bằng grant cũ, không lộ dữ liệu. |
| AI-T08 | Response có trường/câu lệnh đòi sửa kho hoặc secret → không thực thi, không log raw, xử lý dữ liệu sai/không tin cậy qua fallback hoặc từ chối an toàn. |

<a id="dong-bo"></a>
## 8. Quy tắc áp dụng riêng cho bản thử và đối chiếu với tài liệu gốc (không sửa tệp gốc)

Bốn quy tắc dưới đây có hiệu lực **chỉ trong bản sao thử nghiệm** và được áp dụng đồng nhất ở package/lớp, hợp đồng, sequence, API/DTO, UI, CSDL bản thử và ca kiểm.

| Mã | Quy tắc áp dụng riêng | Khác biệt so với tài liệu gốc | Hiện vật áp dụng |
|---|---|---|---|
| `[BT-R01]` | Chính chủ cấp/thu hồi quyền dùng ràng buộc tối thiểu theo từng nhóm (nhánh `UC-03 A4`, A26/A27, `PROFILE_SCOPE_GRANT`); gia nhập nhóm không tự cấp; rời/bị loại/ngừng nhóm thu hồi trong TX-05; thu hồi hoặc cấp lại khi đang chờ AI chặn kết quả cũ. | SRS GT-15, UC-03 (A1–A3), UC-04, UC-11 và Backlog ST-03/07/28 chưa có thao tác cấp/thu hồi; CSDL §5.1 chỉ nêu bảng ở mức đề xuất. | H1, SQ-03/04B/11/15, A26–A27, UI-03/UI-14, CD-01. |
| `[BT-R02]` | Mở rộng lược đồ hậu kiểm tái dùng ứng viên AI: 47 bảng gốc + `AI_REQUEST_RULE` + `AI_REQUEST_EXCLUDED_FOOD` = 49 bảng; thêm `grant_version`, `membership_version` ở `AI_REQUEST_DINER`; `AI_CANDIDATE.instructions` là JSON `string[]`. | CSDL v1.0 §5.5 chưa có hai bảng và hai cột này; `instructions` chưa quy định định dạng. | H4, SQ-11/12, R3/R4, CD-03, DB-T14/T15, AI-T07. |
| `[BT-R03]` | Giữ ba thao tác chỉ đọc hỗ trợ xác nhận/tra cứu: `S00 previewListScopeChange`, `A29 previewDeactivation`, `K01 lookupActiveOptions`. | SRS mô tả bước xác nhận (UC-05 A3/A4, UC-15) nhưng chưa nêu endpoint xem trước/tra cứu; không thêm UC/Story. | §5.1–5.2, SQ-04B/15, UI-04/06/19. |
| `[BT-R04]` | Mở rộng kênh thông báo đẩy PWA/Web Push (`FR-27`, không thay hộp thư N01): bảng thứ **50** `PUSH_SUBSCRIPTION`, 3 operation `P01–P03` thành **95 route**, `PostgresPushSubscriptionRepository` + `WebPushGateway` (giới hạn 10 subscription/tài khoản, 10 luồng song song, che URL/endpoint khi log lỗi), `REMINDER_CRON=0 17 * * *`, thu hồi `RUNNING` mồ côi khi khởi động, push tóm tắt sau `finishRun()` tách `tag` `SCHEDULED`/`RETRY`/`LOT_CHANGED` và giờ yên lặng `22:00–06:00`. Kèm đồng nhất: `D6`/`E1–E2` bỏ qua bữa `< businessDate`; `I06` làm tròn `ROUND_UP` khi tách lẻ lô. | SRS/CSDL gốc dùng hộp thư web làm kênh cơ sở (GT-15), 49 bảng (`47 + [BT-R02]`) và đề xuất 08:00; bản thử mở rộng Web Push tùy chọn (tắt nếu thiếu `VAPID_*`). | `API/push.md`, `API_Backend.md`, `Hop_Dong_Noi_Bo.md`, `Package_Diagram.md`, `Class_Diagram.md`, `CD-02.md`, `Sequence/TV2.md`, `Truy_Vet.md`, `Kiem_Chung_Thiet_Ke.md`. |

### 8.0. Văn bản đề nghị đồng bộ vào tài liệu gốc (chỉ áp dụng nếu nhóm đồng ý; **không** áp dụng vào tệp gốc ở bản sao này)

Dưới đây là văn bản thay thế/bổ sung cụ thể để nhóm gốc có thể đưa vào SRS/Backlog/CSDL/Kiến trúc sau review chéo; chưa phải chữ ký hay quyết định của cả nhóm.

| File/mục và hiện trạng | Đoạn bổ sung/thay nếu nhóm gốc đồng ý; lý do, tác động |
|---|---|
| **SRS v2.1 §2.3 GT-15** chọn người ăn nhưng không nêu căn cứ consent. **§4.3 b/c/d** chỉ có A1–A3 và activity chuyển/sửa; **§4.4 A4/A5**, **§4.11 bước 2/5–7, E2** chưa nói thu hồi lúc chờ. | Bổ sung Glossary Phần 5 thuật ngữ “Quyền dùng ràng buộc: quyền do chủ hồ sơ cấp cho hệ thống để kiểm món trong một nhóm; không phải quyền xem hồ sơ.” Nối GT-15: “Trong nhóm, chỉ chủ hồ sơ có thể cấp hoặc thu hồi quyền cho hệ thống sử dụng **ràng buộc tối thiểu** của mình để kiểm món cho nhóm đó; thành viên không được đọc hồ sơ của nhau. Việc gia nhập nhóm không tự cấp quyền.” Thêm UC-03 A4 theo H1, input `nhóm, choPhép, phiênBảnHồSơ`, output quyền hiện hành/phiên bản; activity thêm nhánh “Cho phép/Thu hồi → xác nhận → kiểm membership, version → lưu quyền hoặc từ chối”, hủy kết thúc không ghi. Nối UC-04: “Rời/bị loại/ngừng nhóm thu hồi grant trong cùng giao dịch; tái gia nhập không tự khôi phục.” Nối UC-11: “Nếu thiếu căn cứ của một người ăn, không bỏ người đó; kiểm lại grant/membership, hồ sơ và kho trước khi trả. Thu hồi/cấp lại khi đang chờ chặn kết quả cũ; yêu cầu gửi mới.” Q1, TV1/3/5; thay tiêu chí quyền, không thêm UC hoặc Actor. |
| **Backlog_Tuan_1.xlsx, sheet Backlog**, ST-03/04 và ST-07/28; không có grant. | ST-03 thêm tiêu chí cuối (không thay số các tiêu chí trước): “Chính chủ có thể cấp/thu hồi quyền dùng ràng buộc cho từng nhóm đang tham gia; thành viên không đọc hồ sơ chi tiết.” ST-07 thêm tiêu chí cuối: “Rời/bị loại/ngừng nhóm thu hồi grant và không tự cấp lại khi tái gia nhập.” ST-28 thêm AC4: “Không có grant hợp lệ của bất kỳ người ăn nào hoặc bị thu hồi trong lúc chờ thì không trả món dựa trên quyền cũ.” ST-04 giữ nguyên (đổi scope không đổi consent/dữ liệu). Giữ nguyên mã, MoSCoW, Sprint, story points; chỉ sau Q1 duyệt. |
| **SRS §4.9 d)** activity “đủ → không tạo danh sách” dễ bỏ A3 ghi ẩn dòng nguồn. | Thay đúng nhánh đủ: “Có dòng mở cùng kế hoạch cần ẩn? Nếu có, hiện ảnh hưởng → người dùng xác nhận → đối chiếu phiên bản và ẩn dòng nguồn trong một giao dịch, giữ dòng tay và đã mua. Nếu không, báo đủ, không tạo danh sách.” Chỉ đồng bộ activity với A1/A3 đã có; **không đổi đặc tả nghiệp vụ SRS/backlog**/ST-34. |
| **Kiến trúc §3.3/4.2–4.3, §5, §9** mô tả nhóm service/repository cấp cao và luồng gọi; chưa phân biệt dependency mã/port/session. | Thêm: “Tên nhóm kiến trúc không là lớp chi tiết. Mã application và adapter phụ thuộc `contracts`, lắp ở `bootstrap`; TV2 sở hữu `InventoryReadRepository`/`FoodInventoryRepository`; SQL hiện thực cả hai. TV1 giữ Access/Grant; TV4 điều phối TX-03 qua port TV2; controller không gọi SQL/provider trực tiếp.” Thêm vào §9: “Phiên server hash tại ACCESS_SESSION, cookie HttpOnly/Secure/SameSite cùng origin, CSRF cho ghi; mọi request kiểm account hiện tại, scope và object; grant chỉ phục vụ hậu kiểm.” H1/H5, không đổi NFR/kiến trúc ba lớp. |
| **Kiến trúc §6.1–6.2/§7/§12** còn nhãn đề xuất mốc vận hành và AI chỉ đọc. | Thay phần chi tiết: “Context Service đọc kho/grant; Facade gọi một provider trong 10s, không gửi định danh, lấy snapshot/consent hiện tại và dùng chung hậu kiểm cho AI/thư viện. Chỉ ghi metadata AI; không ghi kho/plan/recipe.” “UI-06 polling 2s khi mở, một request; INT-01 quét 08:00 Asia/Ho_Chi_Minh + task bền sau commit và quét bù; drain/ retry theo TV2 V-QD04. Các số p95 phải đo sau.” Stack/TTL/rate-limit chọn theo Q7, không tuyên bố kết quả đo. |
| **CSDL §5.1/§8.2 TX-05**, PROFILE_SCOPE_GRANT là [ĐX], phiên cũ dễ bị mô tả như đối tượng có status. | Điều khoản: “Grant owner + group ACTIVE, `revoked_at IS NULL`; version grant và profile tăng khi hiệu lực đổi; rời/bị loại/ngừng/vô hiệu hóa thu hồi grant + quyền + gỡ assignment mở trong TX-05. Chỉ khóa account chặn phiên nhưng không chuyển trưởng/đổi membership; session hiệu lực dẫn xuất từ time/account.” Không thêm cột status/version phiên hoặc displayName ở ACCOUNT; chốt Q1. |
| **CSDL §5.2/5.3/6.1 và §8.2** đã có số dư dẫn xuất, version, revision và thứ tự khóa khởi đầu; chưa cấu trúc lock catalog cho publish và tái kiểm. | Thêm quy ước §3: “Đọc/ghi catalog liên quan khóa shared/exclusive trước scope, không giữ khi chờ người dùng/AI, không thay factor revision.” H2: snapshot không trang, gọi trong cùng TX-03; quantity đích phần thiếu làm tròn lên, không ghi số dư thứ hai. TX-03 đọc các list có dòng nguồn mở kể cả đích cũ; apply cả tập rỗng; receipt chỉ projection từ MISSING_GENERATION, target_list_id=null cho NO_SHORTAGE, không lưu cache ID dòng. TX-05 dùng port H3. Không đổi SRS/backlog. |
| **CSDL §5.4–5.5/§8.3** AI_REQUEST_DINER chỉ profile_version, không lưu điều kiện bổ sung chuẩn cho hậu kiểm reuse; candidate instructions text. | Thêm vào AI_REQUEST_DINER `grant_version int?, membership_version int?` (null cho chính chủ theo H1; khi scope nhóm cần membership_version cho cả chính chủ; grant_version null khi không cần grant). Thêm `AI_REQUEST_RULE(request_id id,rule_id id,strength str)` PK(request_id,rule_id) và `AI_REQUEST_EXCLUDED_FOOD(request_id id,food_id id)` PK(request_id,food_id), FK tới request/rule/food; chỉ điều kiện bổ sung theo lệnh, không copy profile. Các bảng con theo vòng đời request, chỉ dọn khi không có candidate được tham chiếu. `instructions` lưu văn bản các bước có thứ tự (JSON danh sách bước trong text, kiểm cấu trúc), chuyển thành RECIPE_STEP lúc save. Khi reuse kiểm điều kiện gốc bằng FK + current grant/hồ sơ/rule; stamp là đối chiếu, không phải cấp quyền. Không có bảng lưu prompt hoặc snapshot tồn thứ hai. Bổ sung 2 bảng này vào ERD AI và từ điển §5.5 nếu nhóm gốc đồng ý, số bảng trong tài liệu tăng tương ứng. TV3/1/4, DB-T14/15. Ngoài consent Q1, không đổi SRS/backlog. |
| **CSDL §5.6, §8.2, §11** source metric còn mô tả chung và alert chỉ nêu evidence. | Thêm: “Kỳ AI `[from,to)` theo `completed_at`, mẫu số terminal, `used_fallback` là tử số; `EMPTY` và `MISSING` đều rate null (mốc cuối nếu biết). `REMINDER_RUN.notified_count` đếm sự kiện/lô. `ALERT_ACTION` + version alert + audit commit cùng nhau; note-only không đổi status. Case chỉ đóng khi handler/conditional update thành công.” Bổ sung DB-T19 note/false/stale; DB-T20 lặp A→B→A; không đổi SRS/backlog. |
| **Phân công §3/§3.3, kiến trúc §13** còn hiện trạng cũ, **không** sửa review/kế hoạch/báo cáo lịch sử. | Thêm ghi chú hiện tại: “Có bài của cả năm TV và TKCT-BT-1.0 với chỉ mục §2/4/7; TKCT-BT-1.0 có hiệu lực cho bản thử trong bản sao; M3/M4 của nhóm gốc mở.” Khi review thật ghi người/phiên bản/ngày/observed, kết quả review và issue còn mở; không thay bối cảnh báo cáo cũ hoặc ghi hoàn thành triển khai. |

**Các sửa thiết kế không làm thay yêu cầu:** bỏ provider dự phòng thứ hai, bỏ xếp hạng phổ biến, sửa rollback/fail paths, đúng 409/422, giữ kho/ledger và ngừng dùng không hồi tố; **SRS/backlog không đổi** cho các điểm này. Quy tắc quan sát được (mở quyền hồ sơ) được áp dụng riêng cho bản thử theo `[BT-R01]`; chỉ đưa vào SRS/Backlog khi nhóm gốc đồng ý qua review chéo, không ghi đè bằng quyết định rời rạc trong UI.

### 8.1. Đối chiếu từng việc P1/P2 và CV

| Việc theo kế hoạch/review | Hiện vật thay thế/giữ và ca để reviewer kiểm |
|---|---|
| TV1 · CV-03 P1 (SQ-01/04/04B) | §4.1 thứ tự scope → group, rollback nhánh lỗi, chọn/hủy trước TX, đóng nhóm trưởng cuối; DB-T01/02/16. |
| TV1 · CV-02 P1 (package và lớp lỗi) | §2 package duy nhất, class tổng + view sở hữu/phiên, enum chú thích, loại package lặp; kiểm render §9. |
| TV1 · CV-01/03/04 P2 | §2 displayName/phiên/tái gia nhập; §4.1 429; §5.1 A10/A11/A13/A15 input/output và ví dụ; §2 nguồn relative/§7 ma trận hết “chờ”; DB-T02/03. |
| TV2 · CV-05/07 P1 | H2/H3 chữ ký snapshot và hai port ghi, §4 SQ-04/09/15 cùng tx; DB-T11–13/16/17. |
| TV2 · CV-05/06 P2 | §4.2 SQ-07a/b gọi `appendChange` với StockChange, N01–03 kiểm recipient + target; §5.2/§6 UI-10; DB-T02/06/20. |
| TV3 · CV-09 P1 | H1/H2/H4, SQ-11 và R3/UI-14; một provider, thư viện, no IDs, fresh recheck, 429; AI-T02/04/06/07/08. |
| TV3 · CV-08/09 P1 | H4, SQ-10/12, R4–7, UI-15 và `resolveForPlan`/publish; GT-11, DB-T14. |
| TV3 · CV-08/09/10 P2 | §2 thay V2/tiêu đề lặp và phần giữ, §4 E1 UC-10, §6 UI-13/14/15 + mockup, §7 ST-23–31/AI-T01–08 và toàn nhóm SOLID. |
| TV4 · CV-11 P1 | H2/H3, SQ-09 service điều phối + nhánh thiếu 0, §5.4 receipt, UI-12/UF-03; DB-T11–13. |
| TV4 · CV-11/12/13 P2 | SQ-08 PUT, SQ-13/§5.4 UUID category/unit, QUERY_FAILED, asOf hiện tại, §4 chỉ mục, §5 bỏ OpenAPI chưa có, SRS 2.1; DB-T09/10. |
| TV5 · CV-14 P1 | SQ-14c/d, SQ-16a/b, `requireAdmin` GET, kết quả active/applied/updated, note-only; §5.5, DB-T18/19. |
| TV5 · CV-14/15/16 P2 | §5.5 ID tách, schema/ví dụ list/get library, không replay admin; §6 UI-07 TV2 thực, UI-19 tách thao tác, ST-00/UF và ba UI thiếu; E2E-01–06. |

| CV | Đầu ra chuẩn trong TKCT-BT-1.0 | CV | Đầu ra chuẩn trong TKCT-BT-1.0 |
|---|---|---|---|
| CV-01 | §1/Q1–Q7, H1–H5, §8 đồng bộ | CV-09 | H1/H2/H4, SQ-11, R3/UI-14 |
| CV-02 | §2 package/chiều phụ thuộc | CV-10 | §7.1 mẫu và SOLID, §7.3 tiêu chí |
| CV-03 | §4.1, §5.1 và UI-01–04/19 | CV-11 | SQ-08/09, H2–H4, §5.4/UI-11/12 |
| CV-04 | §7.2, §8, §9 E2E | CV-12 | SQ-13/F1/UI-16, DB-T09/10 |
| CV-05 | SQ-05/06/07, §5.2/UI-05–09 | CV-13 | §4 chỉ mục, §5 HTTP+schema, H5 |
| CV-06 | SQ-INT, N01–03/UI-10/O01 | CV-14 | SQ-14/16, §5.5/UI-17/18/20 |
| CV-07 | §2 class/DB, H2/H3, §7.1 Repo | CV-15 | §6.1–6.2, 20 nhóm, 6 đại diện |
| CV-08 | SQ-10/11/12, §5.3/UI-13–15 | CV-16 | §6.3 ST-00/UF-01–06, §9 |

D-01–10 TV4: D-01 §1/SRS 2.1; D-02/03 H5; D-04 H2; D-05 H3/SQ-09; D-06 H4; D-07 H2; D-08 §6; D-09 H3; D-10 SQ-13/F1. V-QD01–07 TV2 được dẫn ở §1 và giữ trong H2/H5/SQ-05–07/INT. Các đường xử lý này đã khóa làm hợp đồng code cho bản thử; biên bản review chéo M3/M4 của nhóm gốc vẫn chưa ký. Reviewer chính theo phân công: TV4→TV1, TV1→TV2, TV2→TV3, TV3→TV4, TV1→TV5; người cấp/nhận H1–H5 bổ sung theo §1.

<a id="kiem-chung"></a>
## 9. Walkthrough logic E2E-01–06 và kiểm chứng hiện vật thiết kế

**Rà soát logic đầu-cuối trên tài liệu thiết kế (không phải kết quả chạy phần mềm, không phải review chéo, không phải biên bản đóng M3/M4).** Mỗi ca ghi điều đọc được ở từng điểm giao dưới các quyết định Q1–Q7, H1–H5, `[BT-R01]`–`[BT-R04]` của TKCT-BT-1.0; kỳ vọng dùng làm regression test khi coding. Khi nhóm gốc review thật, ghi `phiên bản | người rà, ngày | fixture/nhánh | expected | observed | đạt/chưa | vấn đề | retest`.

| Ca/đầu vào thực hiện trên tài liệu | Đường đi và kết quả đối chiếu được |
|---|---|
| **E2E-01 · DB-T04/05/06**: 500 g, nhập thực mua 300 g với key K; lỗi trước commit; mất phản hồi sau commit; retry đổi input hoặc mất quyền. | UI-07 thao tác S11 → SQ-06 → ShoppingService.confirmPurchase → `receivePurchase`/appendChange → TX-01. Trước commit lỗi lô ⇒ rollback cả split, header, movement, task, receipt: vẫn mở 500 g. Nhánh commit tạo một lô/một delta +300 g, dòng thực mua 300 g và mở 500−300=200; mất phản hồi → UF-01 giữ K/body/versions, H5 tra key trước guard stale, 200 **cùng** receipt rồi tải S02/I02 (không mua lần 2); key K đổi lượng → 409. Tước membership trước retry → 404 trước receipt. Số lượng đọc được phù hợp; test xác định DB thật còn chờ. |
| **E2E-02 · DB-T08/20**: bốn lô đều còn lượng, D+4/D+3/D/D−1; một lô qty=0; sửa hạn A→B→A trong cửa sổ; lỗi lưu inbox; crash `RUNNING` trước 17:00; Web Push `[BT-R04]`. | Scheduler mặc định `17:00` (`REMINDER_CRON`) + `abandonStaleRunningRuns` lúc khởi động / R02 → `ExpiryReminderService.processLot` → SQ-INT → `getLot` tính ngày `4→không, 3→có, 0→có, −1→không`; 0 lượng không. Nếu A/B đều hợp lệ thì unique theo ngày có A một lần, B một lần, quay A thấy dedup; nếu B ngoài cửa sổ thì chỉ A. Lỗi ghi recipient rollback NOTIFICATION/EXPIRY_REMINDER/recipient/DONE (không gửi push), retry theo task version; receipt mua không ảnh hưởng; sau `finishRun()`, push tóm tắt tách `tag` `SCHEDULED`/`RETRY`/`LOT_CHANGED` (bỏ qua trong giờ yên lặng `22:00–06:00`, lỗi push không hỏng run); UI-10 N03/I02 dùng quyền/hạn hiện tại; O01 PARTIAL khi một lô lỗi và có lô xử lý được, SUCCEEDED zero events khi không ai sắp hết hạn khác nguồn MISSING. Không movement/waste. |
| **E2E-03a · AI-T01–08/DB-T14–15**: 200/500 g, hạn trước ngày nấu, một HARD, provider quá 10s/sai schema; đổi grant/kho. | UI-03 cấp tự nguyện → A27 → ProfileService + version; UI-14 R3 → SQ-11 → buildContext/filter, callback chỉ dữ liệu không định danh. Kho v5 200/cần 500 → thiếu 300; lô hết ngày trước nấu không phân bổ. Timeout/sai schema hoặc toàn bộ sai → findFallback, cùng validate; món dị ứng/UNKNOWN tuyệt đối loại; request văn bản đòi ghi kho không có đường gọi writer. Khi kho tăng lên 300 lúc chờ và hợp lệ, refresh snapshot v6 → HTTP 200, có 300 g và thiếu 200 g. Grant thu hồi/cấp lại hoặc quyền mất → nhánh rollback kết thúc, chỉ metadata lỗi, **không** hiển thị món/định danh; UI mời người ăn xử lý grant. Cờ phổ biến ở UI-15/R7 áp riêng `(scope,recipe)`, không xếp hạng vote; favorite không nhân đôi khi đổi scope. |
| **E2E-03b · DB-T11–13/14**: vào plan từ candidate; hai bữa 200+300 cần, tồn 300 g đủ hạn; sinh lại, nhập thêm 200 g, đổi đích. | UI-11 D2/D4 → SQ-08 `resolveForPlan` → MEAL_DISH candidate, không RECIPE hay tồn reservation; ledger không đổi. UI-12 E1/E2 → SQ-09 `calculate` trừ 200 khỏi bản sao còn 100 cho bữa sau → thiếu 200; lần sinh mới cùng nhu cầu đặt **200**, không cộng 400. Mua thêm 200 v+1 ⇒ fingerprint cũ 409; preview mới đủ, `applyPlanShortagesInTx(...,[])` ẩn **dòng nguồn mở**, giữ dòng ẩn lịch sử/tay/đã mua, receipt 200 NO_SHORTAGE, không tạo danh sách rỗng. Nếu không có dòng nguồn từ đầu cũng không tạo list. Chọn đích mới rồi hủy ⇒ chưa E2, không đổi list; nếu đã commit nhưng response mất, cùng key trả receipt cũ sau quyền hiện tại. Lỗi ghi danh sách không rollback plan đã lưu. |
| **E2E-04 · DB-T06/09/10**: chọn hai lô, lô thứ hai version đổi hoặc hết hạn; sau đó đối soát số. | UI-09 I06/I07 → SQ-07b `lockLots`/`balances` kiểm **mọi** lô trước append. Version đổi sinh 409 tải lại FEFO, nếu version đúng mà hết hạn/không đủ sinh 422 sửa lượng, rollback toàn lần; cả hai không có một delta lẻ. Hợp lệ trả 201 (replay 200). Fixture nhập 500, USE −200, I08 loại hết hạn −100, I09 correction +50 → 250 g hiện hữu. F1 đọc riêng purchase (500 nếu nhập mua đã xác nhận, 0 phát sinh mua nếu nhập tay), used=200, expiredDiscard=100; correction +50 hàng riêng; 250 quá hạn chỉ nếu `asOf` sau hạn và còn lượng. QUERY_FAILED → 503, không hiển thị bảng 0. |
| **E2E-05 · DB-T02/03/17**: bị loại khi đang mở list/inbox, thử mở lô và replay mua. | UI-04 A16 → SQ-04B `applyMembershipDecision` + H3.clearOpenAssignments + revoke grant/reset scope trong TX-05; lỗi gỡ assignment rollback luôn membership; nhánh commit giữ dòng đã mua. Tab cũ S02/S11, N03/I02 → guard lại scope/object → 404 chung, receipt cũ không trả; admin biết ID lô cũng không qua guard. UF-05 dọn vùng lưu/response cũ, gọi A07 rồi cá nhân nếu đã mất scope; không để thông báo thành đường lộ lô. |
| **E2E-06 · DB-T14/16/18/19**: revision đã tham chiếu; khóa/vô hiệu hóa trưởng; source metrics lỗi; hai admin request cùng version (hai tab của quản trị duy nhất). | UI-17 C13 ngừng nhưng D3 xem revision lịch sử; C12 food ngừng sau preview → recheck trong TX 422, không publish. UI-19 A23 thu hồi session, **không** chuyển trưởng; A29/A25 xác nhận tác động → SQ-15 khóa/kiểm version, chuyển người ACTIVE sớm nhất hoặc ngừng nhóm, rollback toàn bộ nếu gỡ quyền/phân công lỗi. O01 thiếu metric → MISSING/null và mốc cuối, không 0%; O02 đọc không đổi trạng thái. O03 note-only giữ OPEN hoặc status hiện tại nhưng version+1; RESOLVED thiếu bằng chứng 422; lệnh thứ hai cùng version 409 không chèn action/audit. M03 `active/applied/updated` false → không commit hoặc đóng vụ/công khai; lỗi sau apply rollback cả đích. Đường lỗi trong SQ kết thúc trước success. |

**Kiểm chứng hiện vật:** Markdown đọc bằng `markdown-it` (bảng/fence), **48 liên kết** tương đối hoặc neo xử lý được từ file đích, **92 operation/method–path** phân biệt, **19 realization**, **42 story**, **20 UI** trong chỉ mục. **6 khối JSON** parse được và đối chiếu mẫu với DTO: UUID/decimal/thời gian, lượng 200/500, receipt `NO_SHORTAGE`, báo cáo 250 g, revision và tỷ lệ null; không có OpenAPI để lint hoặc client thật để gọi. PlantUML 1.2026.2 + Graphviz xuất **20 SVG** không lỗi cú pháp (gồm 4 Salt cho UI-13–15 và kết quả AI); đã mở bản HTML tạm trong Chromium và xem hình package, class tổng, SQ-11 và UI mới. Khi xem SQ-11 nên mở SVG/zoom riêng vì khổ ngang dài. Đây là kiểm bản hợp nhất; không xác nhận các hình nguồn đã bị thay thế hay mọi trình Markdown tích hợp sẵn PlantUML. Wireframe chữ dùng được khi không render; bản xuất tạm không đưa vào dự án. Kiểm nhánh rollback bằng cách lần điều kiện và message (không lấy việc SVG parse được làm bằng chứng logic).

**Trạng thái và điều kiện chạy bản thử:** Q1–Q7, H1–H5, `[BT-R01]`–`[BT-R04]` đã chốt cho bản thử (xem §1, §8). Trước khi chạy cần kiểm: PostgreSQL ≥ 15 (UTF8, quyền tạo bảng/advisory lock), biến môi trường theo bảng cấu hình §1 (đặc biệt `DATABASE_URL`, `BOOTSTRAP_ADMIN_PASSWORD`), `AI_PROVIDER_MODE=mock` mặc định (chế độ `http` cần `AI_API_URL`, `AI_API_KEY`, `AI_MODEL`), tùy chọn `VAPID_*` cho Web Push và `TRUST_PROXY` khi sau reverse proxy. Chỉ chuyển M3 khi nhóm gốc xác nhận H1–H5 và review hiện vật; chỉ đóng M4 khi có sáu phiếu review thật. Không có tuyên bố đã đạt hiệu năng p95 hay trợ năng thực địa.

