package fakes

import (
	"io"
	"strings"
	"testing"
	"time"
)

// AWS documents this, and trying it on the real pool would mean racing its one-second wait, so it isn't on pooltest's list.
func TestFiveWrongCodesInARowMakeEveryCodeWait(t *testing.T) {
	start := time.Unix(1800000000, 0)
	account := &poolAccount{app: authenticatorApp{key: "JBSWY3DPEHPK3PXP"}, on: true}
	right := func(at time.Time) string {
		code, err := AuthenticatorCode(account.app.key, at)
		if err != nil {
			t.Fatal(err)
		}
		return code
	}
	wrong := func(at time.Time) string { return account.take(&account.app, "not-it", at) }
	for n := range 5 {
		if got := wrong(start); got != "CodeMismatchException" {
			t.Fatalf("wrong code %d: %s", n+1, got)
		}
	}
	if got := account.take(&account.app, right(start), start); got != "NotAuthorizedException" {
		t.Fatalf("the right code during the wait: %q", got)
	}
	// Twice as long after each more, but never past about 15 minutes.
	at, waited := start, time.Second
	for range 15 {
		at = at.Add(waited)
		if got := wrong(at); got != "CodeMismatchException" {
			t.Fatalf("after waiting %s: %s", waited, got)
		}
		waited = min(waited*2, 15*time.Minute)
	}
	if got := wrong(at.Add(15*time.Minute - time.Second)); got != "NotAuthorizedException" {
		t.Fatalf("before the longest wait is over: %q", got)
	}
	at = at.Add(15 * time.Minute)
	if got := account.take(&account.app, right(at), at); got != "" || account.failures != 0 {
		t.Fatalf("the right code after the longest wait: %q, %d failures still counted", got, account.failures)
	}
}

// The local stack signs anyone straight in by name, which is no way round a code.
func TestSigningStraightInStillAsksForACode(t *testing.T) {
	c, srv, _ := newCognito(t)
	c.account("ada").on = true
	res := authorize(t, srv, map[string]string{"username": "ada"})
	defer res.Body.Close()
	body, _ := io.ReadAll(res.Body)
	if res.StatusCode != 200 || res.Header.Get("Location") != "" || !strings.Contains(string(body), `action="/mfa"`) {
		t.Fatalf("%d, to %q: %s", res.StatusCode, res.Header.Get("Location"), body)
	}
}
