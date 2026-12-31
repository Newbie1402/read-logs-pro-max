# Log Viewer

Xem log cũ trên MinIO và log đang chạy trên Dozzle trong cùng một màn hình, không phải tải tay, giải nén hay mở file vài trăm MB bằng editor.

Chạy trên **macOS, Windows, Linux** hoặc đặt trên VPS cho cả team. Chỉ có một file chạy khoảng 10 MB, giao diện mở trong trình duyệt.

![Log Viewer đang mở log, khung bên phải hiện JSON của dòng đang trỏ vào dạng bảng](docs/images/json-panel.png)

- **Tìm trong 1 triệu dòng mất khoảng 0,2 giây**, server dùng khoảng 60 MB RAM ([số đo](#nhanh-cỡ-nào)).
- **Hai tab**: *Log theo ngày* để tra lỗi cũ, *Realtime* để theo dõi log đang chạy.
- **Đọc JSON ngay trong log**: xem dạng bảng, tìm, so sánh, tính nhanh, sửa JSON lỗi.
- **Bấm vào traceId** là thấy request và response đi cùng nhau.
- **Log không rời khỏi hệ thống của bạn**: app chỉ nói chuyện với MinIO và Dozzle.

**Mục lục**: [Có gì hơn](#có-gì-hơn-cách-xem-log-thông-thường) · [Bắt đầu nhanh](#bắt-đầu-nhanh) · [Tính năng](#tính-năng) · [Cách dùng](#cách-dùng-theo-tình-huống) · [Phím tắt](#phím-tắt--thao-tác-nhanh) · [Tốc độ](#nhanh-cỡ-nào) · [Cài đặt & cấu hình](#cài-đặt--cấu-hình) · [Deploy](#deploy-lên-vps-cho-cả-team-dùng-chung) · [Kỹ thuật](#build-từ-nguồn) · [Sự cố](#xử-lý-sự-cố) · [Giấy phép](#giấy-phép)

---

## Có gì hơn cách xem log thông thường

| Việc cần làm | Cách thông thường | Log Viewer |
|---|---|---|
| Xem log hôm trước | Vào MinIO Console, tải từng file `.tar.gz`, giải nén, mở từng file | Chọn khoảng ngày → **Quét** → **Tải & mở logs**, các file được nối theo giờ |
| Mở lại log đã xem | Tìm lại file đã tải | Lấy từ cache, 1 triệu dòng trong 0,09 giây |
| Mở log hàng triệu dòng | Editor phải nạp cả file | Chỉ đọc và vẽ phần đang nhìn |
| Lọc nhiều điều kiện | Nối nhiều lệnh `grep`, dễ mất stack trace | `timeout level:ERROR -health`, stack trace đi cùng dòng lỗi |
| Xem ngữ cảnh quanh dòng tìm được | Nhớ số dòng rồi mở lại file | Bấm **con mắt** để tới đúng dòng đó trong log tổng |
| Tìm response của một request | Copy traceId rồi tìm lại | Bấm vào traceId |
| Đọc JSON dài trên một dòng | Copy sang trang format JSON bên ngoài | Rê chuột hoặc bấm vào, dữ liệu không rời khỏi app |
| Chuyển giữa log cũ và log đang chạy | Hai công cụ, hai cách tìm | Hai tab, cùng bộ lọc và cách đọc JSON |

**Khi nào không hợp:** app được làm cho log kiểu **Spring Boot**. Mỗi bản ghi phải bắt đầu bằng thời gian dạng `2026-09-30T08:15:00`; file không có dòng nào như vậy sẽ không hiện gì. App chỉ để đọc và tìm log, không có cảnh báo hay biểu đồ thống kê.

---

## Bắt đầu nhanh

1. **Cài**: tải source về rồi chạy file cài. Máy chưa có Go thì file cài tự tải bản dùng tạm.
   - Windows: bấm đúp `Cai dat Windows.cmd`
   - macOS / Linux: `sh "Cai dat Mac-Linux.command"`
2. **Đăng nhập**: mở **Log Viewer**, nhập URL trang MinIO Console cùng tài khoản bạn vẫn dùng. Bucket để trống cũng được, app sẽ gợi ý.
3. **Xem log**: bấm **24 giờ** → **Quét** → **Tải & mở logs**.
4. **Muốn xem realtime**: vào **Cài đặt**, điền phần Dozzle, rồi **Quét container** → **Xem realtime**.

Không có MinIO vẫn dùng được: bấm ra ngoài khung đăng nhập để đóng nó, rồi bấm **Mở file .tar.gz** để đọc file có sẵn trên máy, hoặc **{ } JSON** để format JSON.

---

## Tính năng

### Tab "Log theo ngày": tra lỗi cũ

**Được gì:** không còn phải tải và mở từng file. Chọn ngày là có một dòng log liền mạch, đúng thứ tự giờ.

![Trang chủ: chọn khoảng ngày để tải log từ MinIO, hoặc chọn container để xem realtime](docs/images/home.png)

**Cách dùng**
1. Chọn ngày **Từ / Đến**, hoặc bấm **24 giờ / 7 ngày / 30 ngày** (bấm là quét luôn; nút 24 giờ lọc theo đúng giờ, không lấy dư cả ngày).
2. Xem số file, tổng dung lượng và số file đã có trong cache, rồi bấm **Tải & mở logs**.
3. Đang tải mà muốn dừng thì bấm **Hủy**.

**Nên biết**
- App tải 8 file cùng lúc. Rớt mạng thì tự thử lại, tối đa 3 lần mỗi file; file nào hỏng thì báo riêng, các file còn lại vẫn mở được.
- Đang tải vẫn xem log khác được. Tải xong app chỉ báo, không giật màn hình.
- Đăng nhập bằng **tài khoản MinIO Console**, không cần access key riêng. App tự dò S3 API; server không mở S3 API ra ngoài thì app lấy log qua Console.
- Mỗi lần tối đa 400 ngày và 3.000 file.

### Tab "Realtime": theo dõi log đang chạy

**Được gì:** thấy lỗi gần như ngay khi nó xảy ra (trễ khoảng 1 giây), kèm CPU, RAM và phiên bản đang chạy trên cùng màn hình.

![Tab Realtime: nút LIVE, CPU, RAM và phiên bản đang chạy của container](docs/images/realtime.png)

**Cách dùng**
1. Chọn container, chỉnh số phút **Lấy lùi** nếu cần log cũ (mặc định 90 phút, tối đa 24 giờ), rồi bấm **Xem realtime**.
2. Nút **LIVE** đang nháy là đang bám dòng mới. Cuộn lên để đọc thì app tạm dừng và đếm `↓ N dòng mới`; bấm vào đó để về cuối.
3. Lọc như bình thường: dòng mới về cũng được lọc luôn, nên có thể bật **ERROR** rồi để đó theo dõi.

**Nên biết**
- CPU / RAM chuyển vàng từ 80% và đỏ từ 90% giới hạn. Rê chuột vào phiên bản để xem tên image đầy đủ.
- Service nhiều replica được gộp chung. Container redeploy, rớt mạng hay máy ngủ dậy thì app tự nối lại và giữ bộ lọc.

### Chuyển tab, đổi service không mất chỗ đang đọc

**Được gì:** so log cũ với log đang chạy, hoặc lần lỗi qua nhiều service mà không phải tìm lại từ đầu.

- Bấm qua lại giữa hai tab: mỗi bên **giữ nguyên bộ lọc và vị trí đang đọc**. Chấm xanh trên tab nghĩa là bên đó đang có log mở sẵn.
- Ô chọn cạnh logo đổi sang service khác. Ở Realtime là đổi container; ở Log theo ngày là đổi bucket, app **tự tải cùng khoảng ngày và áp lại bộ lọc đang dùng**. Đổi lỗi hoặc bấm Hủy thì log cũ vẫn còn đó.
- Tải lại trang (F5) vẫn mở lại đúng log đang xem.

### Tìm kiếm & lọc

**Được gì:** gõ một dòng là ra lỗi cần tìm, có đủ stack trace.

![Tìm timeout level:ERROR -health: từ khớp được tô nổi, stack trace đi cùng dòng lỗi](docs/images/search.png)

| Gõ vào ô tìm | Kết quả |
|---|---|
| `connection reset` | Đúng cụm "connection reset" |
| `/seat OR /issue` | Có một trong hai |
| `"đặt vé" AND "thất bại"` | Có cả hai cụm |
| `timeout -health` | Có `timeout`, bỏ dòng có `health` |
| `level:ERROR thread:tomcat logger:bank` | Lọc theo level, thread, logger |

Không phân biệt hoa thường (với chữ không dấu).

**Không muốn nhớ cú pháp?** Bấm **＋ Bộ lọc**, mỗi dòng một điều kiện, chọn `AND` / `OR` / `IS NOT`:

![Bộ lọc nhiều điều kiện: mỗi dòng một điều kiện, chọn AND, OR hoặc IS NOT](docs/images/filter.png)

Có `OR` thì mỗi vế được xét riêng: `A OR B -C` nghĩa là "A, hoặc B mà không có C". Muốn bỏ C ở cả hai vế thì gõ `A -C OR B -C`, hoặc dùng **＋ Bộ lọc**: `IS NOT` ở đó luôn bỏ C ở mọi vế.

**Tìm thấy rồi thì sao?**
- Bấm **con mắt** để tới đúng dòng đó trong log tổng, đọc tiếp những gì xảy ra trước và sau.
- Bấm nhiều nút level cùng lúc, ví dụ `ERROR` + `WARN`. Giữ **Shift** khi bấm để loại level đó ra.
- **Xuất .txt.gz** để gửi toàn bộ kết quả lọc cho người khác. Màn hình hiện tối đa 100.000 dòng khớp, file xuất ra thì không giới hạn.
- Biết sẵn số dòng: **Hiển thị → Đến dòng**, gõ số rồi `Enter`.

### Ghép request / response theo traceId

**Được gì:** biết ngay request nào nhận về gì và mất bao lâu, kể cả khi log của nhiều người dùng nằm xen nhau.

![Khung hiện request và response cùng traceId, cách nhau 420 ms](docs/images/trace.png)

**Cách dùng:** bấm vào traceId có nút ⇄. Khung mở ra có mọi dòng cùng traceId (tối đa 200) và khoảng thời gian từ dòng đầu tới dòng cuối. Trong khung vẫn mở, so sánh được JSON; bộ lọc phía sau giữ nguyên.

**Nên biết:** nhận dạng được dòng bắt đầu bằng `[traceId]`, hoặc có `[traceId]` ở tiêu đề dưới vạch kẻ `═════`. Đang xem Realtime mà response chưa về thì cứ để khung mở, có là app tự thêm vào.

### Công cụ JSON

**Được gì:** không phải copy dữ liệu khách hàng lên trang format JSON bên ngoài nữa. Mọi thứ nằm ngay trong app.

**Xem JSON trong log**
- Rê chuột vào đoạn `{...}` để xem ở khung bên phải, bấm vào để mở popup. **Ghim** để giữ JSON đang xem.
- **Bảng**: danh sách object thành hàng và cột, dễ dò. **JSON**: có màu, số dòng, bấm ▼ để thu gọn từng khối, thanh dọc nối đầu với cuối khối.
- Gõ tên trường để tìm, `Enter` / `Shift+Enter` để tới chỗ sau / trước.
- **ID dài và số lẻ giữ nguyên như bản gốc** (`12345678901234567890`, `1.10`), không bị làm tròn như nhiều công cụ chạy trên trình duyệt. Cần trình duyệt bản mới.
- **Copy** nội dung, hoặc copy thành file `.json` để dán vào khung chat (bản chạy trên VPS thì tải file về).

**So sánh 2 JSON**: tìm xem lần chạy lỗi khác lần chạy đúng ở đâu

![So sánh 2 JSON: các trường khác giá trị được tô vàng](docs/images/compare.png)

Bấm mũi tên hai chiều ở dòng thứ nhất, rồi ở dòng thứ hai; hoặc bấm **So sánh JSON** và dán tay. Vàng là khác giá trị, đỏ là chỉ có bên trái, xanh là chỉ có bên phải. Khác thứ tự trường không bị tính là khác nhau; mảng thì so theo vị trí.

**JSON Formatter**: dán JSON bất kỳ, sai thì sửa giúp

![JSON Formatter: JSON lỗi đã được sửa, xem dạng bảng](docs/images/formatter.png)

Bấm **{ } JSON** trên đầu trang rồi dán vào. JSON sai thì app chỉ ra chỗ bị lỗi. Lỗi nhẹ như thiếu ngoặc, thiếu hoặc dư dấu phẩy, bị cắt ở cuối, hay nhiều JSON dán liền nhau thì có nút **Sửa nhanh** (ảnh trên là sau khi sửa). Rê chuột vào nút để xem trước app sẽ sửa gì, `Ctrl/Cmd+Z` để hoàn lại.

**Tính nhanh**: cộng tiền ngay trên JSON

![Thanh tính nhanh: bấm vào các số trong JSON để cộng giá vé và thuế](docs/images/calc.png)

Bấm lần lượt vào các số để cộng dồn, đổi phép tính bằng `+ − × ÷`, hoặc gõ tay cả dấu ngoặc. Mở JSON khác thì phép tính vẫn còn, nên cộng được số từ nhiều dòng log.

### Giao diện

**Được gì:** đọc log lâu đỡ mỏi mắt, và ai cũng phân biệt được mức lỗi. Tất cả nằm trong menu **Hiển thị** và được nhớ cho lần sau.

- **4 bảng màu**: Tối, Tối dịu mắt, Sáng, Mù màu đỏ–lục. ERROR có dấu ✕, WARN có dấu ▲ nên không phải phân biệt chỉ bằng màu.
- Cỡ chữ log 11–16px, tự ngắt dòng, giờ máy hoặc giờ UTC, ẩn / hiện cột Thread và Logger.
- Kéo mép cột để đổi độ rộng.

| Tối | Tối dịu mắt |
|---|---|
| ![Bảng màu Tối](docs/images/theme-dark.png) | ![Bảng màu Tối dịu mắt](docs/images/theme-soft.png) |
| **Sáng** | **Mù màu đỏ–lục** |
| ![Bảng màu Sáng](docs/images/theme-light.png) | ![Bảng màu Mù màu đỏ–lục](docs/images/theme-colorblind.png) |

<sub>Ảnh trong README chụp từ app thật với dữ liệu giả.</sub>

### Gọn nhẹ và riêng tư

- **Không cài thêm gì**: một file chạy, không cần database hay Node.js. Trên macOS, đóng tab trình duyệt là app tự thoát.
- **Log không đi qua dịch vụ nào khác**: app chỉ nói chuyện với MinIO và Dozzle của bạn. Mặc định chỉ máy bạn mở được; đặt trên VPS thì khóa bằng mật khẩu.
- **Không đầy ổ đĩa**: bấm **Cache** để xem và xóa log theo từng ngày. Log cũ hơn 14 ngày được tự dọn khi mở app (đổi được trong **Cài đặt**). File gốc trên MinIO không bị ảnh hưởng.

---

## Cách dùng theo tình huống

**Khách báo lỗi lúc 9 giờ sáng hôm qua**
1. Tab **Log theo ngày** → chọn ngày → **Quét** → **Tải & mở logs**.
2. Tìm mã đơn hoặc `timeout level:ERROR`.
3. Bấm **con mắt** ở dòng nghi ngờ để đọc các dòng trước và sau nó.
4. Bấm **traceId** để xem request đã gửi gì và nhận về gì.

**Vừa deploy, muốn xem có lỗi không**
1. Tab **Realtime** → chọn container → **Xem realtime**.
2. Kiểm tra phiên bản ở dòng LIVE đã đúng bản mới chưa.
3. Bấm **ERROR** và **WARN** để chỉ hiện hai level này, rồi để LIVE chạy.

**Cùng một API, lần được lần lỗi**
1. Tìm tên API, bấm mũi tên hai chiều ở dòng chạy đúng, rồi ở dòng bị lỗi.
2. Xem các trường được tô màu trong khung so sánh.

**Lỗi đi qua nhiều service**
1. Lọc theo mã đơn hoặc traceId ở service đầu tiên.
2. Đổi service ở ô cạnh logo. App mở cùng khoảng ngày và áp lại bộ lọc đó, chỉ việc đọc tiếp.

**Đối chiếu tiền trong response**
1. Bấm vào đoạn JSON, rồi bấm lần lượt các số cần cộng.
2. Tổng hiện ở thanh tính bên dưới; mở JSON của dòng khác để cộng tiếp.

**Gửi log cho người khác**
- Một dòng: bấm vào **số dòng** để copy. Cả kết quả lọc: **Xuất .txt.gz**. Một đoạn JSON: **Copy file**.

---

## Phím tắt & thao tác nhanh

`Alt` là phím `⌥` trên Mac.

| Thao tác | Chức năng |
|---|---|
| `Ctrl/Cmd+F` | Tới ô tìm (đang mở JSON thì tìm trong JSON) |
| `Enter` / `Shift+Enter` trong ô tìm JSON | Chỗ khớp sau / trước |
| `Alt+Z` | Bật / tắt tự ngắt dòng |
| `Alt+=` / `Alt+-` | Tăng / giảm cỡ chữ log |
| `Esc` | Đóng khung trên cùng, hoặc hủy khi đang mở log |
| `Shift` + bấm level | Loại trừ level đó |
| Bấm **số dòng** | Copy nguyên dòng log |
| Bấm **con mắt** (khi đang lọc) | Tới dòng đó trong log tổng |
| Bấm **mũi tên hai chiều** ở 2 dòng | So sánh JSON của 2 dòng |
| Rê chuột / bấm vào `{...}` | Xem nhanh / mở popup JSON |
| Bấm vào dòng | Tô sáng dòng để theo dõi |

---

## Nhanh cỡ nào

Tìm một từ chỉ xuất hiện một lần, nằm gần cuối log **1 triệu dòng** (213 MB):

```mermaid
%%{init: {"theme":"base","themeVariables":{"xyChart":{"plotColorPalette":"#2a78d6","backgroundColor":"#ffffff","titleColor":"#222222","xAxisLabelColor":"#222222","yAxisLabelColor":"#222222","yAxisTitleColor":"#222222"}},"xyChart":{"width":760,"height":260}}}%%
xychart-beta horizontal
    title "Thời gian một lần tìm trong 1 triệu dòng (thấp hơn là tốt hơn)"
    x-axis ["Log Viewer: 0,20 s", "grep -i, file đã giải nén: 2,16 s", "tar + grep -i, file nén: 2,15 s"]
    y-axis "Giây" 0 --> 2.5
    bar [0.205, 2.165, 2.154]
```

Log dài ra thì thời gian tìm tăng gần như theo tỉ lệ:

```mermaid
%%{init: {"theme":"base","themeVariables":{"xyChart":{"plotColorPalette":"#2a78d6","backgroundColor":"#ffffff","titleColor":"#222222","xAxisLabelColor":"#222222","yAxisLabelColor":"#222222","yAxisTitleColor":"#222222"}},"xyChart":{"width":760,"height":260}}}%%
xychart-beta horizontal
    title "Log Viewer: thời gian tìm theo số dòng log"
    x-axis ["100 nghìn dòng: 0,02 s", "1 triệu dòng: 0,20 s", "5 triệu dòng: 1,01 s"]
    y-axis "Giây" 0 --> 1.2
    bar [0.025, 0.205, 1.014]
```

Tải 24 file log của một ngày từ MinIO (29 MB nén, 1 triệu dòng), tính tới lúc đọc được:

```mermaid
%%{init: {"theme":"base","themeVariables":{"xyChart":{"plotColorPalette":"#2a78d6","backgroundColor":"#ffffff","titleColor":"#222222","xAxisLabelColor":"#222222","yAxisLabelColor":"#222222","yAxisTitleColor":"#222222"}},"xyChart":{"width":760,"height":260}}}%%
xychart-beta horizontal
    title "Tải và giải nén 24 file log (thấp hơn là tốt hơn)"
    x-axis ["Log Viewer, mở lại từ cache: 0,09 s", "Log Viewer, tải lần đầu: 0,64 s", "Tải và giải nén từng file: 4,32 s"]
    y-axis "Giây" 0 --> 5
    bar [0.086, 0.636, 4.322]
```

MinIO ở đây là bản giả lập, mỗi kết nối 10 MB/s và trễ 30 ms, nên hãy xem đây là tỉ lệ chứ không phải thời gian trên mạng của bạn. Nếu đường mạng của bạn nghẽn ở tổng băng thông thì tải song song sẽ lợi ít hơn.

**Cảm giác khi dùng** (trên trình duyệt, đang mở log 1 triệu dòng):

| Thao tác | Kết quả |
|---|---:|
| Khởi động app | 0,01 s (lần chạy đầu tiên 0,5 s) |
| Mở log đã nạp tới lúc thấy dòng | 0,03 s |
| Bấm `Enter` tới lúc thấy kết quả tìm | 0,23 s |
| Nhảy tới dòng bất kỳ | 0,03 s |
| Cuộn liên tục | 120 khung hình/giây, trang chỉ giữ tối đa 160 dòng |
| Log realtime từ lúc phát ra tới lúc hiện | khoảng 1 s, chậm nhất 2 s |
| Formatter, JSON 112 KB (1.000 object) | 0,1 s dạng Bảng, 0,2 s dạng JSON |
| Formatter, JSON 798 KB (7.000 object) | 0,5 s dạng Bảng, 1,6 s dạng JSON |

**Chi tiết phía server** theo số dòng log:

| Thao tác | 100 nghìn dòng (21 MB) | 1 triệu dòng (213 MB) | 5 triệu dòng (1,07 GB) |
|---|---:|---:|---:|
| Mở file `.tar.gz` (giải nén + lập chỉ mục) | 0,06 s | 0,54 s | 2,53 s |
| Tìm một từ | 0,02 s | 0,20 s | 1,01 s |
| Lọc `level:ERROR` | 0,02 s | 0,16 s | 0,79 s |
| Tìm `A OR B` | 0,04 s | 0,35 s | 1,83 s |
| Lấy 100 dòng ở vị trí bất kỳ | 0,4 ms | 0,3 ms | 0,3 ms |
| Xuất toàn bộ dòng ERROR ra `.txt.gz` | 0,02 s | 0,17 s | 0,93 s |
| RAM của server sau khi chạy hết | 60 MB | 61 MB | 62 MB |

<details>
<summary>Cách đo</summary>

- Máy MacBook chip Apple M4 Pro, RAM 24 GB, macOS 15.6. Đo ngày 31/12/2026.
- Log giả kiểu Spring Boot, khoảng 1% là ERROR kèm stack trace. Số dòng ở trên là số bản ghi, chưa tính dòng stack trace.
- Gọi thẳng HTTP API của app trên cùng máy và lấy trung vị: tìm và lọc 7 lần, lấy dòng 50 lần, mở và xuất file 3 lần. File đã nằm sẵn trong bộ nhớ đệm của hệ điều hành. Bảng này chưa gồm thời gian tải từ MinIO và thời gian trình duyệt vẽ.
- `grep` là bản có sẵn trên macOS (`grep -ic`), đo 3 lần. Bản grep khác hoặc `ripgrep` có thể nhanh hơn, mình chưa so.
- Tải từ MinIO: đo 3 lần, xóa cache trước mỗi lần tải mới. Bên so sánh là `curl` rồi `tar` lần lượt từng file từ cùng server giả, chưa tính thời gian bấm tay.
- Trình duyệt: Chromium chạy ẩn, cửa sổ 1360×760. Mở, tìm, nhảy dòng đo 5–15 lần. Cuộn 5 giây, 120 px mỗi khung hình; cuộn rất nhanh (1.500 px mỗi khung hình) thì vẫn 120 khung hình/giây nhưng khoảng 2% số khung hình chưa kịp có chữ.
- Realtime: Dozzle giả phát 3 dòng mỗi giây, đo 37 dòng. App hỏi log mới mỗi 2 giây nên độ trễ nằm trong khoảng 0–2 giây.

</details>

---

## Cài đặt & cấu hình

### 1. Cấu hình

Điền thông tin vào file `.env` cạnh file chạy (hoặc mở app và nhập trong màn hình Cài đặt — app tự lưu lại):

```env
# URL trang MinIO Console (dán cả link /browser/<bucket> cũng được)
MINIO_CONSOLE_URL=https://minio.example.com
# URL trang đăng nhập (tùy chọn, nếu khác URL chính)
MINIO_LOGIN_URL=https://minio.example.com/login
# Tên đăng nhập + mật khẩu của trang MinIO Console
MINIO_USERNAME=xxxxx
MINIO_PASSWORD=xxxxx
# Bucket chứa log (để trống thì app tự lấy danh sách bucket để chọn)
MINIO_BANK_TRANSACTION_BUCKET=accounting-file-logs

# S3 API endpoint — KHÔNG cần điền: app tự dò và lưu lại sau lần đầu
MINIO_URL=

# Dozzle, chỉ cần khi dùng tab Realtime (user/mật khẩu để trống nếu Dozzle không khóa)
DOZZLE_URL=https://dozzle.example.com
DOZZLE_USERNAME=
DOZZLE_PASSWORD=
```

Xem `.env.example` cho đầy đủ các tùy chọn (`PORT`, `CACHE_DIR`, `KEEP_ARCHIVES`, `AUTO_CLEAN_DAYS`).

### 2. Khởi động

- **macOS**: chạy `./build.sh mac-app` để tạo `dist/LogViewer.app`, sau đó kéo app này vào Dock và bấm để mở nhanh. **Đóng tab trình duyệt là app tự thoát** sau khoảng 3 giây (đang mở nhiều tab thì tính tab cuối cùng, tải lại trang không bị thoát); nút **Thoát** trong giao diện vẫn thoát ngay.
- Nếu không cần app bundle: mở Terminal, kéo file `LogViewer-macOS-arm64` (Apple Silicon) hoặc `LogViewer-macOS-amd64` (Intel) vào cửa sổ, Enter.
- **Windows**: gửi file `dist/LogViewer-Windows.zip`. Người nhận **giải nén**, bấm đúp `Cai dat.cmd` (không cần admin) là có icon **Log Viewer** ở Desktop và menu Start; muốn ghim xuống taskbar thì bấm chuột phải vào icon đó. App nằm ở `%LOCALAPPDATA%\Programs\LogViewer`, chạy lại `Cai dat.cmd` của bản mới để cập nhật, cấu hình được giữ nguyên.
  - Zip không kèm `.env` vì có mật khẩu. Muốn người nhận khỏi nhập tay thì tự bỏ `.env` vào cạnh `Cai dat.cmd`.
  - Lần đầu Windows có thể hiện "Windows protected your PC" vì app chưa ký số: bấm **More info → Run anyway**.
  - App đang chạy ngầm mà bấm lại icon thì chỉ mở lại trình duyệt.
- **Linux**: giải nén `LogViewer-linux-amd64.tar.gz` hoặc `LogViewer-linux-arm64.tar.gz`, chạy `./LogViewer`; file `LogViewer.desktop` dùng để tạo shortcut trong menu ứng dụng.

Trình duyệt tự mở tại `http://localhost:8765` (đổi cổng bằng `PORT` trong `.env`).

> Lần đầu chạy trên macOS nếu bị chặn Gatekeeper:
> ```sh
> xattr -d com.apple.quarantine LogViewer-macOS-arm64
> ```

### 3. Cấu trúc bucket được hỗ trợ

```
<bucket>/
  2026-09-30/
    accountant_logs_2026-09-30_07-00.tar.gz   <- phần đuôi 07 là giờ
    accountant_logs_2026-09-30_08-00.tar.gz
  2026-10-01/
    ...
```

Trong mỗi archive có thể chứa file `.log` và file `.gz` (log rotate) ở bất kỳ thư mục con nào — app giải nén hết và chỉ giữ file log/text.

---

## Gửi app cho người khác (chỉ cần gửi source)

**Người gửi**: commit xong thì đóng gói bằng lệnh dưới. Đừng nén tay cả thư mục, vì sẽ kèm theo `.env` (mật khẩu) và log trong `dist/`.

```sh
git archive --format=zip --prefix=LogViewer/ -o ~/Desktop/LogViewer-source.zip HEAD
```

**Người nhận**: giải nén rồi chạy file cài. File này tự nhận diện máy, build, cài và tạo icon **Log Viewer**; máy chưa có Go thì tự tải bản dùng tạm (70–80 MB, cần mạng). Chạy lại file cài của source mới để cập nhật, cấu hình được giữ nguyên.

- **Windows**: bấm đúp `Cai dat Windows.cmd`. Nếu hiện "Windows protected your PC" thì bấm **More info → Run anyway**.
- **macOS**: mở Terminal, gõ `sh ` (có dấu cách), kéo file `Cai dat Mac-Linux.command` vào cửa sổ rồi Enter. Bấm đúp cũng được nhưng macOS thường chặn file tải từ mạng.
- **Linux**: `sh "Cai dat Mac-Linux.command"`

Cài xong có thể xóa thư mục source. Muốn người nhận khỏi nhập cấu hình thì gửi riêng file `.env` để họ đặt cạnh file cài trước khi chạy.

---

## Bộ nhớ cache — đang lưu gì, ở đâu?

Mặc định cache nằm ở thư mục `log-cache/` cạnh file chạy (đổi được trong Cài đặt):

```
log-cache/
  extracted/2026-09-30/07-accountant_logs_.../accountant-service.log ...
  archives/          <- chỉ có nếu bật "giữ lại file .tar.gz"
  imported/          <- log từ file .tar.gz mở local
  tmp/               <- file tạm, tự dọn khi mở app
```

Mọi thứ xóa được an toàn trong app — file gốc trên MinIO không bị ảnh hưởng.

---

## Deploy lên VPS (cho cả team dùng chung)

Đặt `HOST=0.0.0.0` để truy cập từ ngoài và `APP_PASSWORD` để khóa bằng mật khẩu.

### 1. Build & đẩy file lên server

```sh
./build.sh          # có LogViewer-linux-amd64 / -arm64 trong dist/
```

Copy 2 file lên VPS (thay IP của bạn):

```sh
scp dist/LogViewer-linux-amd64 deploy/logviewer.service root@<IP-VPS>:/tmp/
ssh root@<IP-VPS> "
  mkdir -p /opt/logviewer && mv /tmp/LogViewer-linux-amd64 /opt/logviewer/ &&
  useradd -r -s /usr/sbin/nologin logviewer 2>/dev/null;
  cp /tmp/logviewer.service /etc/systemd/system/ && nano /opt/logviewer/.env
"
```

### 2. File `.env` trên VPS

```env
MINIO_CONSOLE_URL=https://minio.example.com
MINIO_LOGIN_URL=https://minio.example.com/login
MINIO_USERNAME=xxxx
MINIO_PASSWORD=xxxx
MINIO_BANK_TRANSACTION_BUCKET=accounting-file-logs

HOST=0.0.0.0          # cho phép truy cập từ ngoài
APP_PASSWORD=matkhau-team   # BẮT BUỘC đặt khi để public
AUTO_CLEAN_DAYS=14
```

### 3. Chạy như service

```sh
chmod +x /opt/logviewer/LogViewer-linux-amd64
chown -R logviewer:logviewer /opt/logviewer
systemctl daemon-reload
systemctl enable --now logviewer
journalctl -u logviewer -f     # xem log app
```

App chạy ở cổng 8765. Đặt nginx phía trước để có HTTPS + domain:

```nginx
server {
    listen 443 ssl;
    server_name logs.example.com;
    # ssl_certificate ...; ssl_certificate_key ...;

    location / {
        proxy_pass http://127.0.0.1:8765;
        proxy_set_header Host $host;
        proxy_read_timeout 300s;    # tải archive lớn
        proxy_buffering off;        # stream log mượt hơn
    }
}
```

> **Bảo mật**: `APP_PASSWORD` khóa toàn bộ API (ai không có mật khẩu chỉ thấy trang nhập mật khẩu). Cookie phiên sống 30 ngày. Nếu chỉ dùng nội bộ qua VPN/WireGuard thì vẫn nên đặt để chặn scan bừa.

### Deploy bằng Docker Compose

Trên máy deploy, tạo file cấu hình và khởi động:

```sh
cp .env.example .env
# Điền MINIO_* và APP_PASSWORD trong .env
docker compose up -d --build
```

App sẽ chạy ở `http://<server>:8765`. Cache và file cấu hình được giữ trong
volume `logviewer-data` khi container được build hoặc tạo lại. Đổi cổng public bằng
`LOGVIEWER_PORT`, ví dụ `LOGVIEWER_PORT=9001 docker compose up -d`.

Xem log hoặc dừng app:

```sh
docker compose logs -f logviewer
docker compose down
```

### Deploy production bằng Docker Swarm + GitHub Actions

Workflow production chạy khi có push vào nhánh `prod`. Nhánh làm việc dùng
`feat/...` hoặc `fix/...`, mở PR vào `dev`; sau khi `dev` được merge/promote
sang `prod`, GitHub Actions sẽ build image theo commit, push lên GHCR và
deploy stack với tag immutable `sha-<commit>`.

Trên Swarm manager, chuẩn bị một lần:

```sh
sudo mkdir -p /opt/logviewer/data
sudo docker swarm init # chỉ chạy nếu máy chưa là Swarm manager
```

Tạo GitHub Environment `production` và các secrets sau:

| Secret | Nội dung |
|---|---|
| `DEPLOY_HOST` | Host/IP của Swarm manager |
| `DEPLOY_USER` | User SSH có quyền dùng Docker |
| `DEPLOY_SSH_KEY` | Private key deploy |
| `DEPLOY_KNOWN_HOSTS` | Kết quả `ssh-keyscan -H <host>` |
| `TAILSCALE_AUTHKEY` | Auth key để GitHub Actions vào tailnet |
| `GHCR_USERNAME` | User GitHub/PAT owner package |
| `GHCR_TOKEN` | PAT có quyền đọc package GHCR trên VPS |

GitHub Actions không lưu, upload hoặc ghi đè `.env`. Hãy tạo file cố định trên
VPS tại `/opt/logviewer/data/.env` trước lần deploy đầu tiên:

```env
HOST=0.0.0.0
PORT=8765
CACHE_DIR=/data/log-cache
APP_PASSWORD=doi-mat-khau-nay
MINIO_CONSOLE_URL=https://minio.example.com
MINIO_USERNAME=...
MINIO_PASSWORD=...
MINIO_BANK_TRANSACTION_BUCKET=...
AUTO_CLEAN_DAYS=14
KEEP_ARCHIVES=false
```

Phân quyền file cấu hình:

```sh
sudo mkdir -p /opt/logviewer/data
sudo chmod 700 /opt/logviewer/data
sudo chmod 600 /opt/logviewer/data/.env
```

Stack dùng bind mount `/opt/logviewer/data:/data`, nên cache, `.env` và config
được giữ nguyên qua mọi lần deploy/rollback trên VPS. Service chỉ chạy một
replica trên manager vì cache hiện là dữ liệu local; log container được Docker
rotate ở mức 10 MB/file, giữ 5 file. Healthcheck dùng `/healthz`, còn
`APP_PASSWORD` vẫn bảo vệ toàn bộ API nghiệp vụ.

Stack Swarm truyền các biến từ file `.env` cố định trên VPS vào container. Khi
deploy bằng workflow, VPS tự pull image từ GHCR rồi Docker Compose plugin đọc
`/opt/logviewer/data/.env` để render stack trước khi đưa vào Swarm; vì vậy máy
manager cần có lệnh `docker compose` (không chỉ `docker stack`). Nếu dùng
Tailscale, đặt `DEPLOY_HOST` là IP Tailscale của Swarm manager và cho phép SSH
qua tailnet; workflow sẽ kết nối Tailscale trước lệnh SSH/SCP đầu tiên.
Production build hiện target `linux/amd64` để phù hợp với Intel M720q và tránh
chi phí emulation ARM trong GitHub Actions.

Không cần chạy lệnh deploy thủ công; chỉ cần merge code từ `dev` vào `prod`.

---

## Build từ nguồn

Yêu cầu: Go >= 1.22 (`brew install go`).

```sh
./build.sh       # build dist/ cho macOS arm64 + amd64, Windows/Linux và tạo LogViewer.app
./build.sh mac-app  # chỉ build/tạo dist/LogViewer.app để ghim vào Dock
go test ./...    # chạy unit test
go vet ./...     # kiểm tra tĩnh
```

Toàn bộ frontend được nhúng vào binary (không cần web server hay Node.js gì thêm).
Lưu ý: `build.sh` không ghi đè `dist/.env` đã có sẵn, và `.env` (chứa mật khẩu) nằm trong `.gitignore` — không bao giờ commit.

---

## Kiến trúc (cho ai muốn sửa code)

```
main.go                  khởi động, mở trình duyệt, dọn cache lúc bật
internal/config          đọc/ghi .env
internal/s3x             client MinIO:
                           - client.go     S3 API trực tiếp (minio-go)
                           - console.go    chế độ qua Console API + tự dò endpoint
internal/dozzle          client Dozzle: danh sách container, log cũ, stream, CPU/RAM
internal/store           cache: giải nén stream (tar.gz + .gz lồng), manifest, dọn rác
internal/logs            parse log Spring Boot, index theo block 64KB (ít RAM), đọc/search bất kỳ dòng
internal/server          HTTP API + phục vụ UI nhúng
web/                     giao diện vanilla JS (không framework), virtualized list tự viết
```

Nguyên tắc hoạt động chính:
- **Tải**: stream song song 8 archive (lỗi mạng tự thử lại, tối đa 3 lần) → giải nén member `.log` / gunzip `.gz` lồng → ghi vào cache `extracted/<ngày>/<giờ>-...` → ghi manifest `.done.json` (dùng để bỏ qua lần sau).
- **Index**: mỗi file log quét 1 lần, lưu mốc 64KB (số dòng + offset) → RAM chỉ vài trăm KB/file lớn, đọc dòng bất kỳ bằng seek.
- **Viewer**: chia block 100 dòng, chỉ render block đang nhìn; chiều cao đo thật rồi cache lại. Session lớn chia thành đoạn 300.000 dòng để chiều cao cuộn không vượt giới hạn của trình duyệt.
- **Tìm kiếm**: quét từng dòng thô không cấp phát bộ nhớ, trả về tối đa 100.000 số thứ tự dòng; nội dung chỉ tải cho phần đang xem.
- **Realtime**: stream từ Dozzle ghi nối vào một file tạm, chỉ lập chỉ mục phần mới, nên đọc và tìm bằng đúng code của log theo ngày.

## Xử lý sự cố

| Triệu chứng | Cách xử lý |
|---|---|
| "Sai tên đăng nhập hoặc mật khẩu" | Kiểm tra user/pass đăng nhập trang Console |
| "Không tìm được S3 API nào chạy được" | Bình thường nếu VPS không expose cổng 9000 — app sẽ tự chuyển qua chế độ Console |
| "Liệt kê object trả về HTTP ..." (chế độ Console) | Phiên bản MinIO Console của bạn có thể có API khác — gửi kèm thông báo lỗi (chứa phản hồi thật từ server) để sửa parser |
| Quét ra số file ít hơn trên Console | Kiểm tra khoảng ngày; chế độ Console liệt kê theo từng ngày — nếu bucket quá lớn có thể chậm, thu hẹp khoảng |
| Cổng 8765 bị chiếm | Đổi `PORT` trong `.env` hoặc chạy `./LogViewer-macOS-arm64 -port 9001` |
| Không chọn được file khi "Mở file .tar.gz" | Dùng Chrome/Edge/Safari bản mới, hoặc gõ đường dẫn file vào ô nhập của dialog |

## Giấy phép

Copyright 2026 Newbie1402

Phát hành theo [Apache License 2.0](LICENSE): được dùng, sửa và chia sẻ tự do, kể cả cho mục đích thương mại, miễn là giữ lại thông tin bản quyền, kèm nội dung giấy phép và ghi chú những file đã sửa.
