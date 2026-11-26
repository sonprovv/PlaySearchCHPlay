# Google Play Search Tool v5 — Web UI (local + Vercel) + Excel/CSV

## Có gì mới ở V5
- Trình duyệt điều phối: mỗi request chỉ tìm 1 keyword hoặc lấy chi tiết ≤10 app, nên chạy được cả local lẫn Vercel (không bị giới hạn thời gian function). Kết quả hiện dần trong lúc chạy, có nút **Dừng**.
- Sắp xếp (thứ hạng, rating, lượt đánh giá, lượt tải, ngày cập nhật/phát hành, số keyword, tên) và lọc (rating, lượt tải, quảng cáo, giá, danh mục, keyword, ô tìm nhanh).
- Hiển thị dạng **Lưới / Bảng**, phân trang có số trang, nhảy trang, 24/48/96/200 app mỗi trang.
- Tick chọn app; xuất **Excel** hoặc **CSV** theo phạm vi: tất cả / theo bộ lọc / đã chọn. Excel tạo ngay trên trình duyệt (nhúng icon + screenshot); bản local lưu thêm một bản vào `exports/`.
- **Chạy lại keyword lỗi** và gộp vào lượt hiện tại. **Lịch sử** 15 lượt gần nhất lưu trên trình duyệt (IndexedDB).
- Giới hạn: 300 keyword, keyword × app/keyword ≤ 10.000 mỗi lượt.

## Chạy trên Windows

1. Cài Node.js 22.12 trở lên từ https://nodejs.org/ nếu chưa có.
2. Giải nén ZIP rồi nhấp đúp `run.bat`. Lần đầu tự cài thư viện nếu thiếu (cần Internet).
3. Trình duyệt tự mở http://127.0.0.1:18965 (nếu cổng bận, tool tự chọn cổng trống). Giữ cửa sổ BAT mở trong lúc sử dụng; Ctrl+C để tắt.
4. Bấm **❓ Hướng dẫn** trên trang để xem cách dùng từng ô.

Bản local chỉ nghe trên loopback (127.0.0.1), không public Internet. Tool không tải APK.

## Bản online (Vercel)

- Cấu hình ở `vercel.json`; API là các function trong `api/` (dùng chung `play-api.mjs` với server local), giao diện tĩnh trong `public/`.
- Biến môi trường `ACCESS_PASSWORD`: nếu đặt, mọi API (trừ `/api/config`) yêu cầu header `x-access-key`; giao diện tự hỏi mật khẩu và nhớ trên trình duyệt.
- Deploy: tự động — Vercel đã nối với repo GitHub, mỗi lần push lên `main` sẽ deploy production (push nhánh khác tạo bản preview). Deploy tay: `vercel deploy --prod`. Đổi mật khẩu: `vercel env rm ACCESS_PASSWORD production` → `vercel env add ACCESS_PASSWORD production` → deploy lại.
- Google có thể chặn tạm IP datacenter khi chạy nhiều; khi đó dùng **Chạy lại keyword lỗi** sau vài phút, hoặc chạy bản local.

## Chạy trên macOS

1. Giải nén ZIP, nhấp đúp `run.command`. Script tự kiểm tra Node.js (cần 22.12+): nếu thiếu/cũ và máy có Homebrew thì tự `brew install node`, không có Homebrew thì mở trang tải Node.js để cài bản LTS rồi chạy lại. Thư viện (`node_modules`) thiếu thì tự `npm install` (cần Internet).
2. Lần đầu macOS có thể chặn ("không thể mở vì từ nhà phát triển không xác định"): chuột phải `run.command` → **Open** → **Open**. Nếu báo không có quyền chạy, mở Terminal tại thư mục tool và chạy `chmod +x run.command`.
3. Trình duyệt tự mở URL; giữ cửa sổ Terminal mở trong lúc dùng, Ctrl+C để tắt.

Linux: `npm install` rồi `npm start`, mở URL được in ra. CLI cũ và Tool Call vẫn sử dụng được. Menu terminal cũ: `npm run terminal`.

Kiểm thử web (`npm test`) dùng client Google Play giả lập. Giao diện V5 đã được chạy thử end-to-end bằng Edge headless (tìm thật, lọc, xuất Excel/CSV) cả local lẫn Vercel.

## 1. Cài đặt

Cần Node.js >=22.12.0 và kết nối Internet để cài dependency và tìm kiếm. Giải nén ZIP, mở terminal trong thư mục chứa `package.json`:

```bash
npm install
```

## 2. Chạy

```bash
node cli.mjs "sleep tracker" "fasting tracker" "home workout" --limit 10
```

Mặc định tạo `results.xlsx` trong thư mục đang chạy (ghi đè nếu file đã tồn tại; đóng Excel trước khi chạy lại). Chỉ định tên file khác:

```bash
node cli.mjs --keywords-file examples/fitness-keywords.json --country us --lang en --limit 5 --excel fitness.xlsx
```

`--keywords-file` hỗ trợ mảng JSON hoặc TXT mỗi dòng một keyword, bỏ dòng rỗng và dòng bắt đầu bằng #. `--input-file examples/batch-input.json` hoặc `--input '{...}'` nhận JSON đầy đủ, không kết hợp với tham số keyword/country/lang/limit. Có thể thêm `--out results.json --html results.html` nếu muốn giữ các output phụ từ v2. Stdout chỉ in JSON tóm tắt và đường dẫn Excel; lỗi và thông báo lưu file đi stderr.

- `--url-only`: không tải ảnh, vẫn giữ toàn bộ URL ảnh, chạy nhanh hơn và file nhẹ hơn.
- `--screenshot-previews 3`: số screenshot tối đa nhúng mỗi app (0–10, mặc định 3). Tất cả screenshot vẫn có URL riêng.
- `--basic`: bỏ qua request lấy chi tiết app (nhiều trường, screenshot có thể thiếu).
- `--keep-duplicates`: giữ một dòng cho mỗi lần app khớp keyword.
- `--help`: xem các tùy chọn.

## 3. Nội dung Excel

| Sheet | Nội dung |
|---|---|
| Apps | Mỗi app một dòng; icon nhúng, tên, link CH Play bấm mở, package ID, developer, rating, số đánh giá, khoảng lượt tải, mô tả, danh mục, giá, Ads, IAP, ngày phát hành/cập nhật, phiên bản, URL icon/feature graphic/video, thông tin liên hệ, privacy policy, keyword, rank, trạng thái lấy dữ liệu/ảnh. |
| Keywords | Một dòng cho mỗi app khớp keyword, gồm rank theo từng keyword; giữ cả keyword lỗi hoặc rỗng. |
| Screenshots | Tất cả screenshot, mỗi ảnh một dòng; nhúng tối đa 3 preview/app mặc định, link ảnh gốc có thể mở. |
| Summary | Thị trường, ngày truy vấn, số app, keyword lỗi, ảnh nhúng/lỗi, cảnh báo. |

Có bộ lọc, freeze hàng tiêu đề và các cột định danh. Ảnh preview nhúng vào file nên có thể xem offline; chỉ tải ảnh HTTPS từ CDN Google (googleusercontent.com, ggpht.com), có timeout, giới hạn 8 MB mỗi ảnh và resize PNG. Nếu tải lỗi, ảnh không có hoặc CDN không thuộc danh sách cho phép, URL vẫn được giữ và trạng thái được ghi rõ. Feature graphic/video là URL, không nhúng. Mô tả dài quá 32.767 ký tự bị cắt theo giới hạn Excel. Ảnh là đối tượng đặt trên ô, hành vi khi sort/filter phụ thuộc ứng dụng Excel. Không phải mọi trường đều có dữ liệu công khai.

## 4. Tool Call

`tool-schema.json` là schema OpenAI Chat Completions function calling, `examples/agent-prompt.md` hướng dẫn Agent đề xuất keyword. Ví dụ input:

```json
{"keywords":["sleep tracker","fasting tracker","home workout"],"country":"us","lang":"en","limitPerKeyword":10,"fullDetail":true,"removeDuplicates":true}
```

```js
import { search_google_play } from './search.mjs';
const output = await search_google_play({
  keywords:['sleep tracker','fasting tracker','home workout'],
  country:'us', lang:'en', limitPerKeyword:10
});
console.log(output.file); // file Excel trong exports/ với tên duy nhất
```

Agent gọi `search_google_play(JSON.parse(toolCall.function.arguments))` qua dispatcher và nhận đường dẫn file tuyệt đối + thống kê. Host tích hợp phải cung cấp cơ chế download file nếu agent chạy từ xa; đường dẫn local không tự trở thành link công khai. Host có thể đặt đường dẫn bằng tham số thứ hai (không đưa vào tool schema), ví dụ `search_google_play(input, {file:'fitness.xlsx', excelOptions:{embedImages:true,screenshotPreviews:3}})`. Hàm `searchGooglePlay(input)` vẫn trả dữ liệu JSON thô cho code cũ; có thể gọi `writeExcel(data, 'results.xlsx')` từ `excel.mjs` để xuất riêng.

Input: `keywords` 1–100 từ khóa (hoặc `keyword` một từ khóa); `limitPerKeyword` 1–250 (hoặc `limit`), mặc định 20; `country` mặc định us, `lang` en; `fullDetail` và `removeDuplicates` mặc định true. Đây là giới hạn yêu cầu, Google có thể trả ít hơn. Không sử dụng cả alias lẫn tham số chính cùng lúc. Mỗi keyword được tìm lần lượt, mỗi app chỉ lấy chi tiết một lần; lỗi một keyword không làm mất kết quả khác. Nếu tất cả lỗi, tool throw thay vì tạo kết quả giả. Nếu tìm thành công nhưng không có app, vẫn tạo Excel rỗng có tiêu đề.

## 5. Kiểm thử và giới hạn

```bash
npm test
```

7 test search cũ và 3 test logic Excel chạy offline không cần dependency. Test tích hợp Excel thật cần `npm install`; test tạo workbook, đọc lại sheet/hyperlink/ảnh nhúng và kiểm tra lỗi ảnh. Trong môi trường đóng gói, npm registry không truy cập được, do đó test tích hợp chưa chạy, chưa xác minh truy vấn live Google Play. Chạy lại toàn bộ test sau khi cài trên máy có mạng. Dependency không được đóng gói trong ZIP.

Scraper không chính thức: https://github.com/MrAdex77/google-play-scraper. Google có thể thay đổi cấu trúc hoặc giới hạn truy cập; tuân thủ điều khoản và quyền sử dụng dữ liệu, không né CAPTCHA. Nên bắt đầu với 3–10 keyword, 5–10 kết quả/keyword vì mỗi app có thêm request chi tiết và ảnh. Không có số lượt tải từng ngày, doanh thu chính xác, search volume hoặc dữ liệu riêng tư. Keyword AI đề xuất không phải autocomplete chính thức.

### Đổi cổng web trên Windows

Mặc định tool dùng cổng 18965. Nếu bị chiếm, hệ điều hành cấp một cổng trống; không dừng ứng dụng khác. Để ưu tiên cổng khác, mở CMD tại thư mục tool và chạy `set "PORT=19080"` rồi `run.bat`. Xem URL thực tế trong cửa sổ BAT.
