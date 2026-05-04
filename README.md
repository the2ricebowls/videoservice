## 🚀 Veo3Services
*   **Flow Session Management**: Sử dụng session của Flow để duy trì kết nối với Veo 3 qua API
*   **Queue**: Xử lý nhiều yêu cầu cùng lúc, đảm bảo không có tác vụ nào bị bỏ lỡ. lỗi thì lưu jobs làm lại bằng được thì thôi.
*   **Load Balancing & Account Rotation**:
    *   Tự động xoay vòng danh sách tài khoản (Account Rotation).
    *   Chia đều tải trọng (Load Distribution) giúp tối đa hóa hạn mức (quota) của từng tài khoản.
*   **Error Detection & Auto Retry**:
    *   Phát hiện lỗi thời gian thực (Real-time Error Detection).
    *   Retry khi gặp Rate Limit hoặc các lỗi khác. Ưu tiên hoàn thành jobs
*   **Capability**: 
    *   **Text-to-Image / Image-to-Image**: Tạo hình ảnh.
    *   **Text-to-Video / Image-to-Video**: Tạo video.

### 🛠 Kiến trúc hệ thống

*   **Backend**: NestJS (Node.js framework) mang lại sự ổn định và dễ mở rộng.
*   **Database**: Supabase / PostgreSQL để quản lý trạng thái Job và thông tin tài khoản. SQL FIRST, ưu tiên logic SQL.
*   **Storage**: Tích hợp GCP Storage để lưu trữ media đầu ra.
*   **Server riêng xử lý captcha và cookie**.
