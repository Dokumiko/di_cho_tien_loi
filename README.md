# Đi chợ tiện lợi

Ứng dụng web quản lý mua sắm thực phẩm, tồn kho gia đình theo nguyên tắc **FEFO** (hết hạn trước dùng trước), nhắc hạn tự động, lập kế hoạch bữa ăn và gợi ý món ăn từ AI có hậu kiểm ràng buộc dị ứng/chế độ ăn.

> **Bối cảnh:** Đồ án Nhóm 4 môn **Thiết kế và xây dựng phần mềm**, triển khai bản thử theo quy trình *Phân tích → Thiết kế → Xây dựng → Kiểm thử* trên cơ sở bộ thiết kế chi tiết hợp nhất **TKCT-BT-1.0** (kèm các quy tắc bản thử `[BT-R01]`–`[BT-R04]`; mốc review chéo `M3/M4` của nhóm gốc vẫn đang mở).

---

## 1. Phạm vi chức năng

| Nhóm chức năng | Mã Use Case | Tóm tắt nghiệp vụ chính |
|---|---|---|
| Tài khoản, phiên & hồ sơ | `UC-01`–`UC-03` | Đăng ký, đăng nhập phiên cookie (`HttpOnly`/`SameSite`) + CSRF, hồ sơ ràng buộc ăn uống/dị ứng và quyền chia sẻ ràng buộc tối thiểu theo nhóm (`[BT-R01]`). |
| Nhóm gia đình & quyền | `UC-04` | Tạo nhóm, mời thành viên (TTL 7 ngày), chấp nhận/từ chối lời mời, chuyển trưởng nhóm, rời/xóa thành viên có thu hồi quyền tức thời (`TX-05`). |
| Danh sách mua sắm & mua–nhập kho | `UC-05`–`UC-06` | Tạo/chia sẻ danh sách theo phạm vi Cá nhân/Nhóm, phân công người mua, xác nhận mua (đủ/thiếu/vượt) đồng thời sinh lô kho nguyên tử (`TX-01`, `Idempotency-Key`). |
| Tồn kho FEFO & nhắc hạn | `UC-07`, `INT-01` | Quản lý lô kho theo hạn sử dụng, ghi nhận sử dụng/loại bỏ theo FEFO (`TX-02`), tác vụ nền `INT-01` quét nhắc hạn hằng ngày (`17:00 Asia/Ho_Chi_Minh`, `REMINDER_CRON=0 17 * * *`) và gửi thông báo hộp thư (`TX-04`), kèm **thông báo đẩy về điện thoại** (PWA Web Push `[BT-R04]`, gom 1 tin tóm tắt/người/lượt, giờ yên lặng `22:00–06:00`, hỗ trợ iPhone iOS 16.4+ và Android) khi người dùng bật. |
| Kế hoạch bữa ăn & tính thiếu | `UC-08`–`UC-09` | Lập kế hoạch bữa ăn theo ngày/tuần, tính lượng nguyên liệu thiếu so với tồn kho khả dụng (không ghi `STOCK_CHANGE`) và sinh/gộp mục mua sắm (`TX-03`). |
| Công thức, AI & bộ sưu tập | `UC-10`–`UC-12` | Tìm kiếm/xem công thức, gợi ý món bằng AI (`mock` offline hoặc `http` OpenAI-compatible) theo hai chế độ (*nấu với đồ có sẵn* hoặc *lên thực đơn, cho phép mua thêm tối đa 3 nguyên liệu/món*) với bước **hậu kiểm bắt buộc ở server** (`[BT-R02]`), lưu yêu thích & xem phổ biến. |
| Báo cáo tiêu dùng | `UC-13` | Thống kê mua/dùng/lãng phí theo kỳ (giữ tách đơn vị đo) và danh sách lô quá hạn còn tồn tại thời điểm hiện tại (`asOf`). |
| Quản trị & giám sát | `UC-14`–`UC-16` | Quản lý dữ liệu nền & thư viện công thức chuẩn, kiểm duyệt nội dung nhập tự do, quản trị tài khoản (khóa/ngừng hoạt động an toàn), bảng giám sát vận hành & cảnh báo. |

- **Bề mặt triển khai:** **97** HTTP operations (`/api/v1`: 92 theo TKCT-BT-1.0 + 3 Web Push `[BT-R04]` + 2 đơn vị tự tạo), **20** màn hình giao diện (`UI-01`–`UI-20`) phục vụ cùng origin, cài được như app (PWA), **50** bảng miền (47 gốc + 2 `[BT-R02]` + 1 `PUSH_SUBSCRIPTION` `[BT-R04]`; tổng **51** bảng tính cả `schema_migrations`) + **2** view (`V_LOT_BALANCE`, `V_LOT_STATE`).
- **Tài liệu hệ thống:** [`docs/Tai_Lieu_He_Thong.md`](docs/Tai_Lieu_He_Thong.md) (kiến trúc, luồng chính, cấu hình, triển khai, PWA/Web Push, vận hành, xử lý sự cố).

---

## 2. Kiến trúc & Công nghệ

Hệ thống tuân thủ kiến trúc **3 lớp** kết hợp **Dependency Inversion Principle (DIP)** — cả `application` và `adapters` cùng phụ thuộc vào `contracts` (`H1`–`H5`) và được lắp ghép tại `bootstrap`:

- **Presentation (`src/presentation/web/`):** Express REST controllers (`/api/v1`), middleware bảo mật (`dctl_sid`, `X-CSRF-Token`, kiểm tra `Origin`, xử lý lỗi chuẩn hóa, ghi mẫu vận hành `OPERATION_SAMPLE`) và giao diện SPA Vanilla TypeScript (`UI-01`–`UI-20`) cùng tài nguyên tĩnh tại `public/`.
- **Application (`src/application/`):** Application services điều phối giao dịch nguyên tử `TX-01`–`TX-05`, kiểm quyền tập trung qua `IAccessGuard` (`H1`, chống IDOR/BOLA bằng `404` đồng nhất) và kiểm soát tương tranh (`expectedVersion` → `409`, `Idempotency-Key`).
- **Domain (`src/domain/`):** Thực thể và dịch vụ miền thuần, không phụ thuộc framework/DB (`ConversionPolicy`, `FefoAllocator`, `ShortageCalculator`, `RecipeValidationService`, `MetricAggregator`), xử lý số lượng/tỷ lệ bằng `decimal.js`.
- **Contracts (`src/contracts/`):** Khai báo kiểu dữ liệu nội bộ và các cổng liên mô-đun `H1`–`H5`.
- **Adapters (`src/adapters/`):** PostgreSQL (`pg`, SQL migrations & seed), AI Provider (`DeterministicMockAIProvider`, `HttpJsonAIProvider`), và bộ lập lịch `ReminderScheduler` (`INT-01`).
- **Bootstrap (`src/bootstrap/`):** Nạp cấu hình môi trường, lắp ghép dependency (`container.ts`), tạo Express app (`app.ts`), khởi chạy server (`server.ts`) và nạp dữ liệu demo (`seed-demo.ts`).

**Công nghệ chính:** Node.js ≥ 22 · TypeScript 5 (`strict`) · Express 4 · PostgreSQL ≥ 15 (`pg`) · `decimal.js` · `argon2` (Argon2id) · Vitest · Supertest.

---

## 3. Yêu cầu môi trường & Biến môi trường

### Yêu cầu cài đặt
- **Node.js:** `>= 22.0.0` (kèm `npm`)
- **PostgreSQL:** `>= 15`, bảng mã **UTF8**, user kết nối có quyền tạo bảng/view/index và gọi `pg_advisory_xact_lock` / `pg_advisory_xact_lock_shared`.

### Bảng biến môi trường thiết yếu (từ [`.env.example`](.env.example))

| Biến | Mặc định | Mô tả |
|---|---|---|
| `PORT` | `3000` | Cổng lắng nghe của Express server. |
| `APP_BASE_URL` | `http://localhost:3000` | Origin hợp lệ để kiểm tra CSRF/Same-Origin. |
| `APP_TIMEZONE` | `Asia/Ho_Chi_Minh` | Múi giờ nghiệp vụ (tính hạn dùng, nhắc hạn `INT-01`, báo cáo). |
| `DATABASE_URL` | `postgresql://postgres:postgres@localhost:5432/dichotienloi_dev` | Chuỗi kết nối DB phát triển (UTF-8). |
| `TEST_DATABASE_URL` | `postgresql://postgres:postgres@localhost:5432/dichotienloi_test` | Chuỗi kết nối DB kiểm thử (tên DB **bắt buộc** kết thúc bằng `_test`). |
| `BOOTSTRAP_ADMIN_USERNAME` | `admin` | Tên đăng nhập tài khoản `ADMIN` duy nhất được seed tự động. |
| `BOOTSTRAP_ADMIN_EMAIL` | `admin@dichotienloi.local` | Email tài khoản `ADMIN`. |
| `BOOTSTRAP_ADMIN_PASSWORD` | *(bắt buộc tự điền)* | Mật khẩu khởi tạo `ADMIN` (`8–72` bytes UTF-8); không commit mật khẩu thật. |
| `SESSION_COOKIE_NAME` / `SESSION_TTL_HOURS` / `COOKIE_SECURE` / `TRUST_PROXY` | `dctl_sid` / `24` / `false` / `false` | Cấu hình cookie phiên đăng nhập (`COOKIE_SECURE=true` khi chạy sau HTTPS; `TRUST_PROXY=loopback` khi chạy sau reverse proxy cục bộ như Tailscale Serve). |
| `LOGIN_RATE_LIMIT_MAX` / `WINDOW_SEC` | `5` / `300` | Giới hạn thử đăng nhập sai (`5` lần / `300` giây). |
| `AI_PROVIDER_MODE` | `mock` | `mock` (offline mặc định) hoặc `http` (gọi API OpenAI-compatible). |
| `AI_API_URL`, `AI_API_KEY`, `AI_MODEL` | *(trống)* | Bắt buộc khi `AI_PROVIDER_MODE=http` (hỗ trợ Google AI Studio / OpenAI / Groq / Ollama). |
| `AI_RATE_LIMIT_MAX` / `WINDOW_SEC` | `10` / `60` | Giới hạn tần suất gợi ý AI (`10` lần / `60` giây). |
| `REMINDER_CRON` / `REMINDER_DRAIN_INTERVAL_MS` | `0 17 * * *` / `10000` | Lịch quét nhắc hạn `INT-01` và chu kỳ drain hàng đợi thông báo. |
| `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` / `VAPID_SUBJECT` | *(trống = tắt push)* | Khóa Web Push. Tạo bằng `npx web-push generate-vapid-keys`; `VAPID_SUBJECT` dạng `mailto:` hoặc `https://`. Điền đủ cả 3 hoặc để trống cả 3. Không commit khóa bí mật. |

---

## 4. Hướng dẫn chạy cục bộ (Local Setup)

### Bước 1: Cài đặt dependencies
```bash
npm install
```

### Bước 2: Tạo 2 database PostgreSQL UTF-8
Kết nối PostgreSQL bằng `psql` (hoặc pgAdmin) và tạo hai cơ sở dữ liệu tách biệt:
```sql
CREATE DATABASE dichotienloi_dev WITH ENCODING 'UTF8';
CREATE DATABASE dichotienloi_test WITH ENCODING 'UTF8';
```
Hoặc khởi chạy nhanh PostgreSQL 16 bằng Docker (chỉ bind `127.0.0.1:5432`):
```bash
docker run -d --name dctl-pg -e POSTGRES_PASSWORD=postgres -e POSTGRES_DB=dichotienloi_dev -p 127.0.0.1:5432:5432 postgres:16-alpine
docker exec dctl-pg createdb -U postgres dichotienloi_test
```

### Bước 3: Cấu hình tệp `.env`
Sao chép từ mẫu `.env.example` (`.env` đã nằm trong `.gitignore`):
```bash
# Windows PowerShell
Copy-Item .env.example .env

# macOS / Linux
cp .env.example .env
```
Mở `.env`, chỉnh lại thông tin kết nối PostgreSQL nếu khác mặc định và điền mật khẩu bất kỳ hợp lệ (`8–72` bytes) cho `BOOTSTRAP_ADMIN_PASSWORD` (ví dụ `AdminLocal#2026!`).

### Bước 4: Biên dịch và khởi chạy server
```bash
npm run build
npm start
```
Khi khởi động, server tự động kiểm tra UTF-8, chạy SQL migrations (**50** bảng miền + `2` view, cộng `schema_migrations`), seed tài khoản `ADMIN` cùng danh mục thực phẩm/công thức nền (idempotent) và bật lịch nhắc hạn `INT-01`.

- **Giao diện Web:** `http://localhost:3000`
- **Health check:** `GET http://localhost:3000/health`

> **Khởi chạy nhanh 1 bước trên Windows (Docker Desktop):** sau khi tạo `.env`, chạy [`demo.bat`](demo.bat) (hoặc `demo.bat local` để bỏ qua Tailscale). Script sẽ tự bật Docker/container `dctl-pg` trên `127.0.0.1:5432:5432` đủ cả 2 DB `dichotienloi_dev` và `dichotienloi_test`, cài dependency nếu thiếu, chạy `npm run build`, `npm run seed:demo` và mở server.

### Bước 5: Nạp dữ liệu demo (khuyến nghị khi dùng thử)
Để trải nghiệm ngay đầy đủ 20 màn hình (`UI-01`–`UI-20`), nhóm gia đình, kho FEFO nhiều trạng thái hạn, kế hoạch bữa ăn, biểu đồ báo cáo và hàng đợi kiểm duyệt, chạy lệnh sau (idempotent, chỉ chạy trên DB dev và tự từ chối DB `*_test`):
```bash
npm run build
npm run seed:demo
```

**Tài khoản dùng thử sau khi seed demo** (mật khẩu = tên đăng nhập + `123`; kịch bản trình diễn từng bước ở [docs/Huong_Dan_Demo.md](docs/Huong_Dan_Demo.md)):

| Tài khoản / mật khẩu | Email | Vai trò & Kịch bản sẵn có |
|---|---|---|
| `truongnhom` / `truongnhom123` | `truongnhom@dichotienloi.local` | Trưởng nhóm **Gia đình Minh Anh**; có dị ứng *Hải sản có vỏ* (`HARD`) & *Không ăn cay* (`SOFT`), đã cấp quyền ràng buộc nhóm; có đầy đủ danh sách, kho FEFO và kế hoạch bữa ăn. |
| `thanhvien` / `thanhvien123` | `thanhvien@dichotienloi.local` | Thành viên nhóm **Gia đình Minh Anh**; dị ứng *Đậu phộng* (`HARD`); có mục được phân công mua và thông báo chưa đọc. |
| `canhan` / `canhan123` | `canhan@dichotienloi.local` | Tài khoản cá nhân *Ăn chay* (`HARD`), có 1 lời mời chờ vào nhóm và 1 ràng buộc nhập tự do chờ kiểm duyệt (`UI-18`). |
| `admin` / `admin123` | `admin@dichotienloi.local` | Quản trị viên duy nhất (`UI-17`–`UI-20`). `seed:demo` đặt lại mật khẩu ADMIN thành `admin123` (chỉ DB dev). |

### Bước 6: Chạy kiểm tra kiểu & bộ kiểm thử
```bash
# Kiểm tra kiểu TypeScript strict
npm run typecheck

# Chạy nhanh bộ unit test thuần (không cần PostgreSQL)
npm run test:unit

# Chạy toàn bộ bộ kiểm thử (unit + integration + E2E + security + blackbox; cần TEST_DATABASE_URL)
npm test
```

---

## 5. Cấu trúc thư mục

```text
.
├── docs/                                         # Tài liệu yêu cầu, kiến trúc, CSDL & thiết kế chi tiết chốt
│   ├── De_Bai.md                                 # Đề bài môn học
│   ├── Tai_Lieu_He_Thong.md                      # Tài liệu hệ thống: kiến trúc, vận hành, cấu hình, PWA/Web Push
│   ├── # BÁO CÁO MÔ HÌNH HÓA YÊU CẦU.md          # Đặc tả yêu cầu SRS v2.1
│   ├── Backlog_Tuan_1.xlsx                       # Product Backlog (ST-01..ST-42)
│   ├── Thiet_Ke_Kien_Truc.md                     # Thiết kế kiến trúc 3 lớp
│   ├── Thiet_Ke_Co_So_Du_Lieu.md                 # Thiết kế CSDL (50 bảng miền = 47 gốc + 2 [BT-R02] + 1 PUSH_SUBSCRIPTION [BT-R04], TX-01..TX-05)
│   └── Thiet_Ke_Chi_Tiet/
│       ├── Thiet_Ke_Chi_Tiet_Hop_Nhat_De_Xuat.md # Bản hợp nhất thiết kế chi tiết TKCT-BT-1.0
│       └── Thiet_ke_chi_tiet_hop_nhat_de_xuat/   # Tài liệu theo mô-đun (API, lớp, sequence, UI, truy vết, kiểm chứng)
├── public/                                       # Tài nguyên tĩnh (index.html, styles.css, manifest.webmanifest, sw.js, icons/)
├── src/
│   ├── adapters/                                 # PostgreSQL (SQL migrations, repositories, seed), AI providers, scheduler
│   ├── application/                              # Application services điều phối giao dịch TX-01..TX-05
│   ├── bootstrap/                                # Cấu hình môi trường, DI container, Express app, server, seed-demo
│   ├── contracts/                                # Hợp đồng nội bộ & cổng liên mô-đun H1–H5
│   ├── domain/                                   # Logic nghiệp vụ thuần (FEFO, quy đổi, tính thiếu, hậu kiểm AI, báo cáo)
│   └── presentation/web/                         # REST controllers (/api/v1), middlewares, SPA client (UI-01..UI-20)
├── tests/
│   ├── unit/                                     # Unit test miền thuần & giao diện client
│   ├── integration/                              # Kiểm thử CSDL 50 bảng, Web Push, TX-01..TX-05, DB-T01..T20, AI-T01..T08
│   ├── e2e/                                      # Kiểm thử luồng đầu–cuối E2E-01..E2E-06
│   ├── security/                                 # Kiểm thử hồi quy bảo mật (IDOR, CSRF, SQLi, XSS, DIP)
│   ├── blackbox/                                 # Kiểm thử hộp đen hành trình & biên (BB-01..BB-04)
│   └── helpers/                                  # Tiện ích hỗ trợ kiểm thử (FixedClock, ST-31 rubric)
├── .env.example                                  # Mẫu cấu hình môi trường
├── demo.bat                                      # Script chạy demo nhanh trên Windows (Docker + build + seed + server)
├── CLAUDE.md                                     # Tóm tắt lệnh, quy ước kiến trúc và lưu ý phát triển
├── package.json                                  # Scripts & dependencies
├── tsconfig.json / tsconfig.build.json           # Cấu hình TypeScript strict
└── vitest.config.ts                              # Cấu hình Vitest
```

### Liên kết nhanh bộ tài liệu thiết kế chốt cuối cùng
- Đề bài & Đặc tả yêu cầu: [`docs/De_Bai.md`](docs/De_Bai.md) · [`docs/# BÁO CÁO MÔ HÌNH HÓA YÊU CẦU.md`](docs/%23%20B%C3%81O%20C%C3%81O%20M%C3%94%20H%C3%8CNH%20H%C3%93A%20Y%C3%8AU%20C%E1%BA%A6U.md)
- Kiến trúc & CSDL nền: [`docs/Thiet_Ke_Kien_Truc.md`](docs/Thiet_Ke_Kien_Truc.md) · [`docs/Thiet_Ke_Co_So_Du_Lieu.md`](docs/Thiet_Ke_Co_So_Du_Lieu.md)
- Thiết kế chi tiết hợp nhất **TKCT-BT-1.0**:
  - Tổng thể: [`Thiet_Ke_Chi_Tiet_Hop_Nhat_De_Xuat.md`](docs/Thiet_Ke_Chi_Tiet/Thiet_Ke_Chi_Tiet_Hop_Nhat_De_Xuat.md)
  - Chỉ mục mô-đun: [`Thiet_ke_chi_tiet_hop_nhat_de_xuat/README.md`](docs/Thiet_Ke_Chi_Tiet/Thiet_ke_chi_tiet_hop_nhat_de_xuat/README.md)
  - Quyết định `Q1`–`Q7` & `[BT-R01]`–`[BT-R04]`: [`Quyet_Dinh.md`](docs/Thiet_Ke_Chi_Tiet/Thiet_ke_chi_tiet_hop_nhat_de_xuat/Quyet_Dinh.md)
  - Truy vết yêu cầu – thiết kế – ca kiểm: [`Truy_Vet.md`](docs/Thiet_Ke_Chi_Tiet/Thiet_ke_chi_tiet_hop_nhat_de_xuat/Truy_Vet.md)
  - Kiểm chứng thiết kế: [`Kiem_Chung_Thiet_Ke.md`](docs/Thiet_Ke_Chi_Tiet/Thiet_ke_chi_tiet_hop_nhat_de_xuat/Kiem_Chung_Thiet_Ke.md)

---

## 6. Kết quả kiểm thử mới nhất

Kết quả chạy thực tế trên môi trường Node.js `v22.21.0` + PostgreSQL cục bộ (`npm run typecheck`, `npm run build`, `npm test`):

| Hạng mục kiểm tra | Số tệp | Số ca kiểm | Kết quả |
|---|---:|---:|---|
| TypeScript typecheck (`npm run typecheck`) | — | — | Đạt (`0` lỗi) |
| Biên dịch sản phẩm (`npm run build`) | — | — | Đạt (`0` lỗi) |
| Unit tests (`tests/unit/`) | 31 | 308 | 308/308 đạt |
| Integration tests (`tests/integration/` — `DB-T01–T20`, `AI-T01–T08`, `TX-01–TX-05`, Web Push) | 23 | 128 | 128/128 đạt |
| End-to-End tests (`tests/e2e/` — `E2E-01`–`E2E-06`) | 6 | 23 | 23/23 đạt |
| Security & Architecture regression (`tests/security/`) | 1 | 6 | 6/6 đạt |
| Black-box regression (`tests/blackbox/` — `BB-01`–`BB-04`) | 4 | 19 | 19/19 đạt |
| **Tổng cộng (`npm test`)** | **65** | **484** | **484/484 đạt (100%)** |
