package fakes

import (
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"

	"google.golang.org/api/calendar/v3"
	"google.golang.org/api/googleapi"
)

// notification is one push notification as the receiving webhook saw it.
type notification struct {
	channel, token, resource, state string
	number                          int
}

// receiver stands in for the app's webhook, keeping every notification it's sent.
type receiver struct {
	srv *httptest.Server
	mu  sync.Mutex
	got []notification
}

func newReceiver(t *testing.T) *receiver {
	t.Helper()
	r := &receiver{}
	r.srv = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, req *http.Request) {
		number, _ := strconv.Atoi(req.Header.Get("X-Goog-Message-Number"))
		r.mu.Lock()
		r.got = append(r.got, notification{
			channel: req.Header.Get("X-Goog-Channel-ID"), token: req.Header.Get("X-Goog-Channel-Token"),
			resource: req.Header.Get("X-Goog-Resource-ID"), state: req.Header.Get("X-Goog-Resource-State"), number: number,
		})
		r.mu.Unlock()
	}))
	t.Cleanup(r.srv.Close)
	return r
}

// take returns what arrived since the last take.
func (r *receiver) take() []notification {
	r.mu.Lock()
	defer r.mu.Unlock()
	got := r.got
	r.got = nil
	return got
}

func googleReason(err error) string {
	if apiErr, ok := err.(*googleapi.Error); ok && len(apiErr.Errors) > 0 {
		return apiErr.Errors[0].Reason
	}
	return ""
}

func TestGooglePushNotifiesWatchersOfAChangedCalendar(t *testing.T) {
	g, _, svc := newGoogle(t)
	hook := newReceiver(t)
	g.AddCalendar("work@example.test", "Work")
	g.AddCalendar("home@example.test", "Home")

	watched, err := svc.Events.Watch("work@example.test", &calendar.Channel{
		Id: "channel-1", Type: "web_hook", Address: hook.srv.URL, Token: "secret-token",
	}).Do()
	if err != nil {
		t.Fatal(err)
	}
	if watched.Id != "channel-1" || watched.ResourceId == "" {
		t.Fatalf("%+v", watched)
	}
	if life := time.UnixMilli(watched.Expiration).Sub(time.Now()); life < 6*24*time.Hour || life > 7*24*time.Hour {
		t.Fatalf("a channel lives 7 days by default, got %s", life)
	}
	// A new channel says hello first, numbered 1.
	if got := hook.take(); len(got) != 1 || got[0] != (notification{"channel-1", "secret-token", watched.ResourceId, "sync", 1}) {
		t.Fatalf("%+v", got)
	}

	at := time.Now().Add(time.Hour)
	id := g.AddEvent("work@example.test", event("", "Standup", at, at.Add(15*time.Minute)))
	g.EditEvent("work@example.test", id, func(e *calendar.Event) { e.Summary = "Longer standup" })
	g.DeleteEvent("work@example.test", id)
	g.AddEvent("home@example.test", event("", "Dinner", at, at.Add(time.Hour)))
	got := hook.take()
	if len(got) != 3 {
		t.Fatalf("one notification for each change to the watched calendar only: %+v", got)
	}
	for i, n := range got {
		if n.state != "exists" || n.resource != watched.ResourceId || n.number != i+2 {
			t.Fatalf("%d: %+v", i, n)
		}
	}

	// The calendar list's channel hears of calendars added and removed.
	list, err := svc.CalendarList.Watch(&calendar.Channel{Id: "channel-list", Type: "web_hook", Address: hook.srv.URL}).Do()
	if err != nil {
		t.Fatal(err)
	}
	hook.take()
	g.AddCalendar("club@example.test", "Club")
	g.DeleteCalendar("home@example.test")
	if got := hook.take(); len(got) != 2 || got[0].channel != "channel-list" || got[0].resource != list.ResourceId || got[1].channel != "channel-list" {
		t.Fatalf("%+v", got)
	}

	// A stopped channel hears nothing more, and can't be stopped twice.
	if err := svc.Channels.Stop(&calendar.Channel{Id: "channel-1", ResourceId: watched.ResourceId}).Do(); err != nil {
		t.Fatal(err)
	}
	g.AddEvent("work@example.test", event("", "Retro", at, at.Add(time.Hour)))
	if got := hook.take(); len(got) != 0 {
		t.Fatalf("%+v", got)
	}
	if err := svc.Channels.Stop(&calendar.Channel{Id: "channel-1", ResourceId: watched.ResourceId}).Do(); googleCode(err) != http.StatusNotFound {
		t.Fatalf("stopped twice: %v", err)
	}
}

func TestGooglePushRefusesWhatGoogleRefuses(t *testing.T) {
	g, srv, svc := newGoogle(t)
	hook := newReceiver(t)
	g.AddCalendar("work@example.test", "Work")
	g.AddCalendar("holidays@example.test", "Holidays")
	watch := func(cal, id string) (*calendar.Channel, error) {
		return svc.Events.Watch(cal, &calendar.Channel{Id: id, Type: "web_hook", Address: hook.srv.URL}).Do()
	}

	if _, err := watch("someone-elses@example.test", "c1"); googleCode(err) != http.StatusNotFound {
		t.Fatalf("a calendar not in the account: %v", err)
	}
	if _, err := svc.Events.Watch("work@example.test", &calendar.Channel{Id: "c1", Type: "web_hook"}).Do(); googleCode(err) != http.StatusBadRequest {
		t.Fatalf("no address: %v", err)
	}
	if _, err := watch("work@example.test", strings.Repeat("x", 65)); googleCode(err) != http.StatusBadRequest {
		t.Fatalf("an id over 64 characters: %v", err)
	}
	g.RefuseWatch("holidays@example.test")
	if _, err := watch("holidays@example.test", "c1"); googleCode(err) != http.StatusBadRequest || googleReason(err) != "pushNotSupportedForRequestedResource" {
		t.Fatalf("a calendar that can't be watched: %v", err)
	}
	g.AcceptWatch("holidays@example.test")
	if _, err := watch("holidays@example.test", "c-holidays"); err != nil {
		t.Fatalf("accepted again: %v", err)
	}
	first, err := watch("work@example.test", "c1")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := watch("work@example.test", "c1"); googleCode(err) != http.StatusBadRequest || googleReason(err) != "channelIdNotUnique" {
		t.Fatalf("an id used twice: %v", err)
	}
	if err := svc.Channels.Stop(&calendar.Channel{Id: "c1", ResourceId: "another"}).Do(); googleCode(err) != http.StatusNotFound {
		t.Fatalf("the wrong resource id: %v", err)
	}

	// Another account can't stop this one's channel.
	other, _ := connectAs(t, srv, "other@example.test")
	if err := other.Channels.Stop(&calendar.Channel{Id: "c1", ResourceId: first.ResourceId}).Do(); googleCode(err) != http.StatusNotFound {
		t.Fatalf("stopped by another account: %v", err)
	}
	// Once access is revoked, nothing can stop it, and it delivers until it expires.
	g.Revoke()
	if err := svc.Channels.Stop(&calendar.Channel{Id: "c1", ResourceId: first.ResourceId}).Do(); err == nil {
		t.Fatal("stopped after access was revoked")
	}
	if len(g.Channels(DefaultGoogleAccount)) != 2 {
		t.Fatal("revoking access stopped the channels")
	}
}

func TestGooglePushControls(t *testing.T) {
	g, srv, svc := newGoogle(t)
	hook := newReceiver(t)
	g.AddCalendar("work@example.test", "Work")
	post := func(path, body string) {
		t.Helper()
		res, err := http.Post(srv.URL+path, "application/json", strings.NewReader(body))
		if err != nil {
			t.Fatal(err)
		}
		res.Body.Close()
		if res.StatusCode != http.StatusNoContent {
			t.Fatalf("%s: %d", path, res.StatusCode)
		}
	}

	// A shorter channel life caps what's asked for.
	post("/_test/channel_life", `{"seconds":3600}`)
	watched, err := svc.Events.Watch("work@example.test", &calendar.Channel{
		Id: "c1", Type: "web_hook", Address: hook.srv.URL, Expiration: time.Now().Add(6 * 24 * time.Hour).UnixMilli(),
	}).Do()
	if err != nil {
		t.Fatal(err)
	}
	if life := time.UnixMilli(watched.Expiration).Sub(time.Now()); life > time.Hour || life < 59*time.Minute {
		t.Fatalf("life %s", life)
	}
	channels := g.Channels(DefaultGoogleAccount)
	if len(channels) != 1 || channels[0].ID != "c1" || channels[0].Calendar != "work@example.test" || channels[0].ResourceID != watched.ResourceId {
		t.Fatalf("%+v", channels)
	}
	hook.take()

	// A dropped notification is lost, and the next one's number still rises past it.
	post("/_test/notifications/drop", `{"count":1}`)
	post("/_test/calendars/work@example.test/events", `{"summary":"Lunch","start":{"dateTime":"2026-11-03T10:00:00Z"},"end":{"dateTime":"2026-11-03T11:00:00Z"}}`)
	post("/_test/calendars/work@example.test/events", `{"summary":"Coffee","start":{"dateTime":"2026-11-03T12:00:00Z"},"end":{"dateTime":"2026-11-03T12:30:00Z"}}`)
	if got := hook.take(); len(got) != 1 || got[0].number != 3 {
		t.Fatalf("%+v", got)
	}

	// Refusing a watch over HTTP, for the account named.
	post("/_test/watch/refuse?account="+DefaultGoogleAccount, `{"calendar":"work@example.test"}`)
	if _, err := svc.Events.Watch("work@example.test", &calendar.Channel{Id: "c2", Type: "web_hook", Address: hook.srv.URL}).Do(); googleReason(err) != "pushNotSupportedForRequestedResource" {
		t.Fatalf("%v", err)
	}

	res, err := http.Get(srv.URL + "/_test/channels?account=" + DefaultGoogleAccount)
	if err != nil {
		t.Fatal(err)
	}
	res.Body.Close()
	if res.StatusCode != http.StatusOK {
		t.Fatalf("channels: %d", res.StatusCode)
	}
}

func TestGooglePushStopsAtExpiry(t *testing.T) {
	clock := &Clock{}
	clock.Set(time.Date(2026, 11, 2, 9, 0, 0, 0, time.UTC))
	g := NewGoogle("cid", "secret", clock.Now)
	srv := httptest.NewServer(g)
	t.Cleanup(srv.Close)
	svc, _ := connectAs(t, srv, DefaultGoogleAccount)
	hook := newReceiver(t)
	g.AddCalendar("work@example.test", "Work")
	if _, err := svc.Events.Watch("work@example.test", &calendar.Channel{Id: "c1", Type: "web_hook", Address: hook.srv.URL}).Do(); err != nil {
		t.Fatal(err)
	}
	hook.take()
	clock.Set(clock.Now().Add(7*24*time.Hour + time.Second))
	g.AddEvent("work@example.test", event("", "Lunch", clock.Now(), clock.Now().Add(time.Hour)))
	if got := hook.take(); len(got) != 0 {
		t.Fatalf("an expired channel delivered: %+v", got)
	}
	if len(g.Channels(DefaultGoogleAccount)) != 0 {
		t.Fatal("an expired channel is still listed")
	}
}
