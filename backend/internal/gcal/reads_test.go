package gcal

import (
	"context"
	"net/http"
	"net/http/httptest"
	"net/url"
	"slices"
	"strings"
	stdsync "sync"
	"testing"
	"time"

	"google.golang.org/api/calendar/v3"
)

// calls records each call the worker makes to the Calendar API, as "METHOD /path" with the /calendar/v3 prefix gone.
type calls struct {
	mu  stdsync.Mutex
	got []string
}

func (c *calls) take() []string {
	c.mu.Lock()
	defer c.mu.Unlock()
	got := c.got
	c.got = nil
	return got
}

// countingWorld is a watching world whose calls to the Calendar API are recorded.
func countingWorld(t *testing.T, mode string) (*pushWorld, *calls) {
	t.Helper()
	w := watchingWorld(t)
	w.g.Push = mode
	c := &calls{}
	proxy := httptest.NewServer(http.HandlerFunc(func(rw http.ResponseWriter, r *http.Request) {
		path, _ := url.PathUnescape(strings.TrimPrefix(r.URL.EscapedPath(), "/calendar/v3"))
		c.mu.Lock()
		c.got = append(c.got, r.Method+" "+path)
		c.mu.Unlock()
		w.fake.ServeHTTP(rw, r)
	}))
	t.Cleanup(proxy.Close)
	w.g.APIURL = proxy.URL + "/calendar/v3/"
	return w, c
}

// addEvent adds an event this many hours from now, as the person would in Google.
func (w *pushWorld) addEvent(cal, title string, hours int) string {
	start := w.now.Add(time.Duration(hours) * time.Hour)
	return w.fake.AddEvent(cal, &calendar.Event{
		Summary: title, Start: &calendar.EventDateTime{DateTime: start.Format(time.RFC3339)}, End: &calendar.EventDateTime{DateTime: start.Add(time.Hour).Format(time.RFC3339)},
	})
}

func (w *pushWorld) runAs(trigger string, calendars ...string) {
	w.t.Helper()
	if err := w.g.Run(context.Background(), testSub, trigger, "req-1", calendars...); err != nil {
		w.t.Fatal(err)
	}
}

// titles is the stored events' titles, in order.
func (w *pushWorld) titles() []string {
	var titles []string
	for _, e := range w.storedEvents() {
		titles = append(titles, e["title"].(string))
	}
	return titles
}

func TestANotificationReadsOnlyThatCalendar(t *testing.T) {
	w, c := countingWorld(t, PushOn)
	w.addEvent("work@example.test", "Standup", 1)
	w.addEvent("home@example.test", "Dinner", 8)
	w.run()
	c.take()

	w.addEvent("work@example.test", "Retro", 3)
	w.runAs(TriggerNotify, "work@example.test")
	if got := c.take(); !slices.Equal(got, []string{"GET /calendars/work@example.test/events"}) {
		t.Fatalf("one read of the calendar that changed, and nothing else: %v", got)
	}
	if got := w.titles(); !slices.Equal(got, []string{"Standup", "Retro", "Dinner"}) {
		t.Fatalf("%v", got)
	}
	if synced := w.calendarRecord(testSub)["synced_at"].V; synced != instant(w.now) {
		t.Fatalf("synced_at %v", synced)
	}
}

func TestANotificationReadsNoCalendarThatIsntWatchedOrIsIgnored(t *testing.T) {
	w, c := countingWorld(t, PushOn)
	w.run()
	w.setMode("home@example.test", "ignore")
	c.take()
	w.runAs(TriggerNotify, "home@example.test", "someone-elses@example.test")
	if got := c.take(); len(got) != 0 {
		t.Fatalf("%v", got)
	}
}

func TestTheCalendarListsNotificationRunsAFullPass(t *testing.T) {
	w, _ := countingWorld(t, PushOn)
	w.run()
	w.fake.AddCalendar("club@example.test", "Club")
	w.addEvent("club@example.test", "Quiz night", 30)
	w.runAs(TriggerNotify, listCalendar)
	if _, watched := w.live()["club@example.test"]; !watched || !slices.Contains(w.titles(), "Quiz night") {
		t.Fatalf("%+v %v", w.live(), w.titles())
	}
}

func TestWithPushOnAPlanChangeOnlyWritesTimeBlocks(t *testing.T) {
	w, c := countingWorld(t, PushOn)
	w.run()
	c.take()
	w.block("b1", "Write the report", at(2), at(3))
	w.runAs(TriggerStream)
	tb := w.timeBlocks()
	if got := c.take(); !slices.Equal(got, []string{"GET /calendars/" + tb + "/events", "POST /calendars/" + tb + "/events"}) {
		t.Fatalf("%v", got)
	}
	if w.eventFor("b1") == nil {
		t.Fatal("no event for the block")
	}
	// A calendar set back to blocking time has no channel, so the next plan change reads and watches it.
	w.setMode("home@example.test", "ignore")
	w.runAs(TriggerStream)
	w.setMode("home@example.test", "block")
	c.take()
	w.runAs(TriggerStream)
	if got := c.take(); !slices.Contains(got, "GET /users/me/calendarList") {
		t.Fatalf("%v", got)
	}
	if _, watched := w.live()["home@example.test"]; !watched {
		t.Fatalf("%+v", w.live())
	}
}

func TestWithPushOnTheScheduleOnlyRenews(t *testing.T) {
	w, c := countingWorld(t, PushOn)
	w.run()
	c.take()
	// Two weeks out, so it's still ahead once the clock moves to the renewals.
	w.addEvent("work@example.test", "Unannounced", 14*24)
	w.runAs("schedule")
	if got := c.take(); len(got) != 0 {
		t.Fatalf("the schedule read Google with nothing due: %v", got)
	}
	if lines := w.runLines(); lines[len(lines)-1]["outcome"] != "ok" || lines[len(lines)-1]["CalendarEventsChanged"] != 0.0 {
		t.Fatalf("an idle run still counts as the worker running: %+v", lines[len(lines)-1])
	}
	// Once a channel is due, the schedule's run is a full pass, which renews it and reads everything.
	soonest := w.now.Add(7 * 24 * time.Hour)
	for _, ch := range w.stored() {
		if ch.Expires.Before(soonest) {
			soonest = ch.Expires
		}
	}
	w.now = soonest.Add(-renewWithin + time.Minute)
	w.runAs("schedule")
	if !slices.Contains(c.take(), "GET /users/me/calendarList") || !slices.Contains(w.titles(), "Unannounced") {
		t.Fatalf("%v", w.titles())
	}
}

func TestShadowKeepsTheSchedulesReadsAndCountsWhatNotificationsMissed(t *testing.T) {
	w, _ := countingWorld(t, PushShadow)
	w.run()
	missed := func() string {
		t.Helper()
		lines := strings.Split(strings.TrimSpace(w.logs.String()), "\n")
		for i := len(lines) - 1; i >= 0; i-- {
			if strings.Contains(lines[i], `"msg":"calendar_channels"`) {
				_, after, _ := strings.Cut(lines[i], `"CalendarMissedChanges":`)
				return strings.SplitN(after, ",", 2)[0]
			}
		}
		return ""
	}
	// A change whose notification never came: the schedule finds it, and counts it.
	w.addEvent("work@example.test", "Unannounced", 2)
	w.runAs("schedule")
	if !slices.Contains(w.titles(), "Unannounced") || missed() != "1" {
		t.Fatalf("%v, missed %s", w.titles(), missed())
	}
	// A change whose notification came is read then, so the schedule finds nothing missed.
	w.addEvent("home@example.test", "Announced", 4)
	w.runAs(TriggerNotify, "home@example.test")
	w.runAs("schedule")
	if missed() != "0" {
		t.Fatalf("missed %s", missed())
	}
	// Plan changes keep their full passes too.
	w.addEvent("home@example.test", "Also unannounced", 5)
	w.runAs(TriggerStream)
	if !slices.Contains(w.titles(), "Also unannounced") {
		t.Fatalf("%v", w.titles())
	}
}

func TestAResyncReadsEverythingAndMakesEveryChannelAgain(t *testing.T) {
	w, _ := countingWorld(t, PushOn)
	w.run()
	before := w.stored()
	w.addEvent("work@example.test", "Unannounced", 2)
	w.runAs(TriggerResync)
	after, live := w.stored(), w.live()
	if len(after) != 3 || len(live) != 3 {
		t.Fatalf("stored %+v, live %+v", after, live)
	}
	for cal, ch := range after {
		if ch.ID == before[cal].ID || live[cal].ID != ch.ID {
			t.Fatalf("%q not made again: %s, was %s", cal, ch.ID, before[cal].ID)
		}
	}
	if !slices.Contains(w.titles(), "Unannounced") {
		t.Fatalf("%v", w.titles())
	}
}

func TestResyncingEveryoneQueuesEachPersonsResync(t *testing.T) {
	w, _ := countingWorld(t, PushOn)
	w.connect("other-user")
	if err := w.g.Dispatch(context.Background(), TriggerResync, "req-1"); err != nil {
		t.Fatal(err)
	}
	if len(w.queued) != 2 || w.queued[0].Trigger != TriggerResync || w.queued[1].Trigger != TriggerResync {
		t.Fatalf("%+v", w.queued)
	}
}
