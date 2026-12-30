// Package pooltest is the list of what we count on the user pool for, now that someone can turn on a code from an
// authenticator app. One list, checked on the stand-in (internal/fakes) with each change and on staging's real pool
// (integration), so a stand-in that's wrong shows up. It sits apart from fakes because cmd/local imports fakes, and this
// package would bring testing into that binary.
package pooltest

import (
	"regexp"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/BSchrift/open-multiscale-planning/backend/internal/fakes"
)

const (
	appScope    = "openid email"
	serverScope = "openid " + fakes.AdminScope
)

// Run checks everything on the list, each on a pool of its own from newPool, all at once: most of the time goes on
// waiting for the next code, and ten minutes on one that waits on purpose.
func Run(t *testing.T, newPool func(*testing.T) Pool) {
	for _, check := range []struct {
		name string
		run  func(*testing.T, Pool)
	}{
		{"nothing is on until it's turned on", nothingIsOnUntilItsTurnedOn},
		{"the sign-in page asks for a code once it's on", thePageAsksForACode},
		{"only the server may ask for the extra permission", onlyTheServerMayAsk},
		{"the extra permission ends when it's cancelled", thePermissionEnds},
		{"a device stays signed in when it's turned on", aDeviceStaysSignedIn},
		{"a browser from before can't pass for a sign-in with a code", aBrowserFromBefore},
		{"a code is still asked for after Forgot password", aCodeAfterForgotPassword},
		{"a code works once", aCodeWorksOnce},
		{"a key from a setup left for ten minutes still works", aKeyLeftForTenMinutes},
		{"turning it off lets the password in alone, and a new setup has a new key", turningItOff},
		{"the account's email gets a code, and only the newest one works", theEmailsCode},
	} {
		t.Run(check.name, func(t *testing.T) {
			t.Parallel()
			check.run(t, newPool(t))
		})
	}
}

// signIn gives the password, wherever that leads.
func (p Pool) signIn(t *testing.T, account Account) *Browser {
	t.Helper()
	return p.Browser(t).Open(p.App, appScope).Password(account)
}

func (p Pool) mustLetIn(t *testing.T, b *Browser, problem string) {
	t.Helper()
	if b.State != LetIn {
		t.Fatalf("%s: %s %s, %s", problem, b.State, b.Problem, b.describe())
	}
}

// must makes a call that has to work.
func (p Pool) must(t *testing.T, operation string, in map[string]any) map[string]any {
	t.Helper()
	out, refusal := p.Call(t, operation, in)
	if refusal != "" {
		t.Fatalf("%s: %s", operation, refusal)
	}
	return out
}

// offered signs an account in through the server's client, as setting up does, and has a new key made for it.
func (p Pool) offered(t *testing.T, account Account) (Tokens, *Authenticator) {
	t.Helper()
	b := p.Browser(t).Open(p.Server, serverScope).Password(account)
	p.mustLetIn(t, b, "the server's client can't sign the person in")
	server := b.Tokens()
	key, _ := p.must(t, "AssociateSoftwareToken", map[string]any{"AccessToken": server.Access})["SecretCode"].(string)
	return server, &Authenticator{Key: key, pool: p}
}

// verified shows the pool a code from the key, which it takes before codes can be turned on.
func (p Pool) verified(t *testing.T, server Tokens, app *Authenticator) {
	t.Helper()
	if status := p.must(t, "VerifySoftwareToken", map[string]any{"AccessToken": server.Access, "UserCode": app.Fresh(t)})["Status"]; status != "SUCCESS" {
		t.Fatalf("VerifySoftwareToken: %v", status)
	}
}

func (p Pool) preferred(t *testing.T, server Tokens) {
	t.Helper()
	p.must(t, "SetUserMFAPreference", map[string]any{"AccessToken": server.Access, "SoftwareTokenMfaSettings": map[string]bool{"Enabled": true, "PreferredMfa": true}})
}

func (p Pool) turnedOn(t *testing.T, account Account) (Tokens, *Authenticator) {
	t.Helper()
	server, app := p.offered(t, account)
	p.verified(t, server, app)
	p.preferred(t, server)
	return server, app
}

// saysOn is whether the pool says the account has a code on, which is what the server goes by.
func (p Pool) saysOn(t *testing.T, server Tokens) bool {
	t.Helper()
	factors, _ := p.must(t, "GetUser", map[string]any{"AccessToken": server.Access})["UserMFASettingList"].([]any)
	return slices.Contains(factors, any("SOFTWARE_TOKEN_MFA"))
}

func nothingIsOnUntilItsTurnedOn(t *testing.T, p Pool) {
	account := p.Make(t)
	p.mustLetIn(t, p.signIn(t, account), "with nothing set up, the password alone should get in")
	server, app := p.offered(t, account)
	p.mustLetIn(t, p.signIn(t, account), "with a key made and no code shown, the password alone should get in")
	if _, refusal := p.Call(t, "VerifySoftwareToken", map[string]any{"AccessToken": server.Access, "UserCode": app.Wrong(t)}); refusal == "" {
		t.Error("a wrong code was taken as proof of the key")
	}
	p.verified(t, server, app)
	// The step the server could stop at. If a code is asked for here, the recovery code has to be stored before this
	// call, not only before the next.
	p.mustLetIn(t, p.signIn(t, account), "with the key proved and codes not turned on, the password alone should get in")
	if p.saysOn(t, server) {
		t.Error("the pool says codes are on before they're turned on")
	}
	p.preferred(t, server)
	if !p.saysOn(t, server) {
		t.Error("the pool doesn't say codes are on once they are")
	}
}

func thePageAsksForACode(t *testing.T, p Pool) {
	account := p.Make(t)
	_, app := p.turnedOn(t, account)
	b := p.signIn(t, account)
	if b.State != AskedForCode {
		t.Fatalf("question 1: the sign-in page should ask for a code, but the sign-in was %s %s, %s. The newer pages come first, and which pages is asked again", b.State, b.Problem, b.describe())
	}
	if b.Code(app.Wrong(t)); b.State == LetIn {
		t.Error("a wrong code got in")
	}
	if b = p.signIn(t, account).Code(app.Shown(t, p.Now().Add(-5*time.Minute))); b.State == LetIn {
		t.Error("a code from five minutes ago got in")
	}
	p.mustLetIn(t, p.signIn(t, account).Code(app.Fresh(t)), "the right code should get in")
}

func onlyTheServerMayAsk(t *testing.T, p Pool) {
	account := p.Make(t)
	mayNot := func(how string, tokens Tokens) {
		t.Helper()
		if _, refusal := p.Call(t, "AssociateSoftwareToken", map[string]any{"AccessToken": tokens.Access}); refusal == "" {
			t.Errorf("question 2: the app's own sign-in, %s, may set up an authenticator app. A stolen password could then lock someone out", how)
		}
	}
	b := p.Browser(t).Open(p.App, appScope+" "+fakes.AdminScope)
	if b.State == AskedForPassword {
		b.Password(account)
	}
	if b.State == LetIn {
		tokens := b.Tokens()
		if strings.Contains(tokens.Claims(t).Scope, fakes.AdminScope) {
			t.Error("question 2: the app's client was given the extra permission")
		}
		mayNot("asking for the extra permission", tokens)
	}
	app := p.signIn(t, account).Tokens()
	mayNot("as it is", app)
	// The pool's own call for renewing gives tokens a scope by other rules than the pages do.
	out, refusal := p.Call(t, "InitiateAuth", map[string]any{"AuthFlow": "REFRESH_TOKEN_AUTH", "ClientId": p.App.ID, "AuthParameters": map[string]string{"REFRESH_TOKEN": app.Refresh}})
	if refusal == "" {
		result, _ := out["AuthenticationResult"].(map[string]any)
		access, _ := result["AccessToken"].(string)
		mayNot("renewed by the pool's own call", Tokens{Access: access})
	}
	for name, client := range map[string]Client{"app": p.App, "server": p.Server} {
		if _, refusal := p.Call(t, "InitiateAuth", map[string]any{"AuthFlow": "USER_PASSWORD_AUTH", "ClientId": client.ID, "AuthParameters": map[string]string{"USERNAME": account.Username, "PASSWORD": account.Password}}); refusal == "" {
			t.Errorf("question 2: the %s's client signs in by password without the pages", name)
		}
	}
	// Anyone can start a sign-in for the server's client. Only its secret finishes one.
	b = p.Browser(t).Open(p.Server, serverScope).Password(account)
	p.mustLetIn(t, b, "the server's client can't sign the person in")
	b.client.Secret = ""
	if got := p.token(t, b.client, map[string][]string{"grant_type": {"authorization_code"}, "code": {b.code}, "redirect_uri": {b.client.Redirect}, "code_verifier": {b.verifier}}); got.Access != "" {
		t.Error("question 2: the server's client gave tokens without its secret")
	}
}

func thePermissionEnds(t *testing.T, p Pool) {
	server, _ := p.offered(t, p.Make(t))
	p.Revoke(t, p.Server, server.Refresh)
	if _, refusal := p.Call(t, "AssociateSoftwareToken", map[string]any{"AccessToken": server.Access}); refusal == "" {
		t.Error("the server's permission still works after it's cancelled, until its hour is up")
	}
}

func aDeviceStaysSignedIn(t *testing.T, p Pool) {
	account := p.Make(t)
	device := p.signIn(t, account).Tokens()
	p.turnedOn(t, account)
	if got := p.Renew(t, p.App, device.Refresh); got.Access == "" {
		t.Fatalf("question 3: turning it on signed the device out: %s. The page that turns it on has to say so", got.Error)
	}
}

func aBrowserFromBefore(t *testing.T, p Pool) {
	account := p.Make(t)
	browser := p.signIn(t, account)
	before := browser.Tokens().Claims(t).AuthTime
	p.Wait(2 * time.Second)
	p.turnedOn(t, account)
	// Asked for something, it's no way round. Let straight back in, as within the hour it is, it has to say when it
	// signed in: the server refuses what a sign-in from before codes were on asks for, and goes by that time.
	if browser.Open(p.App, appScope); browser.State == LetIn {
		if after := browser.Tokens().Claims(t).AuthTime; after != before {
			t.Errorf("a browser that signed in %d seconds before it was let back in with no code says it signed in just now, so its time can't show whether a code was used", after-before)
		}
	}
}

var sixDigits = regexp.MustCompile(`(?:^|[^#\w])(\d{6})(?:\W|$)`)

// EmailedCode is the code in an email's text.
func EmailedCode(t *testing.T, text string) string {
	t.Helper()
	found := sixDigits.FindStringSubmatch(text)
	if found == nil {
		t.Fatalf("no 6-digit code in an email of %d characters", len(text))
	}
	return found[1]
}

func (p Pool) needsMail(t *testing.T) {
	t.Helper()
	if p.Mail == nil {
		t.Skip("needs: a mailbox, which only an environment with a zone has")
	}
}

func aCodeAfterForgotPassword(t *testing.T, p Pool) {
	p.needsMail(t)
	account := p.Make(t)
	_, app := p.turnedOn(t, account)
	b := p.Browser(t).Open(p.App, appScope).Forgot(account.Username)
	account.Password = "A-new-1-" + account.Password
	if b.NewPassword(EmailedCode(t, p.Mail(t, account.Username, 1)), account.Password); b.State == LetIn {
		t.Error("question 4: a new password by email got in with no code, so whoever reads the email gets round it")
	}
	b = p.signIn(t, account)
	if b.State != AskedForCode {
		t.Fatalf("question 4: after Forgot password the page should still ask for a code, but the sign-in was %s %s", b.State, b.Problem)
	}
	p.mustLetIn(t, b.Code(app.Fresh(t)), "the new password and a code should get in")
}

func aCodeWorksOnce(t *testing.T, p Pool) {
	account := p.Make(t)
	_, app := p.turnedOn(t, account)
	if b := p.signIn(t, account).Code(app.used); b.State == LetIn {
		t.Error("question 5: the code that turned it on was taken again to sign in")
	}
	code := app.Fresh(t)
	p.mustLetIn(t, p.signIn(t, account).Code(code), "a fresh code should get in")
	if b := p.signIn(t, account).Code(code); b.State == LetIn {
		t.Error("question 5: the same code signed in twice, so one seen over a shoulder works until it runs out")
	}
}

func aKeyLeftForTenMinutes(t *testing.T, p Pool) {
	account := p.Make(t)
	server, app := p.offered(t, account)
	p.Wait(10 * time.Minute)
	_, refusal := p.Call(t, "VerifySoftwareToken", map[string]any{"AccessToken": server.Access, "UserCode": app.Fresh(t)})
	if refusal != "" {
		t.Fatalf("question 6: a key from a setup left for ten minutes is refused: %s. The setup page has to give less time than that", refusal)
	}
	p.preferred(t, server)
	p.mustLetIn(t, p.signIn(t, account).Code(app.Fresh(t)), "a code from that key should get in")
}

func turningItOff(t *testing.T, p Pool) {
	account := p.Make(t)
	server, old := p.turnedOn(t, account)
	p.TurnOff(t, account.Username)
	if p.saysOn(t, server) {
		t.Error("the pool says codes are on after they're turned off")
	}
	p.mustLetIn(t, p.signIn(t, account), "with codes turned off, the password alone should get in")
	_, app := p.turnedOn(t, account)
	if app.Key == old.Key {
		t.Error("setting up again gave the same key")
	}
	if b := p.signIn(t, account).Code(old.Fresh(t)); b.State == LetIn {
		t.Error("a code from the app that was turned off got in")
	}
	p.mustLetIn(t, p.signIn(t, account).Code(app.Fresh(t)), "a code from the new app should get in")
}

func theEmailsCode(t *testing.T, p Pool) {
	p.needsMail(t)
	account := p.Make(t)
	server, _ := p.offered(t, account)
	ask := func(n int) string {
		p.must(t, "GetUserAttributeVerificationCode", map[string]any{"AccessToken": server.Access, "AttributeName": "email"})
		return EmailedCode(t, p.Mail(t, account.Username, n))
	}
	give := func(code string) string {
		_, refusal := p.Call(t, "VerifyUserAttribute", map[string]any{"AccessToken": server.Access, "AttributeName": "email", "Code": code})
		return refusal
	}
	first := ask(1)
	second := ask(2)
	if first == second {
		t.Error("asking again sent the same code, so the old one doesn't stop")
	} else if give(first) == "" {
		t.Error("a code still works after a newer one is sent")
	}
	if refusal := give(second); refusal != "" {
		t.Errorf("the newest code was refused: %s", refusal)
	}
}
