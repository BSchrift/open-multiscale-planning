package integration

import (
	"encoding/json"
	"fmt"
	"net/url"
	"os"
	"os/exec"
	"strings"
	"testing"
	"time"
)

// Google can't send a token of ours, so the webhook takes a request from anyone and answers a forged notification just
// as it would a real one: 200, with nothing in the body. It runs against a deployment too, so a release proves its
// webhook is there and turns forgeries away.
func TestForgedNotificationsAreAnsweredAlike(t *testing.T) {
	needs(t)
	for _, headers := range [][]string{
		nil,
		{"X-Goog-Channel-ID", "f0rged-channel", "X-Goog-Channel-Token", "forged", "X-Goog-Resource-ID", "res", "X-Goog-Resource-State", "exists", "X-Goog-Message-Number", "2"},
		{"X-Goog-Channel-ID", strings.Repeat("x", 300), "X-Goog-Resource-State", "sync"},
	} {
		if res := request(t, "POST", "/calendar/notify", "", nil, headers...); res.status != 200 || len(res.body) != 0 {
			t.Errorf("%v: %d %s", headers, res.status, truncated(res.body))
		}
	}
}

// googleChannels is the stand-in's live channels for a's Google account, by calendar: "" is the calendar list's.
func googleChannels(t *testing.T, a *account) map[string]string {
	t.Helper()
	res := request(t, "GET", "/google/_test/channels?account="+url.QueryEscape(a.googleAccount()), "", nil)
	var state struct {
		Channels []struct{ ID, Calendar string }
	}
	if err := json.Unmarshal(res.body, &state); err != nil || res.status != 200 {
		t.Fatalf("channels: %d %v", res.status, err)
	}
	byCalendar := map[string]string{}
	for _, c := range state.Channels {
		byCalendar[c.Calendar] = c.ID
	}
	return byCalendar
}

func TestConnectingWatchesTheCalendarsAndDisconnectingStopsThem(t *testing.T) {
	needs(t, fakeGoogle)
	a := signIn(t)
	work := addGoogleCalendar(t, a, "Work")
	connectCalendar(t, a)
	channels := googleChannels(t, a)
	if len(channels) != 2 || channels[""] == "" || channels[work] == "" {
		t.Fatalf("%+v", channels)
	}
	if _, watched := channels[timeBlocks(t, a).ID]; watched {
		t.Fatal("Time blocks is watched")
	}
	// Google takes a stop only with the person's access, so these are stopped before it's revoked.
	if res := request(t, "POST", "/calendar/disconnect", a.tokens.access, nil); res.status != 204 {
		t.Fatalf("disconnect: %d", res.status)
	}
	if channels := googleChannels(t, a); len(channels) != 0 {
		t.Fatalf("still watched after disconnecting: %+v", channels)
	}
}

func TestAnEventAddedInGoogleArrivesAMinuteLaterWithoutARefresh(t *testing.T) {
	needs(t, fakeGoogle, fakeClock)
	clock := holdClock(t)
	a := signIn(t)
	work := addGoogleCalendar(t, a, "Work")
	connectCalendar(t, a)
	start := clock.now.Add(2 * time.Hour)
	addGoogleEvent(t, a, work, "Team lunch", start, start.Add(time.Hour))
	if ran := tick(t); ran != "" {
		t.Fatalf("ran %q before the notification's minute", ran)
	}
	clock.advance(61 * time.Second)
	a.reSignIn()
	// The stream's run for the calendar's new source may come first, and the background tick may get there first, so
	// what counts is that the notification's run happened.
	ranAll(t)
	if events := mirrored(t, a, work); len(events) != 1 || events[0]["title"] != "Team lunch" {
		t.Fatalf("%+v", events)
	}
}

func TestABurstOfEditsInGoogleMakesOneRun(t *testing.T) {
	needs(t, fakeGoogle, fakeClock)
	clock := holdClock(t)
	a := signIn(t)
	work := addGoogleCalendar(t, a, "Work")
	connectCalendar(t, a)
	start := clock.now.Add(2 * time.Hour)
	for i := range 10 {
		addGoogleEvent(t, a, work, fmt.Sprintf("Meeting %d", i), start.Add(time.Duration(i)*time.Hour), start.Add(time.Duration(i)*time.Hour+30*time.Minute))
	}
	clock.advance(61 * time.Second)
	a.reSignIn()
	// The background tick may run it, or the stream's run for the calendar's new source come first, but never two.
	notified := 0
	for _, kind := range ranAll(t) {
		if kind == "notify" {
			notified++
		}
	}
	if notified > 1 {
		t.Fatalf("ten edits made %d runs", notified)
	}
	if events := mirrored(t, a, work); len(events) != 10 {
		t.Fatalf("%d events", len(events))
	}
}

// make calendar-resync against the local stack: a notification Google never sent leaves a change unread until it runs.
func TestADroppedNotificationIsMadeUpByAResync(t *testing.T) {
	needs(t, fakeGoogle, fakeClock)
	clock := holdClock(t)
	a := signIn(t)
	work := addGoogleCalendar(t, a, "Work")
	connectCalendar(t, a)
	before := googleChannels(t, a)
	googleControl(t, a, "notifications/drop", map[string]int{"count": 1})
	start := clock.now.Add(2 * time.Hour)
	addGoogleEvent(t, a, work, "Team lunch", start, start.Add(time.Hour))
	clock.advance(61 * time.Second)
	a.reSignIn()
	ranAll(t)
	if events := mirrored(t, a, work); len(events) != 0 {
		t.Fatalf("read with no notification: %+v", events)
	}

	cmd := exec.Command("bash", "../../scripts/calendar-resync.sh")
	cmd.Env = append(os.Environ(), "ENV=local", "EMAIL="+a.username, "LOCAL_API_URL="+target.APIURL)
	out, err := cmd.CombinedOutput()
	if err != nil || !strings.Contains(string(out), "Resynced "+a.username) {
		t.Fatalf("%v\n%s", err, out)
	}
	if events := mirrored(t, a, work); len(events) != 1 || events[0]["title"] != "Team lunch" {
		t.Fatalf("%+v", events)
	}
	// Every channel is made anew, in case Google's were what failed.
	after := googleChannels(t, a)
	if len(after) != len(before) || after[work] == before[work] || after[""] == before[""] {
		t.Fatalf("before %+v, after %+v", before, after)
	}
}

// ranAll ticks until nothing more is due, and returns what each tick ran.
func ranAll(t *testing.T) []string {
	t.Helper()
	var ran []string
	for range 5 {
		kind := tick(t)
		if kind == "" {
			return ran
		}
		ran = append(ran, kind)
	}
	t.Fatalf("still running after 5 ticks: %v", ran)
	return ran
}
