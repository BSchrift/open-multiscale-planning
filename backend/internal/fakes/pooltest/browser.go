package pooltest

import (
	"bytes"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/http/cookiejar"
	"net/url"
	"slices"
	"strings"
	"testing"
	"time"

	"golang.org/x/net/html"

	"github.com/BSchrift/open-multiscale-planning/backend/internal/fakes"
)

// Pool is a user pool to check, and what a check may do to it.
type Pool struct {
	// Pages is where the sign-in pages are, and API where the pool answers calls. Neither ends in a slash.
	Pages, API string
	// App is the app's client, and Server the server's own.
	App, Server Client
	// Make makes an account for this test alone, gone when it ends.
	Make func(*testing.T) Account
	// TurnOff turns codes off for an account the way the server does, with no word from the person.
	TurnOff func(t *testing.T, username string)
	// Mail waits for an address's nth email, from 1, and returns its text. Nil where there's no mailbox.
	Mail func(t *testing.T, to string, n int) string
	Now  func() time.Time
	Wait func(time.Duration)
}

// Client is one of the pool's sign-in clients, and where its sign-ins come back to.
type Client struct{ ID, Secret, Redirect string }

type Account struct{ Username, Password string }

// Where a sign-in has got to.
const (
	AskedForPassword    = "asked for the password"
	AskedForCode        = "asked for a code"
	AskedForEmail       = "asked for the email"
	AskedForNewPassword = "asked for a new password"
	LetIn               = "let in"
	Refused             = "refused"
)

// Browser signs in on the pool's own pages, as a person's browser does. AWS doesn't document the pages' fields, so it
// finds its way by what each form asks for, and says what a page held when it can't.
type Browser struct {
	t        *testing.T
	pool     Pool
	http     *http.Client
	client   Client
	verifier string
	at       *url.URL
	fields   []field
	action   string
	links    []string
	// State is where the sign-in has got to, Problem why it was refused, and Back what it came back to the client with.
	State, Problem string
	Back           url.Values
	code           string
}

type field struct{ name, kind, value string }

func (f field) typed() bool {
	return f.kind == "text" || f.kind == "email" || f.kind == "tel" || f.kind == "number"
}

func (p Pool) Browser(t *testing.T) *Browser {
	jar, _ := cookiejar.New(nil)
	return &Browser{t: t, pool: p, http: &http.Client{
		Jar: jar, Timeout: 30 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
	}}
}

// Open starts a sign-in for a client, with extra parameters if any.
func (b *Browser) Open(client Client, scope string, extra ...string) *Browser {
	b.t.Helper()
	raw := make([]byte, 32)
	rand.Read(raw)
	b.client, b.verifier = client, base64.RawURLEncoding.EncodeToString(raw)
	sum := sha256.Sum256([]byte(b.verifier))
	q := url.Values{
		"response_type": {"code"}, "client_id": {client.ID}, "redirect_uri": {client.Redirect}, "scope": {scope}, "state": {"a-state"},
		"code_challenge": {base64.RawURLEncoding.EncodeToString(sum[:])}, "code_challenge_method": {"S256"},
	}
	for i := 0; i+1 < len(extra); i += 2 {
		q.Set(extra[i], extra[i+1])
	}
	return b.load(http.NewRequest("GET", b.pool.Pages+"/oauth2/authorize?"+q.Encode(), nil))
}

// Follow goes to an address the server gave, until it comes back to the client.
func (b *Browser) Follow(client Client, address string) *Browser {
	b.t.Helper()
	b.client = client
	return b.load(http.NewRequest("GET", address, nil))
}

// Password gives the page that asks for it an account's email and password.
func (b *Browser) Password(account Account) *Browser {
	b.t.Helper()
	b.want(AskedForPassword)
	return b.submit(account.Username, account.Password)
}

// Code gives the page that asks for one a code.
func (b *Browser) Code(code string) *Browser {
	b.t.Helper()
	b.want(AskedForCode)
	return b.submit(code, "")
}

// Forgot asks for a password's reset by email from the page that asks for it.
func (b *Browser) Forgot(username string) *Browser {
	b.t.Helper()
	b.want(AskedForPassword)
	i := slices.IndexFunc(b.links, func(link string) bool { return strings.Contains(strings.ToLower(link), "forgotpassword") })
	if i < 0 {
		b.t.Fatalf("the sign-in page has no Forgot password link: %s", b.describe())
	}
	b.load(http.NewRequest("GET", b.resolve(b.links[i]), nil))
	b.want(AskedForEmail)
	return b.submit(username, "")
}

// NewPassword gives the page after Forgot the code that was emailed, and a new password.
func (b *Browser) NewPassword(code, password string) *Browser {
	b.t.Helper()
	b.want(AskedForNewPassword)
	return b.submit(code, password)
}

func (b *Browser) want(state string) {
	b.t.Helper()
	if b.State != state {
		b.t.Fatalf("the sign-in should have %s here, but it was %s %s: %s", state, b.State, b.Problem, b.describe())
	}
}

// describe is the page by its address and what its form has, never by what anything in it says: that may be a secret.
func (b *Browser) describe() string {
	var fields []string
	for _, f := range b.fields {
		fields = append(fields, f.kind+" "+f.name)
	}
	path := ""
	if b.at != nil {
		path = b.at.Path
	}
	return fmt.Sprintf("page %s, form to %s, fields %q", path, strings.SplitN(b.action, "?", 2)[0], fields)
}

func (b *Browser) resolve(ref string) string {
	target, err := b.at.Parse(ref)
	if err != nil {
		b.t.Fatalf("a link the page has isn't an address: %s", b.describe())
	}
	return target.String()
}

// submit sends the page's form with text in the field to type in, and password in each password field.
func (b *Browser) submit(text, password string) *Browser {
	b.t.Helper()
	form := url.Values{}
	for _, f := range b.fields {
		switch {
		case f.kind == "password":
			form.Set(f.name, password)
		case f.typed():
			form.Set(f.name, text)
		case f.name != "":
			form.Set(f.name, f.value)
		}
	}
	req, err := http.NewRequest("POST", b.resolve(b.action), strings.NewReader(form.Encode()))
	if err == nil {
		req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	}
	return b.load(req, err)
}

// load follows a request to the next page, or back to the client.
func (b *Browser) load(req *http.Request, err error) *Browser {
	b.t.Helper()
	b.State, b.Problem, b.Back, b.code, b.fields, b.action, b.links = "", "", nil, "", nil, "", nil
	for range 10 {
		if err != nil {
			b.t.Fatal(err)
		}
		var res *http.Response
		if res, err = b.http.Do(req); err != nil {
			b.t.Fatal(noAddress(err))
		}
		body, _ := io.ReadAll(res.Body)
		res.Body.Close()
		b.at = req.URL
		if location := res.Header.Get("Location"); location != "" && res.StatusCode/100 == 3 {
			next := b.resolve(location)
			if strings.HasPrefix(next, b.client.Redirect) {
				back, _ := url.Parse(next)
				b.Back = back.Query()
				b.State, b.Problem, b.code = LetIn, b.Back.Get("error"), b.Back.Get("code")
				if b.Problem != "" {
					b.State = Refused
				}
				return b
			}
			req, err = http.NewRequest("GET", next, nil)
			continue
		}
		if res.StatusCode != http.StatusOK {
			b.State, b.Problem = Refused, fmt.Sprintf("status %d", res.StatusCode)
			return b
		}
		b.read(body)
		return b
	}
	b.t.Fatal("the sign-in page redirects for ever")
	return b
}

// read finds the page's first form with something to fill in, and what it asks for. The older pages hold each form
// twice, for wide and narrow windows.
func (b *Browser) read(body []byte) {
	doc, err := html.Parse(bytes.NewReader(body))
	if err != nil {
		b.t.Fatal(err)
	}
	attr := func(n *html.Node, name string) string {
		for _, a := range n.Attr {
			if a.Key == name {
				return a.Val
			}
		}
		return ""
	}
	path := strings.ToLower(b.at.Path)
	var seen []field
	for n := range doc.Descendants() {
		if n.Type != html.ElementNode {
			continue
		}
		if n.Data == "a" {
			b.links = append(b.links, attr(n, "href"))
		}
		if n.Data != "form" || b.State != "" {
			continue
		}
		var fields []field
		typed, passwords := 0, 0
		for in := range n.Descendants() {
			if in.Type != html.ElementNode || in.Data != "input" {
				continue
			}
			f := field{attr(in, "name"), strings.ToLower(attr(in, "type")), attr(in, "value")}
			if f.kind == "" {
				f.kind = "text"
			}
			if f.typed() {
				typed++
			} else if f.kind == "password" {
				passwords++
			}
			fields = append(fields, f)
		}
		seen = append(seen, fields...)
		switch {
		case typed > 0 && passwords > 0 && (passwords > 1 || strings.Contains(path, "confirm")):
			b.State = AskedForNewPassword
		case typed > 0 && passwords == 1:
			b.State = AskedForPassword
		case typed == 1 && strings.Contains(path, "forgotpassword"):
			b.State = AskedForEmail
		case typed == 1:
			b.State = AskedForCode
		default:
			continue
		}
		b.fields = fields
		if b.action = attr(n, "action"); b.action == "" {
			b.action = b.at.String()
		}
	}
	if b.State == "" {
		b.fields = seen
		b.t.Fatalf("a page the checks can't read: %s", b.describe())
	}
}

// Tokens are a sign-in's, or a renewal's, which has no new refresh token. Error is the pool's name for a refusal.
type Tokens struct {
	Access  string `json:"access_token"`
	ID      string `json:"id_token"`
	Refresh string `json:"refresh_token"`
	Error   string `json:"error"`
}

// Claims reads what an access token says, unchecked: the pool has just given it to us.
func (k Tokens) Claims(t *testing.T) (claims struct {
	Scope    string `json:"scope"`
	AuthTime int64  `json:"auth_time"`
}) {
	t.Helper()
	parts := strings.Split(k.Access, ".")
	if len(parts) != 3 {
		t.Fatal("the access token isn't a JWT")
	}
	raw, err := base64.RawURLEncoding.DecodeString(parts[1])
	if err != nil || json.Unmarshal(raw, &claims) != nil {
		t.Fatal("the access token's claims can't be read")
	}
	return claims
}

// Tokens swaps the code a sign-in came back with for its tokens.
func (b *Browser) Tokens() Tokens {
	b.t.Helper()
	b.want(LetIn)
	got := b.pool.token(b.t, b.client, url.Values{"grant_type": {"authorization_code"}, "code": {b.code}, "redirect_uri": {b.client.Redirect}, "code_verifier": {b.verifier}})
	if got.Access == "" {
		b.t.Fatalf("the sign-in's code gave no tokens: %s", got.Error)
	}
	return got
}

// Renew asks for new tokens, as an app does every hour.
func (p Pool) Renew(t *testing.T, client Client, refresh string) Tokens {
	t.Helper()
	return p.token(t, client, url.Values{"grant_type": {"refresh_token"}, "refresh_token": {refresh}})
}

func (p Pool) token(t *testing.T, client Client, form url.Values) Tokens {
	t.Helper()
	var got Tokens
	if body := p.post(t, "/oauth2/token", client, form); json.Unmarshal(body, &got) != nil {
		t.Fatal("the token endpoint's answer isn't JSON")
	}
	return got
}

// Revoke ends a sign-in.
func (p Pool) Revoke(t *testing.T, client Client, refresh string) {
	t.Helper()
	p.post(t, "/oauth2/revoke", client, url.Values{"token": {refresh}})
}

func (p Pool) post(t *testing.T, path string, client Client, form url.Values) []byte {
	t.Helper()
	form.Set("client_id", client.ID)
	req, err := http.NewRequest("POST", p.Pages+path, strings.NewReader(form.Encode()))
	if err != nil {
		t.Fatal(err)
	}
	req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	if client.Secret != "" {
		req.SetBasicAuth(client.ID, client.Secret)
	}
	return p.send(t, req)
}

// Call makes one of the calls the pool takes from anyone, with an access token or none, and returns its answer and the
// pool's name for a refusal.
func (p Pool) Call(t *testing.T, operation string, in map[string]any) (map[string]any, string) {
	t.Helper()
	raw, _ := json.Marshal(in)
	req, err := http.NewRequest("POST", p.API+"/", bytes.NewReader(raw))
	if err != nil {
		t.Fatal(err)
	}
	req.Header.Set("Content-Type", "application/x-amz-json-1.1")
	req.Header.Set("X-Amz-Target", "AWSCognitoIdentityProviderService."+operation)
	out := map[string]any{}
	if body := p.send(t, req); len(body) > 0 && json.Unmarshal(body, &out) != nil {
		t.Fatalf("%s: the pool's answer isn't JSON", operation)
	}
	refusal, _ := out["__type"].(string)
	return out, refusal[strings.LastIndex(refusal, "#")+1:]
}

// noAddress is why a request failed, without its address, which has a sign-in's parameters in it.
func noAddress(err error) error {
	var failed *url.Error
	if errors.As(err, &failed) {
		return failed.Err
	}
	return err
}

func (p Pool) send(t *testing.T, req *http.Request) []byte {
	t.Helper()
	client := &http.Client{Timeout: 30 * time.Second}
	res, err := client.Do(req)
	if err != nil {
		t.Fatal(noAddress(err))
	}
	defer res.Body.Close()
	body, err := io.ReadAll(res.Body)
	if err != nil {
		t.Fatal(err)
	}
	return body
}

// Authenticator is an authenticator app holding one account's key.
type Authenticator struct {
	Key  string
	pool Pool
	used string
}

// Authenticator is an authenticator app given a key.
func (p Pool) Authenticator(key string) *Authenticator { return &Authenticator{Key: key, pool: p} }

// Shown is the code the app shows at a time.
func (a *Authenticator) Shown(t *testing.T, at time.Time) string {
	t.Helper()
	code, err := fakes.AuthenticatorCode(a.Key, at)
	if err != nil {
		t.Fatal(err)
	}
	return code
}

// Fresh is a code that hasn't been used, waiting for the next one when this one has or is about to run out, so a slow
// run can't fail a check by typing it late.
func (a *Authenticator) Fresh(t *testing.T) string {
	t.Helper()
	for {
		now := a.pool.Now()
		left := now.Truncate(fakes.CodeEvery).Add(fakes.CodeEvery).Sub(now)
		if code := a.Shown(t, now); code != a.used && left >= 10*time.Second {
			a.used = code
			return code
		}
		a.pool.Wait(left + time.Second)
	}
}

// Wrong is a code the app doesn't show now or near now.
func (a *Authenticator) Wrong(t *testing.T) string {
	t.Helper()
	var near []string
	for out := -5; out <= 5; out++ {
		near = append(near, a.Shown(t, a.pool.Now().Add(time.Duration(out)*fakes.CodeEvery)))
	}
	for n := 0; ; n++ {
		if code := fmt.Sprintf("%06d", n); !slices.Contains(near, code) {
			return code
		}
	}
}
