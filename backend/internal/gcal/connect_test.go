package gcal

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"math"
	"net/http"
	"net/url"
	"slices"
	"strings"
	"testing"
	"time"
	"unicode/utf8"

	"github.com/BSchrift/open-multiscale-planning/backend/internal/api"
	"github.com/BSchrift/open-multiscale-planning/backend/internal/fakes"
	"google.golang.org/api/calendar/v3"
)

func TestConsentURLAsksForOfflineAccessAndTheThreeScopes(t *testing.T) {
	w := newWorld(t)
	raw, err := w.g.Connect(context.Background(), testSub, testReturn)
	if err != nil {
		t.Fatal(err)
	}
	u, err := url.Parse(raw)
	if err != nil {
		t.Fatal(err)
	}
	q := u.Query()
	if q.Get("access_type") != "offline" || q.Get("prompt") != "consent" || q.Get("client_id") != "cid" || q.Get("response_type") != "code" {
		t.Fatalf("%v", q)
	}
	if q.Get("redirect_uri") != "https://app.example.test/calendar/callback" {
		t.Fatalf("%v", q)
	}
	want := "https://www.googleapis.com/auth/calendar.app.created https://www.googleapis.com/auth/calendar.events.readonly https://www.googleapis.com/auth/calendar.calendarlist.readonly"
	if q.Get("scope") != want {
		t.Fatalf("%q", q.Get("scope"))
	}
	if strings.Contains(q.Get("state"), testSub) {
		t.Fatal("state shows the user id")
	}
}

func TestConnectFailsWithoutClientSecrets(t *testing.T) {
	w := newWorld(t)
	delete(w.secrets.values, SecretClientID)
	if _, err := w.g.Connect(context.Background(), testSub, testReturn); err == nil {
		t.Fatal("no error")
	}
}

// A consent comes back only to the app's own addresses, and a local web app's at any port when it is listed without one.
func TestConnectReturnsOnlyToTheAppsAddresses(t *testing.T) {
	w := newWorld(t)
	ctx := context.Background()
	w.g.ReturnURLs = []string{testReturn, "https://app.example.test/auth/callback", "http://localhost/auth/callback", "http://127.0.0.1:5199/auth/callback"}
	for _, to := range []string{testReturn, "https://app.example.test/auth/callback", "http://localhost:5173/auth/callback", "http://127.0.0.1:5199/auth/callback"} {
		if _, err := w.g.Connect(ctx, testSub, to); err != nil {
			t.Errorf("%s: %v", to, err)
		}
	}
	for _, to := range []string{
		"", "https://elsewhere.example.test/auth/callback", "https://app.example.test/auth/callback?next=x", "https://app.example.test/other",
		"multiscale://other", "http://localhost/other", "http://localhost:5173/other", "http://localhost:5173/auth/callback?next=x",
		"http://someone@localhost:5173/auth/callback", "https://localhost:5173/auth/callback", "http://127.0.0.1:5173/auth/callback",
		"http://localhost.example.test:5173/auth/callback",
	} {
		if _, err := w.g.Connect(ctx, testSub, to); !errors.Is(err, api.ErrInvalidReturn) {
			t.Errorf("%q: %v", to, err)
		}
	}
}

// The callback sends the browser back to the app's address the consent started from, with Google's code and the state
// under names of their own. It stores nothing and uses nothing up: the app finishes it, signed in.
func TestCallbackStoresNothingAndSendsTheBrowserBackToTheApp(t *testing.T) {
	w := newWorld(t)
	ctx := context.Background()
	state, code := w.consent(testSub)
	back, err := w.g.Callback(ctx, state, code)
	if err != nil {
		t.Fatal(err)
	}
	u, err := url.Parse(back)
	if err != nil || u.Scheme+"://"+u.Host+u.Path != testReturn || len(u.Query()) != 2 || u.Query().Get("calendar_code") != code || u.Query().Get("calendar_state") != state {
		t.Fatalf("%q %v", back, err)
	}
	if w.storedToken(testSub) != "" || w.calendarRecord(testSub)["connected"].V == true || w.fake.Writes() != 0 || w.triggers != 0 {
		t.Fatal("the callback connected")
	}
	if err := w.g.Finish(ctx, testSub, state, code); err != nil {
		t.Fatalf("finished after the callback: %v", err)
	}

	// A forged or expired state, or one from before consents came back to the app, sends the browser nowhere.
	claims, _ := json.Marshal(stateClaims{Sub: testSub, Nonce: "n1", Expires: w.now.Add(time.Minute).Unix()})
	payload := base64.RawURLEncoding.EncodeToString(claims)
	older := payload + "." + signState("state-key", payload)
	later, _ := w.consent(testSub)
	w.now = w.now.Add(StateTTL + time.Second)
	for name, bad := range map[string]string{"junk": "junk", "expired": later, "from before": older} {
		if back, err := w.g.Callback(ctx, bad, code); !errors.Is(err, api.ErrInvalidState) || back != "" {
			t.Errorf("%s: %q %v", name, back, err)
		}
	}
}

// Only the person who started a consent can finish it. Finished by anyone else, it is refused before anything is
// stored or made, and used up.
func TestFinishRefusesAConsentSomeoneElseStarted(t *testing.T) {
	w := newWorld(t)
	ctx := context.Background()
	const other = "someone-else"
	state, code := w.consent(testSub)
	if err := w.g.Finish(ctx, other, state, code); !errors.Is(err, api.ErrInvalidState) {
		t.Fatalf("%v", err)
	}
	if w.storedToken(testSub) != "" || w.storedToken(other) != "" || w.fake.Writes() != 0 || w.triggers != 0 {
		t.Fatal("connected")
	}
	if w.calendarRecord(testSub)["connected"].V == true || w.calendarRecord(other)["connected"].V == true {
		t.Fatal("shown connected")
	}
	if err := w.g.Finish(ctx, testSub, state, code); !errors.Is(err, api.ErrInvalidState) {
		t.Fatalf("not used up: %v", err)
	}
	if lines := w.logLines("calendar_connect_refused"); len(lines) != 1 || lines[0]["reason"] != "started_by_another" {
		t.Fatalf("%s", w.logs)
	}
}

func TestFinishStoresTheTokenAndCreatesTheCalendar(t *testing.T) {
	w := newWorld(t)
	w.connect(testSub)

	cal := w.timeBlocks()
	if cal == "" {
		t.Fatal("no Time blocks calendar")
	}
	rec := w.calendarRecord(testSub)
	if rec["connected"].V != true || rec["calendar_id"].V != cal || rec["last_error"].V != nil {
		t.Fatalf("%+v", rec)
	}
	if !slices.Equal(w.triggered, []string{testSub}) {
		t.Fatalf("runs started for %v", w.triggered)
	}
	conn := w.conns.conns[testSub]
	if conn.RefreshToken == "" || conn.Account != accountID(fakes.DefaultGoogleAccount) {
		t.Fatalf("stored %+v", conn)
	}
	if _, legacy := w.secrets.values[SecretRefreshToken]; legacy {
		t.Fatal("stored as the deployment's one connection")
	}
}

func TestReconnectingKeepsTheCalendar(t *testing.T) {
	w := newWorld(t)
	w.connect(testSub)
	cal := w.timeBlocks()
	writes := w.fake.Writes()
	w.connect(testSub)
	if w.fake.Writes() != writes || w.timeBlocks() != cal {
		t.Fatalf("a second calendar: %d writes", w.fake.Writes()-writes)
	}
}

// Each person connects their own Google account and keeps it: a second person's consent leaves the first connected, and
// each person's blocks and calendars stay in their own account and record.
func TestEachPersonConnectsTheirOwnGoogleAccount(t *testing.T) {
	w := newWorld(t)
	const other = "someone-else"
	w.connect(testSub)
	w.connect(other)
	mine, theirs := w.fake.Account(googleAccount(testSub)), w.fake.Account(googleAccount(other))
	mine.AddCalendar("home-mine", "Home")
	theirs.AddCalendar("work-theirs", "Work")
	w.block("b1", "Paint the fence", at(1), at(2))
	w.write(other, "task", "task-b2", map[string]any{"title": "Their block"})
	w.write(other, "time_block", "b2", map[string]any{"task_id": "task-b2", "start": instant(at(3)), "end": instant(at(4)), "tz": "UTC"})
	w.runFor(testSub)
	w.runFor(other)

	for sub, account := range map[string]*fakes.GoogleAccount{testSub: mine, other: theirs} {
		rec := w.calendarRecord(sub)
		if rec["connected"].V != true || rec["calendar_id"].V != account.CalendarNamed(CalendarName) || rec["last_error"].V != nil {
			t.Fatalf("%s: %+v", sub, rec)
		}
		if !w.refreshWorks(w.storedToken(sub)) {
			t.Fatalf("%s's access was revoked", sub)
		}
	}
	if events := w.fake.Events(mine.CalendarNamed(CalendarName)); len(events) != 1 || events[0].Summary != "Paint the fence" {
		t.Fatalf("mine: %+v", events)
	}
	if events := w.fake.Events(theirs.CalendarNamed(CalendarName)); len(events) != 1 || events[0].Summary != "Their block" {
		t.Fatalf("theirs: %+v", events)
	}
	if _, ok := w.sources()["home-mine"]; !ok || len(w.sources()) != 1 {
		t.Fatalf("my sources: %v", w.sources())
	}
	if w.storedToken(testSub) == w.storedToken(other) {
		t.Fatal("one token for two people")
	}
}

// A Google account connects to one person: revoking it, by either, would end both, and each would make a Time blocks of
// their own in it. A second person is refused before anything is made there, and the first stays connected.
func TestASecondPersonCannotConnectAGoogleAccountSomeoneElseHas(t *testing.T) {
	w := newWorld(t)
	const other = "someone-else"
	w.connect(testSub)
	writes := w.fake.Writes()
	state, code := w.consentAs(other, googleAccount(testSub))
	if err := w.g.Finish(context.Background(), other, state, code); !errors.Is(err, api.ErrAccountTaken) {
		t.Fatalf("%v", err)
	}
	if w.fake.Writes() != writes {
		t.Fatal("made something in their Google")
	}
	if w.storedToken(other) != "" || w.calendarRecord(other)["connected"].V == true {
		t.Fatalf("connected: %+v", w.calendarRecord(other))
	}
	if !w.refreshWorks(w.storedToken(testSub)) || w.calendarRecord(testSub)["connected"].V != true {
		t.Fatal("the first person lost their connection")
	}
	if len(w.triggered) != 1 {
		t.Fatalf("runs started for %v", w.triggered)
	}

	// Once the first disconnects, it's free.
	if err := w.g.Disconnect(context.Background(), testSub); err != nil {
		t.Fatal(err)
	}
	w.connectAs(other, googleAccount(testSub))
	if w.calendarRecord(other)["connected"].V != true {
		t.Fatalf("%+v", w.calendarRecord(other))
	}
}

// Connecting again with another Google account frees the first for someone else.
func TestReconnectingToAnotherGoogleAccountFreesTheFirst(t *testing.T) {
	w := newWorld(t)
	w.connect(testSub)
	w.connectAs(testSub, "second@example.test")
	if got := w.conns.conns[testSub].Account; got != accountID("second@example.test") {
		t.Fatalf("account %s", got)
	}
	w.connectAs("someone-else", googleAccount(testSub))
}

// A consent racing another person's for the same Google account loses at the store, and takes back the calendar it made.
func TestALostRaceForAGoogleAccountTakesBackItsCalendar(t *testing.T) {
	w := newWorld(t)
	state, code := w.consent(testSub)
	// Someone else's consent lands between the check and the store.
	w.g.Connections = racingConnections{w.conns, func() {
		w.conns.holders[accountID(googleAccount(testSub))] = "someone-else"
	}}
	if err := w.g.Finish(context.Background(), testSub, state, code); !errors.Is(err, api.ErrAccountTaken) {
		t.Fatalf("%v", err)
	}
	if w.timeBlocks() != "" {
		t.Fatal("left a second Time blocks")
	}
}

type racingConnections struct {
	*memConnections
	before func()
}

func (r racingConnections) Put(ctx context.Context, conn connection, previous connection) error {
	r.before()
	return r.memConnections.Put(ctx, conn, previous)
}

func TestFinishRefusesBadStates(t *testing.T) {
	w := newWorld(t)
	ctx := context.Background()
	state, code := w.consent(testSub)

	tampered := func() string {
		payload, sig, _ := strings.Cut(state, ".")
		decoded, _ := base64.RawURLEncoding.DecodeString(payload)
		var claims map[string]any
		json.Unmarshal(decoded, &claims)
		claims["sub"] = "someone-else"
		forged, _ := json.Marshal(claims)
		return base64.RawURLEncoding.EncodeToString(forged) + "." + sig
	}()
	for name, bad := range map[string]string{"empty": "", "junk": "junk", "no signature": strings.SplitN(state, ".", 2)[0] + ".", "forged": tampered, "not base64": "%%%.%%%"} {
		if err := w.g.Finish(ctx, testSub, bad, code); !errors.Is(err, api.ErrInvalidState) {
			t.Errorf("%s: %v", name, err)
		}
	}
	if w.fake.Writes() != 0 {
		t.Fatal("Google called for a bad state")
	}

	// Signed with another key.
	other := newWorld(t)
	other.secrets.values[SecretState] = "another-key"
	foreign, _ := other.consent(testSub)
	if err := w.g.Finish(ctx, testSub, foreign, code); !errors.Is(err, api.ErrInvalidState) {
		t.Errorf("other key: %v", err)
	}

	// Short-lived.
	w.now = w.now.Add(StateTTL + time.Second)
	if err := w.g.Finish(ctx, testSub, state, code); !errors.Is(err, api.ErrInvalidState) {
		t.Errorf("expired: %v", err)
	}
	w.now = testNow

	// Single-use, and the failed tries above did not use it up.
	if err := w.g.Finish(ctx, testSub, state, code); err != nil {
		t.Fatalf("good state refused: %v", err)
	}
	if err := w.g.Finish(ctx, testSub, state, code); !errors.Is(err, api.ErrInvalidState) {
		t.Errorf("replayed: %v", err)
	}
}

func TestOnlyTheLatestConsentCounts(t *testing.T) {
	w := newWorld(t)
	first, code := w.consent(testSub)
	second, _ := w.consent(testSub)
	if err := w.g.Finish(context.Background(), testSub, first, code); !errors.Is(err, api.ErrInvalidState) {
		t.Fatalf("older state: %v", err)
	}
	if err := w.g.Finish(context.Background(), testSub, second, code); err != nil {
		t.Fatal(err)
	}
}

func TestFinishReportsAFailedExchangeWithoutStoringAnything(t *testing.T) {
	w := newWorld(t)
	state, _ := w.consent(testSub)
	err := w.g.Finish(context.Background(), testSub, state, "not-a-code")
	if err == nil || errors.Is(err, api.ErrInvalidState) {
		t.Fatalf("%v", err)
	}
	if w.storedToken(testSub) != "" {
		t.Fatal("stored a token")
	}
}

func TestFinishRefusesAGrantWithNoRefreshToken(t *testing.T) {
	w := newWorld(t)
	consentURL, err := w.g.Connect(context.Background(), testSub, testReturn)
	if err != nil {
		t.Fatal(err)
	}
	// The same consent, but with no offline access, so the code gets a working access token and nothing to keep.
	u, _ := url.Parse(consentURL)
	q := u.Query()
	state := q.Get("state")
	q.Del("access_type")
	u.RawQuery = q.Encode()
	client := &http.Client{CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	res, err := client.Get(u.String())
	if err != nil {
		t.Fatal(err)
	}
	res.Body.Close()
	loc, err := res.Location()
	if err != nil {
		t.Fatal(err)
	}
	if err := w.g.Finish(context.Background(), testSub, state, loc.Query().Get("code")); err == nil {
		t.Fatal("no error")
	}
	if _, stored := w.conns.conns[testSub]; stored {
		t.Fatal("stored an empty token")
	}
}

func TestAFinishStillSucceedsWhenTheFirstRunCannotStart(t *testing.T) {
	w := newWorld(t)
	w.trigger = errors.New("invoke failed")
	w.connect(testSub)
	if w.storedToken(testSub) == "" {
		t.Fatal("not connected")
	}
}

func TestRefreshOnlyRunsForAConnectedPerson(t *testing.T) {
	w := newWorld(t)
	ctx := context.Background()
	if err := w.g.Refresh(ctx, testSub); err != nil || w.triggers != 0 {
		t.Fatalf("nobody connected: %v %d", err, w.triggers)
	}
	w.connect(testSub)
	w.triggers, w.triggered = 0, nil
	if err := w.g.Refresh(ctx, "someone-else"); err != nil || w.triggers != 0 {
		t.Fatalf("another user: %v %d", err, w.triggers)
	}
	if err := w.g.Refresh(ctx, testSub); err != nil || !slices.Equal(w.triggered, []string{testSub}) {
		t.Fatalf("connected user: %v %v", err, w.triggered)
	}
	w.trigger = errors.New("invoke failed")
	if err := w.g.Refresh(ctx, testSub); err == nil {
		t.Fatal("failure to start swallowed")
	}
}

// refreshWorks reports whether Google still honours a refresh token.
func (w *world) refreshWorks(token string) bool {
	w.t.Helper()
	res, err := http.PostForm(w.srv.URL+"/token", url.Values{
		"grant_type": {"refresh_token"}, "refresh_token": {token}, "client_id": {"cid"}, "client_secret": {"secret"},
	})
	if err != nil {
		w.t.Fatal(err)
	}
	res.Body.Close()
	return res.StatusCode == http.StatusOK
}

func TestDisconnectRevokesAccessRemovesTimeBlocksAndShowsItUnconnected(t *testing.T) {
	w := newWorld(t)
	w.connect(testSub)
	w.block("b1", "Write the report", at(1), at(2))
	w.run()
	stored := w.storedToken(testSub)
	if err := w.g.Disconnect(context.Background(), testSub); err != nil {
		t.Fatal(err)
	}
	if w.timeBlocks() != "" {
		t.Fatal("Time blocks is still in Google")
	}
	if w.refreshWorks(stored) {
		t.Fatal("Google still honours the token")
	}
	if _, ok := w.conns.conns[testSub]; ok || len(w.conns.holders) != 0 {
		t.Fatal("token or account claim kept")
	}
	rec := w.calendarRecord(testSub)
	if rec["connected"].V != false || rec["calendar_id"].V != nil || len(rec["events"].V.([]any)) != 0 || rec["last_error"].V != nil {
		t.Fatalf("%+v", rec)
	}
	// Connecting again starts afresh.
	w.connect(testSub)
	if w.timeBlocks() == "" || w.calendarRecord(testSub)["connected"].V != true {
		t.Fatalf("%+v", w.calendarRecord(testSub))
	}
}

func TestDisconnectLeavesAnotherPersonsConnectionAlone(t *testing.T) {
	w := newWorld(t)
	w.connect(testSub)
	w.connect("someone-else")
	stored := w.storedToken(testSub)
	if err := w.g.Disconnect(context.Background(), "someone-else"); err != nil {
		t.Fatal(err)
	}
	if w.storedToken(testSub) != stored || w.timeBlocks() == "" || !w.refreshWorks(stored) {
		t.Fatal("another person's disconnect reached the connection")
	}
	if w.storedToken("someone-else") != "" || w.fake.Account(googleAccount("someone-else")).CalendarNamed(CalendarName) != "" {
		t.Fatal("their own connection stayed")
	}
}

// DeleteConnection is what deleting an account calls: it revokes, then deletes, and can run again.
func TestDeleteConnectionRevokesThenDeletesAndCanRunAgain(t *testing.T) {
	w := newWorld(t)
	ctx := context.Background()
	if err := w.g.DeleteConnection(ctx, testSub); err != nil {
		t.Fatalf("with no connection: %v", err)
	}
	w.connect(testSub)
	stored := w.storedToken(testSub)
	if err := w.g.DeleteConnection(ctx, testSub); err != nil {
		t.Fatal(err)
	}
	if w.refreshWorks(stored) || w.storedToken(testSub) != "" || w.timeBlocks() != "" {
		t.Fatal("token still honoured, kept, or Time blocks left")
	}
	if err := w.g.DeleteConnection(ctx, testSub); err != nil {
		t.Fatalf("again: %v", err)
	}
}

// A failure to delete leaves the token stored, so a second try still has it to revoke and delete.
func TestDeleteConnectionThatFailsCanBeTriedAgain(t *testing.T) {
	w := newWorld(t)
	ctx := context.Background()
	w.connect(testSub)
	w.conns.failing = errors.New("store down")
	if err := w.g.DeleteConnection(ctx, testSub); err == nil {
		t.Fatal("swallowed")
	}
	w.conns.failing = nil
	if err := w.g.DeleteConnection(ctx, testSub); err != nil || w.storedToken(testSub) != "" {
		t.Fatalf("second try: %v", err)
	}
}

// Deleting an account removes Time blocks from Google, as its screen says. A delete Google didn't answer, or asked to
// slow down for, must not lose the way back to it: Forget fails with the connection kept, so the deletion's next run
// still removes it.
func TestForgetThatCannotReachGoogleKeepsTheConnectionToTryAgain(t *testing.T) {
	for name, cut := range map[string]func(*world){
		"no answer":    func(w *world) { w.fake.Outage(fakes.GoogleOutage{Calls: 1}) },
		"5xx":          func(w *world) { w.fake.Outage(fakes.GoogleOutage{Calls: 1, Status: http.StatusServiceUnavailable}) },
		"rate limited": func(w *world) { w.fake.RateLimit(1) },
	} {
		t.Run(name, func(t *testing.T) {
			w := newWorld(t)
			ctx := context.Background()
			w.connect(testSub)
			stored := w.storedToken(testSub)
			cut(w)
			if err := w.g.Forget(ctx, testSub); err == nil {
				t.Fatal("forgot with Time blocks left in Google")
			}
			if w.storedToken(testSub) != stored || !w.refreshWorks(stored) {
				t.Fatal("the connection went with Time blocks still in Google")
			}
			if err := w.g.Forget(ctx, testSub); err != nil {
				t.Fatalf("again: %v", err)
			}
			if w.timeBlocks() != "" || w.storedToken(testSub) != "" || w.refreshWorks(stored) {
				t.Fatal("Time blocks left, or the token kept or still honoured")
			}
		})
	}
}

// Disconnecting while Google can't be reached, or asks to slow down, shows them unconnected at once. The connection is
// kept only to remove Time blocks: it's out of what counts as connected, and each scheduled run tries the removal again
// until Google answers, then revokes the access and deletes the connection.
func TestDisconnectThatCannotReachGoogleRemovesTimeBlocksOnALaterRun(t *testing.T) {
	for name, cut := range map[string]func(*world){
		"no answer":    func(w *world) { w.fake.Outage(fakes.GoogleOutage{Calls: 1}) },
		"5xx":          func(w *world) { w.fake.Outage(fakes.GoogleOutage{Calls: 1, Status: http.StatusServiceUnavailable}) },
		"rate limited": func(w *world) { w.fake.RateLimit(1) },
	} {
		t.Run(name, func(t *testing.T) {
			w := newWorld(t)
			ctx := context.Background()
			w.connect(testSub)
			w.block("b1", "Write the report", at(1), at(2))
			w.run()
			stored := w.storedToken(testSub)
			cut(w)
			if err := w.g.Disconnect(ctx, testSub); err != nil {
				t.Fatal(err)
			}
			rec := w.calendarRecord(testSub)
			if rec["connected"].V != false || len(rec["events"].V.([]any)) != 0 || rec["last_error"].V != nil {
				t.Fatalf("not shown unconnected: %+v", rec)
			}
			if w.timeBlocks() == "" || w.storedToken(testSub) != stored || !w.refreshWorks(stored) {
				t.Fatal("the connection went with Time blocks still in Google")
			}
			if has, err := w.conns.Has(ctx, testSub); has || err != nil {
				t.Fatalf("still counts as connected: %v", err)
			}
			if err := w.g.Wake(ctx, []string{testSub}, "req-2"); err != nil || len(w.queued) != 0 {
				t.Fatalf("an edit woke a run: %+v %v", w.queued, err)
			}
			if err := w.g.Dispatch(ctx, "schedule", "req-3"); err != nil || len(w.queued) != 1 || w.queued[0].Sub != testSub {
				t.Fatalf("left out of the schedule: %+v %v", w.queued, err)
			}
			w.run()
			if w.timeBlocks() != "" || w.storedToken(testSub) != "" || w.refreshWorks(stored) {
				t.Fatal("Time blocks left, or the token kept or still honoured")
			}
			if rec := w.calendarRecord(testSub); rec["connected"].V != false || rec["calendar_id"].V != nil {
				t.Fatalf("%+v", rec)
			}
			lines := w.linesFor(testSub)
			if line := lines[len(lines)-1]; line["outcome"] != "disconnecting" || line["CalendarRunFailures"] != float64(0) {
				t.Fatalf("%+v", line)
			}
		})
	}
}

// Connecting again before the removal is done keeps Time blocks, and its runs mirror the plan as usual.
func TestReconnectingWhileARemovalWaitsKeepsTimeBlocks(t *testing.T) {
	w := newWorld(t)
	ctx := context.Background()
	w.connect(testSub)
	w.block("b1", "Write the report", at(1), at(2))
	w.run()
	calendarID := w.timeBlocks()
	w.fake.Outage(fakes.GoogleOutage{Calls: 1})
	if err := w.g.Disconnect(ctx, testSub); err != nil {
		t.Fatal(err)
	}
	w.connect(testSub)
	w.run()
	if w.timeBlocks() != calendarID || w.storedToken(testSub) == "" || w.eventFor("b1") == nil {
		t.Fatal("the removal reached the new connection")
	}
	if has, _ := w.conns.Has(ctx, testSub); !has || w.calendarRecord(testSub)["connected"].V != true {
		t.Fatalf("%+v", w.calendarRecord(testSub))
	}
}

func TestDisconnectStillDisconnectsWhenGoogleAccessIsAlreadyGone(t *testing.T) {
	w := newWorld(t)
	w.connect(testSub)
	w.fake.Revoke()
	if err := w.g.Disconnect(context.Background(), testSub); err != nil {
		t.Fatal(err)
	}
	if w.storedToken(testSub) != "" || w.calendarRecord(testSub)["connected"].V != false {
		t.Fatalf("%+v", w.calendarRecord(testSub))
	}
}

var _ api.Calendar = (*Google)(nil)

// Forget is what deleting an account calls (account.Google): DeleteConnection's revoke and delete, the account's claim
// released, and no record written, since the deletion removes them all. Its log line counts, and never says who.
func TestForgetEndsTheConnectionWithoutWritingOrNamingAnyone(t *testing.T) {
	w := newWorld(t)
	ctx := context.Background()
	if err := w.g.Forget(ctx, testSub); err != nil {
		t.Fatalf("with nothing to forget: %v", err)
	}
	w.connect(testSub)
	w.connect("someone-else")
	stored := w.storedToken(testSub)
	before := w.calendarRecord(testSub)["connected"]
	if err := w.g.Forget(ctx, testSub); err != nil {
		t.Fatal(err)
	}
	if w.refreshWorks(stored) || w.storedToken(testSub) != "" || w.timeBlocks() != "" {
		t.Fatal("token still honoured, kept, or Time blocks left")
	}
	if w.conns.holders[accountID(googleAccount(testSub))] != "" {
		t.Fatal("the Google account is still claimed")
	}
	if w.calendarRecord(testSub)["connected"] != before {
		t.Fatal("wrote the calendar record")
	}
	if w.storedToken("someone-else") == "" {
		t.Fatal("forgot someone else")
	}
	lines := w.logLines("calendar_forget")
	if len(lines) != 1 || lines[0]["user"] != nil {
		t.Fatalf("%s", w.logs)
	}
	if err := w.g.Forget(ctx, testSub); err != nil {
		t.Fatalf("again: %v", err)
	}
}

// The deletion's interface, which *gcal.Google is passed as.
var _ interface {
	Forget(ctx context.Context, sub string) error
} = (*Google)(nil)

// copyHome connects, gives the person a Home calendar with a meeting in it, and runs, so the app holds the calendar's
// name and the meeting's title.
func copyHome(t *testing.T) *world {
	t.Helper()
	w := newWorld(t)
	w.connect(testSub)
	w.fake.AddCalendar("home@example.test", "Home")
	w.fake.AddEvent("home@example.test", &calendar.Event{
		Summary: "Dentist with Sam",
		Start:   &calendar.EventDateTime{DateTime: at(3).Format(time.RFC3339)},
		End:     &calendar.EventDateTime{DateTime: at(4).Format(time.RFC3339)},
	})
	w.run()
	if home := w.sources()["home@example.test"]; home["name"].V != "Home" || home["deleted_at"].V != nil || len(w.storedEvents()) != 1 {
		t.Fatalf("not copied: %+v, %v", home, w.storedEvents())
	}
	return w
}

// What the app copied from Google goes with the connection (docs/retention.md): the events at once, and the calendars,
// which hold their names, as deleted records, which go after the deleted period as anything deleted does.
func expectCopiesDropped(t *testing.T, w *world) {
	t.Helper()
	if events := w.storedEvents(); len(events) != 0 {
		t.Fatalf("events kept: %v", events)
	}
	if home := w.sources()["home@example.test"]; home["deleted_at"].V != instant(w.now) {
		t.Fatalf("calendar kept: %+v", home)
	}
}

func TestDisconnectDeletesTheCopiedEventsAndCalendars(t *testing.T) {
	w := copyHome(t)
	w.write(testSub, "calendar_source", EventID("home@example.test"), map[string]any{"mode": "ignore"})
	w.now = w.now.Add(time.Minute)
	if err := w.g.Disconnect(context.Background(), testSub); err != nil {
		t.Fatal(err)
	}
	expectCopiesDropped(t, w)

	// Connecting again within the deleted period brings the calendar back as the person left it.
	w.now = w.now.Add(time.Minute)
	w.connect(testSub)
	w.run()
	if home := w.sources()["home@example.test"]; home["deleted_at"].V != nil || home["mode"].V != "ignore" {
		t.Fatalf("%+v", home)
	}
}

func TestAccessRemovedAtGoogleDeletesTheCopiedEventsAndCalendars(t *testing.T) {
	w := copyHome(t)
	w.fake.Revoke()
	w.now = w.now.Add(time.Minute)
	w.run()
	if rec := w.calendarRecord(testSub); rec["last_error"].V != ErrorRevoked {
		t.Fatalf("%+v", rec)
	}
	expectCopiesDropped(t, w)
}

func TestAnUnreadableConnectionDeletesTheCopiedEventsAndCalendars(t *testing.T) {
	w := copyHome(t)
	w.conns.unreadable = map[string]bool{testSub: true}
	w.now = w.now.Add(time.Minute)
	w.run()
	expectCopiesDropped(t, w)
}

func FuzzVerifyState(f *testing.F) {
	for _, raw := range []string{"", "junk", "e30.", "%%%.%%%", "a.b.c", "eyJzdWIiOiJzb21lb25lLWVsc2UifQ.x"} {
		f.Add(testSub, "n1", int64(StateTTL/time.Second), uint16(65535), byte(0), raw)
	}
	for _, shift := range []int64{-1, 0, 1, int64(StateTTL / time.Second), math.MaxInt64, math.MinInt64} {
		f.Add(testSub, "n1", shift, uint16(65535), byte(0), "")
	}
	f.Add(testSub, "", int64(60), uint16(65535), byte(0), "")
	f.Add("\xff", "n1", int64(60), uint16(65535), byte(0), "")
	f.Add(testSub, "\xff", int64(60), uint16(65535), byte(0), "")
	f.Add("", "n1", int64(60), uint16(65535), byte(0), "")
	f.Add(testSub, "n1", int64(60), uint16(0), byte('x'), "")
	f.Add(testSub, "n1", int64(60), uint16(40), byte('.'), "")
	f.Add(testSub, "n1", int64(60), uint16(80), byte('A'), "")
	now := time.Unix(1800000000, 0)
	f.Fuzz(func(t *testing.T, sub, nonce string, expShift int64, pos uint16, b byte, raw string) {
		ctx := context.Background()
		states := memStates{}
		g := &Google{Secrets: &memSecrets{values: map[string]string{SecretState: "state-key"}}, States: states, Now: func() time.Time { return now }}
		exp := now.Unix() + expShift // may wrap, as the code compares it
		states.Put(ctx, sub, nonce)
		claims, _ := json.Marshal(stateClaims{sub, nonce, exp, testReturn})
		payload := base64.RawURLEncoding.EncodeToString(claims)
		genuine := payload + "." + signState("state-key", payload)
		acceptable := sub != "" && nonce != "" && utf8.ValidString(sub) && utf8.ValidString(nonce) && exp >= now.Unix()

		state := genuine
		if raw != "" {
			state = raw
		} else if int(pos) < len(genuine) && genuine[pos] != b {
			state = genuine[:pos] + string([]byte{b}) + genuine[pos+1:]
		}
		got, err := g.verifyState(ctx, state)
		if state == genuine && acceptable {
			if err != nil || got != sub {
				t.Fatalf("the genuine state: %q %v", got, err)
			}
			if _, err := g.verifyState(ctx, genuine); !errors.Is(err, api.ErrInvalidState) {
				t.Fatalf("used twice: %v", err)
			}
			return
		}
		if !errors.Is(err, api.ErrInvalidState) {
			t.Fatalf("%q accepted as %q, %v", state, got, err)
		}
		// A refused state cancels nothing, so the genuine one still works, once.
		if states[sub] != nonce {
			t.Fatalf("stored nonce %q, want %q", states[sub], nonce)
		}
		if acceptable {
			if got, err := g.verifyState(ctx, genuine); err != nil || got != sub {
				t.Fatalf("the genuine state after a refused one: %q %v", got, err)
			}
			if _, err := g.verifyState(ctx, genuine); !errors.Is(err, api.ErrInvalidState) {
				t.Fatalf("used twice: %v", err)
			}
		}
	})
}
