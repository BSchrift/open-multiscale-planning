package integration

import (
	"fmt"
	"net/http"
	"net/url"
	"strings"
	"testing"
	"time"

	appconfig "github.com/BSchrift/open-multiscale-planning/config"
)

func TestUnknownRoutesAndMethodsAreNotFound(t *testing.T) {
	needs(t)
	a := signIn(t)
	for _, route := range [][2]string{
		{"GET", "/"}, {"POST", "/"}, {"GET", "/nothing"}, {"POST", "/sync/extra"}, {"POST", "/calendar"},
		{"GET", "/sync"}, {"PUT", "/sync"}, {"DELETE", "/sync"},
		{"GET", "/calendar/connect"}, {"GET", "/calendar/finish"}, {"GET", "/calendar/refresh"}, {"GET", "/calendar/disconnect"}, {"POST", "/calendar/callback"}, {"GET", "/calendar/notify"}, {"GET", "/v1/logs"},
		{"GET", "/files/upload"}, {"GET", "/files/download"}, {"POST", "/files/usage"}, {"PUT", "/files/upload"},
	} {
		for _, token := range []string{"", a.tokens.access} {
			if res := request(t, route[0], route[1], token, nil); res.status != 404 {
				t.Errorf("%s %s (token %v): %d %s", route[0], route[1], token != "", res.status, truncated(res.body))
			}
		}
	}
}

// The desktop and phone apps load from file:// and capacitor://, so every call is cross-origin.
func TestSmokeBrowserClientsMayCall(t *testing.T) {
	needs(t)
	a := signIn(t)
	for _, path := range protectedRoutes {
		res := request(t, "OPTIONS", path, "", nil, "Origin", "capacitor://localhost", "Access-Control-Request-Method", "POST", "Access-Control-Request-Headers", "authorization,content-type,x-multiscale-build,x-multiscale-device")
		if res.status != 204 || res.header.Get("Access-Control-Allow-Origin") == "" {
			t.Errorf("preflight %s: %d %v", path, res.status, res.header)
		}
		methods := strings.ToUpper(res.header.Get("Access-Control-Allow-Methods"))
		headers := strings.ToLower(res.header.Get("Access-Control-Allow-Headers"))
		if !strings.Contains(methods, "POST") {
			t.Errorf("preflight %s allows %q", path, methods)
		}
		// The apps name their build and device on every request, so a header missing here fails every call.
		for _, header := range []string{"authorization", "content-type", "x-multiscale-build", "x-multiscale-device"} {
			if !strings.Contains(headers, header) {
				t.Errorf("preflight %s allows %q, not %s", path, headers, header)
			}
		}
	}
	res := request(t, "POST", "/sync", a.tokens.access, []byte(`{"cursor":0,"changes":[]}`), "Origin", "capacitor://localhost")
	if res.status != 200 || res.header.Get("Access-Control-Allow-Origin") == "" {
		t.Fatalf("%d %v", res.status, res.header)
	}
	res = request(t, "POST", "/sync", "", []byte(`{}`), "Origin", "capacitor://localhost")
	if res.status != 401 || res.header.Get("Access-Control-Allow-Origin") == "" {
		t.Fatalf("an app can't see a 401 without the header: %d %v", res.status, res.header)
	}
}

func nowClock() string { return clockAt(time.Now(), 0, "device") }

func changeBody(recordType, id, fields string) string {
	return fmt.Sprintf(`{"cursor":0,"changes":[{"type":%q,"id":%q,"fields":%s}]}`, recordType, id, fields)
}

func titled(value string) string {
	return fmt.Sprintf(`{"title":{"v":%s,"c":%q}}`, value, nowClock())
}

func nested(depth int) string {
	return strings.Repeat("[", depth) + strings.Repeat("]", depth)
}

// Nothing here reaches the table, so it's as safe on a deployment as anywhere.
func TestSyncRefusesBadRequests(t *testing.T) {
	needs(t)
	a := signIn(t)
	future := clockAt(time.Now().Add(maxClockAhead+time.Hour), 0, "device")
	longID := strings.Repeat("x", 201)
	tooMany := make([]string, 100)
	for i := range tooMany {
		tooMany[i] = fmt.Sprintf(`{"type":"task","id":"%s-%d","fields":{}}`, fresh("many"), i)
	}
	cases := []struct {
		name, body string
		status     int
		code       string
	}{
		{"empty body", ``, 400, "invalid_json"},
		{"not json", `hello`, 400, "invalid_json"},
		{"two documents", `{"cursor":0}{"cursor":0}`, 400, "invalid_json"},
		{"wrong shape", `[]`, 400, "invalid_json"},
		{"cursor as text", `{"cursor":"0"}`, 400, "invalid_json"},
		{"fractional cursor", `{"cursor":1.5}`, 400, "invalid_json"},
		{"cursor past int64", `{"cursor":9223372036854775808}`, 400, "invalid_json"},
		{"negative cursor", `{"cursor":-1}`, 400, "invalid_cursor"},
		{"changes not a list", `{"changes":{}}`, 400, "invalid_json"},
		{"100 changes", `{"cursor":0,"changes":[` + strings.Join(tooMany, ",") + `]}`, 400, "too_many_changes"},
		{"type in capitals", changeBody("Task", fresh("r"), titled(`"x"`)), 400, "unknown_type"},
		{"missing type", `{"changes":[{"id":"x","fields":{}}]}`, 400, "unknown_type"},
		{"type with a separator", changeBody("task#x", fresh("r"), titled(`"x"`)), 400, "unknown_type"},
		{"type too long", changeBody(strings.Repeat("x", 65), fresh("r"), titled(`"x"`)), 400, "unknown_type"},
		{"empty id", changeBody("task", "", titled(`"x"`)), 400, "invalid_id"},
		{"id with a space", changeBody("task", "a b", titled(`"x"`)), 400, "invalid_id"},
		{"id with a control", changeBody("task", "a\nb", titled(`"x"`)), 400, "invalid_id"},
		{"id too long", changeBody("task", longID, titled(`"x"`)), 400, "invalid_id"},
		{"no fields", `{"changes":[{"type":"task","id":"x"}]}`, 400, "invalid_field"},
		{"null fields", `{"changes":[{"type":"task","id":"x","fields":null}]}`, 400, "invalid_field"},
		{"field named id", changeBody("task", fresh("r"), fmt.Sprintf(`{"id":{"v":"x","c":%q}}`, nowClock())), 400, "invalid_field"},
		{"empty field name", changeBody("task", fresh("r"), fmt.Sprintf(`{"":{"v":"x","c":%q}}`, nowClock())), 400, "invalid_field"},
		{"field name too long", changeBody("task", fresh("r"), fmt.Sprintf(`{%q:{"v":"x","c":%q}}`, longID, nowClock())), 400, "invalid_field"},
		{"field not an object", changeBody("task", fresh("r"), `{"title":"x"}`), 400, "invalid_json"},
		{"no clock", changeBody("task", fresh("r"), `{"title":{"v":"x"}}`), 400, "invalid_clock"},
		{"empty clock", changeBody("task", fresh("r"), `{"title":{"v":"x","c":""}}`), 400, "invalid_clock"},
		{"short wall", changeBody("task", fresh("r"), `{"title":{"v":"x","c":"123-000000-d"}}`), 400, "invalid_clock"},
		{"no device", changeBody("task", fresh("r"), `{"title":{"v":"x","c":"1000000000000-000000-"}}`), 400, "invalid_clock"},
		{"clock with a space", changeBody("task", fresh("r"), `{"title":{"v":"x","c":"1000000000000-000000-a b"}}`), 400, "invalid_clock"},
		{"clock ahead", changeBody("task", fresh("r"), fmt.Sprintf(`{"title":{"v":"x","c":%q}}`, future)), 400, "clock_ahead"},
		{"number too large", changeBody("task", fresh("r"), titled(`1e126`)), 400, "invalid_value"},
		{"number too small", changeBody("task", fresh("r"), titled(`1e-131`)), 400, "invalid_value"},
		{"number too long", changeBody("task", fresh("r"), titled(strings.Repeat("1", 39))), 400, "invalid_value"},
		{"value nested too deep", changeBody("task", fresh("r"), titled(nested(26))), 400, "invalid_value"},
		{"empty key in a value", changeBody("task", fresh("r"), titled(`{"":1}`)), 400, "invalid_value"},
		{"record too large", changeBody("task", fresh("r"), titled(`"`+strings.Repeat("x", maxRecordBytes)+`"`)), 413, "record_too_large"},
		{"notes too long", changeBody("task", fresh("r"), fmt.Sprintf(`{"notes":{"v":%q,"c":%q}}`, strings.Repeat("x", maxNotesChars+1), nowClock())), 400, "notes_too_long"},
		{"notes not text", changeBody("task", fresh("r"), fmt.Sprintf(`{"notes":{"v":1,"c":%q}}`, nowClock())), 400, "invalid_value"},
		{"memo title too long", changeBody("memo", fresh("r"), fmt.Sprintf(`{"title":{"v":%q,"c":%q}}`, strings.Repeat("x", maxTitleChars+1), nowClock())), 400, "memo_too_long"},
		{"memo body too long", changeBody("memo", fresh("r"), fmt.Sprintf(`{"body":{"v":%q,"c":%q}}`, strings.Repeat("x", maxNotesChars+1), nowClock())), 400, "memo_too_long"},
		{"tags not a list", changeBody("task", fresh("r"), fmt.Sprintf(`{"tags":{"v":"errands","c":%q}}`, nowClock())), 400, "invalid_tags"},
		{"too many tags", changeBody("task", fresh("r"), fmt.Sprintf(`{"tags":{"v":[%s],"c":%q}}`, strings.TrimSuffix(strings.Repeat(`"x",`, maxTags+1), ","), nowClock())), 400, "invalid_tags"},
		{"tag too long", changeBody("memo", fresh("r"), fmt.Sprintf(`{"tags":{"v":[%q],"c":%q}}`, strings.Repeat("x", maxTagChars+1), nowClock())), 400, "invalid_tags"},
		{"tag colours not a map", changeBody("settings", fresh("r"), fmt.Sprintf(`{"tag_colours":{"v":["red"],"c":%q}}`, nowClock())), 400, "invalid_tag_colours"},
		{"link offers not a list", changeBody("task", fresh("r"), fmt.Sprintf(`{"link_offers_answered":{"v":"3f9a0c1d22be","c":%q}}`, nowClock())), 400, "invalid_link_offers"},
		{"too many link offers", changeBody("task", fresh("r"), fmt.Sprintf(`{"link_offers_answered":{"v":[%s],"c":%q}}`, strings.TrimSuffix(strings.Repeat(`"3f9a0c1d22be",`, maxLinkOffers+1), ","), nowClock())), 400, "invalid_link_offers"},
		{"line on where to start too long", changeBody("task", fresh("r"), fmt.Sprintf(`{"start_with":{"v":%q,"c":%q}}`, strings.Repeat("x", maxStartWith+1), nowClock())), 400, "start_with_too_long"},
		{"deadline not true or false", changeBody("task", fresh("r"), fmt.Sprintf(`{"deadline":{"v":"2026-12-11","c":%q}}`, nowClock())), 400, "invalid_deadline"},
		{"time range past the day", changeBody("task", fresh("r"), fmt.Sprintf(`{"between_from":{"v":900,"c":%[1]q},"between_to":{"v":1500,"c":%[1]q}}`, nowClock())), 400, "invalid_between"},
		{"plan with no real day", changeBody("task", fresh("r"), fmt.Sprintf(`{"planned_for":{"v":{"from":"2026-02-30"},"c":%[1]q}}`, nowClock())), 400, "invalid_planned_for"},
		{"Later until not a day", changeBody("task", fresh("r"), fmt.Sprintf(`{"later_on":{"v":"2026-12-09","c":%[1]q},"later_until":{"v":"soon","c":%[1]q}}`, nowClock())), 400, "invalid_later"},
		{"kept-free day not a date", changeBody("week_plan", fresh("r"), fmt.Sprintf(`{"kept_free_days":{"v":["2026-11-17T09:00:00Z"],"c":%q}}`, nowClock())), 400, "invalid_kept_free_days"},
	}
	before := a.startCursor()
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			res := a.sendRaw([]byte(c.body))
			if res.status != c.status || res.errorCode() != c.code {
				t.Fatalf("got %d %s, want %d %s", res.status, truncated(res.body), c.status, c.code)
			}
		})
	}
	t.Run("body over the limit", func(t *testing.T) {
		// Just over the limit, and under the 6 MB Lambda takes, so the app answers on a deployment too.
		body := `{"cursor":0,"changes":[],"padding":"` + strings.Repeat("x", appconfig.Protocol.Sync.MaxBodyBytes) + `"}`
		if res := a.sendRaw([]byte(body)); res.status != 413 {
			t.Fatalf("%d %s", res.status, truncated(res.body))
		}
	})
	if written := a.oursSince(before); len(written) != 0 {
		t.Fatalf("a refused request wrote: %+v", written)
	}
}

func TestSmokeTelemetryTakesAnOTLPExport(t *testing.T) {
	needs(t)
	a := signIn(t)
	export := `{"resourceLogs":[{"scopeLogs":[{"logRecords":[{"eventName":"app.heartbeat"},{"eventName":"not.ours"}]}]}]}`
	res := request(t, "POST", "/v1/logs", a.tokens.access, []byte(export))
	if res.status != 200 || strings.TrimSpace(string(res.body)) != `{"partialSuccess":{"rejectedLogRecords":1}}` {
		t.Fatalf("%d %s", res.status, truncated(res.body))
	}
}

func TestSmokeCalendarRefreshReachable(t *testing.T) {
	needs(t)
	a := signIn(t)
	// Only the connected user's refresh does anything, so this is safe whoever the test user is.
	if res := request(t, "POST", "/calendar/refresh", a.tokens.access, nil); res.status != 204 {
		t.Fatalf("%d %s", res.status, truncated(res.body))
	}
}

// The consent is left unfinished, so the deployment's Google connection is never touched.
func TestConnectReturnsAConsentURL(t *testing.T) {
	needs(t, googleClient)
	a := signIn(t)
	consent, err := url.Parse(consentURL(t, a))
	if err != nil {
		t.Fatal(err)
	}
	q := consent.Query()
	if q.Get("state") == "" || q.Get("access_type") != "offline" || q.Get("prompt") != "consent" || q.Get("response_type") != "code" {
		t.Fatalf("%s", consent)
	}
	if !strings.HasSuffix(q.Get("redirect_uri"), "/calendar/callback") {
		t.Fatalf("redirect %s", q.Get("redirect_uri"))
	}
	for _, scope := range []string{"calendar.app.created", "calendar.events.readonly", "calendar.calendarlist.readonly"} {
		if !strings.Contains(q.Get("scope"), scope) {
			t.Errorf("no %s in %s", scope, q.Get("scope"))
		}
	}
	if strings.Contains(q.Get("scope"), "auth/calendar ") || strings.HasSuffix(q.Get("scope"), "auth/calendar") {
		t.Errorf("asks for the whole calendar: %s", q.Get("scope"))
	}

	// A consent comes back only to the app. An app from before, which names no address, is refused.
	for _, ask := range []string{``, `{}`, `{"return":"https://elsewhere.example.test/auth/callback"}`} {
		if res := request(t, "POST", "/calendar/connect", a.tokens.access, []byte(ask)); res.status != 400 || !strings.Contains(string(res.body), `"invalid_return"`) {
			t.Errorf("%s: %d %s", ask, res.status, truncated(res.body))
		}
	}
}

func TestCallbackRefusesWhatItCantTrust(t *testing.T) {
	needs(t, googleClient)
	a := signIn(t)
	consent, err := url.Parse(consentURL(t, a))
	if err != nil {
		t.Fatal(err)
	}
	state := consent.Query().Get("state")
	payload, signature, _ := strings.Cut(state, ".")

	cases := map[string]string{
		"nothing":            "",
		"no code":            "state=" + url.QueryEscape(state),
		"no state":           "code=abc",
		"denied at consent":  "error=access_denied&state=" + url.QueryEscape(state),
		"junk state":         "code=abc&state=junk",
		"unsigned state":     "code=abc&state=" + payload,
		"bad signature":      "code=abc&state=" + payload + ".AAAA",
		"signature of other": "code=abc&state=e30." + signature,
	}
	for name, query := range cases {
		t.Run(name, func(t *testing.T) {
			res := request(t, "GET", "/calendar/callback?"+query, "", nil)
			if res.status != 400 || !strings.Contains(string(res.body), "not connected") {
				t.Fatalf("%d %s", res.status, res.body)
			}
		})
	}

	// A genuine one is only sent back to the app, which finishes it signed in; nothing is exchanged or stored here.
	client := &http.Client{CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	res, err := client.Get(target.APIURL + "/calendar/callback?" + url.Values{"state": {state}, "code": {"abc"}}.Encode())
	if err != nil {
		t.Fatal(err)
	}
	res.Body.Close()
	back, err := res.Location()
	if res.StatusCode != 302 || err != nil || back.Scheme+"://"+back.Host+back.Path != appReturn || back.Query().Get("calendar_state") != state || back.Query().Get("calendar_code") != "abc" {
		t.Fatalf("%d %v", res.StatusCode, back)
	}
}
