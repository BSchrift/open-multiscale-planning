package sync

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"regexp"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/BSchrift/open-multiscale-planning/config"
)

// The limits the apps share, from config/protocol.yaml, which says why each is what it is.
var (
	// MaxChanges leaves room for the counter in one 100-action transaction.
	MaxChanges = config.Protocol.Sync.MaxChanges
	// MaxRecordBytes is measured on a record's fields as JSON, for what a device sends.
	MaxRecordBytes = config.Protocol.Sync.MaxRecordBytes
	// mergedRoom is how far a merge may pass that, so that a record at the limit can still take deleted_at.
	mergedRoom = config.Protocol.Sync.MergedRoomBytes
	// MaxBodyBytes stays under the 6 MB Lambda takes, so the API answers a bigger body itself. A device's batch stops
	// near 4 MB, plus at most one record.
	MaxBodyBytes = config.Protocol.Sync.MaxBodyBytes
	// maxClockAhead stops a device with a bad clock winning every future conflict.
	maxClockAhead = time.Duration(config.Protocol.Sync.MaxClockAheadHours) * time.Hour
	// MaxNotesChars is the longest a task's notes may be, in code points.
	MaxNotesChars = config.Protocol.Records.MaxNotesChars
	// MaxTitleChars is the longest a note's title may be, in code points.
	MaxTitleChars = config.Protocol.Records.MaxTitleChars
	// MaxStartWithChars is the longest a task's line on where to start may be, in code points.
	MaxStartWithChars = config.Protocol.Records.MaxStartWithChars
	// MaxTags is the most tags a task or a note may have, and MaxTagChars the longest a tag may be, in code points.
	MaxTags     = config.Protocol.Records.MaxTags
	MaxTagChars = config.Protocol.Records.MaxTagChars
	// MaxTagColours is the most picked tag colours the settings record may hold, and MaxTagColourChars the longest a
	// colour's name may be, in code points.
	MaxTagColours     = config.Protocol.Records.MaxTagColours
	MaxTagColourChars = config.Protocol.Records.MaxTagColourChars
	// MaxLinkOffers is the most answered link offers a task may keep, and MaxLinkOfferChars the longest one's
	// fingerprint may be, in printable ASCII characters.
	MaxLinkOffers     = config.Protocol.Records.MaxLinkOffers
	MaxLinkOfferChars = config.Protocol.Records.MaxLinkOfferChars
)

const (
	// The value limits DynamoDB enforces, checked here so a bad value is a refused request and not a failed write.
	// A record's values sit three levels down in the item, and DynamoDB allows 32.
	maxValueDepth = 25
	maxNumDigits  = 38
	// A task's time range is in minutes after midnight, so its end may be the day's end.
	minutesPerDay = 24 * 60
	// A week plan keeps at most its own week's days free.
	daysPerWeek = 7
)

var (
	idPattern    = regexp.MustCompile(config.Protocol.Records.IDPattern)
	clockPattern = regexp.MustCompile(config.Protocol.Clock.Pattern)
	// Any type, not a list: an app with a new one may be released before the server knows it. No # either, so the
	// sort key still splits into type and id.
	typePattern = regexp.MustCompile(`^[a-z_]{1,64}$`)
)

// ValidID is whether id is one a record may have, so an id from elsewhere, such as a files request, is checked as sync's are.
func ValidID(id string) bool { return idPattern.MatchString(id) }

// Rejection is a request refused at the trust boundary. Code is stable for clients and safe to log.
type Rejection struct {
	Status int
	Code   string
}

func (r *Rejection) Error() string { return "sync: rejected: " + r.Code }

func rejected(code string) *Rejection { return &Rejection{http.StatusBadRequest, code} }

func tooLarge(code string) *Rejection { return &Rejection{http.StatusRequestEntityTooLarge, code} }

// RejectedBodyTooLarge is for a caller that stops reading a body over MaxBodyBytes.
var RejectedBodyTooLarge = tooLarge("request_too_large")

// Change is one record's changed fields, as sent to and received from a device.
type Change struct {
	Type   string `json:"type"`
	ID     string `json:"id"`
	Fields Fields `json:"fields"`
}

// Request is the body of POST /sync.
type Request struct {
	Cursor  int64    `json:"cursor"`
	Changes []Change `json:"changes"`
	// ExpiryReset says the device takes a reset when records it hasn't seen were removed as expired. Apps from before
	// retention don't send it, and get Push's checks for stale changes instead.
	ExpiryReset bool `json:"expiry_reset,omitempty"`
	// Snapshot is what the first response of a first sync gave, sent for the rest of it. Apps from before it don't send it,
	// and get every record.
	Snapshot int64 `json:"snapshot,omitempty"`
}

// ParseRequest decodes and validates a request body. Any error is a *Rejection.
func ParseRequest(body []byte, now time.Time) (Request, error) {
	var req Request
	dec := json.NewDecoder(bytes.NewReader(body))
	dec.UseNumber()
	if err := dec.Decode(&req); err != nil {
		return Request{}, rejected("invalid_json")
	}
	if _, err := dec.Token(); !errors.Is(err, io.EOF) {
		return Request{}, rejected("invalid_json")
	}
	if req.Snapshot < 0 {
		return Request{}, rejected("invalid_snapshot")
	}
	if req.Cursor < 0 {
		return Request{}, rejected("invalid_cursor")
	}
	if len(req.Changes) > MaxChanges {
		return Request{}, rejected("too_many_changes")
	}
	latest := now.Add(maxClockAhead).UnixMilli()
	for _, change := range req.Changes {
		if err := validateChange(change, latest); err != nil {
			return Request{}, err
		}
	}
	return req, nil
}

func validateChange(change Change, latestClock int64) error {
	if !typePattern.MatchString(change.Type) {
		return rejected("unknown_type")
	}
	if !idPattern.MatchString(change.ID) {
		return rejected("invalid_id")
	}
	if change.Fields == nil {
		return rejected("invalid_field")
	}
	for name, field := range change.Fields {
		if !idPattern.MatchString(name) || name == "id" {
			return rejected("invalid_field")
		}
		if !clockPattern.MatchString(field.C) {
			return rejected("invalid_clock")
		}
		if wall, err := strconv.ParseInt(field.C[:13], 10, 64); err != nil || wall > latestClock {
			return rejected("clock_ahead")
		}
		if !validValue(field.V, 1) {
			return rejected("invalid_value")
		}
	}
	if err := validateNotes(change); err != nil {
		return err
	}
	if err := validateStartWith(change); err != nil {
		return err
	}
	if err := validateMemo(change); err != nil {
		return err
	}
	if err := validateTags(change); err != nil {
		return err
	}
	if err := validateTagColours(change); err != nil {
		return err
	}
	if err := validateLinkOffers(change); err != nil {
		return err
	}
	if err := validateDayFields(change); err != nil {
		return err
	}
	if err := validatePlannedFor(change); err != nil {
		return err
	}
	if err := validateLater(change); err != nil {
		return err
	}
	if err := validateKeptFreeDays(change); err != nil {
		return err
	}
	if recordBytes(change.Fields) > MaxRecordBytes {
		return tooLarge("record_too_large")
	}
	return nil
}

// validateNotes checks a task's description. The app stops typing at the limit, so a change past it came from a
// client that was changed; its code names the field, and the request's log line carries that code, never the text.
func validateNotes(change Change) error {
	field, ok := change.Fields["notes"]
	if change.Type != "task" || !ok || field.V == nil {
		return nil
	}
	notes, isText := field.V.(string)
	if !isText {
		return rejected("invalid_value")
	}
	if utf8.RuneCountInString(notes) > MaxNotesChars {
		return rejected("notes_too_long")
	}
	return nil
}

// validateStartWith checks a task's line on where to start next time. Like validateNotes, its code names the problem and
// never carries the text.
func validateStartWith(change Change) error {
	field, ok := change.Fields["start_with"]
	if change.Type != "task" || !ok || field.V == nil {
		return nil
	}
	line, isText := field.V.(string)
	if !isText {
		return rejected("invalid_value")
	}
	if utf8.RuneCountInString(line) > MaxStartWithChars {
		return rejected("start_with_too_long")
	}
	return nil
}

// validateMemo checks a note's title and body. Making a note a task copies its body into the task's notes, so the body
// stops where a task's notes do. Like validateNotes, its code names the problem and never carries the text.
func validateMemo(change Change) error {
	if change.Type != "memo" {
		return nil
	}
	for _, f := range []struct {
		name  string
		limit int
	}{{"title", MaxTitleChars}, {"body", MaxNotesChars}} {
		field, ok := change.Fields[f.name]
		if !ok || field.V == nil {
			continue
		}
		text, isText := field.V.(string)
		if !isText {
			return rejected("invalid_value")
		}
		if utf8.RuneCountInString(text) > f.limit {
			return rejected("memo_too_long")
		}
	}
	return nil
}

// validateTags checks a task's or a note's tags: none, or a list of at most MaxTags names of 1 to MaxTagChars code
// points. The apps write fewer, shorter and well-formed names, so a list past this came from a client that was changed.
// No character is checked, so a later app can widen what a tag may be without a server release. The code never carries
// the names, which are the person's words.
func validateTags(change Change) error {
	field, ok := change.Fields["tags"]
	if (change.Type != "task" && change.Type != "memo") || !ok || field.V == nil {
		return nil
	}
	tags, isList := field.V.([]any)
	if !isList || len(tags) > MaxTags {
		return rejected("invalid_tags")
	}
	for _, tag := range tags {
		if !validText(tag, MaxTagChars) {
			return rejected("invalid_tags")
		}
	}
	return nil
}

// validateTagColours checks the colours picked for tags, on the settings record: none, or a map of at most
// MaxTagColours tag names, each to a colour's name of 1 to MaxTagColourChars code points. Like validateTags, its code
// never carries a name.
func validateTagColours(change Change) error {
	field, ok := change.Fields["tag_colours"]
	if change.Type != "settings" || !ok || field.V == nil {
		return nil
	}
	colours, isMap := field.V.(map[string]any)
	if !isMap || len(colours) > MaxTagColours {
		return rejected("invalid_tag_colours")
	}
	for name, colour := range colours {
		if !validText(name, MaxTagChars) || !validText(colour, MaxTagColourChars) {
			return rejected("invalid_tag_colours")
		}
	}
	return nil
}

// fingerprint is an answered link offer's fingerprint: printable ASCII, so each character is a byte.
var fingerprint = regexp.MustCompile(`^[\x21-\x7e]+$`)

// validateLinkOffers checks a task's answered link offers: none, or a list of at most MaxLinkOffers fingerprints of 1 to
// MaxLinkOfferChars printable ASCII characters. The apps keep fewer and shorter ones, so a later app can keep more
// without a server release.
func validateLinkOffers(change Change) error {
	field, ok := change.Fields["link_offers_answered"]
	if change.Type != "task" || !ok || field.V == nil {
		return nil
	}
	offers, isList := field.V.([]any)
	if !isList || len(offers) > MaxLinkOffers {
		return rejected("invalid_link_offers")
	}
	for _, offer := range offers {
		if !validText(offer, MaxLinkOfferChars) || !fingerprint.MatchString(offer.(string)) {
			return rejected("invalid_link_offers")
		}
	}
	return nil
}

// validateDayFields checks a task's deadline and time range: a deadline is true, false or none, and each end of a range
// none or a whole number of minutes after midnight, 0 to the day's end. The apps write a range's two ends together and
// the start first, which a merge of two devices' writes needn't keep, so the order is the apps' to check.
func validateDayFields(change Change) error {
	if change.Type != "task" {
		return nil
	}
	if field, ok := change.Fields["deadline"]; ok && field.V != nil {
		if _, isBool := field.V.(bool); !isBool {
			return rejected("invalid_deadline")
		}
	}
	for _, name := range []string{"between_from", "between_to"} {
		if field, ok := change.Fields[name]; ok && !minuteOrNone(field.V) {
			return rejected("invalid_between")
		}
	}
	return nil
}

// minuteOrNone is whether value is none or a whole number of minutes after midnight, up to the day's end.
func minuteOrNone(value any) bool {
	if value == nil {
		return true
	}
	number, isNumber := value.(json.Number)
	minutes, err := strconv.ParseInt(string(number), 10, 64)
	return isNumber && err == nil && minutes >= 0 && minutes <= minutesPerDay
}

// realDay is whether value is a calendar day as the apps write one, exactly YYYY-MM-DD.
func realDay(value any) bool {
	day, isText := value.(string)
	_, err := time.Parse(time.DateOnly, day)
	return isText && err == nil
}

// validatePlannedFor checks when a task with a deadline is planned for: none, or a real day, with the last day of a run, a
// set time and a time range's ends each none or real. It's one value, so its parts arrive together. The apps read a run
// that ends before it starts as its first day.
func validatePlannedFor(change Change) error {
	field, ok := change.Fields["planned_for"]
	if change.Type != "task" || !ok || field.V == nil {
		return nil
	}
	plan, isObject := field.V.(map[string]any)
	if !isObject || !realDay(plan["from"]) || (plan["to"] != nil && !realDay(plan["to"])) {
		return rejected("invalid_planned_for")
	}
	for _, name := range []string{"time", "between_from", "between_to"} {
		if !minuteOrNone(plan[name]) {
			return rejected("invalid_planned_for")
		}
	}
	return nil
}

// validateLater checks a task's Later mark: the day it was set and the day it comes back, each none or a calendar day
// as the apps write one, YYYY-MM-DD.
func validateLater(change Change) error {
	if change.Type != "task" {
		return nil
	}
	for _, name := range []string{"later_on", "later_until"} {
		field, ok := change.Fields[name]
		if !ok || field.V == nil {
			continue
		}
		if !realDay(field.V) {
			return rejected("invalid_later")
		}
	}
	return nil
}

// validateKeptFreeDays checks the days Shift days keeps free on a week plan: none, or a list of at most a week's dates,
// each a real day written YYYY-MM-DD, as the apps write a date.
func validateKeptFreeDays(change Change) error {
	field, ok := change.Fields["kept_free_days"]
	if change.Type != "week_plan" || !ok || field.V == nil {
		return nil
	}
	days, isList := field.V.([]any)
	if !isList || len(days) > daysPerWeek {
		return rejected("invalid_kept_free_days")
	}
	for _, day := range days {
		// time.Parse takes exactly YYYY-MM-DD, a day that exists, and nothing around it.
		text, isText := day.(string)
		if _, err := time.Parse(time.DateOnly, text); !isText || err != nil {
			return rejected("invalid_kept_free_days")
		}
	}
	return nil
}

// validText is whether value is text of 1 to limit code points.
func validText(value any, limit int) bool {
	text, isText := value.(string)
	return isText && text != "" && utf8.RuneCountInString(text) <= limit
}

func validValue(value any, depth int) bool {
	if depth > maxValueDepth {
		return false
	}
	switch v := value.(type) {
	case json.Number:
		return validNumber(string(v))
	case []any:
		for _, item := range v {
			if !validValue(item, depth+1) {
				return false
			}
		}
	case map[string]any:
		for key, item := range v {
			if key == "" || !validValue(item, depth+1) {
				return false
			}
		}
	}
	return true
}

// validNumber checks the decimal text, not a float: a float rounds 0.99999999999999999999e-130 up to 1e-130, the smallest
// magnitude DynamoDB takes, and 1e-400 down to 0, so either would fail the write. It relies on n being JSON number
// grammar, which only the decoder makes: it doesn't check for digits.
func validNumber(n string) bool {
	mantissa, exp, hasExp := strings.Cut(strings.ToLower(strings.TrimPrefix(n, "-")), "e")
	whole, frac, _ := strings.Cut(mantissa, ".")
	digits := whole + frac
	// Every digit counts, leading and trailing zeros too, which is stricter than DynamoDB's 38 significant digits.
	if len(digits) > maxNumDigits {
		return false
	}
	first := strings.IndexFunc(digits, func(r rune) bool { return r != '0' })
	if first < 0 {
		return true // any zero, which toAttribute writes as 0
	}
	e := 0
	if hasExp {
		var err error
		if e, err = strconv.Atoi(exp); err != nil {
			return false // a number that isn't zero, with an exponent past an int, is far out of range
		}
	}
	// The power of ten of the first digit that isn't zero. Near an int's limits the sum can wrap, but the other terms are
	// at most 38, so a wrapped value lands far outside the range and is still refused.
	magnitude := len(whole) - 1 - first + e
	return magnitude >= -130 && magnitude <= 125
}

// recordBytes is a record's size as compact JSON, the way a device sends it.
func recordBytes(fields Fields) int {
	var buf bytes.Buffer
	enc := json.NewEncoder(&buf)
	enc.SetEscapeHTML(false)
	if err := enc.Encode(fields); err != nil {
		panic(fmt.Sprintf("sync: fields from JSON must encode: %v", err))
	}
	return buf.Len() - 1
}
