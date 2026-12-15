package api

import (
	"encoding/json"
	"errors"
	"net/url"
	"slices"
	"strings"
	"testing"
	"time"
)

// The delete body comes from any signed-in client, and the gate before it is all that stands between a request and a
// deleted account.
func FuzzAccountDelete(f *testing.F) {
	confirm := `{"confirm":"DELETE","sub":"user-sub-1"}`
	maxAge := int64(maxSignInAge / time.Second)
	for _, body := range []string{
		confirm, `{"CONFIRM":"DELETE","SUB":"user-sub-1"}`, `{"confirm":"DELETE","confirm":"x","sub":"user-sub-1"}`, `{"confirm":"delete"}`,
		`{"confirm":"DELETE","sub":"someone-else"}`, `{"confirm":"DELETE"}`, `{}`, `null`, `[]`, confirm + " trailing",
		confirm + strings.Repeat(" ", maxFilesBodyBytes-len(confirm)), confirm + strings.Repeat(" ", maxFilesBodyBytes+1-len(confirm)),
	} {
		f.Add([]byte(body), int64(0))
	}
	for _, age := range []int64{maxAge, maxAge + 1, -60, 30 * 24 * 60 * 60} {
		f.Add([]byte(confirm), age)
	}

	const day = 24 * 60 * 60
	f.Fuzz(func(t *testing.T, body []byte, ageSec int64) {
		// From a day ahead, a clock running fast, to thirty days ago.
		if ageSec < 0 {
			ageSec = -(ageSec + 1)
		}
		ageSec = ageSec%(31*day+1) - day
		a := &fakeAccount{deleted: map[string]bool{}}
		s := accountServer(a)
		signedIn := testNow.Add(-time.Duration(ageSec) * time.Second)
		rec := signedInAt(s, "POST", "/account/delete", string(body), signedIn)

		var decoded struct {
			Confirm string `json:"confirm"`
			Sub     string `json:"sub"`
		}
		status, code := 202, ""
		switch {
		case len(body) > maxFilesBodyBytes || json.Unmarshal(body, &decoded) != nil || decoded.Confirm != deleteConfirmation:
			status, code = 400, "invalid_request"
		case decoded.Sub != testSub:
			status, code = 409, "wrong_account"
		case time.Duration(ageSec)*time.Second > maxSignInAge:
			status, code = 403, "sign_in_again"
		}
		deletes := func() int {
			return len(slices.DeleteFunc(slices.Clone(a.asked), func(asked string) bool { return !strings.HasPrefix(asked, "delete:") }))
		}
		if rec.Code != status || (code != "" && strings.TrimSpace(rec.Body.String()) != `{"error":"`+code+`"}`) {
			t.Fatalf("%d %s, want %d %s", rec.Code, rec.Body, status, code)
		}
		want := 0
		if status == 202 {
			want = 1
		}
		if deletes() != want || (want == 1 && a.asked[0] != "delete:"+testSub) {
			t.Fatalf("asked %v", a.asked)
		}
		if status != 202 {
			return
		}
		if strings.TrimSpace(rec.Body.String()) != `{"state":"deleting"}` {
			t.Fatalf("%s", rec.Body)
		}
		// Asked again while it's under way: the same answer, and nothing more started.
		a.deleted[testSub] = true
		if again := signedInAt(s, "POST", "/account/delete", string(body), signedIn); again.Code != 202 || deletes() != 1 {
			t.Fatalf("%d, asked %v", again.Code, a.asked)
		}
	})
}

// Pinned: Go matches JSON keys without case and takes a repeated key's last value.
func TestTheDeleteBodyIsReadAsGoReadsJSON(t *testing.T) {
	for body, status := range map[string]int{
		`{"CONFIRM":"DELETE","SUB":"user-sub-1"}`:                    202,
		`{"confirm":"DELETE","confirm":"x","sub":"user-sub-1"}`:      400,
		`{"confirm":"x","confirm":"DELETE","sub":"user-sub-1"}`:      202,
		`{"confirm":"DELETE","sub":"user-sub-1"}` + "\n" + `{"x":1}`: 400,
	} {
		if rec := signedInAt(accountServer(&fakeAccount{}), "POST", "/account/delete", body, testNow); rec.Code != status {
			t.Errorf("%s: %d %s", body, rec.Code, rec.Body)
		}
	}
}

// The callback is public, so whatever its query holds, it sends the browser only where Calendar.Callback said, or its
// page says its one sentence.
func FuzzCalendarCallback(f *testing.F) {
	for _, seed := range []struct{ state, code string }{
		{"state-1", "code-1"}, {"", "code"}, {"state", ""}, {"<script>alert(1)</script>", "x"}, {"a&b=c", "%00"}, {"Calendar", "connected"},
	} {
		for pick := range uint8(3) {
			f.Add(seed.state, seed.code, pick)
		}
	}
	errs := []error{nil, ErrInvalidState, errors.New("ssm down")}
	const back = "multiscale://auth/callback?calendar_code=c&calendar_state=s"
	f.Fuzz(func(t *testing.T, state, code string, pick uint8) {
		err := errs[int(pick)%len(errs)]
		s, _ := newServer(&fakeSyncer{}, &fakeCalendar{back: back, err: err})
		rec := do(s, "GET", "/calendar/callback?state="+url.QueryEscape(state)+"&code="+url.QueryEscape(code), "", "")
		if err == nil && state != "" && code != "" {
			if rec.Code != 302 || rec.Header().Get("Location") != back || rec.Body.Len() != 0 {
				t.Fatalf("%d %v %q", rec.Code, rec.Header(), rec.Body)
			}
		} else if rec.Body.String() != "Calendar not connected." || rec.Header().Get("Location") != "" {
			t.Fatalf("%d %q", rec.Code, rec.Body)
		}
	})
}
