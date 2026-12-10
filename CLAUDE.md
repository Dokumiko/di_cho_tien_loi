# CLAUDE.md

Đồ án "Đi chợ tiện lợi" (môn Thiết kế và xây dựng phần mềm). Node ≥ 22, TypeScript strict, Express 4, PostgreSQL ≥ 15, SPA TypeScript thuần, PWA + Web Push. Tài liệu hệ thống: `docs/Tai_Lieu_He_Thong.md` (đọc trước khi sửa luồng lớn).

## Lệnh

```bash
npm run typecheck          # tsc --noEmit
npm run test:unit          # không cần DB
npm test                   # tự build trước (pretest), cần TEST_DATABASE_URL
npm start                  # build rồi chạy dist/bootstrap/server.js, đọc .env
npm run seed:demo          # dữ liệu mẫu, chỉ trên DB dev
```

- `TEST_DATABASE_URL` phải trỏ tới DB có tên kết thúc bằng `_test`: test chạy `DROP SCHEMA public CASCADE`.
- Postgres nhanh bằng Docker: `docker run -d --name dctl-pg -e POSTGRES_PASSWORD=postgres -e POSTGRES_DB=dichotienloi_dev -p 127.0.0.1:5432:5432 postgres:16-alpine`, sau đó `docker exec dctl-pg createdb -U postgres dichotienloi_test`, rồi đặt `TEST_DATABASE_URL=postgresql://postgres:postgres@localhost:5432/dichotienloi_test` và `BOOTSTRAP_ADMIN_PASSWORD` (8–72 byte).
- Test UI/E2E import từ `dist/`, nên chạy qua `npm test` (có build) thay vì gọi `vitest` trực tiếp sau khi sửa client.

## Kiến trúc (bị test kiểm tra)

- `src/domain`, `src/application`, `src/contracts` **không** import `express`, `pg` hay `src/adapters`. `presentation` không import `adapters`. Kiểm tra ở `tests/security/security-regression.test.ts`.
- Adapter mới implement interface trong `contracts/`, chỉ được ghép ở `src/bootstrap/container.ts`.
- Kiểm quyền luôn qua `IAccessGuard`; không có quyền thì trả 404 (không phải 403) để không lộ dữ liệu.

## Khi thêm hoặc đổi

- **Migration:** không sửa tệp đã có (sai checksum là server không khởi động). Thêm `src/adapters/sql/migrations/00N_*.sql`.
- **Bảng mới:** sửa số bảng trong `tests/integration/db/migration-full-49.test.ts` và `tests/security/security-regression.test.ts`, cập nhật `docs/Thiet_Ke_Co_So_Du_Lieu.md`.
- **Route mới:** sửa số route (hiện 95) trong `tests/security/security-regression.test.ts`, thêm mô tả vào `docs/Thiet_Ke_Chi_Tiet/Thiet_ke_chi_tiet_hop_nhat_de_xuat/API/`.
- **Biến môi trường:** thêm vào `src/bootstrap/config.ts`, `.env.example` và bảng cấu hình trong README cùng tài liệu hệ thống.
- DELETE không được có body (middleware `rejectBodyOnNoPayloadMethods`); dùng query hoặc POST `/…/remove`.

## Quy ước

- Mọi số lượng dùng `decimal.js` / chuỗi thập phân, DB là `NUMERIC(18,6)`; không dùng `number` cho số lượng.
- Ngày nghiệp vụ là chuỗi `YYYY-MM-DD` theo giờ Việt Nam (`APP_TIMEZONE`); dùng helper trong `src/domain/shared/clock.ts`, không dùng `new Date()` trực tiếp trong domain (lấy từ `Clock`).
- Chữ hiển thị bằng tiếng Việt, không đưa mã tài liệu nội bộ (`UI-xx`, `A23`, `[BT-R01]`) ra giao diện.
- Client chỉ dựng DOM bằng `createEl`/`textContent` (CSP `script-src 'self'`, không inline script, không `innerHTML`).
- Payload gửi AI không được chứa UUID hay `@` (`assertAnonymizedProviderPayload` sẽ ném lỗi).
- Push chỉ gửi sau khi transaction đã commit và không được làm hỏng luồng chính nếu lỗi.

## Bí mật

`AI_API_KEY`, `VAPID_PRIVATE_KEY`, mật khẩu admin chỉ để trong `.env` (đã ignore). Không commit, không ghi vào tài liệu hay log.

## Git

Làm trên nhánh tính năng, không commit thẳng `main`. Commit message tiếng Việt, dạng `feat:`, `fix:`, `docs:`.
