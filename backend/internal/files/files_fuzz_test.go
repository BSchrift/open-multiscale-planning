package files

import (
	"bytes"
	"context"
	"crypto/rand"
	"crypto/rsa"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"maps"
	"net/url"
	"slices"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/aws/aws-sdk-go-v2/service/dynamodb"
	"github.com/aws/aws-sdk-go-v2/service/dynamodb/types"

	"github.com/BSchrift/open-multiscale-planning/backend/internal/ddb"
	"github.com/BSchrift/open-multiscale-planning/backend/internal/sync"
)

// mapDB is the part of DynamoDB the grants use, over a map: reads by pk and sk, the transaction's Put applied, and
// every update recorded but not applied.
type mapDB struct {
	items     map[[2]string]map[string]types.AttributeValue
	batchGets int
	writes    int
	updates   []*dynamodb.UpdateItemInput
	presigned map[string]string
}

func (d *mapDB) put(item map[string]types.AttributeValue) {
	if d.items == nil {
		d.items = map[[2]string]map[string]types.AttributeValue{}
	}
	d.items[[2]string{ddb.StringAttr(item["pk"]), ddb.StringAttr(item["sk"])}] = item
}

func (d *mapDB) BatchGetItem(_ context.Context, in *dynamodb.BatchGetItemInput, _ ...func(*dynamodb.Options)) (*dynamodb.BatchGetItemOutput, error) {
	d.batchGets++
	out := &dynamodb.BatchGetItemOutput{Responses: map[string][]map[string]types.AttributeValue{}}
	for table, request := range in.RequestItems {
		for _, k := range request.Keys {
			if item, ok := d.items[[2]string{ddb.StringAttr(k["pk"]), ddb.StringAttr(k["sk"])}]; ok {
				out.Responses[table] = append(out.Responses[table], item)
			}
		}
	}
	return out, nil
}

func (d *mapDB) TransactWriteItems(_ context.Context, in *dynamodb.TransactWriteItemsInput, _ ...func(*dynamodb.Options)) (*dynamodb.TransactWriteItemsOutput, error) {
	d.writes++
	for _, item := range in.TransactItems {
		if item.Put != nil {
			d.put(item.Put.Item)
		}
	}
	return &dynamodb.TransactWriteItemsOutput{}, nil
}

func (d *mapDB) UpdateItem(_ context.Context, in *dynamodb.UpdateItemInput, _ ...func(*dynamodb.Options)) (*dynamodb.UpdateItemOutput, error) {
	d.updates = append(d.updates, in)
	return &dynamodb.UpdateItemOutput{}, nil
}

// Presign keeps the headers it was asked to sign.
func (d *mapDB) Presign(_ context.Context, key string, _ int64, headers map[string]string, _ time.Time, _ time.Duration) (string, error) {
	d.presigned = maps.Clone(headers)
	return "https://bucket.example.test/" + key, nil
}

// listRecords is one attachment and its siblings, as the store returns them.
type listRecords struct {
	id       string
	fields   sync.Fields
	siblings []sync.Change
}

func (r listRecords) Record(_ context.Context, _, _, id string) (sync.Fields, bool, error) {
	return r.fields, id == r.id, nil
}

func (r listRecords) EachOf(_ context.Context, _, _ string, fn func(sync.Change) error) error {
	for _, c := range append([]sync.Change{{Type: attachmentType, ID: r.id, Fields: r.fields}}, r.siblings...) {
		if err := fn(c); err != nil {
			return err
		}
	}
	return nil
}

var (
	fuzzNow    = time.Date(2030, 6, 1, 10, 20, 30, 0, time.UTC)
	fuzzLimits = Limits{
		MaxFileBytes: 1000, MaxPerTask: 10, MaxIDsPerDownload: 4, ContentTypes: []string{"image/jpeg", "image/png", "application/pdf"},
		DefaultQuotaBytes: 2500, UploadsPerHour: 4, DownloadBytesPerHour: 3000,
	}
	validHash = func() string {
		sum := sha256.Sum256([]byte("receipt"))
		return base64.StdEncoding.EncodeToString(sum[:])
	}()
)

// fieldsOf reads raw as sync decodes a record: an object of fields, numbers as json.Number.
func fieldsOf(raw []byte) sync.Fields {
	var object map[string]any
	d := json.NewDecoder(bytes.NewReader(raw))
	d.UseNumber()
	if d.Decode(&object) != nil {
		return sync.Fields{}
	}
	fields := sync.Fields{}
	for name, v := range object {
		fields[name] = sync.Field{V: v}
	}
	return fields
}

// hashSeeds are hashes that decode to 32 bytes though they aren't the digest's one base64 form.
func hashSeeds() (crlf, trailingBits string) {
	crlf = validHash[:20] + "\r\n" + validHash[20:]
	const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/"
	last := strings.IndexByte(alphabet, validHash[42])
	trailingBits = validHash[:42] + string(alphabet[last|1]) + validHash[43:]
	return crlf, trailingBits
}

func FuzzDescribed(f *testing.F) {
	crlf, trailing := hashSeeds()
	record := func(pairs ...any) []byte {
		fields := map[string]any{"task_id": "t1", "kind": "photo", "size": json.Number("100"), "type": "image/jpeg", "sha256": validHash}
		for i := 0; i+1 < len(pairs); i += 2 {
			fields[pairs[i].(string)] = pairs[i+1]
		}
		encoded, _ := json.Marshal(fields)
		return encoded
	}
	f.Add(record())
	f.Add(record("sha256", crlf))
	f.Add(record("sha256", trailing))
	for _, size := range []string{"1e3", "1.0", "0", "-1", "9223372036854775808"} {
		f.Add(record("size", json.Number(size)))
	}
	f.Add(record("size", "100"))
	f.Add(record("type", 5))
	f.Add(record("kind", "link"))
	f.Add(record("deleted_at", "2030-01-01T00:00:00Z", "expires_at", "2030-06-01T10:20:30Z"))

	s := &Service{Now: func() time.Time { return fuzzNow }}
	f.Fuzz(func(t *testing.T, raw []byte) {
		fields := fieldsOf(raw)
		live := s.live(fields)
		if s.current(fields) {
			if kind := fields["kind"].V; (kind != "photo" && kind != "file") || fields["deleted_at"].V != nil || !live {
				t.Fatalf("current: %v", fields)
			}
		}
		described, ok := described(fields)
		if !ok {
			return
		}
		digest, err := base64.StdEncoding.DecodeString(described.sha256)
		if described.size <= 0 || described.contentType == "" || err != nil || len(digest) != 32 ||
			base64.StdEncoding.EncodeToString(digest) != described.sha256 {
			t.Fatalf("described %+v", described)
		}
	})
}

// The nine refusals a grant gives, by code: the app's contract.
var refusals = map[string]int{
	"invalid_request": 400, "not_found": 404, "invalid_attachment": 400, "file_too_large": 413, "type_not_allowed": 415,
	"attachment_changed": 409, "too_many_attachments": 400, "upload_rate": 429, "quota_exceeded": 403,
}

func bounded(v, limit int64) int64 {
	if v < 0 {
		v = -(v + 1)
	}
	return v % (limit + 1)
}

func FuzzGrantUpload(f *testing.F) {
	crlf, trailing := hashSeeds()
	f.Add([]byte(`{}`), int64(0), int64(2500), int64(0), false, uint8(0), uint8(0))
	f.Add([]byte(`{}`), int64(2450), int64(2500), int64(0), true, uint8(0), uint8(0))
	f.Add([]byte(`{}`), int64(0), int64(2500), int64(4), true, uint8(0), uint8(0))
	f.Add([]byte(`{}`), int64(0), int64(2500), int64(4), false, uint8(0), uint8(0))
	f.Add([]byte(`{}`), int64(0), int64(2500), int64(0), false, uint8(10), uint8(0))
	f.Add([]byte(`{}`), int64(0), int64(2500), int64(0), false, uint8(0), uint8(1))
	f.Add([]byte(`{}`), int64(0), int64(2500), int64(0), false, uint8(0), uint8(2))
	f.Add([]byte(`{"type":"application/pdf","size":1000}`), int64(0), int64(2500), int64(0), false, uint8(0), uint8(0))
	f.Add([]byte(`{"type":"text/html"}`), int64(0), int64(2500), int64(0), false, uint8(0), uint8(0))
	f.Add([]byte(`{"size":1001}`), int64(0), int64(2500), int64(0), false, uint8(0), uint8(0))
	f.Add([]byte(`{"task_id":{"a":1}}`), int64(0), int64(2500), int64(0), false, uint8(0), uint8(0))
	f.Add([]byte(`{"kind":"link"}`), int64(0), int64(2500), int64(0), false, uint8(0), uint8(0))
	f.Add([]byte(`{"sha256":"`+strings.ReplaceAll(crlf, "\r\n", `\r\n`)+`"}`), int64(0), int64(2500), int64(0), false, uint8(0), uint8(0))
	f.Add([]byte(`{"sha256":"`+trailing+`"}`), int64(0), int64(2500), int64(0), false, uint8(0), uint8(1))

	hour := hourOf(fuzzNow)
	f.Fuzz(func(t *testing.T, raw []byte, used, quota, uploads int64, sameHour bool, siblings uint8, granted uint8) {
		const sub = "user-sub-1"
		fields := sync.Fields{
			"task_id": {V: "t1"}, "kind": {V: "photo"}, "size": {V: json.Number("100")}, "type": {V: "image/jpeg"}, "sha256": {V: validHash},
		}
		maps.Copy(fields, fieldsOf(raw))
		used = bounded(used, 2*fuzzLimits.DefaultQuotaBytes)
		quota = bounded(quota, 2*fuzzLimits.DefaultQuotaBytes)
		uploads = bounded(uploads, 2*fuzzLimits.UploadsPerHour)
		rateHour := hour.Add(-time.Hour)
		if sameHour {
			rateHour = hour
		}
		db := &mapDB{}
		db.put(map[string]types.AttributeValue{"pk": ddb.Str(ddb.UserKey(sub)), "sk": ddb.Str(storageKey), "value": num(used)})
		db.put(map[string]types.AttributeValue{"pk": ddb.Str(ddb.UserKey(sub)), "sk": ddb.Str(quotaKey), "value": num(quota)})
		db.put(map[string]types.AttributeValue{
			"pk": ddb.Str(ddb.UserKey(sub)), "sk": ddb.Str(rateKey), "hour": num(rateHour.Unix()), "uploads": num(uploads), "download_bytes": num(0),
		})
		regrant := false
		if want, ok := described(fields); ok && granted%3 != 0 {
			regrant = true
			if granted%3 == 2 {
				want.size++
			}
			db.put(map[string]types.AttributeValue{
				"pk": ddb.Str(ddb.UserKey(sub)), "sk": ddb.Str(filePrefix + "a1"),
				"key": ddb.Str("u/granted/a1"), "size": num(want.size), "type": ddb.Str(want.contentType), "sha256": ddb.Str(want.sha256),
			})
		}
		records := listRecords{id: "a1", fields: fields}
		for i := range int(siblings % 14) {
			records.siblings = append(records.siblings, sync.Change{Type: attachmentType, ID: fmt.Sprintf("s%d", i), Fields: sync.Fields{"task_id": {V: "t1"}}})
		}
		s := &Service{DB: db, Table: "t", Records: records, Uploads: db, Limits: fuzzLimits, Now: func() time.Time { return fuzzNow }, Rand: bytes.NewReader(make([]byte, 16))}

		up, err := s.GrantUpload(context.Background(), sub, "a1")
		if err != nil {
			var r *Refusal
			if !errors.As(err, &r) || refusals[r.Code] != r.Status {
				t.Fatalf("error %v", err)
			}
			if r.Code == "upload_rate" && !r.RetryAt.Equal(hour.Add(time.Hour)) {
				t.Fatalf("retry at %v", r.RetryAt)
			}
			if r.Code == "quota_exceeded" && r.Usage == nil {
				t.Fatal("no usage")
			}
			return
		}
		want, _ := described(fields)
		if !slices.Contains(fuzzLimits.ContentTypes, want.contentType) || want.size > fuzzLimits.MaxFileBytes {
			t.Fatalf("granted %+v", want)
		}
		if regrant != (db.writes == 0) || (!regrant && (db.writes != 1 || used+want.size > quota)) {
			t.Fatalf("re-grant %v, %d writes, %d+%d of %d", regrant, db.writes, used, want.size, quota)
		}
		headers := map[string]string{"Content-Type": want.contentType, "Content-Length": strconv.FormatInt(want.size, 10), "x-amz-checksum-sha256": want.sha256}
		if want.contentType != "image/jpeg" && want.contentType != "image/png" {
			headers["Content-Disposition"] = "attachment"
		}
		if !maps.Equal(up.Headers, headers) {
			t.Fatalf("headers %v", up.Headers)
		}
		for name, value := range up.Headers {
			if strings.ContainsFunc(value, func(r rune) bool { return r < 0x20 || r == 0x7f }) {
				t.Fatalf("%s: %q", name, value)
			}
		}
		delete(headers, "Content-Length")
		if !maps.Equal(db.presigned, headers) {
			t.Fatalf("signed %v", db.presigned)
		}
		if !up.ExpiresAt.Equal(fuzzNow.Add(linkLife).Truncate(time.Second)) {
			t.Fatalf("expires %v", up.ExpiresAt)
		}
	})
}

func FuzzGrantDownloads(f *testing.F) {
	// An id's first byte says where its file is: %4 0 or 2 granted to the caller (and another id of the same name to
	// someone else), 1 only to someone else, 3 nowhere.
	f.Add([]byte("b\x00c"), int64(0), false)
	f.Add([]byte("b\x00b"), int64(0), true)
	f.Add([]byte(strings.Repeat("b\x00", 20)+"b"), int64(0), false)
	f.Add([]byte("b\x00\x00c"), int64(0), false)
	f.Add([]byte(strings.Repeat("b", 201)), int64(0), false)
	f.Add([]byte("a\x00e"), int64(0), false)
	f.Add([]byte("b"), int64(3000-99), true)
	f.Add([]byte("b"), int64(3000-98), true)
	f.Add([]byte("b\x00d\x00f\x00h"), int64(2000), true)

	key, err := rsa.GenerateKey(rand.Reader, 2048)
	if err != nil {
		f.Fatal(err)
	}
	hour := hourOf(fuzzNow)
	f.Fuzz(func(t *testing.T, raw []byte, used int64, sameHour bool) {
		const sub, other = "user-sub-1", "user-sub-2"
		ids := strings.Split(string(raw), "\x00")
		used = bounded(used, 2*fuzzLimits.DownloadBytesPerHour)
		rateHour := hour.Add(-time.Hour)
		if sameHour {
			rateHour = hour
		}
		db := &mapDB{}
		db.put(map[string]types.AttributeValue{
			"pk": ddb.Str(ddb.UserKey(sub)), "sk": ddb.Str(rateKey), "hour": num(rateHour.Unix()), "uploads": num(0), "download_bytes": num(used),
		})
		sizes := map[string]int64{}
		for _, id := range ids {
			if id == "" {
				continue
			}
			size := int64(1)
			for _, b := range []byte(id) {
				size += int64(b)
			}
			size = 1 + size%400
			file := func(owner string) map[string]types.AttributeValue {
				return map[string]types.AttributeValue{
					"pk": ddb.Str(ddb.UserKey(owner)), "sk": ddb.Str(filePrefix + id),
					"key": ddb.Str("u/" + owner + "/" + hex.EncodeToString([]byte(id))), "size": num(size), "type": ddb.Str("image/png"), "sha256": ddb.Str(validHash),
				}
			}
			switch id[0] % 4 {
			case 0, 2:
				db.put(file(sub))
				sizes[id] = size
				db.put(file(other))
			case 1:
				db.put(file(other))
			}
		}
		s := &Service{DB: db, Table: "t", FilesURL: "https://files.example.test", KeyID: "K1", Key: StaticKey{Signer: key}, Limits: fuzzLimits, Now: func() time.Time { return fuzzNow }}

		out, err := s.GrantDownloads(context.Background(), sub, ids)
		if len(ids) == 0 || len(ids) > fuzzLimits.MaxIDsPerDownload || slices.ContainsFunc(ids, func(id string) bool { return !sync.ValidID(id) }) {
			if err != ErrInvalidRequest || db.batchGets != 0 {
				t.Fatalf("%v after %d reads", err, db.batchGets)
			}
			return
		}
		var unique []string
		var total int64
		for _, id := range ids {
			if !slices.Contains(unique, id) {
				unique = append(unique, id)
				total += sizes[id]
			}
		}
		spent := int64(0)
		if sameHour {
			spent = used
		}
		if total > 0 && spent+total > fuzzLimits.DownloadBytesPerHour {
			var r *Refusal
			if !errors.As(err, &r) || r.Code != "download_rate" || !r.RetryAt.Equal(hour.Add(time.Hour)) || len(db.updates) != 0 {
				t.Fatalf("%v with %d+%d", err, spent, total)
			}
			return
		}
		if err != nil {
			t.Fatal(err)
		}
		files, missing := out.Files, out.Missing
		for _, id := range unique {
			switch {
			case len(files) > 0 && files[0].ID == id:
				if _, held := sizes[id]; !held {
					t.Fatalf("a link to %q, which isn't the caller's", id)
				}
				link, err := url.Parse(files[0].URL)
				if err != nil || !strings.HasSuffix(link.Path, "/u/"+sub+"/"+hex.EncodeToString([]byte(id))) {
					t.Fatalf("link %q for %q", files[0].URL, id)
				}
				files = files[1:]
			case len(missing) > 0 && missing[0] == id:
				if _, held := sizes[id]; held {
					t.Fatalf("%q missing", id)
				}
				missing = missing[1:]
			default:
				t.Fatalf("%q out of order: %+v", id, out)
			}
		}
		if len(files)+len(missing) > 0 {
			t.Fatalf("more than asked: %+v", out)
		}
		switch {
		case total == 0 && len(db.updates) != 0:
			t.Fatalf("%d updates with nothing to count", len(db.updates))
		case total > 0 && (len(db.updates) != 1 || db.updates[0].ExpressionAttributeValues[":downloads"].(*types.AttributeValueMemberN).Value != strconv.FormatInt(total, 10)):
			t.Fatalf("updates %+v for %d", db.updates, total)
		}
	})
}
