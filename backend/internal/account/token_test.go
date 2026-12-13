package account_test

import (
	"bytes"
	"context"
	"crypto"
	"crypto/rand"
	"crypto/rsa"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"math"
	"math/big"
	"net/http"
	"net/http/httptest"
	"strings"
	gosync "sync"
	"testing"
	"time"

	"github.com/BSchrift/open-multiscale-planning/backend/internal/account"
)

var tokenNow = time.Date(2026, 11, 17, 12, 0, 0, 0, time.UTC)

func sign(t *testing.T, key *rsa.PrivateKey, kid string, alg string, claims map[string]any) string {
	t.Helper()
	head, _ := json.Marshal(map[string]string{"alg": alg, "kid": kid})
	body, _ := json.Marshal(claims)
	input := base64.RawURLEncoding.EncodeToString(head) + "." + base64.RawURLEncoding.EncodeToString(body)
	sum := sha256.Sum256([]byte(input))
	sig, err := rsa.SignPKCS1v15(rand.Reader, key, crypto.SHA256, sum[:])
	if err != nil {
		t.Fatal(err)
	}
	return input + "." + base64.RawURLEncoding.EncodeToString(sig)
}

func TestALapsedTokenStillSaysWhoItWasFor(t *testing.T) {
	key, _ := rsa.GenerateKey(rand.Reader, 2048)
	other, _ := rsa.GenerateKey(rand.Reader, 2048)
	tokens := &account.Tokens{
		Issuer: "https://issuer.test", ClientIDs: []string{"app", "tests"}, Now: func() time.Time { return tokenNow },
		Keys: func(context.Context) (map[string]*rsa.PublicKey, error) {
			return map[string]*rsa.PublicKey{"k1": &key.PublicKey}, nil
		},
	}
	claims := func(change map[string]any) map[string]any {
		c := map[string]any{
			"iss": "https://issuer.test", "sub": "alice", "client_id": "app", "token_use": "access",
			"iat": tokenNow.Add(-48 * time.Hour).Unix(), "exp": tokenNow.Add(-47 * time.Hour).Unix(),
		}
		for k, v := range change {
			c[k] = v
		}
		return c
	}
	if sub, ok := tokens.Subject(context.Background(), sign(t, key, "k1", "RS256", claims(nil))); !ok || sub != "alice" {
		t.Fatalf("a lapsed token: %q %v", sub, ok)
	}
	for name, token := range map[string]string{
		"another key":             sign(t, other, "k1", "RS256", claims(nil)),
		"an unknown key id":       sign(t, key, "k2", "RS256", claims(nil)),
		"another algorithm":       sign(t, key, "k1", "HS256", claims(nil)),
		"another issuer":          sign(t, key, "k1", "RS256", claims(map[string]any{"iss": "https://elsewhere.test"})),
		"another client":          sign(t, key, "k1", "RS256", claims(map[string]any{"client_id": "someone-elses"})),
		"an id token":             sign(t, key, "k1", "RS256", claims(map[string]any{"token_use": "id"})),
		"no sub":                  sign(t, key, "k1", "RS256", claims(map[string]any{"sub": ""})),
		"issued in the future":    sign(t, key, "k1", "RS256", claims(map[string]any{"iat": tokenNow.Add(time.Hour).Unix()})),
		"older than any sign-in":  sign(t, key, "k1", "RS256", claims(map[string]any{"iat": tokenNow.Add(-401 * 24 * time.Hour).Unix()})),
		"not a token":             "abc",
		"a body changed after it": sign(t, key, "k1", "RS256", claims(nil))[:20] + "x" + sign(t, key, "k1", "RS256", claims(nil))[21:],
	} {
		if sub, ok := tokens.Subject(context.Background(), token); ok {
			t.Fatalf("%s read as %q", name, sub)
		}
	}
}

func TestJWKSReadsTheUserPoolsKeys(t *testing.T) {
	key, _ := rsa.GenerateKey(rand.Reader, 2048)
	fetches := 0
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		fetches++
		json.NewEncoder(w).Encode(map[string]any{"keys": []map[string]string{{
			"kid": "k1", "kty": "RSA",
			"n": base64.RawURLEncoding.EncodeToString(key.N.Bytes()),
			"e": base64.RawURLEncoding.EncodeToString(big.NewInt(int64(key.E)).Bytes()),
		}}})
	}))
	defer server.Close()
	jwks := &account.JWKS{URL: server.URL, Client: server.Client()}
	for range 2 {
		keys, err := jwks.Keys(context.Background())
		if err != nil || keys["k1"] == nil || keys["k1"].N.Cmp(key.N) != 0 || keys["k1"].E != key.E {
			t.Fatalf("%v %v", keys, err)
		}
	}
	if fetches != 1 {
		t.Fatalf("fetched %d times", fetches)
	}
}

var fuzzKeys struct {
	once       gosync.Once
	key, other *rsa.PrivateKey
}

const base64URL = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_"

func FuzzTokenSubject(f *testing.F) {
	const iss = "https://issuer.test"
	lapsed := tokenNow.Add(-48 * time.Hour).Unix()
	window := int64(400 * 24 * 60 * 60)
	add := func(alg, kid, issuer, sub, clientID, use string, iat int64, signer uint8, pos uint16, b byte, raw string) {
		f.Add(alg, kid, issuer, sub, clientID, use, iat, signer, pos, b, raw)
	}
	add("RS256", "k1", iss, "alice", "c1", "access", lapsed, 0, 65535, 0, "")
	add("RS256", "k1", iss, "alice", "c2", "access", lapsed, 1, 65535, 0, "")
	for _, alg := range []string{"none", "HS256", "RS256 ", "rs256"} {
		add(alg, "k1", iss, "alice", "c1", "access", lapsed, 0, 65535, 0, "")
	}
	for _, kid := range []string{"", "k2"} {
		add("RS256", kid, iss, "alice", "c1", "access", lapsed, 0, 65535, 0, "")
	}
	for _, iat := range []int64{tokenNow.Unix() + 300, tokenNow.Unix() + 301, tokenNow.Unix() - window, tokenNow.Unix() - window - 1, 0, -1, math.MaxInt64, math.MinInt64} {
		add("RS256", "k1", iss, "alice", "c1", "access", iat, 0, 65535, 0, "")
	}
	for _, sub := range []string{"\xff", "a\xff\xfeb", ""} {
		add("RS256", "k1", iss, sub, "c1", "access", lapsed, 0, 65535, 0, "")
	}
	add("RS256", "k1", "https://elsewhere.test", "alice", "c1", "access", lapsed, 0, 65535, 0, "")
	add("RS256", "k1", iss, "alice", "someone-elses", "access", lapsed, 0, 65535, 0, "")
	add("RS256", "k1", iss, "alice", "c1", "id", lapsed, 0, 65535, 0, "")
	for _, raw := range []string{"a.b", "a.b.c.d", "..", "abc"} {
		add("RS256", "k1", iss, "alice", "c1", "access", lapsed, 0, 65535, 0, raw)
	}
	// Mutations: the header's first byte, a dot, padding after the end, and the signature's last character, whose 4
	// unused bits decode to the same signature and whose other 2 don't.
	head, _ := json.Marshal(map[string]string{"alg": "RS256", "kid": "k1"})
	body, _ := json.Marshal(map[string]any{"iss": iss, "sub": "alice", "client_id": "c1", "token_use": "access", "iat": lapsed})
	signatureAt := len(base64.RawURLEncoding.EncodeToString(head)) + 1 + len(base64.RawURLEncoding.EncodeToString(body)) + 1
	end := uint16(signatureAt + 342)
	add("RS256", "k1", iss, "alice", "c1", "access", lapsed, 0, 0, 'x', "")
	add("RS256", "k1", iss, "alice", "c1", "access", lapsed, 0, uint16(signatureAt-1), 'x', "")
	add("RS256", "k1", iss, "alice", "c1", "access", lapsed, 0, end, '=', "")
	add("RS256", "k1", iss, "alice", "c1", "access", lapsed, 0, end-1, 0x05, "")
	add("RS256", "k1", iss, "alice", "c1", "access", lapsed, 0, end-1, 0x10, "")
	add("RS256", "k1", iss, "alice", "c1", "access", lapsed, 0, uint16(signatureAt), 0x01, "")

	f.Fuzz(func(t *testing.T, alg, kid, issuer, sub, clientID, use string, iat int64, signer uint8, pos uint16, b byte, raw string) {
		fuzzKeys.once.Do(func() {
			fuzzKeys.key, _ = rsa.GenerateKey(rand.Reader, 2048)
			fuzzKeys.other, _ = rsa.GenerateKey(rand.Reader, 2048)
		})
		tokens := &account.Tokens{
			Issuer: iss, ClientIDs: []string{"c1", "c2"}, Now: func() time.Time { return tokenNow },
			Keys: func(context.Context) (map[string]*rsa.PublicKey, error) {
				return map[string]*rsa.PublicKey{"k1": &fuzzKeys.key.PublicKey}, nil
			},
		}
		key := fuzzKeys.key
		if signer%2 == 1 {
			key = fuzzKeys.other
		}
		genuine := sign(t, key, kid, alg, map[string]any{"iss": issuer, "sub": sub, "client_id": clientID, "token_use": use, "iat": iat})
		var want string
		if text, err := json.Marshal(sub); err == nil {
			json.Unmarshal(text, &want)
		}
		acceptable := alg == "RS256" && kid == "k1" && key == fuzzKeys.key && issuer == iss && want != "" && use == "access" &&
			(clientID == "c1" || clientID == "c2") && iat >= tokenNow.Unix()-window && iat <= tokenNow.Unix()+300

		if raw != "" {
			if got, ok := tokens.Subject(context.Background(), raw); ok && !(raw == genuine && acceptable && got == want) {
				t.Fatalf("raw token %q read as %q", raw, got)
			}
			return
		}

		token, mutated := genuine, false
		signatureAt := strings.LastIndex(genuine, ".") + 1
		switch p := int(pos); {
		case p == len(genuine):
			token, mutated = genuine+string([]byte{b}), true
		case p < signatureAt && genuine[p] != b:
			token, mutated = genuine[:p]+string([]byte{b})+genuine[p+1:], true
		case p >= signatureAt && p < len(genuine) && b&63 != 0:
			old := strings.IndexByte(base64URL, genuine[p])
			token, mutated = genuine[:p]+string(base64URL[old^int(b&63)])+genuine[p+1:], true
		}

		got, ok := tokens.Subject(context.Background(), token)
		if !mutated {
			if ok != acceptable || got != map[bool]string{true: want}[ok] {
				t.Fatalf("read as %q %v, want acceptable %v", got, ok, acceptable)
			}
			return
		}
		if ok {
			// Non-strict base64 ignores the last character's unused bits, so only a change to those is still the same token.
			before, _ := base64.RawURLEncoding.DecodeString(genuine[signatureAt:])
			after, err := base64.RawURLEncoding.DecodeString(token[min(signatureAt, len(token)):])
			if !acceptable || int(pos) < signatureAt || err != nil || !bytes.Equal(before, after) || got != want {
				t.Fatalf("a changed token %q read as %q", token, got)
			}
		}
	})
}

// A 2048-bit signature is 342 base64 characters, so the last carries 4 bits no byte uses. Decoding ignores them, so a
// token whose last character differs only there is the same signed text with the same signature, and still reads.
func TestATokensUnusedSignatureBitsAreIgnored(t *testing.T) {
	key, _ := rsa.GenerateKey(rand.Reader, 2048)
	tokens := &account.Tokens{
		Issuer: "https://issuer.test", ClientIDs: []string{"app"}, Now: func() time.Time { return tokenNow },
		Keys: func(context.Context) (map[string]*rsa.PublicKey, error) {
			return map[string]*rsa.PublicKey{"k1": &key.PublicKey}, nil
		},
	}
	token := sign(t, key, "k1", "RS256", map[string]any{"iss": "https://issuer.test", "sub": "alice", "client_id": "app",
		"token_use": "access", "iat": tokenNow.Unix()})
	last := strings.IndexByte(base64URL, token[len(token)-1])
	for flip, same := range map[int]bool{0x05: true, 0x10: false} {
		changed := token[:len(token)-1] + string(base64URL[last^flip])
		if _, ok := tokens.Subject(context.Background(), changed); ok != same {
			t.Errorf("flipping %#x: read %v", flip, ok)
		}
	}
}
