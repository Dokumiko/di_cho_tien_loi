# Thiết kế kiểm thử và walkthrough

[Hồ sơ thiết kế](README.md) · [Bản hợp nhất gốc](../Thiet_Ke_Chi_Tiet_Hop_Nhat_De_Xuat.md) · **TKCT-BT-1.0 · HIỆU LỰC BẢN THỬ**

<a id="kiem-chung"></a>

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

<a id="walkthrough"></a>

## 9. Walkthrough logic E2E-01–06 và kiểm chứng hiện vật thiết kế

**Rà soát logic đầu-cuối trên tài liệu thiết kế (không phải kết quả chạy phần mềm, không phải review chéo, không phải biên bản đóng M3/M4).** Mỗi ca ghi điều đọc được ở từng điểm giao dưới các quyết định Q1–Q7, H1–H5, `[BT-R01]`–`[BT-R03]` của TKCT-BT-1.0; kỳ vọng dùng làm regression test khi coding. Khi nhóm gốc review thật, ghi `phiên bản | người rà, ngày | fixture/nhánh | expected | observed | đạt/chưa | vấn đề | retest`.

| Ca/đầu vào thực hiện trên tài liệu | Đường đi và kết quả đối chiếu được |
|---|---|
| **E2E-01 · DB-T04/05/06**: 500 g, nhập thực mua 300 g với key K; lỗi trước commit; mất phản hồi sau commit; retry đổi input hoặc mất quyền. | UI-07 thao tác S11 → SQ-06 → ShoppingService.confirmPurchase → `receivePurchase`/appendChange → TX-01. Trước commit lỗi lô ⇒ rollback cả split, header, movement, task, receipt: vẫn mở 500 g. Nhánh commit tạo một lô/một delta +300 g, dòng thực mua 300 g và mở 500−300=200; mất phản hồi → UF-01 giữ K/body/versions, H5 tra key trước guard stale, 200 **cùng** receipt rồi tải S02/I02 (không mua lần 2); key K đổi lượng → 409. Tước membership trước retry → 404 trước receipt. Số lượng đọc được phù hợp; test xác định DB thật còn chờ. |
| **E2E-02 · DB-T08/20**: bốn lô đều còn lượng, D+4/D+3/D/D−1; một lô qty=0; sửa hạn A→B→A trong cửa sổ; lỗi lưu inbox. | Scheduler 08:00/R02 → `ExpiryReminderService.processLot` → SQ-INT → `getLot` tính ngày `4→không, 3→có, 0→có, −1→không`; 0 lượng không. Nếu A/B đều hợp lệ thì unique theo ngày có A một lần, B một lần, quay A thấy dedup; nếu B ngoài cửa sổ thì chỉ A. Lỗi ghi recipient rollback NOTIFICATION/EXPIRY_REMINDER/recipient/DONE, retry theo task version; receipt mua không ảnh hưởng; UI-10 N03/I02 dùng quyền/hạn hiện tại; O01 PARTIAL khi một lô lỗi và có lô xử lý được, SUCCEEDED zero events khi không ai sắp hết hạn khác nguồn MISSING. Không movement/waste. |
| **E2E-03a · AI-T01–08/DB-T14–15**: 200/500 g, hạn trước ngày nấu, một HARD, provider quá 10s/sai schema; đổi grant/kho. | UI-03 cấp tự nguyện → A27 → ProfileService + version; UI-14 R3 → SQ-11 → buildContext/filter, callback chỉ dữ liệu không định danh. Kho v5 200/cần 500 → thiếu 300; lô hết ngày trước nấu không phân bổ. Timeout/sai schema hoặc toàn bộ sai → findFallback, cùng validate; món dị ứng/UNKNOWN tuyệt đối loại; request văn bản đòi ghi kho không có đường gọi writer. Khi kho tăng lên 300 lúc chờ và hợp lệ, refresh snapshot v6 → HTTP 200, có 300 g và thiếu 200 g. Grant thu hồi/cấp lại hoặc quyền mất → nhánh rollback kết thúc, chỉ metadata lỗi, **không** hiển thị món/định danh; UI mời người ăn xử lý grant. Cờ phổ biến ở UI-15/R7 áp riêng `(scope,recipe)`, không xếp hạng vote; favorite không nhân đôi khi đổi scope. |
| **E2E-03b · DB-T11–13/14**: vào plan từ candidate; hai bữa 200+300 cần, tồn 300 g đủ hạn; sinh lại, nhập thêm 200 g, đổi đích. | UI-11 D2/D4 → SQ-08 `resolveForPlan` → MEAL_DISH candidate, không RECIPE hay tồn reservation; ledger không đổi. UI-12 E1/E2 → SQ-09 `calculate` trừ 200 khỏi bản sao còn 100 cho bữa sau → thiếu 200; lần sinh mới cùng nhu cầu đặt **200**, không cộng 400. Mua thêm 200 v+1 ⇒ fingerprint cũ 409; preview mới đủ, `applyPlanShortagesInTx(...,[])` ẩn **dòng nguồn mở**, giữ dòng ẩn lịch sử/tay/đã mua, receipt 200 NO_SHORTAGE, không tạo danh sách rỗng. Nếu không có dòng nguồn từ đầu cũng không tạo list. Chọn đích mới rồi hủy ⇒ chưa E2, không đổi list; nếu đã commit nhưng response mất, cùng key trả receipt cũ sau quyền hiện tại. Lỗi ghi danh sách không rollback plan đã lưu. |
| **E2E-04 · DB-T06/09/10**: chọn hai lô, lô thứ hai version đổi hoặc hết hạn; sau đó đối soát số. | UI-09 I06/I07 → SQ-07b `lockLots`/`balances` kiểm **mọi** lô trước append. Version đổi sinh 409 tải lại FEFO, nếu version đúng mà hết hạn/không đủ sinh 422 sửa lượng, rollback toàn lần; cả hai không có một delta lẻ. Hợp lệ trả 201 (replay 200). Fixture nhập 500, USE −200, I08 loại hết hạn −100, I09 correction +50 → 250 g hiện hữu. F1 đọc riêng purchase (500 nếu nhập mua đã xác nhận, 0 phát sinh mua nếu nhập tay), used=200, expiredDiscard=100; correction +50 hàng riêng; 250 quá hạn chỉ nếu `asOf` sau hạn và còn lượng. QUERY_FAILED → 503, không hiển thị bảng 0. |
| **E2E-05 · DB-T02/03/17**: bị loại khi đang mở list/inbox, thử mở lô và replay mua. | UI-04 A16 → SQ-04B `applyMembershipDecision` + H3.clearOpenAssignments + revoke grant/reset scope trong TX-05; lỗi gỡ assignment rollback luôn membership; nhánh commit giữ dòng đã mua. Tab cũ S02/S11, N03/I02 → guard lại scope/object → 404 chung, receipt cũ không trả; admin biết ID lô cũng không qua guard. UF-05 dọn vùng lưu/response cũ, gọi A07 rồi cá nhân nếu đã mất scope; không để thông báo thành đường lộ lô. |
| **E2E-06 · DB-T14/16/18/19**: revision đã tham chiếu; khóa/vô hiệu hóa trưởng; source metrics lỗi; hai admin request cùng version (hai tab của quản trị duy nhất). | UI-17 C13 ngừng nhưng D3 xem revision lịch sử; C12 food ngừng sau preview → recheck trong TX 422, không publish. UI-19 A23 thu hồi session, **không** chuyển trưởng; A29/A25 xác nhận tác động → SQ-15 khóa/kiểm version, chuyển người ACTIVE sớm nhất hoặc ngừng nhóm, rollback toàn bộ nếu gỡ quyền/phân công lỗi. O01 thiếu metric → MISSING/null và mốc cuối, không 0%; O02 đọc không đổi trạng thái. O03 note-only giữ OPEN hoặc status hiện tại nhưng version+1; RESOLVED thiếu bằng chứng 422; lệnh thứ hai cùng version 409 không chèn action/audit. M03 `active/applied/updated` false → không commit hoặc đóng vụ/công khai; lỗi sau apply rollback cả đích. Đường lỗi trong SQ kết thúc trước success. |

**Kiểm chứng hiện vật ở phiên dựng bộ hợp nhất ban đầu (số liệu lịch sử; kiểm lại phiên TKCT-BT-1.0 ghi ở README.md#kiem-tra):** Markdown đọc bằng `markdown-it` (bảng/fence), **48 liên kết** tương đối hoặc neo xử lý được từ file đích, **92 operation/method–path** phân biệt, **19 realization**, **42 story**, **20 UI** trong chỉ mục. **6 khối JSON** parse được và đối chiếu mẫu với DTO: UUID/decimal/thời gian, lượng 200/500, receipt `NO_SHORTAGE`, báo cáo 250 g, revision và tỷ lệ null; không có OpenAPI để lint hoặc client thật để gọi. PlantUML 1.2026.2 + Graphviz xuất **20 SVG** không lỗi cú pháp (gồm 4 Salt cho UI-13–15 và kết quả AI); đã mở bản HTML tạm trong Chromium và xem hình package, class tổng, SQ-11 và UI mới. Khi xem SQ-11 nên mở SVG/zoom riêng vì khổ ngang dài. Đây là kiểm bản hợp nhất; không xác nhận các hình nguồn đã bị thay thế hay mọi trình Markdown tích hợp sẵn PlantUML. Wireframe chữ dùng được khi không render; bản xuất tạm không đưa vào dự án. Kiểm nhánh rollback bằng cách lần điều kiện và message (không lấy việc SVG parse được làm bằng chứng logic).

**Trạng thái và điều kiện chạy bản thử:** Q1–Q7, H1–H5, `[BT-R01]`–`[BT-R03]` đã chốt cho bản thử (xem §1, §8). Trước khi chạy cần kiểm: PostgreSQL ≥ 15 (UTF8, quyền tạo bảng/advisory lock), biến môi trường theo bảng cấu hình §1 (đặc biệt `DATABASE_URL`, `BOOTSTRAP_ADMIN_PASSWORD`), `AI_PROVIDER_MODE=mock` mặc định (chế độ `http` cần `AI_API_URL`, `AI_API_KEY`, `AI_MODEL`). Chỉ chuyển M3 khi nhóm gốc xác nhận H1–H5 và review hiện vật; chỉ đóng M4 khi có sáu phiếu review thật. Không có tuyên bố đã chạy backend, giao dịch CSDL thật, provider thật, security/backup thực, p95 hay đạt tiêu chí trợ năng.



## Ca thiết kế bổ sung theo slide 08

Dùng fixture độc lập theo từng tình huống. Dữ liệu dưới đây là **kỳ vọng**, không phải kết quả chạy phần mềm.

| Kỹ thuật · mức | Phân vùng/giá trị đầu vào | Oracle | Liên kết |
|---|---|---|---|
| Biên · unit | Hạn còn -1, 0, 3, 4 ngày; tồn=0 tại ngày 3 | Chỉ 0–3 khi lượng >0 là ứng viên nhắc; không ghi lãng phí | [SQ-INT](Sequence/TV2.md#sq-int), DB-T08 |
| Phân lớp · unit | Cùng đại lượng / khác đại lượng / thiếu revision / revision cũ đang có tham chiếu | Quy đổi xác định theo revision lưu; khác/thiếu không cộng nhầm; thiếu dương dưới 1 bước vẫn làm tròn lên | H2, DB-T10/11 |
| Quyết định · integration | Còn quyền?, cùng key?, hash giống?, version còn? | Mất quyền chặn trước lookup; cùng key/hash replay; khác hash 409; key mới mới kiểm version | H5, DB-T05 |
| Quyết định · integration | Kho đổi, grant giữ/thu hồi/cấp lại; provider OK/timeout/schema sai | Kho đổi thì tính lại; grant cũ không dùng; chỉ fallback qua cùng hậu kiểm | [SQ-11](Sequence/TV3.md#sq-11), AI-T06/07 |
| Dựa trên UC · integration | Một lô trong nhiều lô stale; lỗi append/audit; lỗi commit/phản hồi | 409 không để delta lẻ; lỗi trước commit rollback; commit chưa rõ thì đối soát thay hứa đã rollback | DB-T06/E2E-01/04 |
| Quyết định · integration | Quản trị ghi chú/ghi nhận/giải quyết; còn version, có evidence, handler case false | Note-only giữ status; thiếu evidence không ghi; case false giữ PENDING; stale không có audit lẻ | DB-T18/19 |
| Dựa trên UC · acceptance | Mở rộng E2E-01–06 theo bảng; tab mạng lỗi, dữ liệu mất quyền/rỗng/muộn | Đúng UI/route/API, không hiển thị kết quả cũ như mới; giảng viên mở artifact và lần được đến dữ liệu | [UI](UI/README.md), [Realization](Sequence/README.md) |

Giữ số đo PF/FURPS+ trong SRS; chưa chạy kiểm thử hiệu năng, trợ năng ứng dụng, hay phục hồi giao dịch thật. Bảng kiểm tệp của thư mục bàn giao ở [README](README.md#kiem-tra).
