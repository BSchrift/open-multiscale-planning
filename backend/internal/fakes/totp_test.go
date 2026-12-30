package fakes

import (
	"encoding/base32"
	"testing"
	"time"
)

// The standard's own examples: RFC 6238, appendix B, for SHA-1. They have 8 digits, of which an app shows the last 6.
func TestAuthenticatorCodesAreTheStandards(t *testing.T) {
	key := base32.StdEncoding.EncodeToString([]byte("12345678901234567890"))
	for at, want := range map[int64]string{
		59: "94287082", 1111111109: "07081804", 1111111111: "14050471", 1234567890: "89005924", 2000000000: "69279037", 20000000000: "65353130",
	} {
		if got, err := AuthenticatorCode(key, time.Unix(at, 0)); err != nil || got != want[2:] {
			t.Errorf("at %d: %q, %v, want %s", at, got, err, want[2:])
		}
	}
	for _, bad := range []string{"", "not base32!", "1"} {
		if got, err := AuthenticatorCode(bad, time.Unix(59, 0)); err == nil {
			t.Errorf("%q gave %q", bad, got)
		}
	}
}
