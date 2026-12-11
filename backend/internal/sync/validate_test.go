package sync

import (
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"testing"
	"time"
)

var testNow = time.UnixMilli(1800000000000)

const goodClock = "1800000000000-000000-laptop"

func TestParseRequestAcceptsAWellFormedBody(t *testing.T) {
	req, err := ParseRequest([]byte(`{"cursor":412,"changes":[
		{"type":"task","id":"018f-abc","fields":{
			"title":{"v":"Write the report","c":"`+goodClock+`"},
			"estimate_min":{"v":30,"c":"`+goodClock+`"},
			"done_at":{"v":null,"c":"`+goodClock+`"}}}]}`), testNow)
	if err != nil {
		t.Fatal(err)
	}
	if req.Cursor != 412 || len(req.Changes) != 1 || req.Changes[0].ID != "018f-abc" || req.Changes[0].Type != "task" {
		t.Fatalf("got %+v", req)
	}
	if got := req.Changes[0].Fields["estimate_min"].V; got != json.Number("30") {
		t.Fatalf("number lost its form: %#v", got)
	}
}

func TestParseRequestAcceptsAPullWithNoChanges(t *testing.T) {
	req, err := ParseRequest([]byte(`{}`), testNow)
	if err != nil || req.Cursor != 0 || len(req.Changes) != 0 {
		t.Fatalf("got %+v, %v", req, err)
	}
}

// An app with a record type this server has never seen can be released first, so any well-formed type is taken.
func TestAnyWellFormedRecordTypeIsAccepted(t *testing.T) {
	for _, recordType := range []string{"objective", "project", "milestone", "task", "task_completion", "time_block",
		"block_outcome", "week_plan", "week_pick", "away_period", "settings", "calendar", "calendar_source", "practice",
		"a_type_no_app_has_yet", "x", strings.Repeat("x", 64)} {
		body := fmt.Sprintf(`{"changes":[{"type":%q,"id":"a","fields":{}}]}`, recordType)
		if _, err := ParseRequest([]byte(body), testNow); err != nil {
			t.Errorf("%s: %v", recordType, err)
		}
	}
}

func change(recordType, id, fields string) string {
	return fmt.Sprintf(`{"changes":[{"type":%q,"id":%q,"fields":%s}]}`, recordType, id, fields)
}

func field(name, value, clock string) string {
	return fmt.Sprintf(`{%q:{"v":%s,"c":%q}}`, name, value, clock)
}

func nested(depth int) string {
	return strings.Repeat("[", depth) + strings.Repeat("]", depth)
}

func TestParseRequestRefuses(t *testing.T) {
	tooMany := make([]string, 100)
	for i := range tooMany {
		tooMany[i] = fmt.Sprintf(`{"type":"task","id":"r%d","fields":{}}`, i)
	}
	ahead := func(d time.Duration) string {
		return fmt.Sprintf("%013d-000000-laptop", testNow.Add(d).UnixMilli())
	}
	cases := map[string]struct {
		body, code string
	}{
		"not json":         {`nope`, "invalid_json"},
		"trailing data":    {`{}{}`, "invalid_json"},
		"array body":       {`[]`, "invalid_json"},
		"fractional":       {`{"cursor":1.5}`, "invalid_json"},
		"string cursor":    {`{"cursor":"1"}`, "invalid_json"},
		"negative cursor":  {`{"cursor":-1}`, "invalid_cursor"},
		"over 99 records":  {`{"changes":[` + strings.Join(tooMany, ",") + `]}`, "too_many_changes"},
		"type in capitals": {change("Task", "a", `{}`), "unknown_type"},
		"type with a hash": {change("task#x", "a", `{}`), "unknown_type"},
		"type with space":  {change("time block", "a", `{}`), "unknown_type"},
		"type over 64":     {change(strings.Repeat("x", 65), "a", `{}`), "unknown_type"},
		"empty type":       {change("", "a", `{}`), "unknown_type"},
		"empty id":         {change("task", "", `{}`), "invalid_id"},
		"id with space":    {change("task", "a b", `{}`), "invalid_id"},
		"id with newline":  {change("task", "a\n", `{}`), "invalid_id"},
		"id not ascii":     {change("task", "café", `{}`), "invalid_id"},
		"id over 200":      {change("task", strings.Repeat("a", 201), `{}`), "invalid_id"},
		"no fields":        {`{"changes":[{"type":"task","id":"a"}]}`, "invalid_field"},
		"null fields":      {`{"changes":[{"type":"task","id":"a","fields":null}]}`, "invalid_field"},
		"empty field name": {change("task", "a", field("", `1`, goodClock)), "invalid_field"},
		"field named id":   {change("task", "a", field("id", `"b"`, goodClock)), "invalid_field"},
		"no clock":         {change("task", "a", `{"title":{"v":"x"}}`), "invalid_clock"},
		"null entry":       {change("task", "a", `{"title":null}`), "invalid_clock"},
		"short wall":       {change("task", "a", field("t", `1`, "180000000000-000000-a")), "invalid_clock"},
		"short counter":    {change("task", "a", field("t", `1`, "1800000000000-00000-a")), "invalid_clock"},
		"no device":        {change("task", "a", field("t", `1`, "1800000000000-000000-")), "invalid_clock"},
		"device space":     {change("task", "a", field("t", `1`, "1800000000000-000000-a b")), "invalid_clock"},
		"clock newline":    {change("task", "a", field("t", `1`, "1800000000000-000000-a\n")), "invalid_clock"},
		"clock over 24h":   {change("task", "a", field("t", `1`, ahead(24*time.Hour+time.Millisecond))), "clock_ahead"},
		"huge number":      {change("task", "a", field("t", `1e126`, goodClock)), "invalid_value"},
		"tiny number":      {change("task", "a", field("t", `1e-131`, goodClock)), "invalid_value"},
		"long number":      {change("task", "a", field("t", `1234567890123456789012345678901234567890`, goodClock)), "invalid_value"},
		"too deep":         {change("task", "a", field("t", nested(26), goodClock)), "invalid_value"},
		"empty map key":    {change("task", "a", field("t", `{"":1}`, goodClock)), "invalid_value"},
		"empty nested key": {change("task", "a", field("t", `[{"":1}]`, goodClock)), "invalid_value"},
	}
	for name, c := range cases {
		t.Run(name, func(t *testing.T) {
			_, err := ParseRequest([]byte(c.body), testNow)
			var rejection *Rejection
			if !errors.As(err, &rejection) {
				t.Fatalf("want a rejection, got %v", err)
			}
			if rejection.Code != c.code {
				t.Fatalf("code %q, want %q", rejection.Code, c.code)
			}
		})
	}
}

func TestParseRequestLimits(t *testing.T) {
	maxed := make([]string, 99)
	for i := range maxed {
		maxed[i] = fmt.Sprintf(`{"type":"task","id":"r%d","fields":{}}`, i)
	}
	atLimit := fmt.Sprintf("%013d-000000-laptop", testNow.Add(24*time.Hour).UnixMilli())
	for name, body := range map[string]string{
		"99 records":      `{"changes":[` + strings.Join(maxed, ",") + `]}`,
		"id of 200":       change("task", strings.Repeat("a", 200), `{}`),
		"clock at 24h":    change("task", "a", field("t", `1`, atLimit)),
		"past clock":      change("task", "a", field("t", `1`, "0000000000001-000000-a")),
		"ordinary float":  change("task", "a", field("t", `1.5e10`, goodClock)),
		"zero":            change("task", "a", field("t", `0`, goodClock)),
		"nested ok":       change("task", "a", field("t", nested(25), goodClock)),
		"id with symbols": change("task", "outcome:occ-block:018f:2027-01-15", `{}`),
		"empty string":    change("task", "a", field("t", `""`, goodClock)),
		"unknown fields":  `{"extra":true,"changes":[{"type":"task","id":"a","fields":{},"more":1}]}`,
	} {
		if _, err := ParseRequest([]byte(body), testNow); err != nil {
			t.Errorf("%s: %v", name, err)
		}
	}
}

func TestRecordSizeLimit(t *testing.T) {
	// The body of one record is its fields as JSON: {"t":{"v":"...","c":"<clock>"}}.
	overhead := len(field("t", `""`, goodClock))
	fits := strings.Repeat("x", MaxRecordBytes-overhead)
	if _, err := ParseRequest([]byte(change("task", "a", field("t", `"`+fits+`"`, goodClock))), testNow); err != nil {
		t.Fatalf("a record of exactly the limit: %v", err)
	}
	_, err := ParseRequest([]byte(change("task", "a", field("t", `"`+fits+`x"`, goodClock))), testNow)
	var rejection *Rejection
	if !errors.As(err, &rejection) || rejection.Code != "record_too_large" {
		t.Fatalf("got %v", err)
	}
	if rejection.Status != 413 {
		t.Fatalf("status %d", rejection.Status)
	}
}

func TestSizeIgnoresHTMLEscaping(t *testing.T) {
	overhead := len(field("t", `""`, goodClock))
	fits := strings.Repeat("<", MaxRecordBytes-overhead)
	if _, err := ParseRequest([]byte(change("task", "a", field("t", `"`+fits+`"`, goodClock))), testNow); err != nil {
		t.Fatalf("%v", err)
	}
}

// Lambda refuses a request over 6 MB before any code runs, so a higher limit could never answer 413 on AWS.
func TestBodyLimitIsUnderLambdasRequestLimit(t *testing.T) {
	if MaxBodyBytes > 6<<20-256<<10 {
		t.Fatalf("MaxBodyBytes %d leaves no room under Lambda's 6 MB", MaxBodyBytes)
	}
}

// A task's notes stop at MaxNotesChars characters, counted as code points, so an emoji is one. Released apps never send
// notes, and apps that do stop at the same count of UTF-16 units, which is never fewer.
func TestNotesLimit(t *testing.T) {
	notes := func(recordType, value string) error {
		_, err := ParseRequest([]byte(change(recordType, "a", field("notes", value, goodClock))), testNow)
		return err
	}
	text := func(s string) string { return fmt.Sprintf("%q", s) }
	for name, value := range map[string]string{
		"at the limit":         text(strings.Repeat("x", MaxNotesChars)),
		"emoji at the limit":   text(strings.Repeat("🌲", MaxNotesChars)),
		"accents at the limit": text(strings.Repeat("é", MaxNotesChars)),
		"cleared":              `null`,
		"empty":                `""`,
	} {
		if err := notes("task", value); err != nil {
			t.Errorf("%s: %v", name, err)
		}
	}
	for name, c := range map[string]struct{ value, code string }{
		"one over":       {text(strings.Repeat("x", MaxNotesChars+1)), "notes_too_long"},
		"one emoji over": {text(strings.Repeat("🌲", MaxNotesChars+1)), "notes_too_long"},
		"a number":       {`1`, "invalid_value"},
		"a list":         {`["x"]`, "invalid_value"},
	} {
		var rejection *Rejection
		if err := notes("task", c.value); !errors.As(err, &rejection) || rejection.Code != c.code {
			t.Errorf("%s: got %v, want %s", name, err, c.code)
		}
	}
	// Other record types have no notes yet, so the name means nothing there.
	if err := notes("project", `1`); err != nil {
		t.Errorf("a project's notes: %v", err)
	}
}

// A note, type memo, holds a title and a body. The title stops at MaxTitleChars and the body at MaxNotesChars, since
// making a note a task copies its body into the task's notes. Released apps never send memos.
func TestMemoLimits(t *testing.T) {
	memo := func(name, value string) error {
		_, err := ParseRequest([]byte(change("memo", "a", field(name, value, goodClock))), testNow)
		return err
	}
	text := func(s string) string { return fmt.Sprintf("%q", s) }
	for name, c := range map[string]struct{ field, value string }{
		"title at the limit":       {"title", text(strings.Repeat("x", MaxTitleChars))},
		"title emoji at the limit": {"title", text(strings.Repeat("🌲", MaxTitleChars))},
		"empty title":              {"title", `""`},
		"body at the limit":        {"body", text(strings.Repeat("x", MaxNotesChars))},
		"body emoji at the limit":  {"body", text(strings.Repeat("🌲", MaxNotesChars))},
		"body cleared":             {"body", `null`},
		"another field":            {"home", `{"type":"project","id":"p"}`},
	} {
		if err := memo(c.field, c.value); err != nil {
			t.Errorf("%s: %v", name, err)
		}
	}
	for name, c := range map[string]struct{ field, value, code string }{
		"title one over":       {"title", text(strings.Repeat("x", MaxTitleChars+1)), "memo_too_long"},
		"title one emoji over": {"title", text(strings.Repeat("🌲", MaxTitleChars+1)), "memo_too_long"},
		"body one over":        {"body", text(strings.Repeat("x", MaxNotesChars+1)), "memo_too_long"},
		"body one emoji over":  {"body", text(strings.Repeat("🌲", MaxNotesChars+1)), "memo_too_long"},
		"title a number":       {"title", `1`, "invalid_value"},
		"body a list":          {"body", `["x"]`, "invalid_value"},
	} {
		var rejection *Rejection
		if err := memo(c.field, c.value); !errors.As(err, &rejection) || rejection.Code != c.code {
			t.Errorf("%s: got %v, want %s", name, err, c.code)
		}
	}
	// A task's title has no such check: the apps cut it, and the record's size bounds it.
	if _, err := ParseRequest([]byte(change("task", "a", field("title", text(strings.Repeat("x", MaxTitleChars+1)), goodClock))), testNow); err != nil {
		t.Errorf("a task's long title: %v", err)
	}
}

func TestValidID(t *testing.T) {
	for id, want := range map[string]bool{"a1": true, "0193b2c4-attachment": true, "": false, "has space": false, strings.Repeat("x", 201): false} {
		if got := ValidID(id); got != want {
			t.Errorf("%q: %v", id, got)
		}
	}
}

// A task's or a note's tags: none, or a list of at most MaxTags names of 1 to MaxTagChars code points. The apps write
// fewer and shorter names, so a later app can allow more without a server release. No character class is checked, for
// the same reason. Released apps never send tags.
func TestTagsLimits(t *testing.T) {
	tags := func(recordType, value string) error {
		_, err := ParseRequest([]byte(change(recordType, "a", field("tags", value, goodClock))), testNow)
		return err
	}
	list := func(names ...string) string {
		raw, _ := json.Marshal(names)
		return string(raw)
	}
	full := make([]string, MaxTags)
	for i := range full {
		full[i] = fmt.Sprintf("%02d%s", i, strings.Repeat("🌲", MaxTagChars-2))
	}
	for name, value := range map[string]string{
		"none":                    `null`,
		"an empty list":           `[]`,
		"one":                     list("errands"),
		"accents and marks":       list("café", "año", "émile"),
		"what the apps refuse":    list("2fa", "Errands", "#home", "with space"),
		"every one at the limit":  list(full...),
		"a tag at the limit":      list(strings.Repeat("x", MaxTagChars)),
		"emoji at the limit":      list(strings.Repeat("🌲", MaxTagChars)),
		"the same name twice too": list("errands", "errands"),
	} {
		for _, recordType := range []string{"task", "memo"} {
			if err := tags(recordType, value); err != nil {
				t.Errorf("%s on a %s: %v", name, recordType, err)
			}
		}
	}
	for name, value := range map[string]string{
		"text, as an encrypted space's": `"e1.abc"`,
		"a number":                      `1`,
		"a map":                         `{"errands":true}`,
		"one too many":                  list(append(full, "x")...),
		"a tag one over":                list(strings.Repeat("x", MaxTagChars+1)),
		"a tag one emoji over":          list(strings.Repeat("🌲", MaxTagChars+1)),
		"an empty tag":                  list("errands", ""),
		"a tag that isn't text":         `["errands",1]`,
		"a null tag":                    `["errands",null]`,
		"a list in the list":            `[["errands"]]`,
	} {
		for _, recordType := range []string{"task", "memo"} {
			var rejection *Rejection
			if err := tags(recordType, value); !errors.As(err, &rejection) || rejection.Code != "invalid_tags" || rejection.Status != 400 {
				t.Errorf("%s on a %s: got %v, want invalid_tags", name, recordType, err)
			}
		}
	}
	// Only tasks and notes have tags, so the name means nothing on other types yet.
	for _, recordType := range []string{"project", "settings", "a_type_no_app_has_yet"} {
		if err := tags(recordType, `1`); err != nil {
			t.Errorf("tags on a %s: %v", recordType, err)
		}
	}
}

// The colours people picked for tags, on the settings record: none, or at most MaxTagColours tag names of 1 to
// MaxTagChars code points, each to a colour's name of 1 to MaxTagColourChars. Released apps never send them.
func TestTagColoursLimits(t *testing.T) {
	colours := func(recordType, value string) error {
		_, err := ParseRequest([]byte(change(recordType, "settings", field("tag_colours", value, goodClock))), testNow)
		return err
	}
	picks := func(n int, name func(int) string, colour string) string {
		m := make(map[string]string, n)
		for i := range n {
			m[name(i)] = colour
		}
		raw, _ := json.Marshal(m)
		return string(raw)
	}
	long := func(i int) string { return fmt.Sprintf("%03d%s", i, strings.Repeat("🌲", MaxTagChars-3)) }
	for name, value := range map[string]string{
		"none":                   `null`,
		"none picked":            `{}`,
		"one":                    `{"urgent":"red"}`,
		"a colour no app knows":  `{"urgent":"vermilion"}`,
		"every one at the limit": picks(MaxTagColours, long, strings.Repeat("x", MaxTagColourChars)),
	} {
		if err := colours("settings", value); err != nil {
			t.Errorf("%s: %v", name, err)
		}
	}
	for name, c := range map[string]struct{ value, code string }{
		"a list":            {`["red"]`, "invalid_tag_colours"},
		"text":              {`"red"`, "invalid_tag_colours"},
		"one too many":      {picks(MaxTagColours+1, long, "red"), "invalid_tag_colours"},
		"a name one over":   {fmt.Sprintf(`{%q:"red"}`, strings.Repeat("🌲", MaxTagChars+1)), "invalid_tag_colours"},
		"a colour one over": {fmt.Sprintf(`{"urgent":%q}`, strings.Repeat("x", MaxTagColourChars+1)), "invalid_tag_colours"},
		"an empty colour":   {`{"urgent":""}`, "invalid_tag_colours"},
		"a colour number":   {`{"urgent":1}`, "invalid_tag_colours"},
		"no colour":         {`{"urgent":null}`, "invalid_tag_colours"},
		// Every value's map keys are checked before this, so an empty name is refused as any empty key is.
		"an empty name": {`{"":"red"}`, "invalid_value"},
	} {
		var rejection *Rejection
		if err := colours("settings", c.value); !errors.As(err, &rejection) || rejection.Code != c.code || rejection.Status != 400 {
			t.Errorf("%s: got %v, want %s", name, err, c.code)
		}
	}
	// Only the settings record holds picked colours.
	if err := colours("task", `1`); err != nil {
		t.Errorf("tag_colours on a task: %v", err)
	}
}

// The addresses a task's link offers were answered for: none, or a list of at most MaxLinkOffers fingerprints of 1 to
// MaxLinkOfferChars printable ASCII characters. The apps keep 50 of 12, so a later app can keep more or longer ones
// without a server release. Released apps never send them.
func TestLinkOffersLimits(t *testing.T) {
	offers := func(recordType, value string) error {
		_, err := ParseRequest([]byte(change(recordType, "a", field("link_offers_answered", value, goodClock))), testNow)
		return err
	}
	list := func(fps ...string) string {
		raw, _ := json.Marshal(fps)
		return string(raw)
	}
	full := make([]string, MaxLinkOffers)
	for i := range full {
		full[i] = fmt.Sprintf("%03d%s", i, strings.Repeat("f", MaxLinkOfferChars-3))
	}
	for name, value := range map[string]string{
		"none":                        `null`,
		"an empty list":               `[]`,
		"one as the apps write it":    list("3f9a0c1d22be"),
		"every one at the limit":      list(full...),
		"printable ASCII of any kind": list("A-z_~!{}"),
	} {
		if err := offers("task", value); err != nil {
			t.Errorf("%s: %v", name, err)
		}
	}
	for name, value := range map[string]string{
		"text, as an encrypted space's": `"e1.abc"`,
		"a number":                      `1`,
		"a map":                         `{"3f9a0c1d22be":true}`,
		"one too many":                  list(append(full, "x")...),
		"one a character over":          list(strings.Repeat("f", MaxLinkOfferChars+1)),
		"an empty one":                  list("3f9a0c1d22be", ""),
		"one with a space":              list("3f9a 0c1d22be"),
		"one past ASCII":                list("café"),
		"one that isn't text":           `["3f9a0c1d22be",1]`,
		"a null one":                    `["3f9a0c1d22be",null]`,
	} {
		var rejection *Rejection
		if err := offers("task", value); !errors.As(err, &rejection) || rejection.Code != "invalid_link_offers" || rejection.Status != 400 {
			t.Errorf("%s: got %v, want invalid_link_offers", name, err)
		}
	}
	// Only tasks have link offers, so the name means nothing on other types yet.
	for _, recordType := range []string{"memo", "settings", "a_type_no_app_has_yet"} {
		if err := offers(recordType, `1`); err != nil {
			t.Errorf("link_offers_answered on a %s: %v", recordType, err)
		}
	}
}

// A task's deadline and time range: a deadline is true, false or none, and each end of a range none or a whole number of
// minutes after midnight, up to the day's end. The apps write a range's ends together and the start first, which a merge
// of two devices' writes needn't keep, so their order isn't checked. Released apps never send them.
func TestDeadlineAndTimeRangeLimits(t *testing.T) {
	send := func(recordType, name, value string) error {
		_, err := ParseRequest([]byte(change(recordType, "a", field(name, value, goodClock))), testNow)
		return err
	}
	for name, value := range map[string]string{
		"deadline": "true", "no deadline": "false", "none": "null",
	} {
		if err := send("task", "deadline", value); err != nil {
			t.Errorf("%s: %v", name, err)
		}
	}
	for _, end := range []string{"between_from", "between_to"} {
		for _, value := range []string{"0", "900", "1440", "null"} {
			if err := send("task", end, value); err != nil {
				t.Errorf("%s %s: %v", end, value, err)
			}
		}
	}
	for name, c := range map[string]struct{ field, value, code string }{
		"a deadline as text":    {"deadline", `"true"`, "invalid_deadline"},
		"a deadline as 1":       {"deadline", "1", "invalid_deadline"},
		"a deadline as a date":  {"deadline", `"2026-12-11"`, "invalid_deadline"},
		"before midnight":       {"between_from", "-1", "invalid_between"},
		"past the day's end":    {"between_to", "1441", "invalid_between"},
		"part of a minute":      {"between_from", "900.5", "invalid_between"},
		"a time as text":        {"between_to", `"15:00"`, "invalid_between"},
		"a time as a list":      {"between_from", "[900]", "invalid_between"},
		"a whole number as 1e3": {"between_to", "1e3", "invalid_between"},
	} {
		var rejection *Rejection
		if err := send("task", c.field, c.value); !errors.As(err, &rejection) || rejection.Code != c.code || rejection.Status != 400 {
			t.Errorf("%s: got %v, want %s", name, err, c.code)
		}
	}
	// Only tasks have them, so the names mean nothing on other types yet.
	for _, recordType := range []string{"memo", "project", "a_type_no_app_has_yet"} {
		for _, name := range []string{"deadline", "between_from", "between_to"} {
			if err := send(recordType, name, `"x"`); err != nil {
				t.Errorf("%s on a %s: %v", name, recordType, err)
			}
		}
	}
}
