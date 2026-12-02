package api

import (
	"bytes"
	"compress/gzip"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http/httptest"
	"reflect"
	"strings"
	"testing"
	"time"

	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/aws/retry"
	"github.com/aws/aws-sdk-go-v2/service/dynamodb/types"

	"github.com/BSchrift/open-multiscale-planning/backend/internal/obs"
	"github.com/BSchrift/open-multiscale-planning/backend/internal/sync"
)

var testNow = time.UnixMilli(1800000000000)

const testSub = "user-sub-1"

type fakeSyncer struct {
	sub         string
	cursor      int64
	changes     []sync.Change
	expiryReset bool
	res         sync.Response
	stats       sync.Stats
	err         error
}

func (f *fakeSyncer) Sync(_ context.Context, sub string, req sync.Request) (sync.Response, sync.Stats, error) {
	f.sub, f.cursor, f.changes, f.expiryReset = sub, req.Cursor, req.Changes, req.ExpiryReset
	return f.res, f.stats, f.err
}

type fakeCalendar struct {
	sub, state, code string
	url              string
	disconnected     bool
	notified         []Notification
	err              error
}

func (f *fakeCalendar) Notify(_ context.Context, n Notification) error {
	f.notified = append(f.notified, n)
	return f.err
}

func (f *fakeCalendar) Connect(_ context.Context, sub string) (string, error) {
	f.sub = sub
	return f.url, f.err
}

func (f *fakeCalendar) Callback(_ context.Context, state, code string) error {
	f.state, f.code = state, code
	return f.err
}

func (f *fakeCalendar) Refresh(_ context.Context, sub string) error {
	f.sub = sub
	return f.err
}

func (f *fakeCalendar) Disconnect(_ context.Context, sub string) error {
	f.sub, f.disconnected = sub, true
	return f.err
}

func newServer(syncer Syncer, calendar Calendar) (*Server, *bytes.Buffer) {
	var logs bytes.Buffer
	return &Server{
		Sync: syncer, Calendar: calendar, Log: obs.NewLogger(&logs), Env: "staging",
		Now: func() time.Time { return testNow },
	}, &logs
}

func do(s *Server, method, target, body, sub string) *httptest.ResponseRecorder {
	req := httptest.NewRequest(method, target, strings.NewReader(body))
	if sub != "" {
		req = req.WithContext(WithSub(req.Context(), sub))
	}
	rec := httptest.NewRecorder()
	s.Handler().ServeHTTP(rec, req)
	return rec
}

func logLine(t *testing.T, logs *bytes.Buffer) map[string]any {
	t.Helper()
	var line map[string]any
	if err := json.Unmarshal(logs.Bytes(), &line); err != nil {
		t.Fatalf("log %q: %v", logs.String(), err)
	}
	return line
}

const goodBody = `{"cursor":3,"changes":[{"type":"task","id":"r1","fields":{"title":{"v":"Write the report","c":"1800000000000-000000-a"}}}]}`

func TestSyncPassesTheTokenSubAndReturnsTheResponse(t *testing.T) {
	syncer := &fakeSyncer{res: sync.Response{Cursor: 9, Changes: []sync.Change{}}}
	s, _ := newServer(syncer, nil)
	// A user id in the body is ignored: the token decides whose data this is.
	rec := do(s, "POST", "/sync", `{"sub":"someone-else","user":"someone-else",`+goodBody[1:], testSub)
	if rec.Code != 200 {
		t.Fatalf("%d %s", rec.Code, rec.Body)
	}
	if syncer.sub != testSub || syncer.cursor != 3 || len(syncer.changes) != 1 {
		t.Fatalf("%+v", syncer)
	}
	if got := strings.TrimSpace(rec.Body.String()); got != `{"cursor":9,"more":false,"changes":[]}` {
		t.Fatalf("body %s", got)
	}
	if rec.Header().Get("Content-Type") != "application/json" {
		t.Fatalf("headers %v", rec.Header())
	}
}

// A page of a first sync is up to 2 MB of JSON, which gzip makes about eight times smaller.
func TestSyncGzipsAResponseOver1KBWhenAsked(t *testing.T) {
	changes := make([]sync.Change, 50)
	for i := range changes {
		changes[i] = sync.Change{Type: "task", ID: fmt.Sprintf("r%02d", i), Fields: sync.Fields{"title": {V: "Paint the fence", C: "1800000000000-000000-a"}}}
	}
	large := sync.Response{Cursor: 50, Changes: changes}
	small := sync.Response{Cursor: 9, Changes: []sync.Change{}}
	for _, c := range []struct {
		name           string
		res            sync.Response
		acceptEncoding string
		gzipped        bool
	}{
		{"asked", large, "gzip, deflate, br", true},
		{"asked alone, in any case", large, "GZIP", true},
		{"not asked", large, "", false},
		{"asked for something else", large, "br", false},
		{"refused", large, "gzip;q=0, br", false},
		{"too small to be worth it", small, "gzip", false},
	} {
		t.Run(c.name, func(t *testing.T) {
			s, _ := newServer(&fakeSyncer{res: c.res}, nil)
			req := httptest.NewRequest("POST", "/sync", strings.NewReader(goodBody))
			req = req.WithContext(WithSub(req.Context(), testSub))
			if c.acceptEncoding != "" {
				req.Header.Set("Accept-Encoding", c.acceptEncoding)
			}
			rec := httptest.NewRecorder()
			s.Handler().ServeHTTP(rec, req)
			if rec.Code != 200 || rec.Header().Get("Content-Type") != "application/json" || rec.Header().Get("Vary") != "Accept-Encoding" {
				t.Fatalf("%d %v", rec.Code, rec.Header())
			}
			body := rec.Body.Bytes()
			if got := rec.Header().Get("Content-Encoding") == "gzip"; got != c.gzipped {
				t.Fatalf("gzipped %v, want %v", got, c.gzipped)
			}
			if c.gzipped {
				zr, err := gzip.NewReader(bytes.NewReader(body))
				if err != nil {
					t.Fatal(err)
				}
				if body, err = io.ReadAll(zr); err != nil {
					t.Fatal(err)
				}
			}
			var got sync.Response
			if err := json.Unmarshal(body, &got); err != nil || got.Cursor != c.res.Cursor || len(got.Changes) != len(c.res.Changes) {
				t.Fatalf("%+v %v", got, err)
			}
		})
	}
}

func TestAnExpiryResetPassesThroughAndIsLogged(t *testing.T) {
	syncer := &fakeSyncer{res: sync.Response{Changes: []sync.Change{}, Reset: sync.ResetExpired}, stats: sync.Stats{ExpiryReset: true, Dropped: 2}}
	s, logs := newServer(syncer, nil)
	rec := do(s, "POST", "/sync", `{"cursor":3,"changes":[],"expiry_reset":true}`, testSub)
	if rec.Code != 200 || !syncer.expiryReset {
		t.Fatalf("%d %+v", rec.Code, syncer)
	}
	if got := strings.TrimSpace(rec.Body.String()); got != `{"cursor":0,"more":false,"changes":[],"reset":"expired"}` {
		t.Fatalf("body %s", got)
	}
	line := logLine(t, logs)
	if line["reset"] != "expired" || line["dropped"] != float64(2) {
		t.Fatalf("%v", line)
	}
	// An app from before retention sends no flag.
	do(s, "POST", "/sync", goodBody, testSub)
	if syncer.expiryReset {
		t.Fatal("the flag was assumed")
	}
}

func TestProtectedRoutesRefuseWithoutASub(t *testing.T) {
	s, _ := newServer(&fakeSyncer{}, &fakeCalendar{})
	for _, target := range []string{"/sync", "/calendar/connect", "/calendar/refresh", "/calendar/disconnect"} {
		if rec := do(s, "POST", target, "{}", ""); rec.Code != 401 {
			t.Errorf("%s: %d", target, rec.Code)
		}
	}
}

func TestSyncRejectionsCarryTheCode(t *testing.T) {
	s, logs := newServer(&fakeSyncer{}, nil)
	rec := do(s, "POST", "/sync", `{"changes":[{"type":"task","id":"r1","fields":{"t":{"v":1,"c":"9999999999999-000000-a"}}}]}`, testSub)
	if rec.Code != 400 || strings.TrimSpace(rec.Body.String()) != `{"error":"clock_ahead"}` {
		t.Fatalf("%d %s", rec.Code, rec.Body)
	}
	line := logLine(t, logs)
	if line["error_type"] != "clock_ahead" || line["SyncRequestsRejected"] != float64(1) {
		t.Fatalf("%v", line)
	}
}

func TestSyncRejectsAnOversizedBody(t *testing.T) {
	s, logs := newServer(&fakeSyncer{}, nil)
	rec := do(s, "POST", "/sync", `{"pad":"`+strings.Repeat("x", sync.MaxBodyBytes)+`"}`, testSub)
	if rec.Code != 413 || strings.TrimSpace(rec.Body.String()) != `{"error":"request_too_large"}` {
		t.Fatalf("%d %.100s", rec.Code, rec.Body)
	}
	if logLine(t, logs)["SyncRequestsRejected"] != float64(1) {
		t.Fatal("not counted as rejected")
	}
}

func TestSyncErrors(t *testing.T) {
	for name, c := range map[string]struct {
		err      error
		status   int
		code     string
		logged   string
		rejected float64
	}{
		// A conflict is a designed "send it again", not a server fault, so it stays out of the 5xx alarm and isn't a
		// rejection either.
		"conflict":    {sync.ErrConflict, 409, "conflict", "conflict", 0},
		"merged size": {&sync.Rejection{Status: 413, Code: "record_too_large"}, 413, "record_too_large", "record_too_large", 1},
		"anything":    {errors.New("secret detail"), 500, "internal", "internal", 0},
	} {
		t.Run(name, func(t *testing.T) {
			s, logs := newServer(&fakeSyncer{err: c.err}, nil)
			rec := do(s, "POST", "/sync", goodBody, testSub)
			want, _ := json.Marshal(map[string]string{"error": c.code})
			if rec.Code != c.status || strings.TrimSpace(rec.Body.String()) != string(want) {
				t.Fatalf("%d %s", rec.Code, rec.Body)
			}
			if got := logLine(t, logs)["error_type"]; got != c.logged {
				t.Fatalf("error_type %v", got)
			}
			if got := logLine(t, logs)["SyncRequestsRejected"]; got != c.rejected {
				t.Fatalf("SyncRequestsRejected %v", got)
			}
			if strings.Contains(logs.String(), "secret detail") || strings.Contains(rec.Body.String(), "secret detail") {
				t.Fatal("an error's text escaped")
			}
		})
	}
}

// A 500 has to be told apart from the logs alone, so its line carries the AWS error's code, a cancelled transaction's
// reason codes and the SDK's tries. Never the messages, which can quote the request.
func TestAnInternalErrorLogsItsAWSCodes(t *testing.T) {
	const marker = "MARKER-do-not-log"
	for name, c := range map[string]struct {
		err  error
		want map[string]any
	}{
		"after the SDK's tries": {
			fmt.Errorf("sync: write: %w", &retry.MaxAttemptsError{Attempt: 3, Err: &types.ThrottlingException{Message: aws.String(marker)}}),
			map[string]any{"aws_error": "ThrottlingException", "aws_attempts": float64(3)},
		},
		"a cancelled transaction": {
			fmt.Errorf("sync: write: %w", &types.TransactionCanceledException{Message: aws.String(marker), CancellationReasons: []types.CancellationReason{
				{Code: aws.String("None")}, {Code: aws.String("ValidationError"), Message: aws.String(marker)},
			}}),
			map[string]any{"aws_error": "TransactionCanceledException", "cancellation_reasons": []any{"None", "ValidationError"}},
		},
		"not from AWS": {errors.New(marker), map[string]any{}},
	} {
		t.Run(name, func(t *testing.T) {
			s, logs := newServer(&fakeSyncer{err: c.err}, nil)
			if rec := do(s, "POST", "/sync", goodBody, testSub); rec.Code != 500 {
				t.Fatalf("%d", rec.Code)
			}
			line := logLine(t, logs)
			for _, key := range []string{"aws_error", "aws_attempts", "cancellation_reasons"} {
				if want, ok := c.want[key]; !reflect.DeepEqual(line[key], want) || ok != (line[key] != nil) {
					t.Errorf("%s: got %v, want %v", key, line[key], want)
				}
			}
			if strings.Contains(logs.String(), marker) {
				t.Fatalf("leak: %s", logs)
			}
		})
	}
}

func TestSyncLogLine(t *testing.T) {
	syncer := &fakeSyncer{
		res:   sync.Response{Cursor: 9, Changes: []sync.Change{}},
		stats: sync.Stats{Merged: 2, Retries: 1, Pulled: 4},
	}
	s, logs := newServer(syncer, nil)
	req := httptest.NewRequest("POST", "/sync", strings.NewReader(goodBody))
	req = req.WithContext(WithRequestID(WithSub(req.Context(), testSub), "req-1"))
	s.Handler().ServeHTTP(httptest.NewRecorder(), req)

	if strings.Count(logs.String(), "\n") != 1 {
		t.Fatalf("want one line: %s", logs)
	}
	line := logLine(t, logs)
	for key, want := range map[string]any{
		"msg": "request", "request_id": "req-1", "route": "POST /sync", "status": float64(200), "user": obs.HashSub(testSub),
		"changes": float64(1), "pulled": float64(4),
		"SyncRecordsMerged": float64(2), "SyncConflictRetries": float64(1), "SyncRequestsRejected": float64(0),
	} {
		if line[key] != want {
			t.Errorf("%s: got %v, want %v", key, line[key], want)
		}
	}
	if _, ok := line["duration_ms"]; !ok {
		t.Error("no duration")
	}
	aws := line["_aws"].(map[string]any)["CloudWatchMetrics"].([]any)[0].(map[string]any)
	if aws["Namespace"] != "Multiscale/staging" || len(aws["Metrics"].([]any)) != 3 {
		t.Fatalf("%v", aws)
	}
}

// A sync that wrote carries the user's item collection size, whose Maximum is the largest user's. One that wrote
// nothing has no size to report, so it declares none, rather than a 0 that would look like an empty collection.
func TestSyncThatWroteLogsTheItemCollectionSize(t *testing.T) {
	for name, c := range map[string]struct {
		stats   sync.Stats
		metrics int
	}{
		"wrote":   {sync.Stats{Merged: 2, ItemCollectionGB: 3}, 4},
		"nothing": {sync.Stats{}, 3},
	} {
		t.Run(name, func(t *testing.T) {
			s, logs := newServer(&fakeSyncer{res: sync.Response{Changes: []sync.Change{}}, stats: c.stats}, nil)
			if rec := do(s, "POST", "/sync", goodBody, testSub); rec.Code != 200 {
				t.Fatalf("%d", rec.Code)
			}
			line := logLine(t, logs)
			size, reported := line["ItemCollectionSizeGB"]
			if c.stats.ItemCollectionGB > 0 && size != c.stats.ItemCollectionGB || c.stats.ItemCollectionGB == 0 && reported {
				t.Fatalf("size %v", size)
			}
			declared := line["_aws"].(map[string]any)["CloudWatchMetrics"].([]any)[0].(map[string]any)["Metrics"].([]any)
			if len(declared) != c.metrics {
				t.Fatalf("declared %v", declared)
			}
			if !reported {
				return
			}
			if m := declared[len(declared)-1].(map[string]any); m["Name"] != "ItemCollectionSizeGB" || m["Unit"] != "Gigabytes" {
				t.Fatalf("declared %v", m)
			}
			if line["user"] != obs.HashSub(testSub) {
				t.Fatalf("user %v", line["user"])
			}
		})
	}
}

func TestLogsNeverCarryValuesTitlesOrTokens(t *testing.T) {
	const marker = "MARKER-do-not-log"
	bodies := map[string]string{
		"accepted":      `{"changes":[{"type":"task","id":"` + marker + `","fields":{"` + marker + `":{"v":"` + marker + `","c":"1800000000000-000000-` + marker + `"}}}]}`,
		"bad type":      `{"changes":[{"type":"` + marker + `","id":"a","fields":{}}]}`,
		"bad clock":     `{"changes":[{"type":"task","id":"a","fields":{"t":{"v":"` + marker + `","c":"` + marker + `"}}}]}`,
		"not even json": marker,
	}
	for name, body := range bodies {
		t.Run(name, func(t *testing.T) {
			s, logs := newServer(&fakeSyncer{err: errors.New(marker)}, nil)
			req := httptest.NewRequest("POST", "/sync?token="+marker, strings.NewReader(body))
			req.Header.Set("Authorization", "Bearer "+marker)
			req = req.WithContext(WithSub(req.Context(), marker))
			s.Handler().ServeHTTP(httptest.NewRecorder(), req)
			if logs.Len() == 0 {
				t.Fatal("no log line")
			}
			if strings.Contains(logs.String(), marker) {
				t.Fatalf("leak: %s", logs)
			}
		})
	}
}

func TestCalendarConnect(t *testing.T) {
	calendar := &fakeCalendar{url: "https://consent.example.test/start"}
	s, _ := newServer(&fakeSyncer{}, calendar)
	rec := do(s, "POST", "/calendar/connect", "", testSub)
	if rec.Code != 200 || strings.TrimSpace(rec.Body.String()) != `{"url":"https://consent.example.test/start"}` {
		t.Fatalf("%d %s", rec.Code, rec.Body)
	}
	if calendar.sub != testSub {
		t.Fatalf("sub %q", calendar.sub)
	}
}

func TestCalendarRefresh(t *testing.T) {
	calendar := &fakeCalendar{}
	s, _ := newServer(&fakeSyncer{}, calendar)
	if rec := do(s, "POST", "/calendar/refresh", "", testSub); rec.Code != 204 || calendar.sub != testSub {
		t.Fatalf("%d %q", rec.Code, calendar.sub)
	}
}

func TestCalendarDisconnect(t *testing.T) {
	calendar := &fakeCalendar{}
	s, _ := newServer(&fakeSyncer{}, calendar)
	if rec := do(s, "POST", "/calendar/disconnect", "", testSub); rec.Code != 204 || calendar.sub != testSub || !calendar.disconnected {
		t.Fatalf("%d %+v", rec.Code, calendar)
	}
}

func TestCalendarNotifyNeedsNoTokenAndAnswersAlikeTakenOrNot(t *testing.T) {
	calendar := &fakeCalendar{}
	s, logs := newServer(&fakeSyncer{}, calendar)
	req := httptest.NewRequest("POST", "/calendar/notify", strings.NewReader("ignored"))
	req.Header.Set("X-Goog-Channel-ID", "chan-1")
	req.Header.Set("X-Goog-Channel-Token", "channel-token")
	req.Header.Set("X-Goog-Resource-ID", "res-1")
	req.Header.Set("X-Goog-Resource-State", "exists")
	req.Header.Set("X-Goog-Message-Number", "7")
	rec := httptest.NewRecorder()
	s.Handler().ServeHTTP(rec, req)
	want := Notification{ChannelID: "chan-1", Token: "channel-token", ResourceID: "res-1", State: "exists", MessageNumber: "7"}
	if rec.Code != 200 || rec.Body.Len() != 0 || len(calendar.notified) != 1 || calendar.notified[0] != want {
		t.Fatalf("%d %q %+v", rec.Code, rec.Body, calendar.notified)
	}
	if strings.Contains(logs.String(), "channel-token") {
		t.Fatalf("leak: %s", logs)
	}
	// One it couldn't check or queue is a 500, which Google sends again.
	calendar.err = errors.New("table unreachable")
	if rec := do(s, "POST", "/calendar/notify", "", ""); rec.Code != 500 || rec.Body.Len() != 0 {
		t.Fatalf("%d %q", rec.Code, rec.Body)
	}
}

func TestCalendarCallbackNeedsNoTokenAndChecksItsInput(t *testing.T) {
	calendar := &fakeCalendar{}
	s, logs := newServer(&fakeSyncer{}, calendar)
	rec := do(s, "GET", "/calendar/callback?state=signed-state&code=google-code", "", "")
	if rec.Code != 200 || calendar.state != "signed-state" || calendar.code != "google-code" {
		t.Fatalf("%d %+v", rec.Code, calendar)
	}
	if strings.Contains(logs.String(), "google-code") || strings.Contains(logs.String(), "signed-state") {
		t.Fatalf("leak: %s", logs)
	}
	for _, target := range []string{"/calendar/callback", "/calendar/callback?state=s", "/calendar/callback?code=c", "/calendar/callback?state=s&error=access_denied"} {
		if rec := do(s, "GET", target, "", ""); rec.Code != 400 {
			t.Errorf("%s: %d", target, rec.Code)
		}
	}
}

func TestCalendarCallbackErrors(t *testing.T) {
	cases := map[string]struct {
		err    error
		status int
	}{
		"forged state":          {ErrInvalidState, 400},
		"google down":           {errors.New("upstream"), 502},
		"account taken":         {ErrAccountTaken, 409},
		"a permission unticked": {ErrScopesMissing, 400},
	}
	for name, c := range cases {
		t.Run(name, func(t *testing.T) {
			s, _ := newServer(&fakeSyncer{}, &fakeCalendar{err: c.err})
			if rec := do(s, "GET", "/calendar/callback?state=s&code=c", "", ""); rec.Code != c.status {
				t.Fatalf("%d", rec.Code)
			}
		})
	}
}

// A Google account someone else connected is refused in words that say what to do.
func TestCalendarCallbackSaysWhenTheGoogleAccountIsTaken(t *testing.T) {
	s, _ := newServer(&fakeSyncer{}, &fakeCalendar{err: ErrAccountTaken})
	rec := do(s, "GET", "/calendar/callback?state=s&code=c", "", "")
	if !strings.Contains(rec.Body.String(), "This Google account is connected to another Multiscale account. Disconnect it there, or connect a different Google account.") {
		t.Fatalf("%s", rec.Body)
	}
}

func TestCalendarFailuresAndAbsence(t *testing.T) {
	s, logs := newServer(&fakeSyncer{}, &fakeCalendar{err: errors.New("secret detail")})
	for _, target := range []string{"/calendar/connect", "/calendar/refresh", "/calendar/disconnect"} {
		if rec := do(s, "POST", target, "", testSub); rec.Code != 502 || strings.Contains(rec.Body.String(), "secret") {
			t.Errorf("%s: %d %s", target, rec.Code, rec.Body)
		}
	}
	if strings.Contains(logs.String(), "secret detail") {
		t.Fatalf("leak: %s", logs)
	}

	bare, _ := newServer(&fakeSyncer{}, nil)
	for method, target := range map[string]string{"POST": "/calendar/connect", "GET": "/calendar/callback?state=s&code=c"} {
		sub := testSub
		if rec := do(bare, method, target, "", sub); rec.Code != 501 {
			t.Errorf("%s: %d", target, rec.Code)
		}
	}
}

func TestUnknownRoutesAndMethods(t *testing.T) {
	s, _ := newServer(&fakeSyncer{}, nil)
	if rec := do(s, "GET", "/nope", "", testSub); rec.Code != 404 {
		t.Errorf("unknown route: %d", rec.Code)
	}
	if rec := do(s, "GET", "/sync", "", testSub); rec.Code != 405 {
		t.Errorf("wrong method: %d", rec.Code)
	}
}
