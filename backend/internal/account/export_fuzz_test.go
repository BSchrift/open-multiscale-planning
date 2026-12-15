package account

import (
	"archive/zip"
	"bytes"
	"context"
	"encoding/json"
	"io"
	"net/url"
	"reflect"
	"regexp"
	"slices"
	"strings"
	"testing"
	"time"
	"unicode"
	"unicode/utf8"

	"github.com/aws/aws-sdk-go-v2/service/dynamodb"
	"github.com/aws/aws-sdk-go-v2/service/dynamodb/types"

	"github.com/BSchrift/open-multiscale-planning/backend/internal/ddb"
	"github.com/BSchrift/open-multiscale-planning/backend/internal/sync"
)

// windowsReserved is every device name Windows refuses as a file's name before its extension, kept apart from the
// export's own list.
var windowsReserved = func() map[string]bool {
	names := map[string]bool{"CON": true, "PRN": true, "AUX": true, "NUL": true}
	for _, n := range []string{"0", "1", "2", "3", "4", "5", "6", "7", "8", "9", "¹", "²", "³"} {
		names["COM"+n], names["LPT"+n] = true, true
	}
	return names
}()

// reservedStem is whether Windows reads name as a device, as it trims the spaces after the part before the first dot.
func reservedStem(name string) bool {
	return windowsReserved[strings.ToUpper(strings.TrimRight(strings.SplitN(name, ".", 2)[0], " "))]
}

// bidiRunes are the characters that change which way text runs.
var bidiRunes = []rune{0x061c, 0x200e, 0x200f, 0x202a, 0x202b, 0x202c, 0x202d, 0x202e, 0x2066, 0x2067, 0x2068, 0x2069}

func FuzzFileName(f *testing.F) {
	for _, seed := range []string{
		"CON .txt", "COM¹.txt", "con", "nul.tar.gz", " .hidden", "..", "...", "   ", `a/b\c`, "‮gpj.exe", "\xff",
		strings.Repeat("a", 99) + "é", "CON" + strings.Repeat("x", 97), "LPT0", "Shopping list",
	} {
		f.Add(seed)
	}
	f.Fuzz(func(t *testing.T, name string) {
		for _, fallback := range []string{"Untitled", "file"} {
			out := fileName(name, fallback)
			if out == "" || !utf8.ValidString(out) {
				t.Fatalf("%q", out)
			}
			if i := strings.IndexFunc(out, func(r rune) bool {
				return strings.ContainsRune(`<>:"/\|?*`, r) || unicode.IsControl(r) || slices.Contains(bidiRunes, r)
			}); i >= 0 {
				t.Fatalf("%q keeps %q", out, out[i:])
			}
			if strings.HasPrefix(out, ".") || strings.HasPrefix(out, " ") || strings.HasSuffix(out, ".") || strings.HasSuffix(out, " ") {
				t.Fatalf("%q", out)
			}
			if len(out) > maxNameBytes && !(len(out) == maxNameBytes+1 && strings.HasPrefix(out, "_") && reservedStem(out[1:])) {
				t.Fatalf("%d bytes: %q", len(out), out)
			}
			if reservedStem(out) {
				t.Fatalf("%q is a device name", out)
			}
		}
	})
}

func TestFileNamesWindowsReadsAsDevices(t *testing.T) {
	for name, want := range map[string]string{"CON .txt": "_CON .txt", "COM¹.txt": "_COM¹.txt", "lpt0.log": "_lpt0.log", "CONSOLE.txt": "CONSOLE.txt"} {
		if got := fileName(name, "file"); got != want {
			t.Errorf("%q: %q, want %q", name, got, want)
		}
	}
}

var safeNamePattern = regexp.MustCompile(`^[\p{L}\p{N}._-]+$`)

func FuzzSafeName(f *testing.F) {
	for _, seed := range [][2]string{
		{".", ".."}, {"", "a"}, {"con", "CON"}, {"ABC", "abc"}, {"a/b", "a_b"}, {strings.Repeat("x", 200), strings.Repeat("x", 199)},
		{"CON." + strings.Repeat("a", 87), "task"},
	} {
		f.Add(seed[0], seed[1])
	}
	// shortcut: an id made to equal another's changed form, such as "abc-" and the 8 hex characters of "ABC"'s hash, still
	// shares its name. Making one takes the hash, and it touches only the person's own export.
	f.Fuzz(func(t *testing.T, a, b string) {
		out := safeName(a)
		if !safeNamePattern.MatchString(out) || out == "." || out == ".." || strings.HasPrefix(out, ".") {
			t.Fatalf("%q from %q", out, a)
		}
		// portable keeps 91 bytes, and adds "_" before a device name; the hash adds 9.
		if len(out) > maxNameBytes && !(len(out) == maxNameBytes+1 && strings.HasPrefix(out, "_")) {
			t.Fatalf("%d bytes: %q", len(out), out)
		}
		if out == a && (!safeNamePattern.MatchString(a) || len(a) > maxNameBytes-9 || reservedStem(a) || strings.ToLower(a) != a) {
			t.Fatalf("%q kept as it is", a)
		}
		if other := safeName(b); a != b && out != a && other != b && out == other {
			t.Fatalf("%q and %q both make %q", a, b, out)
		}
	})
}

func TestIdsThatDifferOnlyInCaseGetDifferentFolders(t *testing.T) {
	if upper, lower := safeName("ABC"), safeName("abc"); strings.EqualFold(upper, lower) || lower != "abc" {
		t.Fatalf("%q %q", upper, lower)
	}
}

func FuzzUnique(f *testing.F) {
	for _, seed := range []string{"x\x00x\x00X", "x\x00x.md", "a.txt\x00a.txt\x00A.TXT", ".md", "ſ.txt\x00s.txt", "K\x00k", "x (2)\x00x\x00x"} {
		f.Add(seed)
	}
	f.Fuzz(func(t *testing.T, names string) {
		used, stems := map[string]bool{}, map[string]bool{}
		var files, notes []string
		for _, raw := range strings.Split(names, "\x00") {
			name := fileName(raw, "file")
			ext := extension(name)
			got := unique(name, ext, used)
			if got != name && !regexp.MustCompile(`^`+regexp.QuoteMeta(strings.TrimSuffix(name, ext))+` \(\d+\)`+regexp.QuoteMeta(ext)+`$`).MatchString(got) {
				t.Fatalf("%q from %q", got, name)
			}
			files = append(files, got)
			stem := uniqueStem(name, stems)
			if stem != name && !regexp.MustCompile(`^`+regexp.QuoteMeta(name)+` \(\d+\)$`).MatchString(stem) {
				t.Fatalf("%q from %q", stem, name)
			}
			notes = append(notes, stem)
		}
		for i, a := range files {
			for j, b := range files {
				if i != j && strings.EqualFold(a, b) {
					t.Fatalf("%q and %q", a, b)
				}
			}
		}
		for i, a := range notes {
			for j, b := range notes {
				if i != j && (strings.EqualFold(a, b) || strings.EqualFold(a, b+".md")) {
					t.Fatalf("notes %q and %q", a, b)
				}
			}
		}
	})
}

// Pinned, not fixed: macOS reads the composed and decomposed forms of a name as one, which the export keeps apart.
func TestNFCAndNFDNamesStayDistinct(t *testing.T) {
	used := map[string]bool{}
	if a, b := unique("Café", "", used), unique("Café", "", used); a != "Café" || b != "Café" {
		t.Fatalf("%q %q", a, b)
	}
}

func FuzzMarkdown(f *testing.F) {
	for _, seed := range []string{"a\rb", "a`b", `x\`, "a\tb", "a\x01b", "a\x7fb", "<img src=x>", "]](x)", "a\r\rb", `\[`} {
		f.Add(seed, seed)
	}
	f.Add("The shop", "https://example.com/a shop")
	f.Fuzz(func(t *testing.T, name, link string) {
		label := markdownLabel(name)
		if strings.ContainsAny(label, "\r\n") {
			t.Fatalf("%q", label)
		}
		for i := 0; i < len(label); i++ {
			if !strings.ContainsRune("[]`<", rune(label[i])) {
				continue
			}
			run := 0
			for j := i - 1; j >= 0 && label[j] == '\\'; j-- {
				run++
			}
			if run%2 == 0 {
				t.Fatalf("%q leaves %q at %d unescaped", label, label[i], i)
			}
		}
		dest := markdownURL(link)
		if i := strings.IndexFunc(dest, func(r rune) bool { return r <= 0x20 || r == 0x7f || strings.ContainsRune(`()<>\`, r) }); i >= 0 {
			t.Fatalf("%q keeps %q", dest, dest[i])
		}
		if !strings.Contains(link, "%") {
			if back, err := url.PathUnescape(dest); err != nil || back != link {
				t.Fatalf("%q came back as %q (%v)", link, back, err)
			}
		}
	})
}

// printableID maps s into the record id alphabet.
func printableID(s string) string {
	out := []byte(s)
	for i, b := range out {
		out[i] = 0x21 + b%94
	}
	if len(out) == 0 {
		return "r"
	}
	return string(out)
}

func decodeFields(raw []byte) sync.Fields {
	var object map[string]any
	d := json.NewDecoder(bytes.NewReader(raw))
	d.UseNumber()
	fields := sync.Fields{}
	if d.Decode(&object) != nil {
		return fields
	}
	for name, v := range object {
		// Sync refuses a field named id, which would meet the record's own.
		if name != "id" {
			fields[name] = sync.Field{V: v, C: "1800000000000-000000-a"}
		}
	}
	return fields
}

// objectKeys walks one JSON object's keys in order, failing on anything but an object.
func objectKeys(t *testing.T, raw []byte) ([]string, map[string]any) {
	t.Helper()
	d := json.NewDecoder(bytes.NewReader(raw))
	d.UseNumber()
	if tok, err := d.Token(); err != nil || tok != json.Delim('{') {
		t.Fatalf("%s: %v %v", raw, tok, err)
	}
	var keys []string
	values := map[string]any{}
	for d.More() {
		tok, err := d.Token()
		if err != nil {
			t.Fatal(err)
		}
		var v any
		if err := d.Decode(&v); err != nil {
			t.Fatal(err)
		}
		keys = append(keys, tok.(string))
		values[tok.(string)] = v
	}
	return keys, values
}

func FuzzRecordJSON(f *testing.F) {
	f.Add("r1", []byte(`{"title":"Write the report","done":false,"n":1e400,"tags":["a"],"x":{"__proto__":null}}`))
	f.Add("a\"b", []byte(`{"":"empty","id":"shadow"," ":"line"}`))
	f.Fuzz(func(t *testing.T, id string, raw []byte) {
		c := sync.Change{Type: "task", ID: printableID(id), Fields: decodeFields(raw)}
		line, err := recordJSON(c)
		if err != nil {
			t.Fatal(err)
		}
		keys, values := objectKeys(t, line)
		if len(keys) == 0 || keys[0] != "id" || values["id"] != c.ID || !slices.IsSorted(keys[1:]) || len(keys) != len(c.Fields)+1 {
			t.Fatalf("%s", line)
		}
		for i := 1; i < len(keys); i++ {
			if keys[i] == keys[i-1] {
				t.Fatalf("%q twice", keys[i])
			}
			if !reflect.DeepEqual(values[keys[i]], c.Fields[keys[i]].V) {
				t.Fatalf("%q: %#v, was %#v", keys[i], values[keys[i]], c.Fields[keys[i]].V)
			}
		}
	})
}

// sortedRecords returns records as the store does, by type, then id.
type sortedRecords []sync.Change

func (r sortedRecords) Each(_ context.Context, _ string, fn func(sync.Change) error) error {
	for _, c := range r {
		if err := fn(c); err != nil {
			return err
		}
	}
	return nil
}

func (r sortedRecords) EachOf(_ context.Context, _, recordType string, fn func(sync.Change) error) error {
	for _, c := range r {
		if c.Type == recordType {
			if err := fn(c); err != nil {
				return err
			}
		}
	}
	return nil
}

// fileTable answers the export's one query, for the person's file# items.
type fileTable struct {
	DB
	items []map[string]types.AttributeValue
}

func (f fileTable) Query(context.Context, *dynamodb.QueryInput, ...func(*dynamodb.Options)) (*dynamodb.QueryOutput, error) {
	return &dynamodb.QueryOutput{Items: f.items}, nil
}

// bodies is the bucket: a body for each key it holds, and nil for one whose upload never finished.
type bodies struct {
	Objects
	held map[string]string
}

func (b bodies) Get(_ context.Context, key string) (io.ReadCloser, error) {
	body, ok := b.held[key]
	if !ok {
		return nil, nil
	}
	return io.NopCloser(strings.NewReader(body)), nil
}

func (b bodies) List(_ context.Context, prefix string) ([]string, error) {
	var keys []string
	for key := range b.held {
		if strings.HasPrefix(key, prefix) {
			keys = append(keys, key)
		}
	}
	return keys, nil
}

var (
	archiveIDs     = []string{"a", "A", "a/b", "..", "con", "x", "X", "n1", "ABC", "abc"}
	archiveMemoIDs = []string{"", "a", "x", "n1", "A", "con"}
	archiveNames   = []string{"Shopping list", "CON .txt", "C# notes", "100% done", "a&#35;b", "x", "x.md", "X", "", "a`b", "ſ.txt", "s.txt", "photo.png"}
	archiveURLs    = []string{"https://example.test/a shop", "https://example.test/\r(x)", ""}
)

// archiveSpec builds a FuzzWriteArchive input: flags, then four bytes a record. See FuzzWriteArchive.
func archiveSpec(flags byte, records ...[4]byte) []byte {
	out := []byte{flags}
	for _, r := range records {
		out = append(out, r[:]...)
	}
	return out
}

func FuzzWriteArchive(f *testing.F) {
	// Each record: type (task, memo, attachment, practice), id, then for a memo its title and deleted; for an attachment
	// its name and a byte of kind %3 (photo, file, link), type /3%2 (PNG, PDF), deleted /6%2, file /12%3 (none, stored,
	// unfinished) and note /36. Flags: 1 adds a file# item with no attachment.
	photo := func(id, memo, name byte) [4]byte { return [4]byte{2, id, name, 12 + 36*memo} }
	f.Add(archiveSpec(0), "", false)
	f.Add(archiveSpec(0, [4]byte{0, 0, 0, 0}, [4]byte{1, 0, 0, 0}, photo(7, 0, 0), [4]byte{3, 0, 0, 0}), "", false)
	f.Add(archiveSpec(0, photo(0, 0, 0), photo(1, 0, 0), photo(8, 0, 12), photo(9, 0, 12)), "", false)
	f.Add(archiveSpec(0, [4]byte{1, 5, 1, 0}, photo(0, 2, 12)), "", false)
	f.Add(archiveSpec(0, [4]byte{1, 5, 2, 0}, photo(0, 2, 12), [4]byte{1, 7, 3, 0}, photo(1, 3, 0), [4]byte{1, 0, 4, 0}, photo(2, 1, 5)), "", false)
	f.Add(archiveSpec(0, [4]byte{1, 5, 0, 1}, photo(0, 2, 0)), "", false)
	f.Add(archiveSpec(0, [4]byte{1, 5, 0, 0}, [4]byte{2, 0, 1, 2 + 36*2}), "https://example.test/\r(x)", false)
	f.Add(archiveSpec(0, [4]byte{1, 5, 0, 0}, [4]byte{2, 0, 12, 24 + 36*2}), "", false)
	f.Add(archiveSpec(1, [4]byte{1, 5, 5, 0}, [4]byte{1, 6, 6, 0}), "x", false)
	f.Add(archiveSpec(0, photo(0, 0, 0)), "", true)

	const sub = "user-sub-1"
	at := time.Date(2026, 11, 2, 12, 0, 0, 0, time.UTC)
	f.Fuzz(func(t *testing.T, raw []byte, text string, outside bool) {
		var flags byte
		if len(raw) > 0 {
			flags, raw = raw[0], raw[1:]
		}
		names := append(slices.Clone(archiveNames), text)
		urls := append(slices.Clone(archiveURLs), text)
		prefix := filePrefixOf(sub)
		byKey := map[[2]string]sync.Change{}
		var items []map[string]types.AttributeValue
		held := map[string]string{}
		fileItem := func(id, object string) {
			items = append(items, map[string]types.AttributeValue{"sk": ddb.Str(filePrefix + id), "key": ddb.Str(object), "type": ddb.Str("image/png")})
		}
		for i := 0; i+4 <= len(raw) && i < 12*4; i += 4 {
			kind, id, a, b := raw[i]%4, archiveIDs[int(raw[i+1])%len(archiveIDs)], raw[i+2], raw[i+3]
			field := func(v any) sync.Field { return sync.Field{V: v, C: "1800000000000-000000-a"} }
			switch kind {
			case 0:
				byKey[[2]string{"task", id}] = sync.Change{Type: "task", ID: id, Fields: sync.Fields{"title": field("Task " + id)}}
			case 1:
				fields := sync.Fields{"title": field(names[int(a)%len(names)]), "body": field("What it says")}
				if b&1 == 1 {
					fields["deleted_at"] = field("2026-11-01T00:00:00Z")
				}
				byKey[[2]string{memoType, id}] = sync.Change{Type: memoType, ID: id, Fields: fields}
			case 2:
				fields := sync.Fields{
					"name": field(names[int(a)%len(names)]), "kind": field([]string{"photo", "file", "link"}[b%3]),
					"type": field([]string{"image/png", "application/pdf"}[b/3%2]), "url": field(urls[int(a)%len(urls)]),
				}
				if memo := archiveMemoIDs[int(b/36)%len(archiveMemoIDs)]; memo != "" {
					fields["memo_id"] = field(memo)
				}
				if b/6%2 == 1 {
					fields["deleted_at"] = field("2026-11-01T00:00:00Z")
				}
				byKey[[2]string{attachmentType, id}] = sync.Change{Type: attachmentType, ID: id, Fields: fields}
				// The same id twice is one record, whose file is the last one written.
				items = slices.DeleteFunc(items, func(item map[string]types.AttributeValue) bool { return ddb.StringAttr(item["sk"]) == filePrefix+id })
				switch b / 12 % 3 {
				case 1:
					fileItem(id, prefix+"obj-"+id)
					held[prefix+"obj-"+id] = "bytes of " + id
				case 2:
					fileItem(id, prefix+"obj-"+id)
					delete(held, prefix+"obj-"+id)
				}
			case 3:
				byKey[[2]string{"practice", id}] = sync.Change{Type: "practice", ID: id, Fields: sync.Fields{"title": field("Practice " + id)}}
			}
		}
		if flags&1 == 1 {
			fileItem("orphan", prefix+"orphan")
			held[prefix+"orphan"] = "an orphan"
		}
		if outside {
			fileItem("elsewhere", "u/someone-else/obj")
		}
		var records sortedRecords
		for _, c := range byKey {
			records = append(records, c)
		}
		slices.SortFunc(records, func(a, b sync.Change) int { return strings.Compare(a.Type+"\x00"+a.ID, b.Type+"\x00"+b.ID) })

		s := &Service{DB: fileTable{items: items}, Records: records, Objects: bodies{held: held}, Identity: noEmail{}}
		var buf bytes.Buffer
		counts, err := s.writeArchive(context.Background(), sub, &buf, at)
		if outside {
			if err == nil {
				t.Fatal("exported a file outside the person's prefix")
			}
			return
		}
		if err != nil {
			t.Fatal(err)
		}
		archive, err := zip.NewReader(bytes.NewReader(buf.Bytes()), int64(buf.Len()))
		if err != nil {
			t.Fatal(err)
		}
		entries := map[string]string{}
		var entryNames []string
		for _, entry := range archive.File {
			r, err := entry.Open()
			if err != nil {
				t.Fatal(err)
			}
			body, _ := io.ReadAll(r)
			r.Close()
			entries[entry.Name] = string(body)
			entryNames = append(entryNames, entry.Name)
		}
		for i, a := range entryNames {
			if strings.HasPrefix(a, "/") || strings.Contains(a, `\`) {
				t.Fatalf("entry %q", a)
			}
			for _, part := range strings.Split(a, "/") {
				if part == "" || part == "." || part == ".." {
					t.Fatalf("entry %q", a)
				}
			}
			for j, b := range entryNames {
				if i == j {
					continue
				}
				// A case-insensitive file system unpacks neither two names alike nor a file where a folder goes.
				if strings.EqualFold(a, b) || (len(b) > len(a) && strings.EqualFold(b[:len(a)+1], a+"/")) {
					t.Fatalf("%q and %q", a, b)
				}
			}
		}

		perType := map[string]int{}
		live := map[string]bool{}
		for _, c := range records {
			perType[c.Type]++
			if c.Type == memoType && c.Fields["deleted_at"].V == nil {
				live[c.ID] = true
			}
		}
		for recordType, n := range perType {
			var list []json.RawMessage
			if err := json.Unmarshal([]byte(entries["records/"+safeName(recordType)+".json"]), &list); err != nil || len(list) != n {
				t.Fatalf("%s: %d of %d (%v)", recordType, len(list), n, err)
			}
			for _, record := range list {
				keys, _ := objectKeys(t, record)
				if keys[0] != "id" || len(slices.Compact(slices.Sorted(slices.Values(keys)))) != len(keys) {
					t.Fatalf("%s", record)
				}
			}
		}
		notes := 0
		for name, body := range entries {
			if strings.HasPrefix(name, "notes/") && strings.HasSuffix(name, ".md") && strings.Count(name, "/") == 1 {
				notes++
				if !strings.HasPrefix(body, "# ") {
					t.Fatalf("%s: %q", name, body)
				}
			}
		}
		objectOf := map[string]string{}
		for _, item := range items {
			objectOf[strings.TrimPrefix(ddb.StringAttr(item["sk"]), filePrefix)] = ddb.StringAttr(item["key"])
		}
		wantFiles, linked, missingInNotes, missing := 0, 0, 0, 0
		for _, c := range records {
			if c.Type != attachmentType {
				continue
			}
			object, granted := objectOf[c.ID]
			_, hasBody := held[object]
			hasBody = granted && hasBody
			if hasBody {
				wantFiles++
			}
			if c.Fields["deleted_at"].V != nil {
				continue
			}
			memo, _ := c.Fields["memo_id"].V.(string)
			kind, _ := c.Fields["kind"].V.(string)
			switch {
			case hasBody && live[memo]:
				linked++
			case !hasBody && kind != "link":
				missing++
				if live[memo] {
					missingInNotes++
				}
			}
		}
		if notes != len(live) || counts.notes != notes || counts.records != len(records) || counts.files != wantFiles {
			t.Fatalf("counts %+v; %d notes of %d live, %d records, %d files", counts, notes, len(live), len(records), wantFiles)
		}

		destination := regexp.MustCompile(`\]\(<([^>]*)>\)`)
		found, resolved, marked := 0, map[string]bool{}, 0
		for name, body := range entries {
			if !strings.HasPrefix(name, "notes/") || !strings.HasSuffix(name, ".md") || strings.Count(name, "/") != 1 {
				continue
			}
			// After the title, each line ending so is a file the zip has no copy of.
			for _, line := range strings.Split(body, "\n")[1:] {
				if strings.HasSuffix(line, " (missing)") {
					marked++
				}
			}
			for _, m := range destination.FindAllStringSubmatch(body, -1) {
				found++
				if strings.ContainsAny(m[1], "#?&") {
					t.Fatalf("%s links %q", name, m[1])
				}
				path, err := url.PathUnescape(m[1])
				if err != nil {
					t.Fatalf("%s links %q: %v", name, m[1], err)
				}
				if _, ok := entries["notes/"+path]; ok {
					if resolved[path] {
						t.Fatalf("%q linked twice", path)
					}
					resolved[path] = true
				}
			}
		}
		// Every link goes to a file in the zip. A file whose upload never finished is named as missing instead, in its
		// note and in the README.
		if found != linked || len(resolved) != linked || marked != missingInNotes {
			t.Fatalf("%d links, %d to files in the zip, %d missing; want %d, %d and %d", found, len(resolved), marked, linked, linked, missingInNotes)
		}
		listed := 0
		if _, list, ok := strings.Cut(entries["README.md"], "\n## Missing files\n\n"); ok {
			listed = strings.Count(list, "\n- ") + 1
		}
		if listed != missing {
			t.Fatalf("README lists %d missing files, want %d: %q", listed, missing, entries["README.md"])
		}
	})
}

// noEmail is a user pool whose sign-ins have no email: the export asks it for nothing else.
type noEmail struct{ Identity }

func (noEmail) Email(context.Context, string) (string, error) { return "", nil }

func exportOne(t *testing.T, records sortedRecords, objects map[string]string) map[string]string {
	t.Helper()
	const sub = "user-sub-1"
	var items []map[string]types.AttributeValue
	held := map[string]string{}
	for id, body := range objects {
		object := filePrefixOf(sub) + id
		items = append(items, map[string]types.AttributeValue{"sk": ddb.Str(filePrefix + id), "key": ddb.Str(object)})
		if body != "" {
			held[object] = body
		}
	}
	var buf bytes.Buffer
	s := &Service{DB: fileTable{items: items}, Records: records, Objects: bodies{held: held}, Identity: noEmail{}}
	if _, err := s.writeArchive(context.Background(), sub, &buf, time.Date(2026, 11, 2, 12, 0, 0, 0, time.UTC)); err != nil {
		t.Fatal(err)
	}
	archive, err := zip.NewReader(bytes.NewReader(buf.Bytes()), int64(buf.Len()))
	if err != nil {
		t.Fatal(err)
	}
	entries := map[string]string{}
	for _, entry := range archive.File {
		r, err := entry.Open()
		if err != nil {
			t.Fatal(err)
		}
		body, _ := io.ReadAll(r)
		r.Close()
		entries[entry.Name] = string(body)
	}
	return entries
}

func noteWithPhoto(title string) sortedRecords {
	f := func(v any) sync.Field { return sync.Field{V: v, C: "1800000000000-000000-a"} }
	return sortedRecords{
		{Type: attachmentType, ID: "p1", Fields: sync.Fields{"memo_id": f("m1"), "kind": f("photo"), "name": f("photo.png"), "type": f("image/png")}},
		{Type: memoType, ID: "m1", Fields: sync.Fields{"title": f(title)}},
	}
}

func TestANoteTitledWithAHashLinksItsFiles(t *testing.T) {
	entries := exportOne(t, noteWithPhoto("C# notes"), map[string]string{"p1": "png"})
	if note := entries["notes/C# notes.md"]; note != "# C# notes\n\n![photo.png](<C%23 notes/photo.png>)\n" {
		t.Fatalf("%q", note)
	}
	if entries["notes/C# notes/photo.png"] != "png" {
		t.Fatalf("%v", entries)
	}
	if strings.Contains(entries["README.md"], "Missing") {
		t.Fatalf("README %q", entries["README.md"])
	}
}

// A file whose upload never finished, or never started, is named as missing in its note and in the README.
func TestAnUnfinishedUploadIsListedAsMissing(t *testing.T) {
	for _, objects := range []map[string]string{{"p1": ""}, {}} {
		entries := exportOne(t, noteWithPhoto("Trip"), objects)
		if note := entries["notes/Trip.md"]; note != "# Trip\n\nphoto.png (missing)\n" {
			t.Fatalf("%q", note)
		}
		if _, ok := entries["notes/Trip/photo.png"]; ok {
			t.Fatal("a file for an unfinished upload")
		}
		if readme := entries["README.md"]; !strings.HasSuffix(readme, "\n## Missing files\n\n- photo.png\n") {
			t.Fatalf("README %q", readme)
		}
	}
}
