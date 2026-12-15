package main

import (
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/BSchrift/open-multiscale-planning/backend/internal/gcal"
)

// calendarStack is the running local stack with one user signed in and the clock fixed, driven only over HTTP.
type calendarStack struct {
	stack
	t     *testing.T
	token string
	now   time.Time
	seq   int64
}

func startCalendarStack(t *testing.T) *calendarStack {
	t.Helper()
	if os.Getenv("SSM_ENDPOINT") == "" {
		t.Skip("SSM_ENDPOINT not set: start Moto to run this test")
	}
	s := startStack(t)
	c := &calendarStack{stack: s, t: t, now: time.Now().UTC().Truncate(time.Second)}
	c.setClock(c.now)
	c.token = s.signIn(t, "one")["access_token"].(string)
	return c
}

func (c *calendarStack) setClock(at time.Time) {
	c.t.Helper()
	c.now = at
	if status, _ := c.post(c.t, "/_local/clock", "", fmt.Sprintf(`{"now":%q}`, at.Format(time.RFC3339))); status != 204 {
		c.t.Fatalf("set clock: %d", status)
	}
}

func (c *calendarStack) advance(by time.Duration) {
	c.t.Helper()
	c.setClock(c.now.Add(by))
	// The access token would expire across a long jump, and a real device would have refreshed by then.
	c.token = c.signIn(c.t, "one")["access_token"].(string)
}

// appReturn is where a consent comes back to in the Mac and iPhone apps: one of the app addresses the local stack takes.
const appReturn = "multiscale://auth/callback"

// noRedirects stops at each redirect, so a test sees where the browser goes next, the app's own scheme included.
var noRedirects = &http.Client{CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}

// redirect follows one step as the browser would, and returns where it goes next.
func redirect(t *testing.T, from string) *url.URL {
	t.Helper()
	res, err := noRedirects.Get(from)
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	body, _ := io.ReadAll(res.Body)
	to, err := res.Location()
	if err != nil {
		t.Fatalf("%s: %d %s", from, res.StatusCode, body)
	}
	return to
}

// consent starts a consent as token's person and agrees to it in Google, and returns where the callback sends the
// browser: the app, with the code and state to finish it with.
func (c *calendarStack) consent(token string) url.Values {
	c.t.Helper()
	status, res := c.post(c.t, "/calendar/connect", token, fmt.Sprintf(`{"return":%q}`, appReturn))
	if status != 200 {
		c.t.Fatalf("connect: %d %v", status, res)
	}
	back := redirect(c.t, redirect(c.t, res["url"].(string)).String())
	if back.Scheme+"://"+back.Host+back.Path != appReturn {
		c.t.Fatalf("callback went to %s", back)
	}
	return back.Query()
}

// finish is the app finishing a consent, signed in with token.
func (c *calendarStack) finish(token string, back url.Values) (int, map[string]any) {
	c.t.Helper()
	return c.post(c.t, "/calendar/finish", token, fmt.Sprintf(`{"code":%q,"state":%q}`, back.Get("calendar_code"), back.Get("calendar_state")))
}

func (c *calendarStack) connect() {
	c.t.Helper()
	if status, res := c.finish(c.token, c.consent(c.token)); status != 204 {
		c.t.Fatalf("finish: %d %v", status, res)
	}
}

func instantOf(at time.Time) string { return at.UTC().Format("2006-01-02T15:04:05Z") }

// pushBlock syncs a task and a block for it, as a device does.
func (c *calendarStack) pushBlock(id, title string, start, end time.Time) {
	c.t.Helper()
	c.seq++
	clock := fmt.Sprintf(`"c":"%013d-%06d-dev"`, c.now.UnixMilli(), c.seq)
	body := fmt.Sprintf(`{"cursor":0,"changes":[
		{"type":"task","id":"task-%[1]s","fields":{"title":{"v":%[2]q,%[3]s}}},
		{"type":"time_block","id":%[1]q,"fields":{"task_id":{"v":"task-%[1]s",%[3]s},"start":{"v":%[4]q,%[3]s},"end":{"v":%[5]q,%[3]s},"tz":{"v":"UTC",%[3]s}}}
	]}`, id, title, clock, instantOf(start), instantOf(end))
	if status, res := c.post(c.t, "/sync", c.token, body); status != 200 {
		c.t.Fatalf("sync: %d %v", status, res)
	}
}

func (c *calendarStack) tick() string {
	c.t.Helper()
	status, res := c.post(c.t, "/_local/calendar/tick", "", ``)
	if status != 200 {
		c.t.Fatalf("tick: %d %v", status, res)
	}
	return res["ran"].(string)
}

type googleCalendar struct {
	Summary string
	Events  []struct{ Summary string }
}

// googleCalendars returns the calendars in Google, by the fake's own view.
func (c *calendarStack) googleCalendars() []googleCalendar {
	c.t.Helper()
	res, err := http.Get(c.srv.URL + "/google/_test/calendars")
	if err != nil {
		c.t.Fatal(err)
	}
	defer res.Body.Close()
	var state struct{ Calendars []googleCalendar }
	decodeJSON(c.t, res.Body, &state)
	return state.Calendars
}

// googleEvents returns the titles on a calendar, by the fake's own view of it.
func (c *calendarStack) googleEvents(name string) []string {
	c.t.Helper()
	titles := []string{}
	for _, cal := range c.googleCalendars() {
		if cal.Summary == name {
			for _, e := range cal.Events {
				titles = append(titles, e.Summary)
			}
		}
	}
	return titles
}

// calendarFields pulls everything and returns the fields of the calendar record.
func (c *calendarStack) calendarFields() map[string]any {
	c.t.Helper()
	status, res := c.post(c.t, "/sync", c.token, `{"cursor":0}`)
	if status != 200 {
		c.t.Fatalf("pull: %d", status)
	}
	for _, change := range res["changes"].([]any) {
		record := change.(map[string]any)
		if record["type"] == "calendar" {
			return record["fields"].(map[string]any)
		}
	}
	return nil
}

func fieldValue(fields map[string]any, name string) any {
	field, _ := fields[name].(map[string]any)
	return field["v"]
}

func TestCalendarThroughTheLocalStack(t *testing.T) {
	c := startCalendarStack(t)
	const marker = "MARKER-do-not-log"
	c.connect()
	if got := c.googleEvents("Time blocks"); len(got) != 0 {
		t.Fatalf("%v", got)
	}

	// The stream trigger waits out its batch window on the test's clock.
	start := c.now.Add(time.Hour)
	c.pushBlock("b1", marker, start, start.Add(time.Hour))
	if ran := c.tick(); ran != "" {
		t.Fatalf("ran %q inside the batch window", ran)
	}
	c.advance(61 * time.Second)
	if ran := c.tick(); ran != "stream" {
		t.Fatalf("ran %q", ran)
	}
	if got := c.googleEvents("Time blocks"); len(got) != 1 || got[0] != marker {
		t.Fatalf("%v", got)
	}
	// The worker's own write to the calendar record doesn't wake it.
	c.advance(61 * time.Second)
	if ran := c.tick(); ran != "" {
		t.Fatalf("woke on its own write: %q", ran)
	}

	// A calendar in Google reaches devices through sync, surviving a round trip through DynamoDB unchanged.
	if status, _ := c.post(t, "/google/_test/calendars", "", `{"id":"home@example.test","summary":"Home"}`); status != 204 {
		t.Fatalf("add calendar: %d", status)
	}
	event := fmt.Sprintf(`{"summary":"Team lunch","start":{"dateTime":%q},"end":{"dateTime":%q}}`, start.Format(time.RFC3339), start.Add(time.Hour).Format(time.RFC3339))
	if status, _ := c.post(t, "/google/_test/calendars/home@example.test/events", "", event); status != 204 {
		t.Fatalf("add event: %d", status)
	}
	if status, _ := c.post(t, "/calendar/refresh", c.token, ``); status != 204 {
		t.Fatalf("refresh: %d", status)
	}
	fields := c.calendarFields()
	events := fieldValue(fields, "events").([]any)
	if len(events) != 1 || events[0].(map[string]any)["title"] != "Team lunch" || fieldValue(fields, "connected") != true {
		t.Fatalf("%+v", fields)
	}
	eventsClock := fields["events"].(map[string]any)["c"]
	if fieldValue(fields, "synced_at") != instantOf(c.now) {
		t.Fatalf("synced_at %v", fieldValue(fields, "synced_at"))
	}
	syncedAt := fieldValue(fields, "synced_at")

	// The schedule runs on the same clock, and a run with no differences leaves the record alone. Google's notification
	// that Home was added, a minute after it was, runs first, and like any run puts the schedule off.
	c.advance(31 * time.Minute)
	ran := c.tick()
	if ran == gcal.TriggerNotify {
		c.advance(31 * time.Minute)
		ran = c.tick()
	}
	if ran != "schedule" {
		t.Fatalf("ran %q after 30 minutes", ran)
	}
	fields = c.calendarFields()
	if fields["events"].(map[string]any)["c"] != eventsClock || fieldValue(fields, "synced_at") != syncedAt {
		t.Fatalf("unchanged record rewritten: %+v", fields)
	}

	// Failure modes reach the app through the record.
	if status, _ := c.post(t, "/google/_test/rate_limit", "", `{"calls":1}`); status != 204 {
		t.Fatalf("rate limit: %d", status)
	}
	if status, _ := c.post(t, "/calendar/refresh", c.token, ``); status != 204 {
		t.Fatalf("refresh: %d", status)
	}
	if got := fieldValue(c.calendarFields(), "last_error"); got != "calendar_rate_limited" {
		t.Fatalf("%v", got)
	}
	if status, _ := c.post(t, "/calendar/refresh", c.token, ``); status != 204 {
		t.Fatalf("refresh: %d", status)
	}
	if got := fieldValue(c.calendarFields(), "last_error"); got != nil {
		t.Fatalf("%v", got)
	}
	if status, _ := c.post(t, "/google/_test/revoke", "", ``); status != 204 {
		t.Fatalf("revoke: %d", status)
	}
	if status, _ := c.post(t, "/calendar/refresh", c.token, ``); status != 204 {
		t.Fatalf("refresh: %d", status)
	}
	fields = c.calendarFields()
	if fieldValue(fields, "last_error") != "calendar_revoked" || fieldValue(fields, "connected") != false {
		t.Fatalf("%+v", fields)
	}

	logged := c.logs.String()
	for _, want := range []string{`"msg":"calendar_run"`, `"trigger":"stream"`, `"trigger":"schedule"`, `"trigger":"refresh"`, `"CalendarEventsChanged":1`, `"CalendarRateLimited":1`, `"CalendarRevoked":1`} {
		if !strings.Contains(logged, want) {
			t.Errorf("no %s in logs", want)
		}
	}
	for _, leak := range []string{marker, "Team lunch", "home@example.test", c.token} {
		if strings.Contains(logged, leak) {
			t.Errorf("%q in logs", leak)
		}
	}
}

func TestFinishThroughTheLocalStackRefusesReplayAndForgery(t *testing.T) {
	c := startCalendarStack(t)
	res, err := http.Get(c.srv.URL + "/calendar/callback?state=forged.sig&code=c")
	if err != nil {
		t.Fatal(err)
	}
	res.Body.Close()
	if res.StatusCode != 400 {
		t.Fatalf("forged: %d", res.StatusCode)
	}
	back := c.consent(c.token)
	if status, res := c.finish(c.token, url.Values{"calendar_code": {"c"}, "calendar_state": {"forged.sig"}}); status != 400 || res["error"] != "invalid_state" {
		t.Fatalf("forged: %d %v", status, res)
	}
	if status, res := c.finish(c.token, back); status != 204 {
		t.Fatalf("first: %d %v", status, res)
	}
	if status, res := c.finish(c.token, back); status != 400 || res["error"] != "invalid_state" {
		t.Fatalf("replay: %d %v", status, res)
	}
}

// The callback only sends the browser back to the app: the connection is stored when the person signed in there
// finishes it, and only if they started it. A consent someone else finishes is refused and used up.
func TestAConsentIsStoredOnlyForThePersonWhoStartedItWhenTheyFinishIt(t *testing.T) {
	c := startCalendarStack(t)
	other := c.signIn(t, "two")["access_token"].(string)
	madeInGoogle := func() bool {
		return slices.ContainsFunc(c.googleCalendars(), func(cal googleCalendar) bool { return cal.Summary == gcal.CalendarName })
	}
	back := c.consent(c.token)
	if fieldValue(c.calendarFields(), "connected") == true || madeInGoogle() {
		t.Fatalf("the callback connected: %+v", c.calendarFields())
	}
	if status, res := c.finish(other, back); status != 400 || res["error"] != "invalid_state" {
		t.Fatalf("someone else finished it: %d %v", status, res)
	}
	if status, res := c.finish(c.token, back); status != 400 || res["error"] != "invalid_state" {
		t.Fatalf("used up: %d %v", status, res)
	}
	if fieldValue(c.calendarFields(), "connected") == true || madeInGoogle() {
		t.Fatalf("connected: %+v", c.calendarFields())
	}
	if status, _ := c.post(t, "/calendar/refresh", other, ``); status != 204 || strings.Contains(c.logs.String(), `"msg":"calendar_run"`) {
		t.Fatal("someone else is connected")
	}

	// A consent that comes back anywhere but the app is refused at the start.
	for _, body := range []string{``, `{}`, `{"return":"https://elsewhere.example.test/auth/callback"}`} {
		if status, res := c.post(t, "/calendar/connect", c.token, body); status != 400 || res["error"] != "invalid_return" {
			t.Fatalf("%s: %d %v", body, status, res)
		}
	}
}

func TestRefreshByAnotherUserDoesNotRunTheWorker(t *testing.T) {
	c := startCalendarStack(t)
	c.connect()
	c.tick()
	other := c.signIn(t, "two")["access_token"].(string)
	runs := strings.Count(c.logs.String(), `"msg":"calendar_run"`)
	if status, _ := c.post(t, "/calendar/refresh", other, ``); status != 204 {
		t.Fatalf("%d", status)
	}
	if got := strings.Count(c.logs.String(), `"msg":"calendar_run"`); got != runs {
		t.Fatalf("%d more runs", got-runs)
	}
}
