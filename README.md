# LingoCabin

MVP dịch cabin trực tiếp cho cuộc họp song ngữ. Website có thể ghi âm, nhận giọng nói, dịch tự động, đọc bản dịch và lưu lịch sử phiên ngay trên thiết bị.

## Tính năng MVP

- Mặc định Việt ↔ Hoa phồn thể.
- Hỗ trợ thêm tiếng Anh, Nhật và Hàn.
- Ghi âm và tải file audio sau khi kết thúc.
- Hiển thị lời gốc và bản dịch gần thời gian thực.
- Tự động đọc bản dịch bằng giọng của trình duyệt.
- Lưu lịch sử cục bộ bằng `localStorage`.

## Chạy local

Yêu cầu Node.js 20.9 trở lên.

```bash
npm install
npm run dev
```

Mở [http://localhost:3000](http://localhost:3000). Nên dùng Chrome hoặc Edge và cho phép truy cập micro.

## Kiểm tra bản production

```bash
npm run build
npm start
```

## Deploy Vercel

1. Đăng nhập [Vercel](https://vercel.com) bằng GitHub.
2. Chọn **Add New → Project**.
3. Import repository `thanhhieu13/lingocabin`.
4. Giữ framework là **Next.js**, Root Directory là `./` và không thêm biến môi trường.
5. Bấm **Deploy**.

Vercel sẽ tự dùng `npm run build`. Mọi lần push tiếp theo lên nhánh `main` sẽ tự động tạo bản deploy production mới.

## Lưu ý

- Khả năng nhận giọng nói phụ thuộc trình duyệt. Chrome và Edge có độ tương thích tốt nhất cho MVP này.
- Audio chỉ được giữ trên thiết bị. Phần văn bản được gửi đến dịch vụ dịch máy từ route `/api/translate`.
