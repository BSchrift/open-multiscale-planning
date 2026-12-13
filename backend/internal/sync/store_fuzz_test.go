package sync

import (
	"bytes"
	"encoding/json"
	"errors"
	"io"
	"maps"
	"reflect"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/BSchrift/open-multiscale-planning/backend/internal/ddb"
	"github.com/BSchrift/open-multiscale-planning/config"
)

// jsonValue reads one JSON value as ParseRequest does, and whether it's one a field may hold.
func jsonValue(b []byte) (any, bool) {
	dec := json.NewDecoder(bytes.NewReader(b))
	dec.UseNumber()
	var v any
	if err := dec.Decode(&v); err != nil {
		return nil, false
	}
	if _, err := dec.Token(); !errors.Is(err, io.EOF) {
		return nil, false
	}
	return v, validValue(v, 1)
}

// acceptedValues are field values a request may carry, awkward ones first.
var acceptedValues = []string{
	`"\u202eRTL 🌲 \u0000  "`, `"\ud800"`, "\"\xff\"", `""`, `0e999`, `-0`, `0.000`, `1e-130`, `-1.5`, `true`, `null`,
	nested(25), `{"__proto__":1,"constructor":{"prototype":[0e5]},"toString":"x"}`, `{}`, `[]`, `[[],{},[null]]`,
}

// norm is v as the store gives it back: a zero in any spelling is 0.
func norm(v any) any {
	switch v := v.(type) {
	case json.Number:
		if isZero(string(v)) {
			return json.Number("0")
		}
	case []any:
		out := make([]any, len(v))
		for i, item := range v {
			out[i] = norm(item)
		}
		return out
	case map[string]any:
		out := make(map[string]any, len(v))
		for key, item := range v {
			out[key] = norm(item)
		}
		return out
	}
	return v
}

func FuzzAttributeRoundTrip(f *testing.F) {
	for _, v := range acceptedValues {
		f.Add([]byte(v))
	}
	f.Fuzz(func(t *testing.T, b []byte) {
		v, ok := jsonValue(b)
		if !ok {
			return
		}
		attr, err := toAttribute(v)
		if err != nil {
			t.Fatal(err)
		}
		back, err := fromAttribute(attr)
		if err != nil {
			t.Fatal(err)
		}
		if !reflect.DeepEqual(back, norm(v)) {
			t.Fatalf("got %#v, want %#v", back, norm(v))
		}
		before, after := recordBytes(Fields{"x": {v, goodClock}}), recordBytes(Fields{"x": {back, goodClock}})
		if after > before || (after != before && reflect.DeepEqual(norm(v), v)) {
			t.Fatalf("size %d, was %d", after, before)
		}
	})
}

func FuzzRecordItem(f *testing.F) {
	for i, id := range []string{"a#b", "#", "##", strings.Repeat("x", 200), "outcome:occ-block:018f:2027-01-15"} {
		expires := []int64{0, -62135596800, 253402300799, 1800000000, 1}[i]
		f.Add([]byte(acceptedValues[i]), goodClock, id, expires, int64(i))
	}
	recordTypes := []string{"task", "task_x", "tas", "memo"}
	f.Fuzz(func(t *testing.T, b []byte, clock, id string, expiresUnix, seq int64) {
		v, ok := jsonValue(b)
		if !ok {
			return
		}
		recordType := recordTypes[len(id)%len(recordTypes)]
		sk := recordKey(recordType, id)
		var expires time.Time
		if expiresUnix != 0 {
			expires = time.Unix(expiresUnix, 0)
		}
		fields := Fields{"x": {v, clock}}
		item, err := recordItem("table", "sub", mergedRecord{sk, fields, 0, expires}, seq)
		if err != nil {
			t.Fatal(err)
		}
		got, err := fieldsFromItem(item.Put.Item)
		if err != nil || !reflect.DeepEqual(got, Fields{"x": {norm(v), clock}}) {
			t.Fatalf("got %v, %v", got, err)
		}
		if n, err := numberAttr(item.Put.Item["seq"]); err != nil || n != seq {
			t.Fatalf("seq %d, %v", n, err)
		}
		// time.Unix(-62135596800, 0) is the zero time, year 1, which reads as no expiry.
		ttl, has := item.Put.Item[ttlAttribute]
		if has != !expires.IsZero() {
			t.Fatalf("TTL %v for %v", ttl, expires)
		}
		if n, err := numberAttr(ttl); has && (err != nil || n != expires.Unix()) {
			t.Fatalf("TTL %d, want %d", n, expires.Unix())
		}

		// each and List split the sort key back into type and id.
		if idPattern.MatchString(id) {
			gotType, gotID, _ := strings.Cut(strings.TrimPrefix(sk, ddb.RecordPrefix), "#")
			if gotType != recordType || gotID != id || strings.TrimPrefix(sk, recordKey(recordType, "")) != id {
				t.Fatalf("%s splits into %s, %s", sk, gotType, gotID)
			}
		}
		// A type's prefix holds only that type's records, since a type has no #.
		for _, other := range recordTypes {
			if strings.HasPrefix(sk, recordKey(other, "")) != (other == recordType) {
				t.Fatalf("%s under %s's prefix", sk, other)
			}
		}
	})
}

func FuzzInstantField(f *testing.F) {
	for text := range instantPins {
		f.Add(text)
	}
	f.Fuzz(func(t *testing.T, text string) {
		at, ok := instantField(Fields{"x": {text, goodClock}}, "x")
		if !ok {
			return
		}
		// An offset of up to a day either way can take the instant a year past the text's.
		utc := at.UTC()
		if utc.Year() < -1 || utc.Year() > 10000 {
			t.Fatalf("%q read as %v", text, at)
		}
		if utc.Year() >= 0 && utc.Year() <= 9999 {
			if back, err := time.Parse(time.RFC3339Nano, utc.Format(time.RFC3339Nano)); err != nil || !back.Equal(at) {
				t.Fatalf("%q read as %v, back %v, %v", text, at, back, err)
			}
		}
	})
}

// instantPins are what instantField makes of RFC 3339's edges.
var instantPins = map[string]bool{
	"2026-01-01T00:00:00Z":      true,
	"2026-01-01T00:00:00.000Z":  true,
	"2026-01-01T00:00:00+24:00": true,
	"2026-01-01T00:00:00,5Z":    true,
	"0000-01-01T00:00:00Z":      true,
	// Go reads a one-digit hour and an offset of 24:60, which only a changed app would send: the record then expires
	// in year 0, as it would for any other spelling of that time.
	"0000-01-01T0:00:00+24:60":    true,
	"2026-01-01T24:00:00Z":        false,
	"2026-02-30T00:00:00Z":        false,
	"2026-01-01t00:00:00z":        false,
	"+010000-01-01T00:00:00.000Z": false,
	"2026-01-01T00:00:00Z ":       false,
	"":                            false,
}

func TestInstantFieldPins(t *testing.T) {
	for text, want := range instantPins {
		if _, ok := instantField(Fields{"x": {text, goodClock}}, "x"); ok != want {
			t.Errorf("%q: %v", text, ok)
		}
	}
}

// An expiry the app writes, with Date.toISOString, must read, or the record gets no TTL.
func FuzzInstantFieldReadsWhatAppsWrite(f *testing.F) {
	for _, ms := range []int64{0, 1, 253402300799999, 1800000000000, -1} {
		f.Add(ms)
	}
	f.Fuzz(func(t *testing.T, ms int64) {
		ms %= 253402300799999 + 1
		if ms < 0 {
			ms = -ms
		}
		text := time.UnixMilli(ms).UTC().Format("2006-01-02T15:04:05.000Z")
		at, ok := instantField(Fields{"expires_at": {text, goodClock}}, "expires_at")
		if !ok || at.UnixMilli() != ms {
			t.Fatalf("%s read as %v, %v", text, at, ok)
		}
	})
}

var deletedPeriod = func() config.Period {
	p, err := config.ParsePeriod("P30D")
	if err != nil {
		panic(err)
	}
	return p
}()

func expiringStore(now time.Time) *Store {
	return &Store{Expiry: &Expiry{Now: func() time.Time { return now }, Deleted: deletedPeriod}}
}

// expiryFields makes a stored record and a change to it from fuzz bytes, with the fields expiry reads: expires_at and
// deleted_at on the stored record, or expires_at on the change when flags says, and a field an expiry counts from on the
// change.
func expiryFields(stored, change []byte, expiresAt, deletedAt string, flags uint8) (Fields, Fields) {
	current, sent := fieldsFrom(stored), fieldsFrom(change)
	pick := func(b []byte, i int) byte {
		if len(b) == 0 {
			return byte(i)
		}
		return b[i%len(b)]
	}
	expires := Field{V: expiresAt, C: clockFrom(pick(stored, 0))}
	if flags&8 != 0 {
		expires.V = nil
	}
	if flags&4 != 0 {
		sent["expires_at"] = expires
	} else if flags&16 == 0 {
		current["expires_at"] = expires
	}
	current["deleted_at"] = Field{V: deletedAt, C: clockFrom(pick(stored, 1))}
	if flags&32 == 0 {
		sent[expirySources[int(pick(change, 0))%len(expirySources)]] = Field{V: json.Number("1"), C: clockFrom(pick(change, 1))}
	}
	return current, sent
}

func FuzzExpiryRules(f *testing.F) {
	now := testNow
	soon, past := now.Add(time.Hour).Format(time.RFC3339), now.Add(-time.Hour).Format(time.RFC3339)
	old := now.AddDate(0, 0, -40).Format(time.RFC3339)
	for i, flags := range []uint8{0, 4, 8, 16, 32, 4 | 32, 16 | 32} {
		for _, who := range []uint8{0, 1, 2} {
			f.Add([]byte("\x00\x00\x03"), []byte("\x01\x01\x07"), soon, old, i%2 == 0, who|flags<<2, int64(0))
			f.Add([]byte{}, []byte{3}, past, "junk", i%2 == 1, who|flags<<2, int64(time.Hour*48))
			f.Add([]byte("\x01\x01\x00"), []byte("\x00\x00\x00"), "", now.Format(time.RFC3339), false, who|flags<<2, -int64(time.Hour*24*400))
		}
	}
	f.Fuzz(func(t *testing.T, storedBytes, changeBytes []byte, expiresAt, deletedAt string, held bool, who uint8, nowShift int64) {
		at := now.Add(time.Duration(nowShift % int64(20*365*24*time.Hour)))
		s := expiringStore(at)
		current, sent := expiryFields(storedBytes, changeBytes, expiresAt, deletedAt, who>>2)
		if !held {
			current = nil
		}
		merged, _ := MergeFields(current, sent)

		// expiry is the record's expires_at when it reads, or else deleted_at plus the deleted period.
		got, ok := s.expiry(merged)
		expiresValue, _ := merged["expires_at"].V.(string)
		deletedValue, _ := merged["deleted_at"].V.(string)
		if want, err := time.Parse(time.RFC3339, expiresValue); err == nil {
			if !ok || !got.Equal(want) {
				t.Fatalf("expiry %v, want expires_at %v", got, want)
			}
		} else if want, err := time.Parse(time.RFC3339, deletedValue); err == nil {
			if !ok || !got.Equal(deletedPeriod.After(want)) {
				t.Fatalf("expiry %v, want deleted_at plus the period", got)
			}
		} else if ok {
			t.Fatalf("expiry %v with neither", got)
		}
		if ok && !got.IsZero() {
			item, err := recordItem("table", "sub", mergedRecord{"rec#task#a", merged, 0, got}, 1)
			if n, _ := numberAttr(item.Put.Item[ttlAttribute]); err != nil || n != got.Unix() {
				t.Fatalf("TTL %d, want %d", n, got.Unix())
			}
		}

		// stale
		pusher := pusher(who & 3 % 3)
		stale := s.stale(pusher)(held, sent, merged)
		if want, err := time.Parse(time.RFC3339, expiresValue); err == nil && want.After(at) && (held || pusher != oldDevice) && stale {
			t.Fatal("a record that expires later is stale")
		}
		for _, later := range []time.Duration{time.Millisecond, 24 * time.Hour, 10 * 365 * 24 * time.Hour} {
			if stale && !expiringStore(at.Add(later)).stale(pusher)(held, sent, merged) {
				t.Fatalf("stale now, but not %s later", later)
			}
		}
		if held && s.stale(device)(held, sent, merged) != s.stale(server)(held, sent, merged) {
			t.Fatal("device and server differ on a held record")
		}

		// clearOvertakenExpiry
		cleared := maps.Clone(merged)
		clearOvertakenExpiry(sent, cleared)
		for name, field := range merged {
			if name != "expires_at" && cleared[name] != field {
				t.Fatalf("%s changed", name)
			}
		}
		if len(cleared) != len(merged) {
			t.Fatal("fields added or removed")
		}
		if before, ok := merged["expires_at"]; !ok || before.V == nil {
			if !reflect.DeepEqual(cleared, merged) {
				t.Fatal("changed a record with no expiry")
			}
		} else if cleared["expires_at"] != before {
			latest := ""
			for _, name := range expirySources {
				if _, ok := sent[name]; ok && merged[name].C > latest {
					latest = merged[name].C
				}
			}
			if after := cleared["expires_at"]; after.V != nil || after.C != latest || after.C <= before.C {
				t.Fatalf("expires_at %v, from %v, latest %s", after, before, latest)
			}
		}
		again := maps.Clone(cleared)
		clearOvertakenExpiry(sent, again)
		if !reflect.DeepEqual(again, cleared) {
			t.Fatal("clearing twice differs from once")
		}

		// fills, on three records: the change, and an expiry alone for a held record and for one that isn't.
		lowest := "0000000000000-000000-a"
		if len(changeBytes) > 0 && changeBytes[0]&1 == 1 {
			lowest = clockFrom(changeBytes[0])
		}
		changes := []Change{
			{"task", "a", sent},
			{"task", "b", Fields{"expires_at": {expiresAt, lowest}}},
			{"task", "c", Fields{"expires_at": {expiresAt, lowest}}},
		}
		state := storedState{records: map[string]Fields{"rec#task#b": current}}
		if held {
			state.records["rec#task#a"] = current
		}
		for _, store := range []*Store{s, {}} {
			fills, rest, orphans := store.fills(changes, state)
			if len(fills)+len(rest)+orphans != len(changes) {
				t.Fatalf("%d + %d + %d of %d", len(fills), len(rest), orphans, len(changes))
			}
			wantFills, wantOrphans, wantRest := 0, 0, []Change{}
			for _, c := range changes {
				sk := recordKey(c.Type, c.ID)
				stored, isHeld := state.records[sk]
				_, onlyExpiry := c.Fields["expires_at"]
				onlyExpiry = onlyExpiry && len(c.Fields) == 1 && store.Expiry != nil
				_, hasExpiry := stored["expires_at"]
				switch {
				case onlyExpiry && !isHeld:
					wantOrphans++
				case onlyExpiry && !hasExpiry && strings.HasPrefix(c.Fields["expires_at"].C, "0000000000000-"):
					wantFills++
				default:
					wantRest = append(wantRest, c)
				}
			}
			if len(fills) != wantFills || orphans != wantOrphans || !slices.EqualFunc(rest, wantRest, func(a, b Change) bool {
				return a.Type == b.Type && a.ID == b.ID
			}) {
				t.Fatalf("fills %d orphans %d rest %d, want %d %d %d", len(fills), orphans, len(rest), wantFills, wantOrphans, len(wantRest))
			}
		}
	})
}

func FuzzMergeAllSize(f *testing.F) {
	for _, pad := range []int16{-1, 0, 1} {
		for _, who := range []uint8{uint8(device), uint8(server), uint8(oldDevice)} {
			f.Add(pad, []byte("\x00\x00\x00"), []byte("\x01\x01\x01"), who)
			// A field an expiry counts from overtakes the stored expires_at, which clearing turns to null.
			f.Add(pad, []byte("\x00\x00\x00"), []byte("\x01\x01\x01"), who|1<<2)
		}
	}
	f.Fuzz(func(t *testing.T, pad int16, storedBytes, changeBytes []byte, who uint8) {
		s := expiringStore(testNow)
		pusher := pusher(who % 3)
		current := fieldsFrom(storedBytes)
		sent := fieldsFrom(changeBytes)
		if who&4 != 0 {
			current["expires_at"] = Field{testNow.Add(time.Hour).Format(time.RFC3339), "0000000000000-000000-a"}
			sent["done_at"] = Field{nil, "0000000000003-000000-a"}
		}
		// Size the change so that the merged record lands within a few bytes of the limit.
		sent["big"] = Field{"", "0000000000001-000000-a"}
		probe, _ := MergeFields(current, sent)
		sent["big"] = Field{strings.Repeat("x", max(0, MaxRecordBytes+mergedRoom-recordBytes(probe)+int(pad%4))), "0000000000001-000000-a"}
		changes := []Change{{"task", "a", sent}, {"task", "b", fieldsFrom(changeBytes)}}
		stored := map[string]Fields{"rec#task#a": current}

		records, dropped, err := s.mergeAll(changes, stored, pusher)
		stale := s.stale(pusher)
		tooLarge, wantDropped := false, 0
		var want []mergedRecord
		for _, c := range changes {
			sk := recordKey(c.Type, c.ID)
			had, held := stored[sk]
			fields, altered := MergeFields(had, c.Fields)
			if altered == 0 {
				continue
			}
			if stale(held, c.Fields, fields) {
				wantDropped++
				continue
			}
			if pusher != device {
				clearOvertakenExpiry(c.Fields, fields)
			}
			if recordBytes(fields) > MaxRecordBytes+mergedRoom {
				tooLarge = true
			}
			expires, _ := s.expiry(fields)
			want = append(want, mergedRecord{sk, fields, recordBytes(fields), expires})
		}
		var rejection *Rejection
		if tooLarge {
			if !errors.As(err, &rejection) || rejection.Code != "record_too_large" || rejection.Status != 413 {
				t.Fatalf("want record_too_large, got %v", err)
			}
			return
		}
		if err != nil || dropped != wantDropped || !reflect.DeepEqual(records, want) {
			t.Fatalf("got %v %d %v, want %v %d", records, dropped, err, want, wantDropped)
		}
	})
}
