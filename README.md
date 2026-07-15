# LingoCabin

MVP dịch cabin trực tiếp cho cuộc họp song ngữ, tối ưu cho micro phòng họp trên iPhone. Website ghi âm liên tục, chia audio theo nhịp nói, dùng Groq Whisper phiên âm phía server, dịch từng đoạn và tổng hợp biên bản bằng Groq AI khi kết thúc.

## Tính năng MVP

- Chỉ tập trung hai chiều Trung phồn thể ↔ Việt cho chất lượng ổn định.
- Ghi âm và tải file audio sau khi kết thúc.
- Phiên âm phía server bằng `whisper-large-v3-turbo`, không phụ thuộc Web Speech API của Safari.
- Chia giọng nói thành đoạn ngắn 2,5–5 giây; nhận dạng và dịch song song để không bị dồn hàng đợi.
- Hiển thị lời gốc, bản dịch và Pinyin của từng câu tiếng Trung.
- Tự động đọc bản dịch bằng giọng của trình duyệt.
- Groq AI tổng hợp tóm tắt, ý quan trọng, quyết định và việc cần làm.
- Tạo bản nháp ngay khi bắt đầu, lưu lịch sử liên tục bằng IndexedDB trên thiết bị và cho phép xem lại toàn bộ hai cột lời gốc/bản dịch.

## Chạy local

Yêu cầu Node.js 20.9 trở lên.

```bash
npm install
cp .env.example .env.local
npm run dev
```

Thêm `GROQ_API_KEY` vào `.env.local`, sau đó mở [http://localhost:3000](http://localhost:3000) và cho phép truy cập micro.

## Kiểm tra bản production

```bash
npm run build
npm start
```

## Deploy Vercel

1. Đăng nhập [Vercel](https://vercel.com) bằng GitHub.
2. Chọn **Add New → Project**.
3. Import repository `thanhhieu13/lingocabin`.
4. Giữ framework là **Next.js** và Root Directory là `./`.
5. Trong **Environment Variables**, thêm `GROQ_API_KEY` với key từ Groq Console. Có thể giữ nguyên các model trong `.env.example`; `llama-3.1-8b-instant` được dùng riêng cho dịch nhanh.
6. Bấm **Deploy**.

Vercel sẽ tự dùng `npm run build`. Mọi lần push tiếp theo lên nhánh `main` sẽ tự động tạo bản deploy production mới.

## Lưu ý

- Giữ Safari mở và màn hình iPhone sáng trong suốt cuộc họp để tránh iOS đóng băng tiến trình ghi âm.
- Lịch sử MVP nằm trên chính iPhone đang dùng. Xóa dữ liệu Safari hoặc đổi thiết bị sẽ không còn lịch sử; đồng bộ nhiều thiết bị cần thêm đăng nhập và cơ sở dữ liệu server.
- Các đoạn audio WAV ngắn được gửi đến Groq để phiên âm. Bản ghi đầy đủ chỉ tạo trên thiết bị và cần được người dùng tải về để lưu lâu dài.
