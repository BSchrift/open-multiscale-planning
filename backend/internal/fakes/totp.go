package fakes

import (
	"crypto/hmac"
	"crypto/sha1"
	"encoding/base32"
	"encoding/binary"
	"fmt"
	"strings"
	"time"
)

// CodeEvery is how long an authenticator app shows each code.
const CodeEvery = 30 * time.Second

// AuthenticatorCode is the code an authenticator app holding key shows at a time: RFC 6238's, with the choices every app
// takes, SHA-1, 6 digits and a new one every 30 seconds. key is base32, as the sign-in service gives it.
func AuthenticatorCode(key string, at time.Time) (string, error) {
	secret, err := base32.StdEncoding.WithPadding(base32.NoPadding).DecodeString(strings.ToUpper(strings.TrimRight(key, "=")))
	if err != nil || len(secret) == 0 {
		return "", fmt.Errorf("not an authenticator key of %d characters", len(key))
	}
	mac := hmac.New(sha1.New, secret)
	binary.Write(mac, binary.BigEndian, codeStep(at))
	sum := mac.Sum(nil)
	from := sum[len(sum)-1] & 0xf
	return fmt.Sprintf("%06d", (binary.BigEndian.Uint32(sum[from:])&0x7fffffff)%1_000_000), nil
}

// codeStep counts the codes since 1970, so each code has a number of its own.
func codeStep(at time.Time) int64 { return at.Unix() / int64(CodeEvery/time.Second) }
