package config

import (
	"encoding/json"
	"os"
	"strconv"
	"strings"
	"testing"
	"time"
)

func TestTheCommittedRetentionLoads(t *testing.T) {
	prod, err := LoadRetention("prod")
	if err != nil {
		t.Fatal(err)
	}
	// Prod relies on TTL alone.
	if prod.Scheduling.Years != 2 || prod.Closed.Years != 5 || prod.Deleted.Days != 30 || prod.Cleanup != nil {
		t.Fatalf("%+v", prod)
	}
	staging, err := LoadRetention("staging")
	if err != nil {
		t.Fatal(err)
	}
	// Short enough that the deployed suite fits a 45-minute build.
	if staging.Deleted.Clock != 5*time.Minute || staging.Scheduling.Clock != 14*time.Minute || staging.Closed.Clock != 23*time.Minute ||
		staging.Cleanup == nil || staging.Cleanup.Clock != 4*time.Minute || staging.CleanupReadUnitsPerSecond != 500 {
		t.Fatalf("%+v", staging)
	}
	// Each period ends more than two cleanup runs after the one before, so the deployed suite sees every stage apart: one
	// run raises the mark and the next removes.
	for _, p := range [][2]Period{{staging.Deleted, staging.Scheduling}, {staging.Scheduling, staging.Closed}} {
		if p[1].Clock-p[0].Clock <= 2*staging.Cleanup.Clock {
			t.Errorf("%s ends within two cleanup runs of %s after %s", p[1], staging.Cleanup, p[0])
		}
	}
	if local, err := LoadRetention("local"); err != nil || local.Scheduling.String() != "P2Y" || local.Cleanup != nil {
		t.Fatalf("%+v %v", local, err)
	}
	if _, err := LoadRetention("test"); err == nil {
		t.Fatal("an unknown environment loaded")
	}
}

func TestPeriods(t *testing.T) {
	at := time.Date(2024, 2, 29, 10, 0, 0, 0, time.UTC)
	for text, want := range map[string]time.Time{
		"P2Y":      time.Date(2026, 3, 1, 10, 0, 0, 0, time.UTC),
		"P1M":      time.Date(2024, 3, 29, 10, 0, 0, 0, time.UTC),
		"P1W":      time.Date(2024, 3, 7, 10, 0, 0, 0, time.UTC),
		"P30D":     time.Date(2024, 3, 30, 10, 0, 0, 0, time.UTC),
		"PT10M":    time.Date(2024, 2, 29, 10, 10, 0, 0, time.UTC),
		"P1DT1H5S": time.Date(2024, 3, 1, 11, 0, 5, 0, time.UTC),
	} {
		p, err := ParsePeriod(text)
		if err != nil {
			t.Fatal(err)
		}
		if got := p.After(at); !got.Equal(want) {
			t.Errorf("%s: %s", text, got)
		}
	}
	p, _ := ParsePeriod("P30D")
	if got := p.Before(at); !got.Equal(time.Date(2024, 1, 30, 10, 0, 0, 0, time.UTC)) {
		t.Errorf("before: %s", got)
	}
	for _, bad := range []string{"", "P", "PT", "P1DT", "30D", "P-1D", "P1.5D", "PT0S", "P0D", "p1d", "P1H", "P999999Y"} {
		if _, err := ParsePeriod(bad); err == nil {
			t.Errorf("%q parsed", bad)
		}
	}
}

func TestABadRetentionFileFailsWhereverItIs(t *testing.T) {
	good := "  scheduling: P2Y\n  closed: P5Y\n  deleted: P30D\n  cleanup: P1D\n  cleanupReadUnitsPerSecond: 500\n"
	for name, body := range map[string]string{
		"a bad period in another block": "prod:\n" + good + "staging:\n" + strings.Replace(good, "PT", "", 1) + "  extra: P1D\nlocal:\n" + good,
		"a period missing":              "prod:\n" + good + "staging:\n  scheduling: P2Y\n  closed: P5Y\nlocal:\n" + good,
		"not a duration":                "prod:\n" + good + "staging:\n" + strings.Replace(good, "P30D", "30 days", 1) + "local:\n" + good,
		"a cleanup in months":           "prod:\n" + good + "staging:\n" + strings.Replace(good, "cleanup: P1D", "cleanup: P1M", 1) + "local:\n" + good,
		"a cleanup in seconds":          "prod:\n" + good + "staging:\n" + strings.Replace(good, "cleanup: P1D", "cleanup: PT90S", 1) + "local:\n" + good,
		"a block missing":               "prod:\n" + good + "staging:\n" + good,
		// The cleanup reads the whole table, so it needs a budget, which a partition's 3,000 a second bounds.
		"a cleanup with no read budget":  "prod:\n" + good + "staging:\n" + strings.Replace(good, "  cleanupReadUnitsPerSecond: 500\n", "", 1) + "local:\n" + good,
		"a read budget with no cleanup":  "prod:\n" + good + "staging:\n" + strings.Replace(good, "  cleanup: P1D\n", "", 1) + "local:\n" + good,
		"a read budget of none":          "prod:\n" + good + "staging:\n" + strings.Replace(good, ": 500", ": 0", 1) + "local:\n" + good,
		"a read budget past a partition": "prod:\n" + good + "staging:\n" + strings.Replace(good, ": 500", ": 3001", 1) + "local:\n" + good,
		// Seconds that make whole minutes are still seconds, which retention.ts refuses too.
		"a cleanup in seconds of a minute": "prod:\n" + good + "staging:\n" + strings.Replace(good, "cleanup: P1D", "cleanup: PT60S", 1) + "local:\n" + good,
		"a fractional read budget":         "prod:\n" + good + "staging:\n" + strings.Replace(good, ": 500", ": 1.5", 1) + "local:\n" + good,
	} {
		if _, err := parseRetention([]byte(body), "prod"); err == nil {
			t.Errorf("%s: loaded", name)
		}
	}
	if _, err := parseRetention([]byte("prod:\n"+good+"staging:\n"+good+"local:\n"+good), "prod"); err != nil {
		t.Fatal(err)
	}
	// A whole number in another spelling reads as that number, as in retention.ts.
	for spelling, want := range map[string]int{"1e3": 1000, "0x10": 16, "500.0": 500} {
		r, err := parseRetention([]byte("prod:\n"+good+"staging:\n"+strings.Replace(good, ": 500", ": "+spelling, 1)+"local:\n"+good), "staging")
		if err != nil || r.CleanupReadUnitsPerSecond != want {
			t.Errorf("%s: %d %v", spelling, r.CleanupReadUnitsPerSecond, err)
		}
	}
}

func FuzzParsePeriod(f *testing.F) {
	for _, text := range []string{"P2Y", "P1M", "P1W", "P30D", "PT10M", "P1DT1H5S", "P1Y2M3W4DT5H6M7S", "PT100000H", "P100000Y",
		"", "P", "PT", "P1DT", "30D", "P-1D", "P1.5D", "PT0S", "P0D", "p1d", "P1H", "P999999Y", "P0001D", "P1D\n", "P\uff11D"} {
		f.Add(text)
	}
	instants := []time.Time{time.Date(2024, 2, 29, 10, 0, 0, 0, time.UTC), time.Date(1, 1, 1, 0, 0, 0, 0, time.UTC), time.Date(9999, 12, 31, 0, 0, 0, 0, time.UTC)}
	f.Fuzz(func(t *testing.T, text string) {
		p, err := ParsePeriod(text)
		if err != nil {
			return
		}
		m := periodPattern.FindStringSubmatch(text)
		if m == nil {
			t.Fatalf("%q read, but isn't the pattern", text)
		}
		zero := true
		for _, part := range m[1:] {
			if n, _ := strconv.Atoi(part); part != "" && (n > 100000 || n < 0) {
				t.Fatalf("%q: a part of %s", text, part)
			} else if n > 0 {
				zero = false
			}
		}
		if zero {
			t.Fatalf("%q is zero", text)
		}
		for _, at := range instants {
			if !p.After(at).After(at) || !p.Before(at).Before(at) {
				t.Fatalf("%q from %v: after %v, before %v", text, at, p.After(at), p.Before(at))
			}
		}
	})
}

// periodRow is a row of testdata/periods.json, which frontend/src/core/retention.test.ts reads too, so the two readers
// agree on every row: whether it reads, its parts, whether it's a cleanup period, and the instant it gives after another.
type periodRow struct {
	Text                                         string
	OK                                           bool
	Years, Months, Days, Hours, Minutes, Seconds int
	Cleanup                                      bool
	After                                        []struct{ From, To time.Time }
}

func TestPeriodCorpus(t *testing.T) {
	raw, err := os.ReadFile("testdata/periods.json")
	if err != nil {
		t.Fatal(err)
	}
	var rows []periodRow
	if err := json.Unmarshal(raw, &rows); err != nil {
		t.Fatal(err)
	}
	good := "  scheduling: P2Y\n  closed: P5Y\n  deleted: P30D\n"
	for _, row := range rows {
		p, err := ParsePeriod(row.Text)
		if (err == nil) != row.OK {
			t.Errorf("%q: %v", row.Text, err)
			continue
		}
		clock := time.Duration(row.Hours)*time.Hour + time.Duration(row.Minutes)*time.Minute + time.Duration(row.Seconds)*time.Second
		if row.OK && (p.Years != row.Years || p.Months != row.Months || p.Days != row.Days || p.Clock != clock) {
			t.Errorf("%q: %+v", row.Text, p)
		}
		file := "prod:\n" + good + "staging:\n" + good + "  cleanup: " + strconv.Quote(row.Text) + "\n  cleanupReadUnitsPerSecond: 500\nlocal:\n" + good
		if _, err := parseRetention([]byte(file), "staging"); (err == nil) != row.Cleanup {
			t.Errorf("%q as a cleanup: %v", row.Text, err)
		}
		for _, step := range row.After {
			if got := p.After(step.From); !got.Equal(step.To) {
				t.Errorf("%q after %v: %v, want %v", row.Text, step.From, got, step.To)
			}
		}
	}
}
