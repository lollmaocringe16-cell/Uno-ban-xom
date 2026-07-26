# UNO Bàn Xóm — Online

## Chạy thử trên máy (tuỳ chọn, để test trước khi deploy)
```
npm install
npm start
```
Mở `http://localhost:3000` trên vài tab trình duyệt để test.

## Deploy lên Render (free, có URL public cố định)

### Bước 1 — Đưa code lên GitHub
1. Vào https://github.com/new, tạo 1 repo mới (ví dụ tên `uno-ban-xom`), để **Public** hoặc **Private** đều được.
2. Upload toàn bộ nội dung thư mục này lên repo đó (kéo-thả file trên trang GitHub cũng được, không cần biết git).

### Bước 2 — Tạo Web Service trên Render
1. Vào https://render.com, đăng ký/đăng nhập (có thể dùng tài khoản GitHub luôn).
2. Bấm **New +** → **Web Service**.
3. Chọn repo `uno-ban-xom` vừa tạo.
4. Điền cấu hình:
   - **Name**: tuỳ ý, ví dụ `uno-ban-xom`
   - **Region**: chọn Singapore (gần VN nhất)
   - **Build Command**: `npm install`
   - **Start Command**: `npm start`
   - **Instance Type**: Free
5. Bấm **Create Web Service**. Chờ 1-2 phút để Render build & deploy.
6. Xong sẽ có URL dạng `https://uno-ban-xom.onrender.com` — đây là link gửi cho bạn bè.

### Lưu ý về gói Free
- Server sẽ "ngủ" sau ~15 phút không có ai truy cập. Lần vào lại đầu tiên sẽ mất khoảng 20-50 giây để server "thức dậy" — cứ đợi, đừng tắt tab.
- Muốn hết bị ngủ thì sau này có thể nâng lên gói trả phí (rẻ nhất ~$7/tháng), không bắt buộc.

## Cách chơi
1. Người tạo phòng bấm **Tạo phòng** → được mã phòng 5 ký tự, gửi mã đó cho bạn bè.
2. Bạn bè vào cùng URL, chọn **Vào phòng**, nhập mã.
3. Chủ phòng chọn số người chơi (2-4), bật/tắt luật chồng bài +2/+4, rồi bấm **Bắt đầu ván**. Chỗ trống sẽ tự có bot chơi thay.

## Luật đã hỗ trợ (bật/tắt được ở phòng chờ, chủ phòng cấu hình)
- Đánh bài, Skip, Reverse, đổi màu Wild, hô UNO (tự phạt 2 lá nếu quên trong 4 giây)
- Chồng bài +2/+4 (bật/tắt)
- Luật Hết 7-0: đánh lá 7 → chọn người đổi toàn bộ bài; đánh lá 0 → mọi người xoay bài theo chiều đánh
- Minigame Sáu: đánh lá 6 → hiện 3 nút, ai bấm đúng đáp án nhanh nhất thì né bốc phạt, người khác bốc 1 lá
- Challenge (tố gian) lá +4: khi bị dính +4, có thể chọn "Challenge" thay vì bốc bài — nếu người đánh +4 gian (có bài hợp lệ khác) thì họ phải bốc thay, nếu tố sai thì mình bốc thêm 2 lá
- Giới hạn thời gian mỗi lượt (tuỳ chọn 10-60 giây) — hết giờ tự động bốc bài/bỏ lượt

## Chưa hỗ trợ (không ảnh hưởng đến trải nghiệm chơi thường)
- Luật giới hạn số bài tối đa trên tay (bị loại nếu cầm quá nhiều)
- Xếp hạng đầy đủ khi hết ván (hiện tại: ai hết bài trước là thắng, ván kết thúc luôn)

Nếu cần thêm 2 luật trên, cứ nói t làm tiếp.
