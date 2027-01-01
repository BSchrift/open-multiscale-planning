package sync

import (
	"encoding/json"
	"errors"
	"fmt"
	"math/big"
	"reflect"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/aws/aws-sdk-go-v2/service/dynamodb/types"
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
	// JSON's null decodes to nothing, so it's a pull from 0 too.
	for _, body := range []string{`{}`, `null`, "null "} {
		req, err := ParseRequest([]byte(body), testNow)
		if err != nil || req.Cursor != 0 || len(req.Changes) != 0 {
			t.Fatalf("%q: got %+v, %v", body, req, err)
		}
	}
}

// encoding/json reads a lone surrogate escape, which an app's cut of text in UTF-16 units can leave, and a byte that
// isn't UTF-8, as U+FFFD. The server stores that, so other devices get U+FFFD where the sender kept the original.
func TestTextThatIsNotUnicodeIsReadAsTheReplacementCharacter(t *testing.T) {
	for _, notes := range []string{`"\ud800"`, "\"\xff\""} {
		req, err := ParseRequest([]byte(change("task", "a", field("notes", notes, goodClock))), testNow)
		if err != nil {
			t.Fatalf("%q: %v", notes, err)
		}
		if got := req.Changes[0].Fields["notes"].V; got != "\uFFFD" {
			t.Fatalf("%q: got %q", notes, got)
		}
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

// A practice's list of what held before each change and pause, and when Keep it as it is was pressed, are fields this
// server has no rule for, so an app that has them can be released first.
func TestAPracticesPastPlansAreAccepted(t *testing.T) {
	fields := `{"sessions":{"v":2,"c":"` + goodClock + `"},
		"was":{"v":[{"until":"2026-11-04","paused":true},{"until":"2026-10-28","days":[0,2,4]},{"until":"2026-10-05","sessions":3}],"c":"` + goodClock + `"},
		"kept_as_is_at":{"v":"2026-11-18T20:00:00Z","c":"` + goodClock + `"}}`
	req, err := ParseRequest([]byte(change("practice", "p", fields)), testNow)
	if err != nil {
		t.Fatal(err)
	}
	got := req.Changes[0].Fields
	if was, ok := got["was"].V.([]any); !ok || len(was) != 3 || got["kept_as_is_at"].V != "2026-11-18T20:00:00Z" {
		t.Fatalf("got %#v", got)
	}
	if _, err := ParseRequest([]byte(change("practice", "p", field("was", `null`, goodClock))), testNow); err != nil {
		t.Fatalf("cleared by an Undo: %v", err)
	}
}

// The practices a week's plan passed by are another, a list written whole, or null once the plan is taken back.
func TestAWeekPlansPassedPracticesAreAccepted(t *testing.T) {
	for _, v := range []string{`["p1","p2"]`, `[]`, `null`} {
		if _, err := ParseRequest([]byte(change("week_plan", "week:2026-11-16", field("passed_practices", v, goodClock))), testNow); err != nil {
			t.Errorf("%s: %v", v, err)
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

// refusedBodies are refused with code, here and as seeds of FuzzParseRequest.
var refusedBodies = func() map[string]struct{ body, code string } {
	tooMany := make([]string, 100)
	for i := range tooMany {
		tooMany[i] = fmt.Sprintf(`{"type":"task","id":"r%d","fields":{}}`, i)
	}
	ahead := func(d time.Duration) string {
		return fmt.Sprintf("%013d-000000-laptop", testNow.Add(d).UnixMilli())
	}
	return map[string]struct{ body, code string }{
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
		"null then more":   {`null1`, "invalid_json"},
		// A float rounds these up to 1e-130, the smallest DynamoDB takes, but the numbers themselves are under it.
		"just under the smallest":       {change("task", "a", field("t", `9.9999999999999999e-131`, goodClock)), "invalid_value"},
		"just under the smallest, 0.9s": {change("task", "a", field("t", `0.99999999999999999999e-130`, goodClock)), "invalid_value"},
		// A float takes this as 0, but DynamoDB would refuse the text.
		"far under the smallest": {change("task", "a", field("t", `1e-400`, goodClock)), "invalid_value"},
		// Go writes each control character as 6 bytes, so notes of them pass the record's limit before the notes' own.
		"notes of control characters": {change("task", "a", field("notes", `"`+strings.Repeat(`\u0000`, MaxNotesChars)+`"`, goodClock)), "record_too_large"},
	}
}()

func TestParseRequestRefuses(t *testing.T) {
	for name, c := range refusedBodies {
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

// acceptedBodies are accepted, here and as seeds of FuzzParseRequest.
var acceptedBodies = func() map[string]string {
	maxed := make([]string, 99)
	for i := range maxed {
		maxed[i] = fmt.Sprintf(`{"type":"task","id":"r%d","fields":{}}`, i)
	}
	atLimit := fmt.Sprintf("%013d-000000-laptop", testNow.Add(24*time.Hour).UnixMilli())
	return map[string]string{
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
		"smallest":        change("task", "a", field("t", `1e-130`, goodClock)),
		// The largest number DynamoDB takes, 38 digits, which a float check refused.
		"largest":        change("task", "a", field("t", `9.9999999999999999999999999999999999999e125`, goodClock)),
		"null":           `null`,
		"null and space": "null \n",
		"empty map":      change("settings", "s", field("tag_colours", `{}`, goodClock)),
	}
}()

func TestParseRequestLimits(t *testing.T) {
	for name, body := range acceptedBodies {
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

// A task's line on where to start next time: none, or text of at most MaxStartWithChars code points. The apps cut theirs
// shorter, so a later app can allow more without a server release. Released apps never send it.
func TestStartWithLimit(t *testing.T) {
	line := func(recordType, value string) error {
		_, err := ParseRequest([]byte(change(recordType, "a", field("start_with", value, goodClock))), testNow)
		return err
	}
	text := func(s string) string { return fmt.Sprintf("%q", s) }
	for name, value := range map[string]string{
		"at the limit":       text(strings.Repeat("x", MaxStartWithChars)),
		"emoji at the limit": text(strings.Repeat("🌲", MaxStartWithChars)),
		"cleared":            `null`,
		"empty":              `""`,
	} {
		if err := line("task", value); err != nil {
			t.Errorf("%s: %v", name, err)
		}
	}
	for name, c := range map[string]struct{ value, code string }{
		"one over":       {text(strings.Repeat("x", MaxStartWithChars+1)), "start_with_too_long"},
		"one emoji over": {text(strings.Repeat("🌲", MaxStartWithChars+1)), "start_with_too_long"},
		"a number":       {`1`, "invalid_value"},
		"a list":         {`["x"]`, "invalid_value"},
	} {
		var rejection *Rejection
		if err := line("task", c.value); !errors.As(err, &rejection) || rejection.Code != c.code || rejection.Status != 400 {
			t.Errorf("%s: got %v, want %s", name, err, c.code)
		}
	}
	// Only tasks have one, so the name means nothing on other types yet.
	for _, recordType := range []string{"memo", "practice", "a_type_no_app_has_yet"} {
		if err := line(recordType, `1`); err != nil {
			t.Errorf("start_with on a %s: %v", recordType, err)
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

// When a task with a deadline is planned for: none, or a real day, with a run's last day, a set time or a time range.
// Released apps never send it.
func TestPlannedForLimits(t *testing.T) {
	send := func(recordType, value string) error {
		_, err := ParseRequest([]byte(change(recordType, "a", field("planned_for", value, goodClock))), testNow)
		return err
	}
	for _, value := range []string{
		"null", `{"from":"2026-12-09"}`, `{"from":"2026-12-09","to":"2026-12-11"}`, `{"from":"2026-12-09","time":540}`,
		`{"from":"2026-12-09","between_from":900,"between_to":1020}`, `{"from":"2026-12-09","to":null,"time":null,"between_to":1440}`,
	} {
		if err := send("task", value); err != nil {
			t.Errorf("%s: %v", value, err)
		}
	}
	for name, value := range map[string]string{
		"a day alone": `"2026-12-09"`, "no day": `{}`, "no such day": `{"from":"2026-02-30"}`, "a day as a number": `{"from":20261209}`,
		"a time of day": `{"from":"2026-12-09T10:00:00Z"}`, "no such last day": `{"from":"2026-12-09","to":"2026-12-32"}`,
		"past the day's end": `{"from":"2026-12-09","time":1441}`, "a time as text": `{"from":"2026-12-09","between_from":"15:00"}`,
		"a list": `[{"from":"2026-12-09"}]`, "true": "true",
	} {
		var rejection *Rejection
		if err := send("task", value); !errors.As(err, &rejection) || rejection.Code != "invalid_planned_for" || rejection.Status != 400 {
			t.Errorf("%s: got %v, want invalid_planned_for", name, err)
		}
	}
	// Only tasks have it, so the name means nothing on other types yet.
	for _, recordType := range []string{"memo", "project", "a_type_no_app_has_yet"} {
		if err := send(recordType, `"x"`); err != nil {
			t.Errorf("planned_for on a %s: %v", recordType, err)
		}
	}
}

// A task's Later mark: the day it was set and the day it comes back, each none or a calendar day. Released apps never
// send them.
func TestLaterLimits(t *testing.T) {
	send := func(recordType, name, value string) error {
		_, err := ParseRequest([]byte(change(recordType, "a", field(name, value, goodClock))), testNow)
		return err
	}
	for _, name := range []string{"later_on", "later_until"} {
		for _, value := range []string{`"2026-12-09"`, `"2027-02-28"`, "null"} {
			if err := send("task", name, value); err != nil {
				t.Errorf("%s %s: %v", name, value, err)
			}
		}
	}
	for name, c := range map[string]struct{ field, value string }{
		"a time":          {"later_on", `"2026-12-09T10:00:00Z"`},
		"no such day":     {"later_until", `"2027-02-30"`},
		"a month":         {"later_until", `"2027-01"`},
		"text":            {"later_on", `"next week"`},
		"empty":           {"later_until", `""`},
		"a number":        {"later_on", "20261209"},
		"true":            {"later_until", "true"},
		"a list of a day": {"later_on", `["2026-12-09"]`},
	} {
		var rejection *Rejection
		if err := send("task", c.field, c.value); !errors.As(err, &rejection) || rejection.Code != "invalid_later" || rejection.Status != 400 {
			t.Errorf("%s: got %v, want invalid_later", name, err)
		}
	}
	// Only tasks have them, so the names mean nothing on other types yet.
	for _, recordType := range []string{"memo", "project", "a_type_no_app_has_yet"} {
		for _, name := range []string{"later_on", "later_until"} {
			if err := send(recordType, name, `"x"`); err != nil {
				t.Errorf("%s on a %s: %v", name, recordType, err)
			}
		}
	}
}

// The days Shift days keeps free on a week plan: none, or a list of at most seven dates, each a real day written as the
// apps write a date. Released apps never send them.
func TestKeptFreeDaysLimits(t *testing.T) {
	send := func(recordType, value string) error {
		_, err := ParseRequest([]byte(change(recordType, "week:2026-11-16", field("kept_free_days", value, goodClock))), testNow)
		return err
	}
	for name, value := range map[string]string{
		"none":                 `null`,
		"an empty list":        `[]`,
		"two as the apps keep": `["2026-11-17","2026-11-18"]`,
		"a whole week":         `["2026-11-16","2026-11-17","2026-11-18","2026-11-19","2026-11-20","2026-11-21","2026-11-22"]`,
		"a leap day":           `["2028-02-29"]`,
	} {
		if err := send("week_plan", value); err != nil {
			t.Errorf("%s: %v", name, err)
		}
	}
	for name, value := range map[string]string{
		"a date as text":      `"2026-11-17"`,
		"a number":            `1`,
		"a map":               `{"2026-11-17":true}`,
		"eight":               `["2026-11-16","2026-11-17","2026-11-18","2026-11-19","2026-11-20","2026-11-21","2026-11-22","2026-11-23"]`,
		"an instant":          `["2026-11-17T09:00:00Z"]`,
		"a day that isn't":    `["2026-02-30"]`,
		"a short year":        `["26-11-17"]`,
		"an empty one":        `[""]`,
		"one that isn't text": `[20261117]`,
		"a null one":          `["2026-11-17",null]`,
	} {
		var rejection *Rejection
		if err := send("week_plan", value); !errors.As(err, &rejection) || rejection.Code != "invalid_kept_free_days" || rejection.Status != 400 {
			t.Errorf("%s: got %v, want invalid_kept_free_days", name, err)
		}
	}
	// Only week plans keep days free, so the name means nothing on other types yet.
	for _, recordType := range []string{"task", "week_pick", "a_type_no_app_has_yet"} {
		if err := send(recordType, `1`); err != nil {
			t.Errorf("kept_free_days on a %s: %v", recordType, err)
		}
	}
}

// refusalCodes are every code ParseRequest returns. The API puts the code in the response and the log line, and the
// apps branch on it, so a new one is a change to the protocol.
var refusalCodes = map[string]bool{
	"invalid_json": true, "invalid_snapshot": true, "invalid_cursor": true, "too_many_changes": true, "unknown_type": true,
	"invalid_id": true, "invalid_field": true, "invalid_clock": true, "clock_ahead": true, "invalid_value": true,
	"notes_too_long": true, "memo_too_long": true, "start_with_too_long": true, "invalid_tags": true, "invalid_tag_colours": true,
	"invalid_link_offers": true, "invalid_deadline": true, "invalid_between": true, "invalid_planned_for": true, "invalid_later": true,
	"invalid_kept_free_days": true, "record_too_large": true,
}

func FuzzParseRequest(f *testing.F) {
	for _, c := range refusedBodies {
		f.Add([]byte(c.body))
	}
	for _, body := range acceptedBodies {
		f.Add([]byte(body))
	}
	for _, body := range []string{
		`{"cursor":412,"changes":[{"type":"task","id":"018f-abc","fields":{"title":{"v":"Write the report","c":"` + goodClock + `"},"estimate_min":{"v":30,"c":"` + goodClock + `"},"done_at":{"v":null,"c":"` + goodClock + `"}}}]}`,
		`{"changes":[{"type":"task","id":"t","fields":{"notes":{"v":"\u202e 🌲\u0000\u2028","c":"` + goodClock + `"},"tags":{"v":["a","b"],"c":"` + goodClock + `"},"link_offers_answered":{"v":["x!"],"c":"` + goodClock + `"},"start_with":{"v":"The gate end","c":"` + goodClock + `"},"deadline":{"v":true,"c":"` + goodClock + `"},"between_from":{"v":0,"c":"` + goodClock + `"},"between_to":{"v":1440,"c":"` + goodClock + `"}}}]}`,
		`{"changes":[{"type":"memo","id":"m","fields":{"title":{"v":"T","c":"` + goodClock + `"},"body":{"v":"B","c":"` + goodClock + `"},"tags":{"v":[],"c":"` + goodClock + `"}}}]}`,
		`{"changes":[{"type":"settings","id":"s","fields":{"tag_colours":{"v":{"work":"blue","__proto__":"red"},"c":"` + goodClock + `"}}}]}`,
		`{"changes":[{"type":"week_plan","id":"week:2026-11-16","fields":{"kept_free_days":{"v":["2026-11-17","2026-11-18"],"c":"` + goodClock + `"}}}]}`,
		`{}`, `{} `, "\ufeff{}", `{"CURSOR":1}`, `{"snapshot":3,"expiry_reset":true}`,
		change("task", "a", field("notes", `"\ud800"`, goodClock)),
		change("task", "a", field("notes", "\"\xff\"", goodClock)),
	} {
		f.Add([]byte(body))
	}
	f.Fuzz(func(t *testing.T, body []byte) {
		req, err := ParseRequest(body, testNow)
		if err != nil {
			var rejection *Rejection
			if !errors.As(err, &rejection) || !refusalCodes[rejection.Code] {
				t.Fatalf("not a known rejection: %#v", err)
			}
			if want := map[bool]int{true: 413, false: 400}[rejection.Code == "record_too_large"]; rejection.Status != want {
				t.Fatalf("%s with status %d", rejection.Code, rejection.Status)
			}
			return
		}
		if problem := crossCuttingProblem(req, testNow); problem != "" {
			t.Fatalf("accepted, but %s", problem)
		}
		for _, change := range req.Changes {
			for name, field := range change.Fields {
				if _, err := toAttribute(field.V); err != nil {
					t.Fatalf("%s does not convert: %v", name, err)
				}
			}
		}

		// Read back as written.
		again, err := json.Marshal(req)
		if err != nil {
			t.Fatal(err)
		}
		if back, err := ParseRequest(again, testNow); err != nil || !reflect.DeepEqual(back, req) {
			t.Fatalf("round trip: %v\n%+v\n%+v", err, back, req)
		}

		// A change queued on a device stays valid however late it syncs.
		for _, later := range []time.Duration{time.Millisecond, 25 * time.Hour, 10 * 365 * 24 * time.Hour} {
			if _, err := ParseRequest(body, testNow.Add(later)); err != nil {
				t.Fatalf("refused %s later: %v", later, err)
			}
		}

		suffix := []byte{"}{x1\""[int(body[0])%5]}
		var rejection *Rejection
		if _, err := ParseRequest(append(slices.Clip(body), suffix...), testNow); !errors.As(err, &rejection) || rejection.Code != "invalid_json" {
			t.Fatalf("with %q after it: %v", suffix, err)
		}
		if _, err := ParseRequest(append(slices.Clip(body), " \n\t\r"...), testNow); err != nil {
			t.Fatalf("with white space after it: %v", err)
		}

		// One change never makes another valid.
		if len(req.Changes) > 0 {
			fewer := req
			drop := int(body[len(body)-1]) % len(req.Changes)
			fewer.Changes = slices.Delete(slices.Clone(req.Changes), drop, drop+1)
			without, _ := json.Marshal(fewer)
			if _, err := ParseRequest(without, testNow); err != nil {
				t.Fatalf("refused without change %d: %v", drop, err)
			}
		}
	})
}

// crossCuttingProblem checks the rules every accepted request keeps, without the validators: the per-type limits have
// their own example tests.
func crossCuttingProblem(req Request, now time.Time) string {
	if req.Cursor < 0 || req.Snapshot < 0 || len(req.Changes) > MaxChanges {
		return "cursor, snapshot or count out of range"
	}
	latest := now.Add(24 * time.Hour).UnixMilli()
	for _, change := range req.Changes {
		if !typePattern.MatchString(change.Type) || !idPattern.MatchString(change.ID) || change.Fields == nil {
			return "bad type, id or fields"
		}
		for name, field := range change.Fields {
			if !idPattern.MatchString(name) || name == "id" || !clockPattern.MatchString(field.C) {
				return "bad field name or clock " + name
			}
			if wall, _ := strconv.ParseInt(field.C[:13], 10, 64); wall > latest {
				return "clock ahead in " + name
			}
			if !refValue(field.V, 1) {
				return "bad value in " + name
			}
		}
		if recordBytes(change.Fields) > MaxRecordBytes {
			return "record too large"
		}
	}
	return ""
}

func refValue(value any, depth int) bool {
	if depth > 25 {
		return false
	}
	switch v := value.(type) {
	case json.Number:
		ok, _ := refNumber(string(v))
		return ok
	case []any:
		for _, item := range v {
			if !refValue(item, depth+1) {
				return false
			}
		}
	case map[string]any:
		for key, item := range v {
			if key == "" || !refValue(item, depth+1) {
				return false
			}
		}
	}
	return true
}

var jsonNumber = regexp.MustCompile(`^-?(0|[1-9]\d*)(\.\d+)?([eE][+-]?\d+)?$`)

// numberParts splits JSON number text into its mantissa's digits, where its point falls, and its exponent's digits.
func numberParts(n string) (digits string, whole int, exponent string) {
	mantissa, exponent, _ := strings.Cut(strings.ToLower(strings.TrimPrefix(n, "-")), "e")
	w, frac, _ := strings.Cut(mantissa, ".")
	return w + frac, len(w), exponent
}

func isZero(n string) bool {
	digits, _, _ := numberParts(n)
	return strings.Trim(digits, "0") == ""
}

var (
	smallestNumber   = new(big.Rat).SetFrac(big.NewInt(1), new(big.Int).Exp(big.NewInt(10), big.NewInt(130), nil))
	largestNumber, _ = new(big.Rat).SetString("9.9999999999999999999999999999999999999e125")
)

// refNumber is DynamoDB's rule for a number, in exact arithmetic: zero, or a magnitude from 1e-130 to the largest with
// 38 nines, in at most 38 significant digits. exact is false for text past what it works out exactly (an exponent of 5
// or more digits, or a mantissa over 120 characters); it then answers whether the number is zero, since any other such
// number DynamoDB refuses or the 38-digit count does.
func refNumber(n string) (ok, exact bool) {
	digits, _, exponent := numberParts(n)
	if isZero(n) {
		return true, true
	}
	mantissa, _, _ := strings.Cut(strings.ToLower(n), "e")
	if len(strings.TrimLeft(strings.TrimLeft(exponent, "+-"), "0")) > 4 || len(mantissa) > 120 {
		return false, false
	}
	value, okRat := new(big.Rat).SetString(mantissa)
	e, _ := strconv.Atoi(exponent)
	if !okRat {
		return false, true
	}
	scale := new(big.Rat).SetInt(new(big.Int).Exp(big.NewInt(10), big.NewInt(int64(max(e, -e))), nil))
	if e < 0 {
		value.Quo(value, scale)
	} else {
		value.Mul(value, scale)
	}
	value.Abs(value)
	significant := strings.TrimRight(strings.TrimLeft(digits, "0"), "0")
	return value.Cmp(smallestNumber) >= 0 && value.Cmp(largestNumber) <= 0 && len(significant) <= maxNumDigits, true
}

func FuzzValidNumber(f *testing.F) {
	for _, n := range []string{"0", "-0", "0.0", "0e999", "-0e-999", "1e-130", "-1e-130", "1e-131", "9.9999999999999999e-131",
		"0.99999999999999999999e-130", "1e-400", "0.001", "9.9e125", "1e126", "9.9999999999999999999999999999999999999e125",
		"12345678901234567890123456789012345678", "123456789012345678901234567890123456789",
		"0.00000000000000000000000000000000000001", "1E5", "1e+5", "-1.5", "1e9223372036854775807",
		"1e-9223372036854775808", "1e99999999999999999999", "0e99999999999999999999", "NaN", "1e00125", "10e125"} {
		f.Add(n)
	}
	f.Fuzz(func(t *testing.T, n string) {
		if !jsonNumber.MatchString(n) {
			return // only the decoder makes a json.Number
		}
		got := validNumber(n)
		ok, exact := refNumber(n)
		if !exact {
			if got {
				t.Fatalf("%s: accepted past DynamoDB's range", n)
			}
			return
		}
		if got && !ok {
			t.Fatalf("%s: accepted, but DynamoDB refuses it", n)
		}
		if digits, _, _ := numberParts(n); ok && len(digits) <= maxNumDigits && !got {
			t.Fatalf("%s: refused, but DynamoDB takes it", n)
		}
		if !got {
			return
		}
		attr, err := toAttribute(json.Number(n))
		if err != nil {
			t.Fatal(err)
		}
		want := n
		if isZero(n) {
			want = "0"
		}
		if text := attr.(*types.AttributeValueMemberN).Value; text != want {
			t.Fatalf("%s written as %s, want %s", n, text, want)
		}
	})
}
