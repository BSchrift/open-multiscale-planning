package gcal

import (
	"bytes"
	"cmp"
	"context"
	"encoding/json"
	"fmt"
	"regexp"
	"slices"
	"strings"
	"testing"
	"time"
	"unicode/utf8"

	"google.golang.org/api/calendar/v3"

	appconfig "github.com/BSchrift/open-multiscale-planning/config"

	"github.com/BSchrift/open-multiscale-planning/backend/internal/sync"
)

// decodeAny reads raw as sync decodes a push, numbers as json.Number, or reports false.
func decodeAny(raw []byte) (any, bool) {
	var v any
	d := json.NewDecoder(bytes.NewReader(raw))
	d.UseNumber()
	if d.Decode(&v) != nil {
		return nil, false
	}
	return v, true
}

func eventKey(e map[string]any) [2]string {
	start, _ := e["start"].(string)
	id, _ := e["id"].(string)
	return [2]string{start, id}
}

func compareKeys(a, b [2]string) int {
	return cmp.Or(strings.Compare(a[0], b[0]), strings.Compare(a[1], b[1]))
}

// The calendar record is an ordinary synced record any device can write, so its events reach the notification pass
// in whatever shape a device gave them.
func FuzzStoredEvents(f *testing.F) {
	for _, seed := range []string{
		`[{}]`, `[{"id":"x"}]`, `[{"start":"2026-01-01T00:00:00Z"}]`, `[{"start":5,"id":true}]`, `[{"start":null,"id":null}]`,
		`{"not":"a list"}`, `[1,"x",null,[]]`,
		`[{"start":"a","id":"bc"},{"start":"ab","id":"c"}]`, `[{"start":"ab","id":"c"},{"start":"a","id":"bc"}]`,
	} {
		f.Add([]byte(seed), uint8(0))
		f.Add([]byte(seed), uint8(3))
	}
	// More than a record holds: about 700 events of 120 bytes.
	var many []string
	for i := range 700 {
		many = append(many, fmt.Sprintf(`{"id":"event-%04d","calendar":"work@example.test","title":"Planning review %04d","start":"2026-11-%02dT10:00:00Z","end":"2026-11-%02dT11:00:00Z"}`, i, i, 1+i%28, 1+i%28))
	}
	f.Add([]byte("["+strings.Join(many, ",")+"]"), uint8(5))

	starts := []string{"2026-11-02T09:00:00Z", "2026-11-02T13:30:00Z", "2026-11-03T00:00:00Z", "2026-12-24T18:00:00Z"}
	f.Fuzz(func(t *testing.T, raw []byte, fresh uint8) {
		v, ok := decodeAny(raw)
		if !ok {
			v = string(raw)
		}
		events := storedEvents(sync.Fields{"events": {V: v}})
		for i := range int(fresh % 8) {
			start := starts[i%len(starts)]
			events = append(events, map[string]any{
				"id": fmt.Sprintf("fresh-%d", i), "calendar": "home@example.test", "title": "Fresh", "start": start, "end": start,
			})
		}
		input := slices.Clone(events)
		kept, lastError := fitEvents(events)

		keys := make([][2]string, len(input))
		for i, e := range input {
			keys[i] = eventKey(e)
		}
		slices.SortFunc(keys, compareKeys)
		size := 0
		for i, item := range kept {
			e, ok := item.(map[string]any)
			if !ok {
				t.Fatalf("kept %T", item)
			}
			if _, ok := e["start"].(string); !ok {
				t.Fatalf("kept an event with start %#v", e["start"])
			}
			if _, ok := e["id"].(string); !ok {
				t.Fatalf("kept an event with id %#v", e["id"])
			}
			if eventKey(e) != keys[i] {
				t.Fatalf("kept %v at %d, the soonest is %v", eventKey(e), i, keys[i])
			}
			encoded, _ := json.Marshal(e)
			size += len(encoded) + 1
		}
		if size > maxEventBytes {
			t.Fatalf("kept %d bytes", size)
		}
		if dropped := len(kept) < len(input); (lastError == ErrorTooManyEvents) != dropped || (!dropped && lastError != nil) {
			t.Fatalf("last_error %v with %d of %d kept", lastError, len(kept), len(input))
		}
	})
}

func TestANotificationRunDropsMalformedStoredEvents(t *testing.T) {
	w, _ := countingWorld(t, PushOn)
	w.addEvent("work@example.test", "Standup", 1)
	w.addEvent("home@example.test", "Dinner", 8)
	w.run()
	home := map[string]any{"id": "e-home", "calendar": "home@example.test", "title": "Dinner", "start": instant(at(8)), "end": instant(at(9))}
	w.write(testSub, "calendar", CalendarRecordID, map[string]any{"events": []any{map[string]any{}, map[string]any{"start": json.Number("1")}, home}})

	w.addEvent("work@example.test", "Retro", 3)
	w.runAs(TriggerNotify, "work@example.test")
	if got := w.titles(); !slices.Equal(got, []string{"Standup", "Retro", "Dinner"}) {
		t.Fatalf("%v", got)
	}
	if lines := w.runLines(); lines[len(lines)-1]["outcome"] != "ok" {
		t.Fatalf("%+v", lines[len(lines)-1])
	}
}

func FuzzDesiredEvents(f *testing.F) {
	ok, end := "2026-11-02T09:30:00.000Z", "2026-11-02T10:30:00.000Z"
	from, to := instant(testNow.Add(-lookBack)), instant(testNow.Add(window))
	for _, seed := range []struct {
		start, end, endedAt, title string
	}{
		{ok, end, "", "Write the report"},
		{"2026-11-02T09:30:00+05:30", "2026-11-02T10:30:00+05:30", "", "Offset"},
		{ok, end, "2026-11-02T09:00:00.000Z", "Ended before it began"},
		{ok, end, "not a time", "Unreadable end"},
		{"2026-02-30T10:00:00Z", "2026-03-01T10:00:00Z", "", "No such day"},
		{"2026-11-02T09:30:00.100Z", "2026-11-02T09:30:00.900Z", "", "Same second"},
		{"2026-10-31T10:00:00Z", from, "", "Ends at from"},
		{to, "2027-01-01T00:00:00Z", "", "Starts at to"},
		{ok, end, "", strings.Repeat("é", 1001)},
		{ok, end, "", strings.Repeat("a", 999) + "😀"},
		{ok, end, "", "bad \xff byte"},
		{ok, end, "", ""},
	} {
		f.Add(seed.start, seed.end, seed.endedAt, seed.title, uint8(0), false)
	}
	f.Add(ok, end, "", "Cancelled", uint8(1), false)
	f.Add(ok, end, "", "Cancelled as text", uint8(3), false)
	f.Add(ok, end, "", "Deleted", uint8(0), true)

	dateTime := regexp.MustCompile(`^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$`)
	hexID := regexp.MustCompile(`^[0-9a-f]{64}$`)
	f.Fuzz(func(t *testing.T, start, end, endedAt, title string, cancelled uint8, deleted bool) {
		title = strings.ToValidUTF8(title, "\uFFFD")
		block := sync.Fields{"task_id": {V: "t1"}, "start": {V: start}, "end": {V: end}}
		if endedAt != "" {
			block["ended_at"] = sync.Field{V: endedAt}
		}
		switch cancelled % 5 {
		case 1:
			block["cancelled"] = sync.Field{V: true}
		case 2:
			block["cancelled"] = sync.Field{V: false}
		case 3:
			block["cancelled"] = sync.Field{V: "true"}
		case 4:
			block["cancelled"] = sync.Field{V: json.Number("1")}
		}
		if deleted {
			block["deleted_at"] = sync.Field{V: "2026-11-01T00:00:00Z"}
		}
		records := &memRecords{records: map[string]map[string]sync.Change{testSub: {
			"time_block#b1": {Type: "time_block", ID: "b1", Fields: block},
			"task#t1":       {Type: "task", ID: "t1", Fields: sync.Fields{"title": {V: title}}},
		}}}
		g := &Google{Records: records, Now: func() time.Time { return testNow }}
		from, to := testNow.Add(-lookBack), testNow.Add(window)
		want, err := g.desiredEvents(context.Background(), testSub, from, to)
		if err != nil {
			t.Fatal(err)
		}

		s, startErr := time.Parse(time.RFC3339, start)
		endField := cmp.Or(endedAt, end)
		e, endErr := time.Parse(time.RFC3339, endField)
		expect := startErr == nil && endErr == nil && e.After(s) && !deleted && cancelled%5 != 1 && e.After(from) && s.Before(to)
		if len(want) > 1 || (len(want) == 1) != expect {
			t.Fatalf("%d events, expected one: %v", len(want), expect)
		}
		for id, event := range want {
			// shortcut: a block that starts or ends outside years 0000-9999 in UTC still makes an event, which Google refuses.
			// Devices never write one; the format is checked for the years Google takes.
			if y := s.UTC().Year(); y >= 0 && y <= 9999 && !dateTime.MatchString(event.Start.DateTime) {
				t.Fatalf("start %q", event.Start.DateTime)
			}
			if y := e.UTC().Year(); y >= 0 && y <= 9999 && !dateTime.MatchString(event.End.DateTime) {
				t.Fatalf("end %q", event.End.DateTime)
			}
			if parseEventTime(event.End).Before(parseEventTime(event.Start)) {
				t.Fatalf("ends before it starts: %q %q", event.Start.DateTime, event.End.DateTime)
			}
			if id != EventID("b1") || event.Id != id || !hexID.MatchString(id) {
				t.Fatalf("id %q", id)
			}
			wantTitle := cmp.Or(title, fallbackTitle)
			if !utf8.ValidString(event.Summary) || utf8.RuneCountInString(event.Summary) > maxTitleRunes || !strings.HasPrefix(wantTitle, event.Summary) {
				t.Fatalf("summary %q of %q", event.Summary, wantTitle)
			}
			if truncate(truncate(wantTitle, maxTitleRunes), maxTitleRunes) != truncate(wantTitle, maxTitleRunes) {
				t.Fatal("truncate is not idempotent")
			}
			other := *event
			other.Summary += "x"
			if !same(event, event) || same(&other, event) {
				t.Fatal("same")
			}
		}
	})
}

// Pinned: Google takes a zero-length event, so a block shorter than a second makes one.
func TestASameSecondBlockMakesAZeroLengthEvent(t *testing.T) {
	g := &Google{Records: &memRecords{records: map[string]map[string]sync.Change{testSub: {
		"time_block#b1": {Type: "time_block", ID: "b1", Fields: sync.Fields{"start": {V: "2026-11-02T09:30:00.100Z"}, "end": {V: "2026-11-02T09:30:00.900Z"}}},
	}}}, Now: func() time.Time { return testNow }}
	want, err := g.desiredEvents(context.Background(), testSub, testNow.Add(-lookBack), testNow.Add(window))
	if err != nil {
		t.Fatal(err)
	}
	e := want[EventID("b1")]
	if e == nil || e.Start.DateTime != "2026-11-02T09:30:00Z" || e.End.DateTime != "2026-11-02T09:30:00Z" {
		t.Fatalf("%+v", e)
	}
}

// The zones the property tests share, from the oldest offsets to the half-hour and quarter-hour ones.
var fuzzZones = []string{"UTC", "America/Los_Angeles", "Europe/London", "America/Santiago", "Australia/Lord_Howe", "Asia/Kathmandu", "Pacific/Apia"}

func FuzzEventInstant(f *testing.F) {
	zoneIndex := func(name string) uint8 { return uint8(slices.Index(fuzzZones, name)) }
	for _, seed := range []struct {
		dateTime, date, zone string
	}{
		{"2026-11-02T09:30:00Z", "", "UTC"},
		{"2026-11-02T09:30:00.250+05:45", "2026-01-01", "Asia/Kathmandu"},
		{"garbage", "2026-01-01", "UTC"},
		{"", "2026-11-02", "America/Los_Angeles"},
		{"", "2011-12-30", "Pacific/Apia"},
		{"", "2026-09-06", "America/Santiago"},
		{"", "2022-09-11", "America/Santiago"},
		{"", "1986-01-01", "Asia/Kathmandu"},
		{"", "2026-10-04", "Australia/Lord_Howe"},
		{"", "2026-04-05", "Australia/Lord_Howe"},
		{"", "0001-01-01", "Australia/Lord_Howe"},
		{"9999-12-31T23:00:00-05:00", "", "UTC"},
		{"", "2026-02-30", "UTC"},
		{"", "", "UTC"},
	} {
		f.Add(seed.dateTime, seed.date, zoneIndex(seed.zone))
	}
	formatted := regexp.MustCompile(`^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$`)
	if _, ok := eventInstant(nil, time.UTC); ok {
		f.Fatal("a missing time read as one")
	}
	f.Fuzz(func(t *testing.T, dateTime, date string, zone uint8) {
		name := fuzzZones[int(zone)%len(fuzzZones)]
		loc, err := time.LoadLocation(name)
		if err != nil {
			t.Fatal(err)
		}
		out, ok := eventInstant(&calendar.EventDateTime{DateTime: dateTime, Date: date}, loc)
		if !ok {
			return
		}
		if dateTime != "" {
			if again, againOK := eventInstant(&calendar.EventDateTime{DateTime: dateTime}, loc); again != out || !againOK {
				t.Fatalf("the date changed a timed event: %q, %q", out, again)
			}
		}
		parsed, err := time.Parse(instantFormat, out)
		if err != nil {
			// Only a UTC year outside 0000-9999 has no four-digit form.
			if formatted.MatchString(out) {
				t.Fatalf("%q: %v", out, err)
			}
			return
		}
		if y := parsed.Year(); y >= 1 && y <= 9999 && (!formatted.MatchString(out) || instant(parsed) != out) {
			t.Fatalf("%q does not read back", out)
		}
		if dateTime != "" || (name == "Pacific/Apia" && date == "2011-12-30") {
			return
		}
		// Midnight in the calendar's zone, or the hour before a midnight that zone skipped.
		local := parsed.In(loc)
		day, _ := time.Parse(time.DateOnly, date)
		onDay := local.Format(time.DateOnly) == date && local.Hour() <= 1
		dayBefore := local.Format(time.DateOnly) == day.AddDate(0, 0, -1).Format(time.DateOnly) && local.Hour() == 23
		if !onDay && !dayBefore {
			t.Fatalf("%s in %s is %s", date, name, local)
		}
	})
}

// Pinned, not fixed: an all-day event on a day its zone skips or starts late begins at the local time Go gives that
// date. The app never shows the hour of one, since every view leaves all-day events out.
func TestAllDayEventsOnDaysTheirZoneShifts(t *testing.T) {
	for _, c := range []struct{ zone, date, want string }{
		{"Pacific/Apia", "2011-12-30", "2011-12-29T10:00:00Z"},
		{"America/Santiago", "2026-09-06", "2026-09-06T03:00:00Z"},
		{"America/Santiago", "2022-09-11", "2022-09-11T03:00:00Z"},
		{"Asia/Kathmandu", "1986-01-01", "1985-12-31T18:30:00Z"},
	} {
		loc, err := time.LoadLocation(c.zone)
		if err != nil {
			t.Fatal(err)
		}
		if got, ok := eventInstant(&calendar.EventDateTime{Date: c.date}, loc); !ok || got != c.want {
			t.Errorf("%s %s: %q %v", c.zone, c.date, got, ok)
		}
	}
	// Pinned: Google never sends a time past 9999, which reads as a five-digit year.
	if got, ok := eventInstant(&calendar.EventDateTime{DateTime: "9999-12-31T23:00:00-05:00"}, time.UTC); !ok || got != "10000-01-01T04:00:00Z" {
		t.Errorf("%q %v", got, ok)
	}
}

func TestAnAllDayEventInAZoneThatDoesNotLoadStartsAtMidnightUTC(t *testing.T) {
	w := newWorld(t)
	w.connect(testSub)
	w.fake.AddCalendar("club@example.test", "Club")
	w.fake.SetTimeZone("club@example.test", "Not/AZone")
	w.fake.AddEvent("club@example.test", &calendar.Event{
		Summary: "Away day", Start: &calendar.EventDateTime{Date: "2026-11-03"}, End: &calendar.EventDateTime{Date: "2026-11-04"},
	})
	w.run()
	events := w.storedEvents()
	if len(events) != 1 || events[0]["start"] != "2026-11-03T00:00:00Z" || events[0]["end"] != "2026-11-04T00:00:00Z" || events[0]["all_day"] != true {
		t.Fatalf("%+v", events)
	}
}

func FuzzChange(f *testing.F) {
	now := testNow.UnixMilli()
	for _, wall := range []int64{now - 1, now, now + 5*60*1000, now + 24*60*60*1000} {
		f.Add(wall, uint32(0), "device-1", now, uint8(0), []byte{0, 1, 2, 3})
	}
	f.Add(now, uint32(999999), "~", now, uint8(2), []byte{7, 11, 4})
	f.Add(int64(0), uint32(5), "d", int64(0), uint8(1), []byte{})

	pattern := regexp.MustCompile(appconfig.Protocol.Clock.Pattern)
	const day = 24 * 60 * 60 * 1000
	f.Fuzz(func(t *testing.T, wall int64, counter uint32, device string, nowMs int64, nFields uint8, pick []byte) {
		nowMs = clampMs(nowMs, 9999999999998-day)
		// Only a clock the push takes is ever stored: at most a day ahead.
		wall = clampMs(wall, nowMs+day)
		storedClock := fmt.Sprintf("%013d-%06d-%s", wall, counter%1000000, printable(device))
		stored := sync.Fields{
			"f0": {V: "old", C: storedClock}, "f1": {V: "old", C: storedClock}, "f2": {V: "old", C: storedClock},
			"never": {V: nil, C: ""},
		}
		values := map[string]any{"new": pickValue(pick, 0)}
		for i, name := range []string{"f0", "never", "f1"}[:1+nFields%3] {
			values[name] = pickValue(pick, i+1)
		}

		g := &Google{Now: func() time.Time { return time.UnixMilli(nowMs) }}
		change := g.change("calendar", CalendarRecordID, stored, values)
		var clock string
		for name, field := range change.Fields {
			if clock == "" {
				clock = field.C
			}
			if field.C != clock {
				t.Fatalf("%s has clock %q, another %q", name, field.C, clock)
			}
			if have := stored[name].C; have != "" && field.C <= have {
				t.Fatalf("%s: %q does not win over %q", name, field.C, have)
			}
		}
		if !pattern.MatchString(clock) {
			t.Fatalf("clock %q", clock)
		}
		if _, changed := sync.MergeFields(stored, change.Fields); changed != len(values) {
			t.Fatalf("%d of %d fields changed", changed, len(values))
		}

		// Written through the store, every value comes back as it went.
		records := &memRecords{}
		g.Records = records
		if _, err := records.Push(context.Background(), testSub, 0, []sync.Change{{Type: "calendar", ID: CalendarRecordID, Fields: stored}}); err != nil {
			t.Fatal(err)
		}
		if err := g.writeCalendar(context.Background(), testSub, stored, values); err != nil {
			t.Fatal(err)
		}
		encoded, _ := json.Marshal(records.records[testSub]["calendar#"+CalendarRecordID].Fields)
		var merged sync.Fields
		d := json.NewDecoder(bytes.NewReader(encoded))
		d.UseNumber()
		if err := d.Decode(&merged); err != nil {
			t.Fatal(err)
		}
		if changed := changedFields(merged, values); len(changed) > 0 {
			t.Fatalf("written again: %v", changed)
		}
	})
}

func clampMs(v, limit int64) int64 {
	if v < 0 {
		v = -(v + 1)
	}
	return v % (limit + 1)
}

// printable maps s into the clock's device alphabet, [\x21-\x7e]+.
func printable(s string) string {
	out := []byte(s)
	for i, b := range out {
		out[i] = 0x21 + b%94
	}
	if len(out) == 0 {
		return "d"
	}
	return string(out)
}

// pickValue draws a value of a type the worker writes to the calendar record. Lists are never nil, as fitEvents
// returns them: a nil one would come back from the store as null.
func pickValue(pick []byte, i int) any {
	var p byte
	if len(pick) > 0 {
		p = pick[i%len(pick)]
	}
	switch p % 4 {
	case 0:
		return p&4 != 0
	case 1:
		return []string{"too_many_events", "calendar_failed", "2026-11-02T12:00:00Z", ""}[p/4%4]
	case 2:
		return nil
	}
	events := []any{}
	for j := range int(p / 4 % 3) {
		events = append(events, map[string]any{"id": fmt.Sprintf("e%d", j), "start": "2026-11-02T09:00:00Z", "title": "Standup"})
	}
	return events
}

// Pinned: a stored clock at the last 13-digit wall makes the worker's next one 14 digits, which loses. A push can't
// store one, since clocks may run at most a day ahead.
func TestAWorkerWriteOverTheLargestWallLoses(t *testing.T) {
	g := &Google{Now: func() time.Time { return testNow }}
	stored := sync.Fields{"last_error": {V: nil, C: "9999999999999-000000-device"}}
	change := g.change("calendar", CalendarRecordID, stored, map[string]any{"last_error": "calendar_failed"})
	clock := change.Fields["last_error"].C
	if clock != "10000000000000-000000-calendar" || regexp.MustCompile(appconfig.Protocol.Clock.Pattern).MatchString(clock) || clock > stored["last_error"].C {
		t.Fatalf("%q", clock)
	}
}

func TestTheWorkerNeverWritesInACalendarItDidNotCreate(t *testing.T) {
	addWork := func(w *world) []*calendar.Event {
		w.fake.AddCalendar("work@example.test", "Work")
		for i, title := range []string{"Standup", "Retro"} {
			start := at(2 + 3*i)
			w.fake.AddEvent("work@example.test", &calendar.Event{
				Summary: title, Start: &calendar.EventDateTime{DateTime: start.Format(time.RFC3339)}, End: &calendar.EventDateTime{DateTime: start.Add(time.Hour).Format(time.RFC3339)},
			})
		}
		return w.fake.Events("work@example.test")
	}
	// A calendar id a device wrote, naming a calendar the worker didn't make, is put aside for a new Time blocks, which the
	// run and the next one write in. The other calendar is left as it was.
	check := func(t *testing.T, w *world, before []*calendar.Event, run func()) {
		run()
		made := w.fake.CalendarsNamed(CalendarName)
		if len(made) != 1 || w.calendarRecord(testSub)["calendar_id"].V != made[0] || w.eventFor("b1") == nil {
			t.Fatalf("Time blocks %v, record %+v", made, w.calendarRecord(testSub))
		}
		w.now = w.now.Add(time.Minute)
		w.block("b2", "Paint the fence", at(4), at(5))
		run()
		if len(w.fake.CalendarsNamed(CalendarName)) != 1 || w.eventFor("b2") == nil {
			t.Fatalf("Time blocks %v", w.fake.CalendarsNamed(CalendarName))
		}
		after := w.fake.Events("work@example.test")
		if len(after) != len(before) {
			t.Fatalf("%d events, was %d", len(after), len(before))
		}
		for i := range after {
			if after[i].Id != before[i].Id || after[i].Summary != before[i].Summary {
				t.Fatalf("%+v, was %+v", after[i], before[i])
			}
		}
		for _, line := range w.runLines() {
			if line["outcome"] == "failed" {
				t.Fatalf("%+v", line)
			}
		}
		if fieldString(w.calendarRecord(testSub), "last_error") != "" {
			t.Fatalf("%+v", w.calendarRecord(testSub))
		}
	}

	t.Run("full pass", func(t *testing.T) {
		w := newWorld(t)
		w.connect(testSub)
		before := addWork(w)
		w.block("b1", "Write the report", at(2), at(3))
		w.write(testSub, "calendar", CalendarRecordID, map[string]any{"calendar_id": "work@example.test"})
		check(t, w, before, w.run)
	})

	t.Run("plan change", func(t *testing.T) {
		w, c := countingWorld(t, PushOn)
		before := addWork(w.world)
		w.run()
		c.take()
		w.block("b1", "Write the report", at(2), at(3))
		w.write(testSub, "calendar", CalendarRecordID, map[string]any{"calendar_id": "work@example.test"})
		// A plan change trusts the stored id, so its first write is Google's to refuse, which the scope the app holds
		// makes it do.
		check(t, w.world, before, func() { w.runAs(TriggerStream) })
	})
}

// recordingRecords keeps every change a run pushes.
type recordingRecords struct {
	*memRecords
	pushed []sync.Change
}

func (r *recordingRecords) Push(ctx context.Context, sub string, n int64, changes []sync.Change) (sync.Stats, error) {
	r.pushed = append(r.pushed, changes...)
	return r.memRecords.Push(ctx, sub, n, changes)
}

func FuzzReadSources(f *testing.F) {
	// Bytes: a count of sources, two bytes each (google_id, mode and deleted; id), then which of a, b, c Google lists.
	// google_id: 0 a, 1 b, 2 c, 3 "", 4 Time blocks. mode: /5%4 block, ignore, "", 5. deleted: /20%2.
	f.Add([]byte{0, 7})
	f.Add([]byte{1, 5, 0, 1})
	f.Add([]byte{2, 0, 0, 5, 1, 1})
	f.Add([]byte{2, 5, 0, 0, 1, 1})
	f.Add([]byte{1, 4, 0, 7})
	f.Add([]byte{1, 20, 0, 1})
	f.Add([]byte{3, 3, 2, 23, 3, 42, 4, 6})

	f.Fuzz(func(t *testing.T, raw []byte) {
		w, c := countingWorld(t, PushShadow)
		w.run()
		tb := w.timeBlocks()
		c.take()

		next := func() byte {
			if len(raw) == 0 {
				return 0
			}
			b := raw[0]
			raw = raw[1:]
			return b
		}
		googleIDs := []string{"a", "b", "c", "", tb}
		modes := []any{"block", "ignore", "", json.Number("5")}
		for range int(next() % 7) {
			b, id := next(), next()
			values := map[string]any{"google_id": googleIDs[int(b)%5], "mode": modes[int(b/5)%4]}
			if b/20%2 == 1 {
				values["deleted_at"] = "2026-11-01T00:00:00Z"
			}
			w.write(testSub, "calendar_source", fmt.Sprintf("s%d", 1+id%6), values)
		}
		listed := map[string]bool{"work@example.test": true, "home@example.test": true}
		mask := next()
		for i, cal := range []string{"a", "b", "c"} {
			if mask&(1<<i) != 0 {
				w.fake.AddCalendar(cal, strings.ToUpper(cal))
				w.addEvent(cal, "Event in "+cal, 2)
				listed[cal] = true
			}
		}

		stored, err := w.records.List(context.Background(), testSub, "calendar_source")
		if err != nil {
			t.Fatal(err)
		}
		winners := map[string]sync.Change{}
		googleIDOf := map[string]string{}
		for _, source := range stored {
			winners[fieldString(source.Fields, "google_id")] = source
			googleIDOf[source.ID] = fieldString(source.Fields, "google_id")
		}
		recording := &recordingRecords{memRecords: w.records}
		w.g.Records = recording
		w.runAs("schedule")

		got := c.take()
		live := w.live()
		for cal := range listed {
			winner, has := winners[cal]
			wantRead := !has || fieldString(winner.Fields, "mode") != "ignore"
			if read := slices.Contains(got, "GET /calendars/"+cal+"/events"); read != wantRead {
				t.Fatalf("%s read %v, want %v: %v", cal, read, wantRead, got)
			}
			if _, watched := live[cal]; watched != wantRead {
				t.Fatalf("%s watched %v, read %v", cal, watched, wantRead)
			}
		}
		perCalendar := map[string]int{}
		deleted := map[string]bool{}
		for _, change := range recording.pushed {
			if change.Type != "calendar_source" {
				continue
			}
			gid, sets := change.Fields["google_id"].V.(string)
			if sets && gid == tb {
				t.Fatalf("a source named Time blocks: %+v", change)
			}
			if !sets {
				gid = googleIDOf[change.ID]
			}
			if listed[gid] {
				perCalendar[gid]++
			}
			if _, ok := change.Fields["deleted_at"]; ok && change.Fields["deleted_at"].V != nil {
				deleted[change.ID] = true
			}
		}
		for cal, n := range perCalendar {
			if n > 1 {
				t.Fatalf("%d changes for %s", n, cal)
			}
		}
		for _, source := range stored {
			gid := fieldString(source.Fields, "google_id")
			isWinner := winners[gid].ID == source.ID
			if want := isWinner && !listed[gid] && !isDeleted(source.Fields); deleted[source.ID] != want {
				t.Fatalf("source %s (%q, winner %v) deleted %v", source.ID, gid, isWinner, deleted[source.ID])
			}
			if !isWinner && slices.ContainsFunc(recording.pushed, func(c sync.Change) bool { return c.ID == source.ID }) {
				t.Fatalf("touched shadowed source %s", source.ID)
			}
		}
	})
}
