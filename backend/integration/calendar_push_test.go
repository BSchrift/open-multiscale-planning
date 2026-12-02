package integration

import (
	"strings"
	"testing"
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
