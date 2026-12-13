package gcal

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"google.golang.org/api/calendar/v3"
	"google.golang.org/api/googleapi"

	"github.com/BSchrift/open-multiscale-planning/backend/internal/fakes"
)

// watchingWorld is a push world whose worker makes channels, with Google posting their notifications nowhere.
func watchingWorld(t *testing.T) *pushWorld {
	t.Helper()
	w := newPushWorld(t)
	delete(w.channels.channels, w.ch.ID)
	hook := httptest.NewServer(http.HandlerFunc(func(http.ResponseWriter, *http.Request) {}))
	t.Cleanup(hook.Close)
	w.g.NotifyURL = hook.URL
	w.connect(testSub)
	w.fake.AddCalendar("work@example.test", "Work")
	w.fake.AddCalendar("home@example.test", "Home")
	return w
}

// stored is testSub's channels as the worker keeps them, by calendar ("" for the list), leaving out refusals.
func (w *pushWorld) stored() map[string]channel {
	w.t.Helper()
	chans, err := w.channels.Of(context.Background(), testSub)
	if err != nil {
		w.t.Fatal(err)
	}
	byCalendar := map[string]channel{}
	for _, ch := range chans {
		if !ch.Refused {
			byCalendar[ch.Calendar] = ch
		}
	}
	return byCalendar
}

// live is testSub's channels as Google keeps them, by calendar.
func (w *pushWorld) live() map[string]fakes.Channel {
	byCalendar := map[string]fakes.Channel{}
	for _, c := range w.fake.Channels(fakes.DefaultGoogleAccount) {
		byCalendar[c.Calendar] = c
	}
	return byCalendar
}

func (w *pushWorld) setMode(googleID, mode string) {
	w.t.Helper()
	for key, change := range w.records.records[testSub] {
		if change.Type == "calendar_source" && change.Fields["google_id"].V == googleID {
			w.write(testSub, "calendar_source", strings.TrimPrefix(key, "calendar_source#"), map[string]any{"mode": mode})
		}
	}
}

func TestARunWatchesEachCalendarItReadsAndTheList(t *testing.T) {
	w := watchingWorld(t)
	w.run()
	stored, live := w.stored(), w.live()
	if len(stored) != 3 || len(live) != 3 {
		t.Fatalf("stored %+v, live %+v", stored, live)
	}
	for _, cal := range []string{"", "work@example.test", "home@example.test"} {
		ch, google := stored[cal], live[cal]
		if ch.ID != google.ID || ch.ResourceID != google.ResourceID || ch.Sub != testSub || !ch.Expires.Equal(google.Expires) {
			t.Fatalf("%q: stored %+v, Google %+v", cal, ch, google)
		}
		if google.Token != channelToken(channelKey, ch.ID) || google.Address != w.g.NotifyURL {
			t.Fatalf("%q: %+v", cal, google)
		}
		// Between 5 and 7 days, so a cohort's renewals spread out.
		if life := ch.Expires.Sub(w.now); life < 5*24*time.Hour || life > 7*24*time.Hour {
			t.Fatalf("%q: life %s", cal, life)
		}
	}
	if _, watched := live[w.timeBlocks()]; watched {
		t.Fatal("Time blocks is watched: the app owns it, and every write would notify")
	}
	// A run with nothing due makes nothing new.
	w.run()
	if again := w.stored(); again["work@example.test"].ID != stored["work@example.test"].ID || len(w.live()) != 3 {
		t.Fatalf("%+v", again)
	}
}

func TestPushOffMakesNoChannels(t *testing.T) {
	for _, mode := range []string{PushOff, ""} {
		w := watchingWorld(t)
		w.g.Push = mode
		w.run()
		if len(w.live()) != 0 || len(w.stored()) != 0 {
			t.Fatalf("%q: %+v", mode, w.live())
		}
	}
}

func TestNoChannelKeyMakesNoChannelsAndTheRunStillReads(t *testing.T) {
	w := watchingWorld(t)
	delete(w.secrets.values, SecretChannelKey)
	w.fake.AddEvent("work@example.test", &calendar.Event{
		Summary: "Standup", Start: &calendar.EventDateTime{DateTime: at(1).Format(time.RFC3339)}, End: &calendar.EventDateTime{DateTime: at(2).Format(time.RFC3339)},
	})
	w.run()
	if len(w.live()) != 0 || len(w.storedEvents()) != 1 {
		t.Fatalf("%+v %+v", w.live(), w.storedEvents())
	}
}

func TestIgnoringOrRemovingACalendarStopsItsChannel(t *testing.T) {
	w := watchingWorld(t)
	w.run()
	w.setMode("home@example.test", "ignore")
	w.fake.DeleteCalendar("work@example.test")
	w.run()
	stored, live := w.stored(), w.live()
	if len(stored) != 1 || len(live) != 1 || stored[""].ID != live[""].ID {
		t.Fatalf("stored %+v, live %+v", stored, live)
	}
	w.setMode("home@example.test", "block")
	w.run()
	if len(w.live()) != 2 || w.stored()["home@example.test"].ID == "" {
		t.Fatalf("%+v", w.live())
	}
}

func TestChannelsAreRenewedADayAndAHalfBeforeTheyExpire(t *testing.T) {
	w := watchingWorld(t)
	w.run()
	before := w.stored()
	soonest := before[""].Expires
	for _, ch := range before {
		if ch.Expires.Before(soonest) {
			soonest = ch.Expires
		}
	}
	w.now = soonest.Add(-renewWithin - time.Minute)
	w.run()
	if after := w.stored(); len(after) != 3 || len(w.live()) != 3 {
		t.Fatalf("not yet due: %+v", after)
	}
	w.now = soonest.Add(-renewWithin + time.Minute)
	w.run()
	after, live := w.stored(), w.live()
	renewed := 0
	for cal, ch := range after {
		if ch.ID != live[cal].ID {
			t.Fatalf("%q: stored %s, Google %s", cal, ch.ID, live[cal].ID)
		}
		if ch.ID != before[cal].ID {
			renewed++
			if !ch.Expires.After(before[cal].Expires) {
				t.Fatalf("%q renewed to %s, before %s", cal, ch.Expires, before[cal].Expires)
			}
		}
	}
	if renewed == 0 || len(after) != 3 || len(live) != 3 {
		t.Fatalf("renewed %d: stored %+v, live %+v", renewed, after, live)
	}
	if !strings.Contains(w.logs.String(), `"CalendarChannelsRenewed":`) {
		t.Fatalf("%s", w.logs)
	}
}

func TestACalendarGoogleWontWatchIsStillReadAndAskedAgainAWeekOn(t *testing.T) {
	w := watchingWorld(t)
	w.fake.AddCalendar("holidays@example.test", "Holidays")
	w.fake.RefuseWatch("holidays@example.test")
	w.fake.AddEvent("holidays@example.test", &calendar.Event{
		Summary: "A holiday", Start: &calendar.EventDateTime{Date: at(30).Format(time.DateOnly)}, End: &calendar.EventDateTime{Date: at(54).Format(time.DateOnly)},
	})
	w.run()
	if _, watched := w.live()["holidays@example.test"]; watched || len(w.live()) != 3 {
		t.Fatalf("%+v", w.live())
	}
	if len(w.storedEvents()) != 1 {
		t.Fatalf("%+v", w.storedEvents())
	}
	if !strings.Contains(w.logs.String(), `"CalendarPollOnlySources":1`) {
		t.Fatalf("%s", w.logs)
	}
	chans, _ := w.channels.Of(context.Background(), testSub)
	refused := 0
	for _, ch := range chans {
		if ch.Refused && ch.Calendar == "holidays@example.test" {
			refused++
		}
	}
	if refused != 1 {
		t.Fatalf("%+v", chans)
	}
	// Once Google takes it, a week on, it's watched like any other.
	w.fake.AcceptWatch("holidays@example.test")
	w.now = w.now.Add(refusedFor + time.Minute)
	w.run()
	if _, watched := w.live()["holidays@example.test"]; !watched {
		t.Fatalf("%+v", w.live())
	}
}

func TestAWatchThatFailsIsTriedAgainAtTheNextRun(t *testing.T) {
	w := watchingWorld(t)
	// The pass's third call to Google is its first watch, on the calendar list.
	w.fake.Outage(fakes.GoogleOutage{After: 2, Calls: 1, Status: http.StatusServiceUnavailable})
	w.run()
	if _, watched := w.stored()[""]; watched || len(w.stored()) != 2 {
		t.Fatalf("%+v", w.stored())
	}
	lines := w.runLines()
	if last := lines[len(lines)-1]; last["outcome"] != "ok" {
		t.Fatalf("%+v", last)
	}
	if !strings.Contains(w.logs.String(), `"CalendarChannelRenewFailures":1`) {
		t.Fatalf("%s", w.logs)
	}
	w.run()
	if len(w.stored()) != 3 || len(w.live()) != 3 {
		t.Fatalf("%+v", w.stored())
	}
}

func TestDisconnectStopsEveryChannelBeforeRevoking(t *testing.T) {
	w := watchingWorld(t)
	w.run()
	if err := w.g.Disconnect(context.Background(), testSub); err != nil {
		t.Fatal(err)
	}
	// Google takes a stop only with the person's own access, so none would be left to stop after the revoke.
	if len(w.live()) != 0 || len(w.stored()) != 0 {
		t.Fatalf("live %+v, stored %+v", w.live(), w.stored())
	}
}

func TestDeletingAnAccountStopsItsChannels(t *testing.T) {
	w := watchingWorld(t)
	w.run()
	if err := w.g.Forget(context.Background(), testSub); err != nil {
		t.Fatal(err)
	}
	if len(w.live()) != 0 || len(w.stored()) != 0 {
		t.Fatalf("live %+v, stored %+v", w.live(), w.stored())
	}
}

func TestAccessRevokedInGoogleForgetsTheChannels(t *testing.T) {
	w := watchingWorld(t)
	w.run()
	w.fake.Revoke()
	// The next run that asks Google anything finds out: with push on, the schedule's doesn't.
	if err := w.g.Run(context.Background(), testSub, "refresh", "req-1"); err != nil {
		t.Fatal(err)
	}
	// Nothing can stop them now; they're forgotten here and lapse in Google.
	if len(w.stored()) != 0 {
		t.Fatalf("%+v", w.stored())
	}
}

// A disconnect that couldn't forget a channel leaves no connection behind, so deleting the account later still forgets
// it rather than finding nothing to do.
func TestDeletingAnAccountForgetsChannelsLeftWithNoConnection(t *testing.T) {
	w := newPushWorld(t)
	if err := w.g.Forget(context.Background(), testSub); err != nil {
		t.Fatal(err)
	}
	if chans, _ := w.channels.Of(context.Background(), testSub); len(chans) != 0 {
		t.Fatalf("%+v", chans)
	}
}

// A calendar shared with the person and then unshared, or deleted by its owner, can stay in their list and answer 403,
// 404 or 410. The pass skips it and carries on, so the calendars after it are still read and watched.
func TestAnUnreadableCalendarIsSkippedAndTheRestAreReadAndWatched(t *testing.T) {
	for _, status := range []int{http.StatusForbidden, http.StatusNotFound, http.StatusGone} {
		w := watchingWorld(t)
		// Listed first: calendars come in id order.
		w.fake.AddCalendar("gone@example.test", "Gone")
		w.fake.Unreadable("gone@example.test", status)
		for _, cal := range []string{"home@example.test", "work@example.test"} {
			w.fake.AddEvent(cal, &calendar.Event{
				Summary: "Busy", Start: &calendar.EventDateTime{DateTime: at(1).Format(time.RFC3339)}, End: &calendar.EventDateTime{DateTime: at(2).Format(time.RFC3339)},
			})
		}
		w.run()
		lines := w.runLines()
		if last := lines[len(lines)-1]; last["outcome"] != "ok" {
			t.Fatalf("%d: %+v", status, last)
		}
		if len(w.storedEvents()) != 2 {
			t.Fatalf("%d: %+v", status, w.storedEvents())
		}
		live := w.live()
		for _, cal := range []string{"", "home@example.test", "work@example.test"} {
			if _, watched := live[cal]; !watched {
				t.Fatalf("%d: %q not watched: %+v", status, cal, live)
			}
		}
		if strings.Contains(w.logs.String(), "gone@example.test") || strings.Contains(w.logs.String(), "Gone") {
			t.Fatalf("%d: the log names the calendar: %s", status, w.logs)
		}
	}
}

// A 403 for the person's quota, rate or permissions is about them, not the calendar, so the pass still stops on it and
// the run reports it as such, rather than dropping that calendar's events.
func TestOnlyACalendarsOwn403IsUnreadable(t *testing.T) {
	refused := func(status int, reason string) error {
		return &googleapi.Error{Code: status, Errors: []googleapi.ErrorItem{{Reason: reason}}}
	}
	for _, reason := range []string{"rateLimitExceeded", "userRateLimitExceeded", "quotaExceeded", "insufficientPermissions"} {
		if unreadable(refused(http.StatusForbidden, reason)) {
			t.Fatal(reason)
		}
	}
	if !unreadable(refused(http.StatusForbidden, "forbidden")) || !unreadable(refused(http.StatusNotFound, "notFound")) || unreadable(refused(http.StatusInternalServerError, "backendError")) || unreadable(nil) {
		t.Fatal("unreadable")
	}
}
