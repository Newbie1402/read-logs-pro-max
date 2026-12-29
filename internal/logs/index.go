package logs

import (
	"bufio"
	"context"
	"io"
	"os"
	"strings"
	"sync"
	"time"
	"unicode"
)

const chunkSize = 64 * 1024

// Chunk: tại offset Off, entry kế tiếp bắt đầu từ (hoặc sau) đó có số thứ tự N.
// Dùng để seek nhanh tới entry bất kỳ mà không cần index từng dòng (tiết kiệm RAM).
type Chunk struct {
	N   int64
	Off int64
}

type FileIndex struct {
	Path    string  `json:"-"`
	Name    string  `json:"name"`
	Size    int64   `json:"size"`
	Entries int64   `json:"entries"`
	Chunks  []Chunk `json:"-"`
	modTime time.Time
	mu      sync.Mutex
}

// BuildIndex quét file 1 lần: đếm entry và ghi các mốc 64KB (RAM ~ vài trăm KB/file lớn).
func BuildIndex(path string) (*FileIndex, error) { return indexFrom(path, nil) }

// GrowIndex: file chỉ được ghi nối thêm (log live) → quét tiếp từ mốc 64KB cuối của
// index cũ thay vì đọc lại cả file. Index cũ giữ nguyên cho reader đang dùng.
func GrowIndex(old *FileIndex) (*FileIndex, error) { return indexFrom(old.Path, old) }

func indexFrom(path string, old *FileIndex) (*FileIndex, error) {
	f, err := os.Open(path)
	if err != nil {
		return nil, err
	}
	defer f.Close()
	st, err := f.Stat()
	if err != nil {
		return nil, err
	}
	ix := &FileIndex{Path: path, Size: st.Size(), modTime: st.ModTime()}
	if i := strings.LastIndexByte(path, '/'); i >= 0 {
		ix.Name = path[i+1:]
	} else if i := strings.LastIndexByte(path, '\\'); i >= 0 {
		ix.Name = path[i+1:]
	} else {
		ix.Name = path
	}

	var off, entry int64
	nextChunk := int64(chunkSize)
	if old != nil && len(old.Chunks) > 0 && st.Size() >= old.Size {
		last := old.Chunks[len(old.Chunks)-1]
		if _, err := f.Seek(last.Off, io.SeekStart); err != nil {
			return nil, err
		}
		ix.Chunks = append([]Chunk(nil), old.Chunks[:len(old.Chunks)-1]...)
		off, entry, nextChunk = last.Off, last.N, last.Off // vòng lặp ghi lại đúng mốc này
	}
	r := bufio.NewReaderSize(f, 1<<20)
	for {
		line, err := r.ReadString('\n')
		if lineStart := off; lineStart >= nextChunk {
			ix.Chunks = append(ix.Chunks, Chunk{N: entry, Off: lineStart})
			for nextChunk <= lineStart {
				nextChunk += chunkSize
			}
		}
		off += int64(len(line))
		if IsStart(strings.TrimRight(line, "\r\n")) {
			entry++
		}
		if err != nil {
			break
		}
	}
	ix.Entries = entry // file toàn dòng trống → 0 vì IsStart cần timestamp
	return ix, nil
}

// reader đọc entry từ file, phục vụ cả Read lẫn Search.
type entryReader struct {
	f    *os.File
	r    *bufio.Reader
	ix   *FileIndex
	off  int64  // byte offset hiện tại của r
	rest string // dòng dư từ lần đọc trước
}

func openEntryReader(ix *FileIndex, seek int64, bufSize int) (*entryReader, error) {
	f, err := os.Open(ix.Path)
	if err != nil {
		return nil, err
	}
	er := &entryReader{f: f, ix: ix}
	if seek > 0 {
		if _, err := f.Seek(seek, io.SeekStart); err != nil {
			f.Close()
			return nil, err
		}
		er.r = bufio.NewReaderSize(f, bufSize)
		er.off = seek
	} else {
		er.r = bufio.NewReaderSize(f, bufSize)
	}
	return er, nil
}

func (er *entryReader) Close() { er.f.Close() }

// nextLine trả về dòng kế tiếp (không gồm \n); hết file → ok=false.
func (er *entryReader) nextLine() (string, bool) {
	if er.rest != "" {
		l := er.rest
		er.rest = ""
		return l, true
	}
	line, err := er.r.ReadString('\n')
	if err != nil && line == "" {
		return "", false
	}
	er.off += int64(len(line))
	return strings.TrimRight(line, "\r\n"), true
}

type rawEntry struct {
	lines []string
}

// scanFrom quét các entry bắt đầu từ vị trí hiện tại; mỗi entry hoàn chỉnh gọi cb
// (cb trả false để dừng). Trả về số entry đã đóng. Lưu ý: nếu reader được mở với
// seek > 0, entry đầu tiên có thể dở dang (thiếu phần đầu) — caller tự xử lý.
func (er *entryReader) scanFrom(cb func(e rawEntry) bool) int {
	n := 0
	var cur rawEntry
	open := false
	for {
		line, ok := er.nextLine()
		if ok && IsStart(line) {
			if open {
				if !cb(cur) {
					return n
				}
				n++
			}
			cur = rawEntry{lines: []string{line}}
			open = true
		} else if ok && open {
			cur.lines = append(cur.lines, line)
		}
		if !ok {
			if open {
				if !cb(cur) {
					return n
				}
				n++
			}
			return n
		}
	}
}

// toEntry chuyển rawEntry → Entry (giữ Idx=0; caller gán chỉ số toàn cục).
func toEntry(re rawEntry) Entry {
	header := re.lines[0]
	ts, level, _, thread, logger, msg, ok := ParseHeader(header)
	var disp, raw string
	if ok {
		var b strings.Builder
		b.WriteString(msg)
		for _, l := range re.lines[1:] {
			b.WriteByte('\n')
			b.WriteString(l)
		}
		disp = b.String()
		raw = strings.Join(re.lines, "\n")
	} else {
		disp = strings.Join(re.lines, "\n")
		raw = disp
	}
	return Entry{TS: ts, Level: level, Thread: thread, Logger: logger, Msg: disp, Raw: raw}
}

// ReadEntries đọc tối đa count entry bắt đầu từ localFrom (0-based) trong file này.
func ReadEntries(ix *FileIndex, localFrom, count int64) ([]Entry, error) {
	if count <= 0 || localFrom < 0 || localFrom >= ix.Entries {
		return nil, nil
	}
	seek, base := chunkFor(ix, localFrom)
	er, err := openEntryReader(ix, seek, 64<<10)
	if err != nil {
		return nil, err
	}
	defer er.Close()

	out := make([]Entry, 0, count)
	idx := base // số thứ tự entry kế tiếp sẽ được đóng (nếu entry đầu bị dở dang thì bị bỏ qua)
	first := true
	er.scanFrom(func(re rawEntry) bool {
		if first && seek > 0 && !IsStart(re.lines[0]) {
			first = false
			return true // bỏ entry dở dang do seek
		}
		first = false
		if idx >= localFrom {
			e := toEntry(re)
			e.Idx = idx
			out = append(out, e)
			if int64(len(out)) >= count {
				return false
			}
		}
		idx++
		return true
	})
	return out, nil
}

func chunkFor(ix *FileIndex, local int64) (seek int64, entryAt int64) {
	seek, entryAt = 0, 0
	lo, hi := 0, len(ix.Chunks)-1
	for lo <= hi {
		mid := (lo + hi) / 2
		if ix.Chunks[mid].N <= local {
			seek, entryAt = ix.Chunks[mid].Off, ix.Chunks[mid].N
			lo = mid + 1
		} else {
			hi = mid - 1
		}
	}
	return seek, entryAt
}

// Search quét toàn file, trả về chỉ số entry (trong file) khớp q (chứa, không phân biệt hoa thường)
// và/hoặc đúng level. Gọi cb cho từng kết quả; cb trả false để dừng.
func Search(ix *FileIndex, q, level string, cb func(local int64, e Entry) bool) error {
	er, err := openEntryReader(ix, 0, 1<<20)
	if err != nil {
		return err
	}
	defer er.Close()
	query := parseSearchQuery(q, level)
	local := int64(0)
	er.scanFrom(func(re rawEntry) bool {
		e := toEntry(re)
		if query.matches(re.lines) {
			if !cb(local, e) {
				return false
			}
		}
		local++
		return true
	})
	return nil
}

// ---------- search nhanh cho file lớn (hàng triệu dòng) ----------

type searchQuery struct {
	include       []string
	exclude       []string
	alternatives  []*searchQuery
	level         string
	levels        []string
	thread        string
	logger        string
	excludeLevels []string
}

// parseSearchQuery hỗ trợ cụm từ trong dấu ngoặc kép, điều kiện theo header,
// AND/OR và từ khóa loại trừ.
func parseSearchQuery(q, level string) searchQuery {
	query := searchQuery{}
	for _, value := range strings.Split(strings.ToUpper(strings.TrimSpace(level)), ",") {
		value = strings.TrimSpace(value)
		if value == "" || value == "ALL" {
			continue
		}
		if strings.HasPrefix(value, "-") && len(value) > 1 {
			query.excludeLevels = append(query.excludeLevels, value[1:])
		} else {
			query.levels = append(query.levels, value)
		}
	}
	tokens := splitSearchTokens(q)
	if groups := splitSearchOR(tokens); len(groups) > 1 {
		for _, group := range groups {
			branch := parseSearchQuery(strings.Join(group, " "), level)
			query.alternatives = append(query.alternatives, &branch)
		}
		return query
	}
	structured := false
	for _, token := range tokens {
		if strings.EqualFold(token, "AND") || strings.HasPrefix(token, "-") || strings.ContainsRune(token, ':') || strings.ContainsRune(q, '"') || strings.ContainsRune(q, '\'') {
			structured = true
			break
		}
	}
	// Giữ tương thích với cách tìm cũ: truy vấn tự do có khoảng trắng là
	// một chuỗi liên tục. Muốn AND nhiều từ, dùng field hoặc -loại trừ.
	if !structured && len(tokens) > 1 {
		if phrase := strings.TrimSpace(q); phrase != "" {
			query.include = []string{phrase}
		}
		return query
	}
	for _, token := range tokens {
		if token == "" || token == "+" || strings.EqualFold(token, "AND") {
			continue
		}
		negative := strings.HasPrefix(token, "-") && len(token) > 1
		if negative {
			token = token[1:]
		}
		key, value := token, ""
		if i := strings.IndexByte(token, ':'); i > 0 {
			key, value = strings.ToLower(token[:i]), token[i+1:]
		}
		if value != "" {
			switch key {
			case "level", "lv":
				if negative {
					query.excludeLevels = append(query.excludeLevels, strings.ToUpper(value))
				} else {
					query.levels = []string{strings.ToUpper(value)}
				}
				continue
			case "thread", "th":
				if !negative {
					query.thread = value
					continue
				}
			case "logger", "log":
				if !negative {
					query.logger = value
					continue
				}
			}
		}
		if negative {
			query.exclude = append(query.exclude, token)
		} else {
			query.include = append(query.include, token)
		}
	}
	return query
}

func splitSearchOR(tokens []string) [][]string {
	var groups [][]string
	var current []string
	for _, token := range tokens {
		if strings.EqualFold(token, "OR") {
			if len(current) == 0 {
				return nil
			}
			groups = append(groups, current)
			current = nil
			continue
		}
		current = append(current, token)
	}
	if len(groups) == 0 || len(current) == 0 {
		return nil
	}
	return append(groups, current)
}

func splitSearchTokens(q string) []string {
	var out []string
	var b strings.Builder
	var quote rune
	escaped := false
	flush := func() {
		if b.Len() > 0 {
			out = append(out, b.String())
			b = strings.Builder{}
		}
	}
	for _, r := range q {
		if escaped {
			b.WriteRune(r)
			escaped = false
			continue
		}
		if r == '\\' {
			escaped = true
			continue
		}
		if quote != 0 {
			if r == quote {
				quote = 0
			} else {
				b.WriteRune(r)
			}
			continue
		}
		if r == '\'' || r == '"' {
			quote = r
		} else if unicode.IsSpace(r) {
			flush()
		} else {
			b.WriteRune(r)
		}
	}
	if escaped {
		b.WriteByte('\\')
	}
	flush()
	return out
}

func (q searchQuery) matches(lines []string) bool {
	if len(lines) == 0 {
		return false
	}
	if len(q.alternatives) > 0 {
		for _, alternative := range q.alternatives {
			if alternative.matches(lines) {
				return true
			}
		}
		return false
	}
	_, level, _, thread, logger, _, ok := ParseHeader(lines[0])
	if len(q.levels) > 0 {
		levelMatch := false
		for _, wanted := range q.levels {
			if ok && level == wanted {
				levelMatch = true
				break
			}
		}
		if !levelMatch {
			return false
		}
	}
	for _, excluded := range q.excludeLevels {
		if ok && level == excluded {
			return false
		}
	}
	if q.thread != "" && (!ok || !containsFold(thread, q.thread)) {
		return false
	}
	if q.logger != "" && (!ok || !containsFold(logger, q.logger)) {
		return false
	}
	for _, term := range q.include {
		if !containsInLines(lines, term) {
			return false
		}
	}
	for _, term := range q.exclude {
		if containsInLines(lines, term) {
			return false
		}
	}
	return true
}

func containsInLines(lines []string, term string) bool {
	for _, line := range lines {
		if containsFold(line, term) {
			return true
		}
	}
	return false
}

func lowerByte(c byte) byte {
	if c >= 'A' && c <= 'Z' {
		return c + 32
	}
	return c
}

// containsFold: chứa sub (không phân biệt hoa thường ASCII), KHÔNG cấp phát.
// Dò byte đầu bằng IndexByte (SIMD) rồi so phần còn lại — nhanh gấp nhiều lần
// so với strings.Contains(strings.ToLower(s)) vốn cấp phát cho từng dòng.
func containsFold(s, sub string) bool {
	if sub == "" {
		return true
	}
	n := len(sub)
	if n > len(s) {
		return false
	}
	l0, u0 := lowerByte(sub[0]), upperByte(sub[0])
	for i := 0; i+n <= len(s); {
		j := -1
		if l0 != u0 {
			jl := strings.IndexByte(s[i:], l0)
			ju := strings.IndexByte(s[i:], u0)
			switch {
			case jl < 0:
				j = ju
			case ju < 0:
				j = jl
			case jl < ju:
				j = jl
			default:
				j = ju
			}
		} else {
			j = strings.IndexByte(s[i:], l0)
		}
		if j < 0 || i+j+n > len(s) {
			return false
		}
		if foldEq(s[i+j:i+j+n], sub) {
			return true
		}
		i += j + 1
	}
	return false
}

func upperByte(c byte) byte {
	if c >= 'a' && c <= 'z' {
		return c - 32
	}
	return c
}

func foldEq(a, b string) bool {
	for k := 0; k < len(b); k++ {
		if lowerByte(a[k]) != lowerByte(b[k]) {
			return false
		}
	}
	return true
}

// SearchScan: quét tối ưu — kiểm tra khớp theo từng dòng thô (không cấp phát),
// chỉ build Entry khi entry thực sự khớp; Raw để rỗng (kết quả search gọn,
// nội dung đầy đủ fetch sau qua /entries). ctx cho phép hủy giữa chừng.
func SearchScan(ix *FileIndex, q, level string, ctx context.Context, cb func(local int64, e Entry) bool) error {
	return SearchScanFrom(ix, 0, q, level, ctx, cb)
}

// SearchScanFrom chỉ trả các entry có chỉ số >= fromLocal, seek thẳng tới mốc 64KB gần nhất
// (dùng cho log live: chỉ tìm phần mới nối thêm).
func SearchScanFrom(ix *FileIndex, fromLocal int64, q, level string, ctx context.Context, cb func(local int64, e Entry) bool) error {
	seek, local := chunkFor(ix, fromLocal)
	er, err := openEntryReader(ix, seek, 1<<20)
	if err != nil {
		return err
	}
	defer er.Close()

	query := parseSearchQuery(q, level)

	var buf []string // dòng của entry đang mở (tái sử dụng)
	started := false // entry hiện tại có bắt đầu bằng dòng header hay không (dòng dở dang sau seek bị bỏ)

	flush := func() bool {
		if len(buf) > 0 && started {
			if local >= fromLocal && query.matches(buf) {
				e := buildEntry(buf)
				if !cb(local, e) {
					return false
				}
			}
			local++
		}
		buf = buf[:0]
		started = false
		return true
	}

	for {
		if local&1023 == 0 {
			select {
			case <-ctx.Done():
				return ctx.Err()
			default:
			}
		}
		line, ok := er.nextLine()
		if ok && IsStart(line) {
			if len(buf) > 0 {
				if !flush() {
					return nil
				}
			}
			buf = append(buf, line)
			started = true
		} else if ok {
			if started {
				buf = append(buf, line)
			}
			// dòng rác trước entry đầu tiên: bỏ qua
		}
		if !ok {
			if !flush() {
				return nil
			}
			return nil
		}
	}
}

// buildEntry: entry từ các dòng đã thu thập (chỉ gọi khi entry khớp).
// Raw rỗng — dùng cho kết quả search (payload gọn); hiển thị chỉ cần Msg.
func buildEntry(lines []string) Entry {
	header := lines[0]
	ts, level, _, thread, logger, msg, ok := ParseHeader(header)
	var disp string
	if ok {
		var b strings.Builder
		b.WriteString(msg)
		for _, l := range lines[1:] {
			b.WriteByte('\n')
			b.WriteString(l)
		}
		disp = b.String()
	} else {
		disp = strings.Join(lines, "\n")
	}
	return Entry{TS: ts, Level: level, Thread: thread, Logger: logger, Msg: disp}
}

// Session: tập nhiều file đã gộp, sắp xếp theo (date, hour, tên file).
type Session struct {
	ID         string
	Files      []*FileIndex
	Cut        []int64 // Cut[i] = số entry trước file i
	Total      int64
	TotalBytes int64
	Meta       []FileMeta
}

type FileMeta struct {
	Key     string `json:"key"`
	Name    string `json:"name"`
	Date    string `json:"date"`
	Hour    int    `json:"hour"`
	Entries int64  `json:"entries"`
	Size    int64  `json:"size"`
}

func NewSession(id string, files []*FileIndex, metas []FileMeta) *Session {
	s := &Session{ID: id, Files: files, Meta: metas}
	s.Cut = make([]int64, len(files)+1)
	for i, f := range files {
		s.Cut[i+1] = s.Cut[i] + f.Entries
	}
	s.Total = s.Cut[len(files)]
	return s
}

func (s *Session) locate(global int64) (int, int64) {
	lo, hi := 0, len(s.Files)-1
	for lo < hi {
		mid := (lo + hi + 1) / 2
		if s.Cut[mid] <= global {
			lo = mid
		} else {
			hi = mid - 1
		}
	}
	return lo, global - s.Cut[lo]
}

// Read đọc count entry toàn cục bắt đầu từ from.
func (s *Session) Read(from, count int64) []Entry {
	if count <= 0 || from < 0 || from >= s.Total {
		return nil
	}
	var out []Entry
	for from < s.Total && int64(len(out)) < count {
		fi, local := s.locate(from)
		batch, err := ReadEntries(s.Files[fi], local, count-int64(len(out)))
		if err != nil || len(batch) == 0 {
			break
		}
		for i := range batch {
			batch[i].Idx = s.Cut[fi] + batch[i].Idx
		}
		out = append(out, batch...)
		from += int64(len(batch))
	}
	return out
}

// ReadIDs đọc các entry theo danh sách chỉ số tăng dần (kết quả lọc); các chỉ số gần nhau đọc chung một lượt.
func (s *Session) ReadIDs(ids []int64) []Entry {
	out := make([]Entry, 0, len(ids))
	for i := 0; i < len(ids); {
		j := i + 1
		for j < len(ids) && ids[j] > ids[j-1] && ids[j]-ids[i] < 500 {
			j++
		}
		k := i
		for _, e := range s.Read(ids[i], ids[j-1]-ids[i]+1) {
			if k < j && e.Idx == ids[k] {
				out = append(out, e)
				k++
			}
		}
		i = j
	}
	return out
}

// SearchFrom tìm toàn session từ entry có chỉ số toàn cục >= from; trả về tối đa maxResult
// chỉ số khớp + tổng số khớp. Nội dung lấy sau bằng ReadIDs, chỉ cho phần đang xem.
func (s *Session) SearchFrom(from int64, q, level string, maxResult int, ctx context.Context) (ids []int64, total int64, truncated bool, err error) {
	ids = []int64{}
	for fi, f := range s.Files {
		base := s.Cut[fi]
		if s.Cut[fi+1] <= from {
			continue
		}
		err = SearchScanFrom(f, max(0, from-base), q, level, ctx, func(local int64, _ Entry) bool {
			if local >= f.Entries {
				return false // file live vừa ghi thêm, index chưa có: lần hỏi sau sẽ thấy
			}
			total++
			if len(ids) < maxResult {
				ids = append(ids, base+local)
			}
			return true
		})
		if err != nil {
			return
		}
	}
	truncated = total > int64(maxResult)
	return
}

// ExportSearch ghi toàn bộ entry khớp truy vấn ra writer, không giới hạn 20.000 kết quả.
func (s *Session) ExportSearch(w io.Writer, q, level string, ctx context.Context) (count int64, err error) {
	query := parseSearchQuery(q, level)
	for _, ix := range s.Files {
		er, openErr := openEntryReader(ix, 0, 1<<20)
		if openErr != nil {
			return count, openErr
		}
		var writeErr error
		er.scanFrom(func(re rawEntry) bool {
			select {
			case <-ctx.Done():
				writeErr = ctx.Err()
				return false
			default:
			}
			if !query.matches(re.lines) {
				return true
			}
			if _, writeErr = io.WriteString(w, strings.Join(re.lines, "\n")+"\n"); writeErr != nil {
				return false
			}
			count++
			return true
		})
		er.Close()
		if writeErr != nil {
			return count, writeErr
		}
	}
	return count, nil
}
