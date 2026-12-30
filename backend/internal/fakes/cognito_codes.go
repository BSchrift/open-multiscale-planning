package fakes

import (
	"crypto"
	"crypto/rand"
	"crypto/rsa"
	"crypto/sha256"
	"encoding/base32"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"html"
	"math/big"
	"net/http"
	"net/url"
	"slices"
	"strings"
	"time"
)

// AdminScope lets a token change its own account's sign-in, such as set up an authenticator app.
const AdminScope = "aws.cognito.signin.user.admin"

const (
	waitingTTL   = 3 * time.Minute
	formCookie   = "XSRF-TOKEN"
	freeAttempts = 5
	longestWait  = 15 * time.Minute
)

// PoolClient is one of the pool's sign-in clients: what it may ask for, and its secret if it has one.
type PoolClient struct {
	ID, Secret string
	Scopes     []string
}

// AddClient adds a client beside the app's.
func (c *Cognito) AddClient(client PoolClient) {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.clients[client.ID] = client
}

// MakeAccount gives a username a password, which Pages asks for.
func (c *Cognito) MakeAccount(username, password string) {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.account(username).password = password
}

// Mail is every email the pool sent an address, oldest first.
func (c *Cognito) Mail(to string) []string {
	c.mu.Lock()
	defer c.mu.Unlock()
	return slices.Clone(c.mail[to])
}

type poolAccount struct {
	password string
	// offered is the app last given a key, and app the one a code has been right for.
	offered, app authenticatorApp
	// on is whether signing in asks for a code.
	on          bool
	failures    int
	lockedUntil time.Time
	// resetCode and emailCode were emailed for a new password, and to prove the address.
	resetCode, emailCode string
}

// authenticatorApp is a key an app was given, and the newest of its codes taken, since each works once.
type authenticatorApp struct {
	key      string
	usedStep int64
}

// account is a username's, made on first use. The caller holds the lock.
func (c *Cognito) account(username string) *poolAccount {
	if c.accounts[username] == nil {
		c.accounts[username] = &poolAccount{}
	}
	return c.accounts[username]
}

// signInRequest is what a client asked a sign-in for.
type signInRequest struct{ clientID, challenge, redirect, state, scope string }

func (s signInRequest) back(params url.Values) string {
	target, _ := url.Parse(s.redirect)
	if s.state != "" {
		params.Set("state", s.state)
	}
	target.RawQuery = params.Encode()
	return target.String()
}

// waitingSignIn is a sign-in on a page: past the password when username is set.
type waitingSignIn struct {
	signInRequest
	username string
	expires  time.Time
}

func (c *Cognito) signInRequest(q url.Values) (signInRequest, string) {
	c.mu.Lock()
	client, found := c.clients[q.Get("client_id")]
	c.mu.Unlock()
	request := signInRequest{q.Get("client_id"), q.Get("code_challenge"), q.Get("redirect_uri"), q.Get("state"), q.Get("scope")}
	if _, err := url.Parse(request.redirect); err != nil || !found || q.Get("response_type") != "code" || request.redirect == "" ||
		request.challenge == "" || q.Get("code_challenge_method") != "S256" {
		return request, "invalid_request"
	}
	if request.scope == "" {
		request.scope = strings.Join(client.Scopes, " ")
	}
	for _, scope := range strings.Fields(request.scope) {
		if !slices.Contains(client.Scopes, scope) {
			return request, "invalid_scope"
		}
	}
	return request, ""
}

// clientOf is the client a token request comes from, proved by its secret if it has one.
func (c *Cognito) clientOf(r *http.Request) (PoolClient, bool) {
	if r.ParseForm() != nil {
		return PoolClient{}, false
	}
	id, secret, basic := r.BasicAuth()
	if !basic {
		id, secret = r.PostForm.Get("client_id"), r.PostForm.Get("client_secret")
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	client, found := c.clients[id]
	return client, found && client.Secret == secret
}

// The pages. shortcut: their addresses and fields are a guess at the real ones, which AWS doesn't document, so pooltest
// finds its way by what a form asks for, never by a name.

func (c *Cognito) wait(request signInRequest, username string) string {
	id := randomToken()
	c.mu.Lock()
	defer c.mu.Unlock()
	c.waiting[id] = waitingSignIn{request, username, c.now().Add(waitingTTL)}
	return id
}

// form is a page with one form, whose hidden fields tie it to this browser and this sign-in.
func (c *Cognito) form(w http.ResponseWriter, action, waiting, problem, fields string) {
	token := randomToken()
	http.SetCookie(w, &http.Cookie{Name: formCookie, Value: token, Path: "/", HttpOnly: true, SameSite: http.SameSiteLaxMode})
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	// From the root, since the local stack serves the pool under a path that only its address says.
	issuer, _ := url.Parse(c.issuer)
	fmt.Fprintf(w, `<!doctype html><title>Sign in</title><p role="alert">%s</p><form method="post" action="%s">
<input type="hidden" name="_csrf" value="%s"><input type="hidden" name="session" value="%s">%s<button>Continue</button></form>`,
		html.EscapeString(problem), issuer.Path+"/"+action, token, waiting, fields)
}

const (
	passwordFields = `<label>Email <input name="username" type="text" autocomplete="username"></label>
<label>Password <input name="password" type="password"></label><a href="%s/forgotPassword?session=%s">Forgot your password?</a>`
	codeFields  = `<label>Code <input name="code" type="text" inputmode="numeric" autocomplete="one-time-code"></label>`
	emailFields = `<label>Email <input name="username" type="text"></label>`
	resetFields = `<label>Code <input name="code" type="text"></label><label>New password <input name="password" type="password"></label>
<label>New password again <input name="confirm" type="password"></label>`
)

func (c *Cognito) passwordPage(w http.ResponseWriter, request signInRequest, problem string) {
	id := c.wait(request, "")
	issuer, _ := url.Parse(c.issuer)
	c.form(w, "login", id, problem, fmt.Sprintf(passwordFields, issuer.Path, id))
}

// resume is the sign-in a page's form belongs to, once, or false for one that's gone, too old or another browser's.
func (c *Cognito) resume(w http.ResponseWriter, r *http.Request) (waitingSignIn, bool) {
	cookie, err := r.Cookie(formCookie)
	id := r.FormValue("session")
	c.mu.Lock()
	defer c.mu.Unlock()
	waiting, found := c.waiting[id]
	if r.Method == http.MethodPost {
		delete(c.waiting, id)
		found = found && err == nil && r.PostFormValue("_csrf") == cookie.Value
	}
	if !found || c.now().After(waiting.expires) {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid_session"})
		return waiting, false
	}
	return waiting, true
}

func (c *Cognito) takePassword(w http.ResponseWriter, r *http.Request) {
	waiting, ok := c.resume(w, r)
	if !ok {
		return
	}
	username := r.PostFormValue("username")
	c.mu.Lock()
	account := c.accounts[username]
	right := account != nil && account.password != "" && account.password == r.PostFormValue("password") && !c.deleted[username]
	c.mu.Unlock()
	if !right {
		c.passwordPage(w, waiting.signInRequest, "Incorrect username or password.")
		return
	}
	c.passwordTaken(w, r, waiting.signInRequest, username)
}

// passwordTaken lets someone in, or asks for a code once they've turned one on.
func (c *Cognito) passwordTaken(w http.ResponseWriter, r *http.Request, request signInRequest, username string) {
	c.mu.Lock()
	account := c.accounts[username]
	ask := account != nil && account.on
	c.mu.Unlock()
	if ask {
		c.form(w, "mfa", c.wait(request, username), "", codeFields)
		return
	}
	c.letIn(w, r, request, username, c.now())
}

func (c *Cognito) takeCode(w http.ResponseWriter, r *http.Request) {
	waiting, ok := c.resume(w, r)
	if !ok {
		return
	}
	c.mu.Lock()
	account := c.account(waiting.username)
	refused := account.signInCode(r.PostFormValue("code"), c.now())
	c.mu.Unlock()
	if refused != "" {
		c.form(w, "mfa", c.wait(waiting.signInRequest, waiting.username), "Invalid code. Try again.", codeFields)
		return
	}
	c.letIn(w, r, waiting.signInRequest, waiting.username, c.now())
}

// use is a code of the app's used up, or why it can't be, by the pool's names for it. The code before and the one after
// are taken too, for a phone whose clock is a little out.
func (app *authenticatorApp) use(code string, now time.Time) string {
	for _, out := range []time.Duration{0, -CodeEvery, CodeEvery} {
		at := now.Add(out)
		if want, err := AuthenticatorCode(app.key, at); err != nil || want != code {
			continue
		}
		if codeStep(at) <= app.usedStep {
			return "ExpiredCodeException"
		}
		app.usedStep = codeStep(at)
		return ""
	}
	return "CodeMismatchException"
}

// signInCode is use at sign-in. As AWS documents, five wrong ones in a row make every code wait, the right one too: a
// second, then twice as long after each more, to about 15 minutes.
func (a *poolAccount) signInCode(code string, now time.Time) string {
	if now.Before(a.lockedUntil) {
		return "NotAuthorizedException"
	}
	refused := a.app.use(code, now)
	if refused == "" {
		a.failures = 0
		return ""
	}
	a.failures++
	if over := a.failures - freeAttempts; over >= 0 {
		a.lockedUntil = now.Add(min(time.Second<<min(over, 20), longestWait))
	}
	return refused
}

func (c *Cognito) forgotPassword(w http.ResponseWriter, r *http.Request) {
	waiting, ok := c.resume(w, r)
	if !ok {
		return
	}
	if r.Method == http.MethodGet {
		c.form(w, "forgotPassword", c.wait(waiting.signInRequest, ""), "", emailFields)
		return
	}
	username := r.PostFormValue("username")
	c.mu.Lock()
	if account := c.accounts[username]; account != nil {
		account.resetCode = sixDigits()
		c.mail[username] = append(c.mail[username], "Your password reset code is "+account.resetCode)
	}
	c.mu.Unlock()
	c.form(w, "confirmForgotPassword", c.wait(waiting.signInRequest, username), "", resetFields)
}

// newPassword goes on as if the new password had been typed on the sign-in page. AWS doesn't say whether the real page does.
func (c *Cognito) newPassword(w http.ResponseWriter, r *http.Request) {
	waiting, ok := c.resume(w, r)
	if !ok {
		return
	}
	code, password := r.PostFormValue("code"), r.PostFormValue("password")
	c.mu.Lock()
	account := c.accounts[waiting.username]
	right := account != nil && account.resetCode != "" && account.resetCode == code && password != "" && password == r.PostFormValue("confirm")
	if right {
		account.password, account.resetCode = password, ""
	}
	c.mu.Unlock()
	if !right {
		c.form(w, "confirmForgotPassword", c.wait(waiting.signInRequest, waiting.username), "Invalid code.", resetFields)
		return
	}
	c.passwordTaken(w, r, waiting.signInRequest, waiting.username)
}

// poolCall is the fields of every call to the pool's API that the stand-in answers.
type poolCall struct {
	Filter, Username, Password string
	AccessToken, UserCode      string
	AttributeName, Code        string
	AuthFlow, ClientID         string
	AuthParameters             map[string]string
	SoftwareTokenMfaSettings   *struct{ Enabled bool }
}

// codeCall answers the calls that set up, use and turn off an authenticator app.
func (c *Cognito) codeCall(w http.ResponseWriter, operation string, body poolCall) {
	refuse := func(name string) { writeJSON(w, http.StatusBadRequest, map[string]string{"__type": name}) }
	answer := func(out map[string]any) { writeJSON(w, http.StatusOK, out) }

	switch operation {
	case "InitiateAuth":
		// Every client here signs in on the pages only, so all this does is renew a sign-in, for a client with no secret.
		c.mu.Lock()
		grant, found := c.refresh[body.AuthParameters["REFRESH_TOKEN"]]
		found = found && grant.clientID == body.ClientID && c.clients[body.ClientID].Secret == "" && !c.deleted[grant.username] && !c.now().After(grant.expires)
		c.mu.Unlock()
		switch {
		case body.AuthFlow != "REFRESH_TOKEN_AUTH":
			refuse("InvalidParameterException")
		case !found:
			refuse("NotAuthorizedException")
		default:
			access, id, err := c.tokensFor(grant)
			if err != nil {
				refuse("InternalErrorException")
				return
			}
			answer(map[string]any{"AuthenticationResult": map[string]any{"AccessToken": access, "IdToken": id, "TokenType": "Bearer", "ExpiresIn": int(accessTokenTTL.Seconds())}})
		}
		return
	case "AdminSetUserPassword":
		c.MakeAccount(body.Username, body.Password)
		answer(map[string]any{})
		return
	case "AdminSetUserMFAPreference":
		c.mu.Lock()
		defer c.mu.Unlock()
		if c.deleted[body.Username] {
			refuse("UserNotFoundException")
			return
		}
		c.prefer(c.account(body.Username), body, refuse, answer)
		return
	}

	username, ok := c.ownerOf(body.AccessToken)
	if !ok {
		refuse("NotAuthorizedException")
		return
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	account := c.account(username)
	switch operation {
	case "GetUser":
		factors := []string{}
		if account.on {
			factors = append(factors, "SOFTWARE_TOKEN_MFA")
		}
		answer(map[string]any{"Username": username, "UserMFASettingList": factors})
	case "AssociateSoftwareToken":
		key := make([]byte, 32)
		rand.Read(key)
		account.offered = authenticatorApp{key: base32.StdEncoding.WithPadding(base32.NoPadding).EncodeToString(key)}
		answer(map[string]any{"SecretCode": account.offered.key})
	case "VerifySoftwareToken":
		if account.offered.use(body.UserCode, c.now()) != "" {
			refuse("EnableSoftwareTokenMFAException")
			return
		}
		account.app, account.offered = account.offered, authenticatorApp{}
		answer(map[string]any{"Status": "SUCCESS"})
	case "SetUserMFAPreference":
		c.prefer(account, body, refuse, answer)
	case "GetUserAttributeVerificationCode":
		account.emailCode = sixDigits()
		c.mail[username] = append(c.mail[username], "Your verification code is "+account.emailCode)
		answer(map[string]any{"CodeDeliveryDetails": map[string]string{"AttributeName": body.AttributeName, "DeliveryMedium": "EMAIL"}})
	case "VerifyUserAttribute":
		if account.emailCode == "" || account.emailCode != body.Code {
			refuse("CodeMismatchException")
			return
		}
		account.emailCode = ""
		answer(map[string]any{})
	default:
		refuse("InvalidParameterException")
	}
}

// prefer turns asking for a code on or off. Off forgets the app, as setting up again gives a new key.
func (c *Cognito) prefer(account *poolAccount, body poolCall, refuse func(string), answer func(map[string]any)) {
	if body.SoftwareTokenMfaSettings == nil || body.SoftwareTokenMfaSettings.Enabled && account.app.key == "" {
		refuse("InvalidParameterException")
		return
	}
	account.on = body.SoftwareTokenMfaSettings.Enabled
	if !account.on {
		account.app = authenticatorApp{}
	}
	answer(map[string]any{})
}

// ownerOf is whose access token this is, for one with AdminScope that hasn't lapsed or been revoked.
func (c *Cognito) ownerOf(token string) (string, bool) {
	parts := strings.Split(token, ".")
	if len(parts) != 3 {
		return "", false
	}
	signature, err := base64.RawURLEncoding.DecodeString(parts[2])
	sum := sha256.Sum256([]byte(parts[0] + "." + parts[1]))
	if err != nil || rsa.VerifyPKCS1v15(&c.key.PublicKey, crypto.SHA256, sum[:], signature) != nil {
		return "", false
	}
	var claims struct {
		Username, Scope string
		Exp             int64
		Origin          string `json:"origin_jti"`
		Use             string `json:"token_use"`
	}
	raw, err := base64.RawURLEncoding.DecodeString(parts[1])
	if err != nil || json.Unmarshal(raw, &claims) != nil {
		return "", false
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	return claims.Username, claims.Use == "access" && c.now().Unix() < claims.Exp && !c.revoked[claims.Origin] && !c.deleted[claims.Username] &&
		slices.Contains(strings.Fields(claims.Scope), AdminScope)
}

func sixDigits() string {
	n, _ := rand.Int(rand.Reader, big.NewInt(1_000_000))
	return fmt.Sprintf("%06d", n)
}
