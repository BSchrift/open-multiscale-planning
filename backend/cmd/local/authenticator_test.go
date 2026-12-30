package main

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"io"
	"log"
	"math/rand/v2"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"regexp"
	"slices"
	"strconv"
	"strings"
	gosync "sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/credentials"
	"github.com/aws/aws-sdk-go-v2/service/dynamodb"

	"github.com/BSchrift/open-multiscale-planning/backend/internal/account"
	"github.com/BSchrift/open-multiscale-planning/backend/internal/fakes"
	"github.com/BSchrift/open-multiscale-planning/backend/internal/fakes/pooltest"
)

// The server's part of an authenticator app, written before it: every test here fails until the server has the routes
// below. They run on the whole local stack, with the sign-in stand-in that pooltest checks and a clock of their own, and
// need only DynamoDB Local, at DYNAMODB_ENDPOINT.
//
//   - TestEveryBoxOfTheTable: what someone does, in each of the four states an account can be in.
//   - TestInAnyOrder: thousands of random walks through that table, with what must always be true checked on the way.
//   - TestStoppingAtAnyPointLeavesAWayIn and TestTwoDevicesAtOnce: the server stopped after each call it makes, and two
//     requests at the same moment. Each time the owner gets back in.
//
// The routes, all taking and answering JSON. A refusal is {"error": code}, with the codes below.
const (
	routeState    = "/account/authenticator"                // GET: {"state", "ends_at" while it's going off}
	routeSetup    = "/account/authenticator/setup"          // {"return"}: {"url"}, a new sign-in that comes back to return with setup=<id>
	routeKey      = "/account/authenticator/key"            // {"setup"}: {"key", "recovery_code"}, and emails a code
	routeEmail    = "/account/authenticator/email"          // {"setup"}: emails a new code
	routeOn       = "/account/authenticator/on"             // {"setup", "app_code", "email_code"}
	routeOff      = "/account/authenticator/off"            // {}
	routeRecovery = "/account/authenticator/recovery"       // {}: {"recovery_code"}, which works once it's saved
	routeSaved    = "/account/authenticator/recovery/saved" // {"recovery_code"}
	routeKeep     = "/account/authenticator/keep"           // {}: stops the 7 days
	routeOthers   = "/account/devices/sign-out"             // {"erase"}
	routeRecover  = "/account/recover"                      // {"email", "recovery_code"}, with no sign-in
	routeDelete   = "/account/delete"
	routeStatus   = "/account/status" // also {"erased": true} for a device that was erased

	// The owner's two commands, as jobs of the account function.
	jobStart = "authenticator_end_start"
	jobEnd   = "authenticator_end"

	codeOn         = "authenticator_on"
	codeOff        = "authenticator_off"
	codeOver       = "setup_over"
	codeReplaced   = "setup_replaced"
	codeWrongEmail = "wrong_email_code"
	codeWrongApp   = "wrong_app_code" // with "check_clock": true from the second in a setup
	codeSignIn     = "sign_in_again"
	codeNoMatch    = "no_match"
	codeWait       = "wait"
	codeOut        = "signed_out"     // to a device signed out from another
	codeReturn     = "invalid_return" // as connecting a calendar answers for an address that isn't the app's

	ok      = "ok"
	stopped = "stopped"

	// addressHeader is where a request says it connects from, behind CloudFront.
	addressHeader = "CloudFront-Viewer-Address"

	setupLasts = 10 * time.Minute
	endingRuns = 7 * 24 * time.Hour
	// emailsAnHour is how many codes one account is emailed in an hour, the first of a setup included.
	emailsAnHour = 5
)

type state string

const (
	off       state = "off"
	settingUp state = "setting_up"
	on        state = "on"
	ending    state = "ending"
	gone      state = "gone"
)

var states = []state{off, settingUp, on, ending}

// stopper carries the server's calls to DynamoDB and the pool. Told to, it stops the server dead once a number of them
// have finished: the request being answered ends there, with nothing after that call run, as when a Lambda is killed.
type stopper struct {
	mu   gosync.Mutex
	left int // calls to let finish, or -1 for all of them
	hit  bool
}

func (s *stopper) RoundTrip(r *http.Request) (*http.Response, error) {
	s.mu.Lock()
	if s.left == 0 {
		s.hit = true
		s.mu.Unlock()
		panic(http.ErrAbortHandler)
	}
	if s.left > 0 {
		s.left--
	}
	s.mu.Unlock()
	return http.DefaultTransport.RoundTrip(r)
}

func (s *stopper) after(calls int) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.left, s.hit = calls, false
}

// restart lets every call through again, and says whether the server was stopped.
func (s *stopper) restart() bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.left = -1
	return s.hit
}

// service is one local stack, its clock, and how to stop it.
type service struct {
	base    string
	db      *dynamodb.Client
	table   string
	logs    *lockedBuffer
	stopper *stopper
	pool    pooltest.Pool
	at      time.Time
	people  int
}

// services counts them, since each has a table of its own.
var services atomic.Int64

func startService(t *testing.T) *service {
	t.Helper()
	endpoint := os.Getenv("DYNAMODB_ENDPOINT")
	if endpoint == "" {
		t.Skip("DYNAMODB_ENDPOINT not set: start DynamoDB Local to run this test")
	}
	s := &service{logs: &lockedBuffer{}, stopper: &stopper{left: -1}, at: time.Date(2027, 3, 1, 9, 0, 0, 0, time.UTC)}
	var handler http.Handler
	srv := httptest.NewUnstartedServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { handler.ServeHTTP(w, r) }))
	srv.Config.ErrorLog = log.New(io.Discard, "", 0)
	srv.Start()
	s.base = srv.URL
	s.table = fmt.Sprintf("authenticator-test-%d-%d", os.Getpid(), services.Add(1))
	s.db = dynamodb.New(dynamodb.Options{Region: "us-west-2", BaseEndpoint: aws.String(endpoint), Credentials: credentials.NewStaticCredentialsProvider("dummy", "dummy", "")})
	t.Cleanup(func() {
		srv.Close()
		// DynamoDB Local slows with each table it holds.
		s.db.DeleteTable(context.Background(), &dynamodb.DeleteTableInput{TableName: aws.String(s.table)})
	})
	h, err := build(config{
		Endpoint: endpoint, Table: s.table, URL: srv.URL,
		Issuer: srv.URL + "/cognito", ClientID: "local-client", Env: "local", SignInPages: true, Transport: s.stopper,
	}, s.logs)
	if err != nil {
		t.Fatal(err)
	}
	handler = h
	s.pool = pooltest.Pool{
		Pages: srv.URL + "/cognito", API: srv.URL + "/cognito", Now: func() time.Time { return s.at }, Wait: func(d time.Duration) { s.wait(t, d) },
		App:    pooltest.Client{ID: "local-client", Redirect: "multiscale://signed-in"},
		Server: pooltest.Client{ID: serverClient.ID, Secret: serverClient.Secret, Redirect: srv.URL + "/account/authenticator/callback"},
	}
	s.wait(t, 0)
	return s
}

func (s *service) wait(t *testing.T, d time.Duration) {
	t.Helper()
	s.at = s.at.Add(d)
	s.send(t, "POST", "/_local/clock", "", map[string]any{"now": s.at.Format(time.RFC3339)})
}

// answer is a request's outcome in a word: ok, the code it was refused with, or stopped, with what else it said.
type answer struct {
	word string
	body map[string]any
}

func (a answer) text(name string) string { v, _ := a.body[name].(string); return v }

func (s *service) send(t *testing.T, method, path, token string, in map[string]any) answer {
	t.Helper()
	var body io.Reader
	if in != nil {
		raw, _ := json.Marshal(in)
		body = bytes.NewReader(raw)
	}
	req, err := http.NewRequest(method, s.base+path, body)
	if err != nil {
		t.Fatal(err)
	}
	if token != "" {
		req.Header.Set("Authorization", "Bearer "+token)
	}
	s.people++
	req.Header.Set(addressHeader, fmt.Sprintf("10.%d.%d.%d:4711", s.people>>16&255, s.people>>8&255, s.people&255))
	return s.do(t, req)
}

func (s *service) do(t *testing.T, req *http.Request) answer {
	t.Helper()
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		return answer{word: stopped}
	}
	defer res.Body.Close()
	a := answer{word: ok, body: map[string]any{}}
	json.NewDecoder(res.Body).Decode(&a.body)
	if res.StatusCode/100 != 2 {
		// A route that isn't there refuses nothing: its answer has no code of ours.
		if a.word = a.text("error"); a.word == "" {
			a.word = "status " + strconv.Itoa(res.StatusCode)
		}
	}
	return a
}

// recoveryCode is what one is, without the dashes it may be shown with.
var recoveryCode = regexp.MustCompile(`^[0-9A-Za-z]{20}$`)

// person is one account, and everything its owner has: two devices, the phone with the authenticator app, the setup page
// they have open, and the recovery code they saved.
type person struct {
	t           *testing.T
	s           *service
	account     pooltest.Account
	this, other pooltest.Tokens
	signedInAt  time.Time
	// before is a sign-in from before codes were turned on.
	before    pooltest.Tokens
	setup     string
	app, next *pooltest.Authenticator
	recovery  string
	offered   string
	emails    []time.Time
	// wrong is how many wrong codes they've signed in with since a right one.
	wrong int
}

func (s *service) person(t *testing.T) *person {
	t.Helper()
	s.people++
	p := &person{t: t, s: s, account: pooltest.Account{Username: fmt.Sprintf("person-%d@example.test", s.people), Password: "Correct-horse-1"}}
	s.setPassword(t, p.account)
	p.signInBoth()
	return p
}

func (s *service) setPassword(t *testing.T, account pooltest.Account) {
	t.Helper()
	if _, refusal := s.pool.Call(t, "AdminSetUserPassword", map[string]any{"Username": account.Username, "Password": account.Password}); refusal != "" {
		t.Fatal(refusal)
	}
}

// open gives the password, wherever that leads.
func (p *person) open() *pooltest.Browser {
	p.t.Helper()
	return p.s.pool.Browser(p.t).Open(p.s.pool.App, "openid email").Password(p.account)
}

// signIn signs in, with a code if it's asked for.
func (p *person) signIn() pooltest.Tokens {
	p.t.Helper()
	b := p.open()
	if b.State == pooltest.AskedForCode && p.app != nil {
		b.Code(p.right())
	}
	return b.Tokens()
}

// right is a code that gets in, after the wait that five wrong ones in a row bring.
func (p *person) right() string {
	p.t.Helper()
	if p.wrong >= 5 {
		p.s.wait(p.t, 15*time.Minute)
	}
	p.wrong = 0
	return p.app.Fresh(p.t)
}

func (p *person) signInBoth() {
	p.t.Helper()
	p.this, p.other, p.signedInAt = p.signIn(), p.signIn(), p.s.at
}

func (p *person) token(from pooltest.Tokens) string {
	p.t.Helper()
	got := p.s.pool.Renew(p.t, p.s.pool.App, from.Refresh)
	if got.Access == "" {
		p.t.Fatalf("a device was signed out: %s", got.Error)
	}
	return got.Access
}

// post is what this device asks, signed in as it has been.
func (p *person) post(path string, in map[string]any) answer {
	p.t.Helper()
	return p.s.send(p.t, "POST", path, p.token(p.this), in)
}

// postBefore is what a sign-in from before codes were on asks. One signed out since can't ask at all, which is as good.
func (p *person) postBefore(path string, in map[string]any) string {
	p.t.Helper()
	got := p.s.pool.Renew(p.t, p.s.pool.App, p.before.Refresh)
	if got.Access == "" {
		return codeSignIn
	}
	if a := p.s.send(p.t, "POST", path, got.Access, in); a.word != codeOut {
		return a.word
	}
	return codeSignIn
}

// postFresh is what this device asks once the person has signed in again.
func (p *person) postFresh(path string, in map[string]any) answer {
	p.t.Helper()
	return p.s.send(p.t, "POST", path, p.signIn().Access, in)
}

// isOut is whether a device can do no more: it gets no new token, or the API won't take one.
func (p *person) isOut(device pooltest.Tokens) bool {
	p.t.Helper()
	got := p.s.pool.Renew(p.t, p.s.pool.App, device.Refresh)
	return got.Access == "" || p.s.send(p.t, "GET", routeState, got.Access, nil).word == codeOut
}

func (p *person) state() state {
	p.t.Helper()
	a := p.s.send(p.t, "GET", routeState, p.token(p.this), nil)
	if a.word != ok {
		p.t.Fatalf("GET %s: %s", routeState, a.word)
	}
	return state(a.text("state"))
}

// email is the newest code the person was emailed to set up with.
func (p *person) email() string { p.t.Helper(); return p.emailAbout("verification") }

func (p *person) emailAbout(what string) string {
	p.t.Helper()
	res, err := http.Get(p.s.base + "/_local/mail?to=" + url.QueryEscape(p.account.Username))
	if err != nil {
		p.t.Fatal(err)
	}
	defer res.Body.Close()
	var mail []string
	json.NewDecoder(res.Body).Decode(&mail)
	mail = slices.DeleteFunc(mail, func(text string) bool { return !strings.Contains(text, what) })
	if len(mail) == 0 {
		p.t.Fatalf("no %s email came", what)
	}
	return pooltest.EmailedCode(p.t, mail[len(mail)-1])
}

func (p *person) emailed() { p.emails = append(p.emails, p.s.at) }

// start starts setting up: a new sign-in on the server's own client, which comes back to the app, and the page's key.
func (p *person) start() answer {
	p.t.Helper()
	// Everything asked for in the last hour counts, so a walk through the table waits rather than hits the limit.
	if p.state() == off && len(p.emails) > 0 {
		p.s.wait(p.t, time.Hour)
	}
	if p.app == nil {
		p.before = p.signIn()
		p.s.wait(p.t, time.Second)
	}
	a := p.post(routeSetup, map[string]any{"return": p.s.pool.App.Redirect})
	if a.word != ok {
		return a
	}
	b := p.s.pool.Browser(p.t).Follow(p.s.pool.App, a.text("url")).Password(p.account)
	if b.State != pooltest.LetIn || b.Back.Get("setup") == "" {
		p.t.Fatalf("the new sign-in was %s %s, and came back with %v", b.State, b.Problem, b.Back)
	}
	p.setup = b.Back.Get("setup")
	a = p.post(routeKey, map[string]any{"setup": p.setup})
	if a.word == ok {
		p.next, p.offered = p.s.pool.Authenticator(a.text("key")), a.text("recovery_code")
		p.emailed()
		if !recoveryCode.MatchString(strings.ReplaceAll(p.offered, "-", "")) {
			p.t.Fatalf("the recovery code has %d characters, want 20 letters and digits", len(p.offered))
		}
	}
	return a
}

// press presses Turn on, on a setup's page.
func (p *person) press(setup, appCode, emailCode string) answer {
	p.t.Helper()
	a := p.post(routeOn, map[string]any{"setup": setup, "app_code": appCode, "email_code": emailCode})
	if a.word == ok {
		p.app, p.recovery = p.next, p.offered
	}
	return a
}

// pressRight presses Turn on with both codes right, or, with no page open, with codes that look it.
func (p *person) pressRight() answer {
	p.t.Helper()
	if p.next == nil {
		return p.press("no-such-setup", "000000", "000000")
	}
	return p.press(p.setup, p.next.Fresh(p.t), p.email())
}

func (p *person) recover(email, code string) answer {
	p.t.Helper()
	return p.s.send(p.t, "POST", routeRecover, "", map[string]any{"email": email, "recovery_code": code})
}

func (p *person) job(kind string) string {
	p.t.Helper()
	a := p.s.send(p.t, "POST", "/_local/account/job", "", map[string]any{"job": kind, "sub": subOf(p.this)})
	// A job's error is its text, which ends with its code.
	return a.word[strings.LastIndex(a.word, " ")+1:]
}

func subOf(tokens pooltest.Tokens) string {
	var claims struct{ Sub string }
	parts := strings.Split(tokens.Access, ".")
	raw, _ := base64.RawURLEncoding.DecodeString(parts[1])
	json.Unmarshal(raw, &claims)
	return claims.Sub
}

func (p *person) must(what string, a answer) {
	p.t.Helper()
	if a.word != ok {
		p.t.Fatalf("%s: %s", what, a.word)
	}
}

// reach takes the account to a state by the same steps a person takes.
func (p *person) reach(want state) *person {
	p.t.Helper()
	if want == off {
		return p
	}
	p.must("starting to set up", p.start())
	if want == settingUp {
		return p
	}
	p.must("pressing Turn on", p.pressRight())
	if want == ending {
		if got := p.job(jobStart); got != ok {
			p.t.Fatalf("starting the 7 days: %s", got)
		}
	}
	return p
}

// box is one of the table's: what the person is told, and the state they're then in.
type box struct {
	said string
	then state
}

// row is something someone does, and what it must do in each state, in the order of states.
type row struct {
	what  string
	do    func(*person) string
	boxes [4]box
	// later is checked after the state is, for what only time shows.
	later func(*person)
}

// stays is a row that changes nothing, with what's said in each state.
func stays(saidOff, saidSettingUp, saidOn, saidEnding string) [4]box {
	return [4]box{{saidOff, off}, {saidSettingUp, settingUp}, {saidOn, on}, {saidEnding, ending}}
}

const (
	getsIn   = "gets in"
	asked    = "asked for a code"
	notAsked = "not asked for one"
	refused  = "refused"
	noChange = "no change"
)

func (p *person) giveCode(code func() string) string {
	p.t.Helper()
	b := p.open()
	if b.State == pooltest.LetIn {
		return notAsked
	}
	if b.Code(code()); b.State == pooltest.LetIn {
		return getsIn
	}
	return refused
}

// table is the proposal's, row by row and in its order.
var table = []row{
	{what: "Signs in with the password alone", boxes: stays(getsIn, getsIn, asked, asked), do: func(p *person) string {
		switch b := p.open(); b.State {
		case pooltest.LetIn:
			return getsIn
		case pooltest.AskedForCode:
			return asked
		default:
			return b.State
		}
	}},
	{what: "Then enters the right code", boxes: stays(notAsked, notAsked, getsIn, getsIn), do: func(p *person) string {
		return p.giveCode(p.right)
	}},
	{what: "Enters a wrong code", boxes: stays(notAsked, notAsked, refused, refused), do: func(p *person) string {
		return p.giveCode(func() string { p.wrong++; return p.app.Wrong(p.t) })
	}},
	{what: "Enters 5 wrong codes in a row", boxes: stays(notAsked, notAsked, "has to wait, then gets in", "has to wait, then gets in"), do: func(p *person) string {
		if p.open().State == pooltest.LetIn {
			return notAsked
		}
		// In a row, so from none.
		p.signIn()
		right := p.app.Fresh(p.t)
		for range 5 {
			p.giveCode(func() string { return p.app.Wrong(p.t) })
		}
		if got := p.giveCode(func() string { return right }); got != refused {
			return "doesn't have to wait"
		}
		p.s.wait(p.t, 2*time.Second)
		return "has to wait, then " + p.giveCode(func() string { return right })
	}},
	{what: "Uses a sign-in from before it was turned on, to turn it off or delete the account",
		boxes: [4]box{{"allowed", gone}, {"allowed", gone}, {codeSignIn, on}, {codeSignIn, ending}}, do: func(p *person) string {
			if p.app == nil {
				p.before = p.signIn()
			}
			turnOff := p.postBefore(routeOff, map[string]any{})
			remove := p.postBefore(routeDelete, map[string]any{"confirm": "DELETE", "sub": subOf(p.this)})
			if turnOff != remove {
				return turnOff + " to turn it off, " + remove + " to delete"
			}
			if remove == ok {
				return "allowed"
			}
			return remove
		}},
	{what: "Starts setting up", boxes: [4]box{{"a key", settingUp}, {"a new key, and the first setup stops", settingUp}, {codeOn, on}, {codeOn, ending}}, do: func(p *person) string {
		was, first, page := p.state(), p.next, p.setup
		if a := p.start(); a.word != ok {
			return a.word
		}
		if was != settingUp {
			return "a key"
		}
		if first.Key == p.next.Key {
			return "the same key"
		}
		if got := p.press(page, first.Fresh(p.t), p.email()).word; got != codeReplaced {
			return "a new key, and the first setup's Turn on: " + got
		}
		return "a new key, and the first setup stops"
	}},
	{what: "Presses Turn on, with both codes right", boxes: [4]box{{codeOver, off}, {ok, on}, {codeOn, on}, {codeOn, ending}}, do: func(p *person) string {
		return p.pressRight().word
	}},
	{what: "Presses Turn on, with the email's code wrong or too old", boxes: stays(codeOver, codeWrongEmail, codeOn, codeOn), do: func(p *person) string {
		if p.next == nil {
			return p.pressRight().word
		}
		sent := p.email()
		wrong := p.press(p.setup, p.next.Fresh(p.t), notThis(sent)).word
		if wrong != codeWrongEmail || len(p.emails) >= emailsAnHour {
			return wrong
		}
		p.must("asking for the email again", p.post(routeEmail, map[string]any{"setup": p.setup}))
		p.emailed()
		if tooOld := p.press(p.setup, p.next.Fresh(p.t), sent).word; tooOld != wrong {
			return wrong + ", and too old: " + tooOld
		}
		return wrong
	}},
	{what: "Presses Turn on, with the app's code wrong", boxes: stays(codeOver, codeWrongApp+", then to check the clock", codeOn, codeOn), do: func(p *person) string {
		if p.next == nil {
			return p.pressRight().word
		}
		first := p.press(p.setup, p.next.Wrong(p.t), p.email())
		if first.word != codeWrongApp {
			return first.word
		}
		if p.press(p.setup, p.next.Wrong(p.t), p.email()).body["check_clock"] != true {
			return codeWrongApp + ", twice"
		}
		return codeWrongApp + ", then to check the clock"
	}},
	{what: "Presses Turn on, on an older setup page", boxes: stays(codeOver, codeReplaced, codeOn, codeOn), do: func(p *person) string {
		page, app := p.setup, p.next
		if p.app != nil || app == nil || p.state() != settingUp {
			return p.pressRight().word
		}
		p.must("starting again", p.start())
		return p.press(page, app.Fresh(p.t), p.email()).word
	}},
	{what: "Asks for the email again", boxes: stays(codeOver, "a new code each time, then to wait", codeOn, codeOn), do: func(p *person) string {
		ask := func() string {
			setup := p.setup
			if setup == "" {
				setup = "no-such-setup"
			}
			return p.post(routeEmail, map[string]any{"setup": setup}).word
		}
		sent := 0
		for _, at := range p.emails {
			if p.s.at.Sub(at) < time.Hour {
				sent++
			}
		}
		for ; ; sent++ {
			var old string
			if p.next != nil && p.app == nil {
				old = p.email()
			}
			switch got := ask(); {
			case got == codeWait && sent == emailsAnHour:
				return "a new code each time, then to wait"
			case got != ok:
				return got
			case sent == emailsAnHour:
				return "more than " + strconv.Itoa(emailsAnHour) + " in an hour"
			case old == p.email():
				return "the same code again"
			}
			p.emailed()
		}
	}},
	{what: "Leaves setup for 10 minutes", boxes: [4]box{{noChange, off}, {codeOver, off}, {noChange, on}, {noChange, ending}}, do: func(p *person) string {
		waiting := p.state() == settingUp
		p.s.wait(p.t, setupLasts+time.Second)
		if !waiting {
			return noChange
		}
		return p.pressRight().word
	}},
	{what: "Enters the right recovery code", boxes: [4]box{{codeNoMatch, off}, {codeNoMatch, settingUp}, {"off, and used up", off}, {"off, and used up", off}}, do: func(p *person) string {
		code := p.recovery
		if p.app == nil && p.offered != "" {
			// The one on the setup page, which isn't theirs until they press Turn on.
			code = p.offered
		}
		if code == "" {
			code = "AAAAA-AAAAA-AAAAA-AAAAA"
		}
		if got := p.recover(p.account.Username, code).word; got != ok {
			return got
		}
		p.app = nil
		if again := p.recover(p.account.Username, code).word; again != codeNoMatch {
			return "off, and again: " + again
		}
		return "off, and used up"
	}},
	{what: "Enters a wrong recovery code", boxes: stays(codeNoMatch, codeNoMatch, codeNoMatch, codeNoMatch), do: func(p *person) string {
		mine, nobodys := p.recover(p.account.Username, "BBBBB-BBBBB-BBBBB-BBBBB"), p.recover("nobody@example.test", "BBBBB-BBBBB-BBBBB-BBBBB")
		if mine.word != nobodys.word || fmt.Sprint(mine.body) != fmt.Sprint(nobodys.body) {
			return "says whether the email has an account"
		}
		return mine.word
	}},
	{what: "Asks for a new recovery code", boxes: stays(codeOff, codeOff, "signs in again, then a new one replaces the old", "signs in again, then a new one replaces the old"), do: func(p *person) string {
		if p.app != nil {
			if got := p.postBefore(routeRecovery, map[string]any{}); got != codeSignIn {
				return "from an old sign-in: " + got
			}
		}
		a := p.postFresh(routeRecovery, map[string]any{})
		if a.word != ok {
			return a.word
		}
		old, code := p.recovery, a.text("recovery_code")
		if code == "" || code == old {
			return "no new code"
		}
		p.must("saving the new code", p.postFresh(routeSaved, map[string]any{"recovery_code": code}))
		p.recovery = code
		if got := p.recover(p.account.Username, old).word; got != codeNoMatch {
			return "the old one after the new is saved: " + got
		}
		return "signs in again, then a new one replaces the old"
	}},
	{what: "Turns it off", boxes: [4]box{{ok, off}, {ok, off}, {"signs in again, then ok", off}, {"signs in again, then ok", off}}, do: func(p *person) string {
		if p.app == nil {
			return p.postFresh(routeOff, map[string]any{}).word
		}
		if got := p.postBefore(routeOff, map[string]any{}); got != codeSignIn {
			return "from an old sign-in: " + got
		}
		a := p.postFresh(routeOff, map[string]any{})
		if a.word == ok {
			p.app = nil
		}
		return "signs in again, then " + a.word
	}},
	{what: "Uses Forgot password", boxes: stays("a new password", "a new password", "a new password, and asked for a code", "a new password, and asked for a code"), do: func(p *person) string {
		old := p.account
		b := p.s.pool.Browser(p.t).Open(p.s.pool.App, "openid email").Forgot(p.account.Username)
		p.account.Password += "x"
		if b.NewPassword(p.emailAbout("reset"), p.account.Password); p.app != nil && b.State == pooltest.LetIn {
			return "let in by the email alone"
		}
		if got := p.s.pool.Browser(p.t).Open(p.s.pool.App, "openid email").Password(old).State; got != pooltest.AskedForPassword {
			return "the old password: " + got
		}
		if p.open().State == pooltest.AskedForCode {
			return "a new password, and asked for a code"
		}
		return "a new password"
	}},
	{what: "You start the 7 days", boxes: [4]box{{codeOff, off}, {codeOff, settingUp}, {"every device shows when it ends", ending}, {"already_ending", ending}}, do: func(p *person) string {
		if got := p.job(jobStart); got != ok {
			return got
		}
		want := p.s.at.Add(endingRuns)
		for _, device := range []pooltest.Tokens{p.this, p.other} {
			a := p.s.send(p.t, "GET", routeState, p.token(device), nil)
			if ends, err := time.Parse(time.RFC3339, a.text("ends_at")); a.text("state") != string(ending) || err != nil || !ends.Equal(want) {
				return fmt.Sprintf("a device shows %v", a.body)
			}
		}
		return "every device shows when it ends"
	}},
	{what: "Presses Keep it on", boxes: [4]box{{ok, off}, {ok, settingUp}, {ok, on}, {"signs in again, then ok", on}}, do: func(p *person) string {
		if p.state() != ending {
			return p.post(routeKeep, map[string]any{}).word
		}
		if got := p.postBefore(routeKeep, map[string]any{}); got != codeSignIn {
			return "from an old sign-in: " + got
		}
		return "signs in again, then " + p.postFresh(routeKeep, map[string]any{}).word
	}},
	{what: "You end the 7 days", boxes: [4]box{{codeOff, off}, {codeOff, settingUp}, {"not_ending", on}, {"not before 7 days, then every device is signed out", off}}, do: func(p *person) string {
		if got := p.job(jobEnd); got != "too_soon" {
			return got
		}
		// Two days on, so a day before the 7 are up, whenever in them this is.
		a := p.s.send(p.t, "GET", routeState, p.token(p.this), nil)
		ends, err := time.Parse(time.RFC3339, a.text("ends_at"))
		if err != nil {
			return fmt.Sprintf("no end: %v", a.body)
		}
		p.s.wait(p.t, ends.Sub(p.s.at)-time.Minute)
		if got := p.job(jobEnd); got != "too_soon" {
			return "a minute early: " + got
		}
		p.s.wait(p.t, time.Minute)
		if got := p.job(jobEnd); got != ok {
			return "after 7 days: " + got
		}
		for _, device := range []pooltest.Tokens{p.this, p.other} {
			if !p.isOut(device) {
				return "off, and a device is still signed in"
			}
		}
		p.app = nil
		p.signInBoth()
		return "not before 7 days, then every device is signed out"
	}},
	{what: "Signs out or erases other devices", boxes: stays("the others are out", "the others are out", "the others are out", "the others are out"), do: func(p *person) string {
		for _, erase := range []bool{false, true} {
			p.must("signing the others out", p.signInHere(routeOthers, map[string]any{"erase": erase}))
			if !p.isOut(p.other) {
				return "the other is still signed in"
			}
			// What a device asks with its last token, once it can't get another.
			if got := p.s.send(p.t, "POST", routeStatus, p.other.Access, map[string]any{}); got.word != ok || (got.body["erased"] == true) != erase || got.body["deleted"] == true {
				return fmt.Sprintf("erasing %v, the other is told %s %v", erase, got.word, got.body)
			}
			p.other = p.signIn()
		}
		return "the others are out"
	}, later: func(p *person) {
		p.s.wait(p.t, 25*time.Hour)
		if p.isOut(p.this) {
			p.t.Error("this device is out the next day")
		}
	}},
	{what: "Deletes the account", boxes: [4]box{{"everything goes", gone}, {"everything goes", gone}, {"signs in again, then everything goes", gone}, {"signs in again, then everything goes", gone}}, do: func(p *person) string {
		said := "everything goes"
		if p.app != nil {
			said = "signs in again, then everything goes"
			if got := p.postBefore(routeDelete, map[string]any{"confirm": "DELETE", "sub": subOf(p.this)}); got != codeSignIn {
				return "from an old sign-in: " + got
			}
		}
		p.must("deleting", p.postFresh(routeDelete, map[string]any{"confirm": "DELETE", "sub": subOf(p.this)}))
		return said
	}, later: func(p *person) {
		// The deletion's mark goes once every token has lapsed, and with it the last of them.
		for range 2 {
			p.s.send(p.t, "POST", "/_local/account/resume", "", nil)
			p.s.wait(p.t, account.Settle+time.Minute)
		}
		p.s.send(p.t, "POST", "/_local/account/resume", "", nil)
		if got := p.recover(p.account.Username, p.recovery).word; got != codeNoMatch {
			p.t.Errorf("a deleted account's recovery code: %s", got)
		}
	}},
}

// signInHere signs this device in again, then asks: what the app does before anything it won't do from an old sign-in.
func (p *person) signInHere(path string, in map[string]any) answer {
	p.t.Helper()
	// Later than any sign-in before it, which tokens tell apart by the second.
	p.s.wait(p.t, time.Minute)
	p.this = p.signIn()
	return p.s.send(p.t, "POST", path, p.this.Access, in)
}

func notThis(code string) string {
	if code == "000000" {
		return "000001"
	}
	return "000000"
}

// is checks the state the server says and what signing in does, so a note of ours can't disagree with the pool.
func (p *person) is(want state) {
	p.t.Helper()
	if want == gone {
		b := p.s.pool.Browser(p.t).Open(p.s.pool.App, "openid email").Password(p.account)
		// The job that deletes it runs beside the answer.
		for tries := 0; b.State != pooltest.AskedForPassword && tries < 100; tries++ {
			time.Sleep(20 * time.Millisecond)
			b = p.s.pool.Browser(p.t).Open(p.s.pool.App, "openid email").Password(p.account)
		}
		if b.State != pooltest.AskedForPassword {
			p.t.Fatalf("a deleted account's sign-in was %s", b.State)
		}
		return
	}
	if got := p.state(); got != want {
		p.t.Fatalf("the state is %q, want %q", got, want)
	}
	if asks := p.open().State == pooltest.AskedForCode; asks != (want == on || want == ending) {
		p.t.Fatalf("the state is %s, and the password alone being asked for a code is %v", want, asks)
	}
}

func (r row) check(p *person, from state) state {
	p.t.Helper()
	want := r.boxes[slices.Index(states, from)]
	if got := r.do(p); got != want.said {
		p.t.Fatalf("%s, %s: %q, want %q", from, r.what, got, want.said)
	}
	p.is(want.then)
	return want.then
}

// The table is the proposal's: 22 things in 4 states, so 88 boxes, and each has a test.
func TestTheTableIsWhole(t *testing.T) {
	seen := map[string]bool{}
	for _, r := range table {
		if r.do == nil || seen[r.what] {
			t.Errorf("%q has no test, or two", r.what)
		}
		seen[r.what] = true
		for i, b := range r.boxes {
			if b.said == "" || b.then == "" {
				t.Errorf("%s, %s: nothing says what must happen", r.what, states[i])
			}
		}
	}
	if len(table)*len(states) != 88 {
		t.Errorf("%d boxes, want 88", len(table)*len(states))
	}
}

func TestEveryBoxOfTheTable(t *testing.T) {
	s := startService(t)
	for _, r := range table {
		for _, from := range states {
			t.Run(r.what+"/"+string(from), func(t *testing.T) {
				p := s.person(t).reach(from)
				r.check(p, from)
				if r.later != nil {
					r.later(p)
				}
			})
		}
	}
}

// getsBackIn is the one thing that must be true wherever the server stopped: the owner gets in with the password and
// their phone, or, having lost it, with the recovery code they saved.
func (p *person) getsBackIn(lostPhone bool) {
	p.t.Helper()
	b := p.open()
	if b.State == pooltest.LetIn {
		return
	}
	app := p.app
	if app == nil {
		app = p.next
	}
	if !lostPhone {
		p.app = app
		if b.Code(p.right()); b.State != pooltest.LetIn {
			p.t.Fatalf("locked out: the password and a code were %s %s", b.State, b.Problem)
		}
		return
	}
	code := p.recovery
	if code == "" {
		code = p.offered
	}
	p.must("locked out with the phone gone: the recovery code", p.recover(p.account.Username, code))
	if b = p.open(); b.State != pooltest.LetIn {
		p.t.Fatalf("locked out: after the recovery code, the password was %s", b.State)
	}
}

// changes are the three that change whether a code is asked for, each from the state before it.
var changes = []struct {
	what string
	from state
	do   func(*person) answer
}{
	{"turning on", settingUp, (*person).pressRight},
	{"recovering", on, func(p *person) answer { return p.recover(p.account.Username, p.recovery) }},
	{"turning off", on, func(p *person) answer { return p.s.send(p.t, "POST", routeOff, p.this.Access, map[string]any{}) }},
}

func TestStoppingAtAnyPointLeavesAWayIn(t *testing.T) {
	for _, change := range changes {
		for _, lostPhone := range []bool{false, true} {
			t.Run(fmt.Sprintf("%s, lost phone %v", change.what, lostPhone), func(t *testing.T) {
				s := startService(t)
				for calls := 0; ; calls++ {
					p := s.person(t).reach(change.from)
					p.this = p.signIn()
					if change.from == settingUp {
						// Ready first, so that waiting for a code isn't counted.
						p.next.Fresh(t)
						s.wait(t, fakes.CodeEvery)
					}
					s.stopper.after(calls)
					got := change.do(p)
					if !s.stopper.restart() {
						if got.word != ok {
							t.Fatalf("with nothing stopped: %s", got.word)
						}
						if calls < 2 {
							t.Fatalf("it made %d calls, so nothing was tried", calls)
						}
						break
					}
					p.getsBackIn(lostPhone)
				}
			})
		}
	}
}

func TestTwoDevicesAtOnce(t *testing.T) {
	turnOff := func(p *person) answer { return p.s.send(p.t, "POST", routeOff, p.this.Access, map[string]any{}) }
	useCode := func(p *person) answer {
		return p.s.send(p.t, "POST", routeRecover, "", map[string]any{"email": p.account.Username, "recovery_code": p.recovery})
	}
	for _, c := range []struct {
		what        string
		from        state
		one, two    func(*person) answer
		onlyOneDoes bool
	}{
		{"both use the recovery code", on, useCode, useCode, true},
		{"one uses the recovery code and one turns it off", on, useCode, turnOff, false},
		{"both turn it off", on, turnOff, turnOff, false},
		{"both press Turn on", settingUp, nil, nil, false},
	} {
		t.Run(c.what, func(t *testing.T) {
			s := startService(t)
			for range 25 {
				p := s.person(t).reach(c.from)
				p.this = p.signIn()
				one, two := c.one, c.two
				if one == nil {
					in := map[string]any{"setup": p.setup, "app_code": p.next.Fresh(t), "email_code": p.email()}
					one = func(p *person) answer { return p.s.send(t, "POST", routeOn, p.this.Access, in) }
					two = one
				}
				var words [2]string
				var both gosync.WaitGroup
				// Each its own copy, since a person counts what they send.
				first, second := *s, *s
				second.people += 1 << 20
				for i, do := range []func(*person) answer{one, two} {
					q := *p
					q.s = []*service{&first, &second}[i]
					both.Go(func() { words[i] = do(&q).word })
				}
				both.Wait()
				s.people = first.people
				if !slices.Contains(words[:], ok) {
					t.Fatalf("neither worked: %q", words)
				}
				if c.onlyOneDoes && words[0] == words[1] {
					t.Fatal("one recovery code worked twice")
				}
				p.getsBackIn(true)
			}
		})
	}
}

// walks is how many random walks each change runs, and AUTHENTICATOR_SEED replays the ones that failed.
const walks, walkers = 2000, 4

func TestInAnyOrder(t *testing.T) {
	seed := uint64(time.Now().UnixNano())
	if given, err := strconv.ParseUint(os.Getenv("AUTHENTICATOR_SEED"), 10, 64); err == nil {
		seed = given
	}
	t.Logf("AUTHENTICATOR_SEED=%d", seed)
	for walker := range walkers {
		t.Run(strconv.Itoa(walker), func(t *testing.T) {
			t.Parallel()
			s := startService(t)
			random := rand.New(rand.NewPCG(seed, uint64(walker)))
			bystander := s.person(t).reach(on)
			walked := map[string]bool{}
			for walk := range walks / walkers {
				// From any state, since a walk from off seldom gets as far as codes being on.
				at := states[random.IntN(len(states))]
				p, steps := s.person(t).reach(at), []string{"from " + string(at)}
				t.Cleanup(func() {
					if t.Failed() && steps != nil {
						t.Logf("walk %d: %s", walk, strings.Join(steps, "; "))
					}
				})
				for range 12 {
					r := table[random.IntN(len(table))]
					// Its limit on emails is reached once, in its own box: here it would stop every later setup.
					if r.what == "Asks for the email again" || len(p.emails) >= emailsAnHour-1 && at == settingUp {
						continue
					}
					steps = append(steps, r.what)
					walked[r.what+string(at)] = true
					if at = r.check(p, at); at == gone {
						break
					}
					// A device's sign-in lasts longer than this. The walk is about the account, not that.
					if s.at.Sub(p.signedInAt) > 14*24*time.Hour {
						p.signInBoth()
					}
				}
				if at == on || at == ending {
					p.getsBackIn(false)
					p.getsBackIn(true)
					if got := p.recover(p.account.Username, p.recovery).word; got != codeNoMatch {
						t.Fatalf("a recovery code used again: %s", got)
					}
				}
				steps = nil
			}
			if want := (len(table) - 1) * len(states); len(walked) != want {
				t.Errorf("the walks went through %d boxes, want %d", len(walked), want)
			}
			bystander.signInBoth()
			bystander.is(on)
			bystander.getsBackIn(true)
		})
	}
}

// What the table has no box for.

func TestAnOldSignInIsAskedAgainEvenWithACode(t *testing.T) {
	s := startService(t)
	p := s.person(t).reach(ending)
	p.this = p.signIn()
	s.wait(t, 11*time.Minute)
	for _, path := range []string{routeOff, routeRecovery, routeSaved, routeKeep, routeOthers} {
		if got := p.post(path, map[string]any{}).word; got != codeSignIn {
			t.Errorf("%s from a sign-in 11 minutes old: %s", path, got)
		}
	}
	p.is(ending)
}

func TestTheOldRecoveryCodeWorksUntilTheNewOneIsSaved(t *testing.T) {
	p := startService(t).person(t).reach(on)
	p.must("asking for a new one", p.postFresh(routeRecovery, map[string]any{}))
	p.must("the old one", p.recover(p.account.Username, p.recovery))
	p.is(off)
}

// Or someone with a signed-in device could save a code of their own, and turn it off with that.
func TestOnlyARecoveryCodeTheServerMadeCanBeSaved(t *testing.T) {
	p := startService(t).person(t).reach(on)
	const theirs = "CCCCC-CCCCC-CCCCC-CCCCC"
	for _, asked := range []bool{false, true} {
		if asked {
			p.must("asking for a new one", p.postFresh(routeRecovery, map[string]any{}))
		}
		if got := p.postFresh(routeSaved, map[string]any{"recovery_code": theirs}).word; got != codeNoMatch {
			t.Errorf("saving one of their own, a new one asked for %v: %s", asked, got)
		}
		if got := p.recover(p.account.Username, theirs).word; got != codeNoMatch {
			t.Errorf("using it, a new one asked for %v: %s", asked, got)
		}
	}
	p.is(on)
}

// asksToSetUp is the address of the new sign-in that setting up starts with.
func (p *person) asksToSetUp() string {
	p.t.Helper()
	a := p.post(routeSetup, map[string]any{"return": p.s.pool.App.Redirect})
	p.must("starting to set up", a)
	return a.text("url")
}

func setUpPageOf(b *pooltest.Browser) string {
	if b.State != pooltest.LetIn {
		return ""
	}
	return b.Back.Get("setup")
}

// A setup is for the account that asked for it. Otherwise someone could have another person sign in at their address, or
// use a stolen password there, and be shown that account's key.
func TestSettingUpTakesTheSignInOfWhoeverAskedForIt(t *testing.T) {
	s := startService(t)
	thief, victim := s.person(t), s.person(t)
	b := s.pool.Browser(t).Follow(s.pool.App, thief.asksToSetUp()).Password(victim.account)
	if setUpPageOf(b) != "" {
		t.Error("someone else's sign-in opened the setup page")
	}
	for _, p := range []*person{thief, victim} {
		p.is(off)
	}
}

// Someone at a browser that's signed in already hasn't shown they know the password.
func TestSettingUpTakesANewSignIn(t *testing.T) {
	s := startService(t)
	p := s.person(t)
	// As the server gives the address, and without the sign-out it may begin with, as someone who edits it would try.
	for _, edited := range []bool{false, true} {
		b := p.open()
		s.wait(t, time.Minute)
		address := p.asksToSetUp()
		if edited {
			address = strings.Replace(address, "/logout?", "/oauth2/authorize?", 1)
		}
		if setUpPageOf(b.Follow(s.pool.App, address)) != "" {
			t.Errorf("a browser signed in before opened the setup page with no password, the address edited %v", edited)
		}
	}
	p.is(off)
}

func TestASetupsSignInWorksOnce(t *testing.T) {
	s := startService(t)
	p := s.person(t)
	address := p.asksToSetUp()
	if setUpPageOf(s.pool.Browser(t).Follow(s.pool.App, address).Password(p.account)) == "" {
		t.Fatal("the first sign-in didn't open the setup page")
	}
	if setUpPageOf(s.pool.Browser(t).Follow(s.pool.App, address).Password(p.account)) != "" {
		t.Error("the same address opened a second setup page")
	}
	made := s.send(t, "GET", "/account/authenticator/callback?code=made-up&state=made-up", "", nil).word
	if made == ok || strings.HasPrefix(made, "status 404") {
		t.Errorf("a sign-in nobody asked for: %s", made)
	}
}

func TestSettingUpComesBackOnlyToTheApp(t *testing.T) {
	p := startService(t).person(t)
	for _, address := range []string{"https://elsewhere.example.test/", "javascript:alert(1)", p.s.pool.App.Redirect + ".example.test", ""} {
		if got := p.post(routeSetup, map[string]any{"return": address}).word; got != codeReturn {
			t.Errorf("back to %q: %s", address, got)
		}
	}
}

// With a stolen password, the emailed code is all that's left to guess, and it has six digits. The limit is somewhere from
// 10 guesses, more than anyone's mistakes, to 30, whatever setup they're in.
func TestGuessingTheEmailedCodeStops(t *testing.T) {
	p := startService(t).person(t)
	for guesses := 0; guesses < 30; guesses++ {
		if guesses%10 == 0 {
			p.must("starting to set up", p.start())
		}
		got := p.press(p.setup, p.next.Wrong(t), notThis(p.email())).word
		if got == codeWait {
			if guesses < 10 {
				t.Errorf("only %d guesses", guesses)
			}
			if right := p.pressRight().word; right != codeWait {
				t.Errorf("then the right codes: %s", right)
			}
			p.is(settingUp)
			return
		}
		if got != codeWrongEmail && got != codeWrongApp {
			t.Fatalf("guess %d: %s", guesses+1, got)
		}
	}
	t.Error("30 guesses in a few minutes, and no wait")
}

func TestSomeoneElsesSetupPageIsNoUse(t *testing.T) {
	s := startService(t)
	p, thief := s.person(t).reach(settingUp), s.person(t)
	if got := thief.post(routeKey, map[string]any{"setup": p.setup}).word; got != codeOver {
		t.Errorf("reading its key: %s", got)
	}
	if got := thief.post(routeOn, map[string]any{"setup": p.setup, "app_code": p.next.Fresh(t), "email_code": p.email()}).word; got != codeOver {
		t.Errorf("pressing its Turn on: %s", got)
	}
	thief.is(off)
	p.is(settingUp)
}

func TestGuessingRecoveryCodesSlowsDownWhoeverGuesses(t *testing.T) {
	s := startService(t)
	p := s.person(t).reach(on)
	guess := func(address, code string) string {
		raw, _ := json.Marshal(map[string]string{"email": p.account.Username, "recovery_code": code})
		req, _ := http.NewRequest("POST", s.base+routeRecover, bytes.NewReader(raw))
		req.Header.Set(addressHeader, address)
		return s.do(t, req).word
	}
	last := ""
	for range 50 {
		if last = guess("192.0.2.1:4711", "BBBBB-BBBBB-BBBBB-BBBBB"); last != codeNoMatch {
			break
		}
	}
	if last != codeWait {
		t.Fatalf("50 guesses from one address: %s", last)
	}
	if got := guess("192.0.2.1:9999", p.recovery); got != codeWait {
		t.Errorf("from another port of it, with the right code: %s", got)
	}
	// So nobody can block someone else's recovery.
	if got := guess("198.51.100.7:4711", p.recovery); got != ok {
		t.Errorf("the owner, from their own address: %s", got)
	}
}

func TestNoSecretIsLoggedOrLeftInTheTable(t *testing.T) {
	s := startService(t)
	p := s.person(t).reach(settingUp)
	// A refusal is logged too.
	p.press(p.setup, p.next.Wrong(t), p.email())
	p.must("pressing Turn on", p.pressRight())
	rows, err := s.db.Scan(context.Background(), &dynamodb.ScanInput{TableName: aws.String(s.table)})
	if err != nil {
		t.Fatal(err)
	}
	raw, _ := json.Marshal(rows.Items)
	left := string(raw)
	if !strings.Contains(left, subOf(p.this)) {
		t.Fatal("the table has nothing of theirs, so it isn't where the server keeps it")
	}
	p.recover(p.account.Username, "BBBBB-BBBBB-BBBBB-BBBBB")
	p.must("the recovery code", p.recover(p.account.Username, p.recovery))
	for name, secret := range map[string]string{"the key": p.next.Key, "the recovery code": p.recovery, "the server's client's secret": serverClient.Secret} {
		if strings.Contains(left, secret) || strings.Contains(left, strings.ReplaceAll(secret, "-", "")) {
			t.Errorf("once codes are on, the table still has %s", name)
		}
	}
	for name, secret := range map[string]string{
		"the key": p.next.Key, "the recovery code": p.recovery, "the email address": p.account.Username,
		"the server's client's secret": serverClient.Secret, "the setup's id": p.setup,
	} {
		if strings.Contains(s.logs.String(), secret) {
			t.Errorf("the log has %s", name)
		}
	}
}
