package fakes

import (
	"crypto"
	"crypto/rand"
	"crypto/rsa"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"math/big"
	"net/http"
	"net/url"
	"regexp"
	"strings"
	stdsync "sync"
	"time"
)

const (
	accessTokenTTL  = time.Hour
	refreshTokenTTL = 30 * 24 * time.Hour
	codeTTL         = 5 * time.Minute
	// sessionTTL is how long the pool's sign-in pages remember a browser, in sessionCookie.
	sessionTTL      = time.Hour
	sessionCookie   = "cognito"
	defaultUsername = "local-user"
)

// Clock is the time the fakes and handlers share, so a test can expire tokens. It follows the system until Set, and again after Set with a zero time.
type Clock struct {
	mu    stdsync.Mutex
	fixed time.Time
}

func (c *Clock) Now() time.Time {
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.fixed.IsZero() {
		return time.Now()
	}
	return c.fixed
}

func (c *Clock) Set(at time.Time) {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.fixed = at
}

// Cognito stands in for a user pool's hosted endpoints: authorization code with PKCE, refresh, revoke, sign-out and signing keys. Sign-up
// is off in the real pool, so any username here is an existing user, until it's deleted; authorize signs them straight
// in, with no page. As the pool's classic pages do, it remembers a browser that signed in for an hour, whatever prompt
// says, and lets it back in as that user until /logout ends it. Of the pool's own API it has ListUsers by email, which make storage-quota uses to find a person's
// sub, ListUsers by sub and AdminDeleteUser, which deleting an account uses.
//
// Someone who has turned on an authenticator app is asked for its code on a page, whichever way they sign in, and the
// sign-in pages, emails and calls that takes are in cognito_codes.go. pooltest checks those here and on the real pool.
type Cognito struct {
	issuer, clientID string
	now              func() time.Time
	// Pages asks for a password on a page, as the real pool does, of the accounts MakeAccount made, rather than signing
	// anyone straight in.
	Pages bool
	key   *rsa.PrivateKey
	kid   string

	mu      stdsync.Mutex
	codes   map[string]authCode
	refresh map[string]refreshGrant
	// sessions are the browsers signed in to the sign-in pages, by their cookie.
	sessions map[string]session
	// deleted are the usernames AdminDeleteUser removed, which can't sign in or refresh again.
	deleted map[string]bool
	// signedIn maps each sub tokens were issued for to its username, for ListUsers by sub.
	signedIn map[string]string
	// clients are the sign-in clients by id, the app's among them.
	clients map[string]PoolClient
	// accounts are the usernames with more to know than their name: a password, or an authenticator app.
	accounts map[string]*poolAccount
	// waiting are the sign-ins part way through the pages, by the session their form carries.
	waiting map[string]waitingSignIn
	// revoked are the sign-ins ended by revoking their refresh token, whose access tokens the pool takes no more.
	revoked map[string]bool
	mail    map[string][]string
}

type authCode struct {
	signInRequest
	username          string
	expires, authTime time.Time
}

// session keeps when its sign-in happened, and a code it's let in with carries that. AWS doesn't say which time the real
// one gives, so a check for a new sign-in can't rest on it: end the session first.
type session struct {
	username          string
	expires, authTime time.Time
}

// refreshGrant keeps when its sign-in happened, which every token it refreshes carries as auth_time, as Cognito's do.
type refreshGrant struct {
	username, clientID, scope string
	// origin names the sign-in every token refreshed from it came from.
	origin   string
	expires  time.Time
	authTime time.Time
}

// NewCognito makes a stand-in with a fresh signing key. issuer is the URL it is served at.
func NewCognito(issuer, clientID string, now func() time.Time) (*Cognito, error) {
	key, err := rsa.GenerateKey(rand.Reader, 2048)
	if err != nil {
		return nil, err
	}
	return &Cognito{
		issuer: issuer, clientID: clientID, now: now, key: key, kid: randomToken()[:16],
		codes: map[string]authCode{}, refresh: map[string]refreshGrant{}, sessions: map[string]session{}, deleted: map[string]bool{}, signedIn: map[string]string{},
		clients:  map[string]PoolClient{clientID: {ID: clientID, Scopes: []string{"openid", "email"}}},
		accounts: map[string]*poolAccount{}, waiting: map[string]waitingSignIn{}, revoked: map[string]bool{}, mail: map[string][]string{},
	}, nil
}

// PublicKeys returns the signing keys by key id.
func (c *Cognito) PublicKeys() map[string]*rsa.PublicKey {
	return map[string]*rsa.PublicKey{c.kid: &c.key.PublicKey}
}

func (c *Cognito) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	switch r.Method + " " + r.URL.Path {
	case "POST /":
		c.adminAPI(w, r)
	case "GET /oauth2/authorize", "GET /login":
		c.authorize(w, r)
	case "POST /login":
		c.takePassword(w, r)
	case "POST /mfa":
		c.takeCode(w, r)
	case "GET /forgotPassword", "POST /forgotPassword":
		c.forgotPassword(w, r)
	case "POST /confirmForgotPassword":
		c.newPassword(w, r)
	case "POST /oauth2/token":
		c.token(w, r)
	case "POST /oauth2/revoke":
		c.revoke(w, r)
	case "GET /logout":
		c.logout(w, r)
	case "GET /.well-known/jwks.json":
		c.jwks(w)
	case "GET /.well-known/openid-configuration":
		writeJSON(w, http.StatusOK, map[string]any{
			"issuer":                 c.issuer,
			"authorization_endpoint": c.issuer + "/oauth2/authorize",
			"token_endpoint":         c.issuer + "/oauth2/token",
			"jwks_uri":               c.issuer + "/.well-known/jwks.json",
		})
	default:
		writeJSON(w, http.StatusNotFound, map[string]string{"message": "Not Found"})
	}
}

func (c *Cognito) authorize(w http.ResponseWriter, r *http.Request) {
	request, refused := c.signInRequest(r.URL.Query())
	if refused != "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": refused})
		return
	}
	username, authTime := r.URL.Query().Get("username"), c.now()
	named := username != ""
	if !named {
		username = defaultUsername
	}
	c.mu.Lock()
	returning := false
	if cookie, err := r.Cookie(sessionCookie); err == nil {
		if s, found := c.sessions[cookie.Value]; found && !authTime.After(s.expires) && !c.deleted[s.username] {
			username, authTime, returning = s.username, s.authTime, true
		}
	}
	gone := c.deleted[username]
	c.mu.Unlock()
	// The real pool's page refuses the sign-in and never comes back to the app.
	if gone {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "access_denied"})
		return
	}
	switch {
	case returning:
		c.letIn(w, r, request, username, authTime)
	case c.Pages && !named:
		c.passwordPage(w, request, "")
	default:
		c.passwordTaken(w, r, request, username)
	}
}

// letIn ends a sign-in: back to the client with a code, and the browser remembered.
func (c *Cognito) letIn(w http.ResponseWriter, r *http.Request, request signInRequest, username string, authTime time.Time) {
	code, browser := randomToken(), randomToken()
	c.mu.Lock()
	c.codes[code] = authCode{request, username, c.now().Add(codeTTL), authTime}
	c.sessions[browser] = session{username, authTime.Add(sessionTTL), authTime}
	c.mu.Unlock()
	http.SetCookie(w, &http.Cookie{Name: sessionCookie, Value: browser, Path: "/", HttpOnly: true, SameSite: http.SameSiteLaxMode})
	http.Redirect(w, r, request.back(url.Values{"code": {code}}), http.StatusFound)
}

// logout ends the browser's session, then goes back to the app, or on to a new sign-in given one's parameters in place of
// logout_uri.
func (c *Cognito) logout(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	back := q.Get("logout_uri")
	c.mu.Lock()
	_, known := c.clients[q.Get("client_id")]
	c.mu.Unlock()
	if !known || back == "" && q.Get("redirect_uri") == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid_request"})
		return
	}
	if cookie, err := r.Cookie(sessionCookie); err == nil {
		c.mu.Lock()
		delete(c.sessions, cookie.Value)
		c.mu.Unlock()
		http.SetCookie(w, &http.Cookie{Name: sessionCookie, Path: "/", MaxAge: -1})
	}
	if back == "" {
		// Relative to this page, since the local stack serves the pool under a path that http.Redirect can't see.
		back = "login?" + r.URL.RawQuery
	}
	w.Header().Set("Location", back)
	w.WriteHeader(http.StatusFound)
}

func (c *Cognito) token(w http.ResponseWriter, r *http.Request) {
	client, ok := c.clientOf(r)
	if !ok {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid_client"})
		return
	}
	switch r.PostForm.Get("grant_type") {
	case "authorization_code":
		c.exchangeCode(w, client, r.PostForm)
	case "refresh_token":
		c.useRefreshToken(w, client, r.PostForm)
	default:
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "unsupported_grant_type"})
	}
}

// revoke ends a refresh token, as signing out does, and with it the access tokens its sign-in gave.
func (c *Cognito) revoke(w http.ResponseWriter, r *http.Request) {
	client, ok := c.clientOf(r)
	if !ok {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid_client"})
		return
	}
	c.mu.Lock()
	if grant, found := c.refresh[r.PostForm.Get("token")]; found && grant.clientID == client.ID {
		c.revoked[grant.origin] = true
		delete(c.refresh, r.PostForm.Get("token"))
	}
	c.mu.Unlock()
	w.WriteHeader(http.StatusOK)
}

func (c *Cognito) exchangeCode(w http.ResponseWriter, client PoolClient, form url.Values) {
	code := form.Get("code")
	c.mu.Lock()
	grant, found := c.codes[code]
	delete(c.codes, code) // single use, even when this attempt fails
	c.mu.Unlock()
	sum := sha256.Sum256([]byte(form.Get("code_verifier")))
	verified := base64.RawURLEncoding.EncodeToString(sum[:])
	if !found || grant.clientID != client.ID || c.now().After(grant.expires) || grant.redirect != form.Get("redirect_uri") ||
		subtle.ConstantTimeCompare([]byte(verified), []byte(grant.challenge)) != 1 {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid_grant"})
		return
	}
	refresh := randomToken()
	now := c.now()
	c.mu.Lock()
	signIn := refreshGrant{grant.username, client.ID, grant.scope, randomToken(), now.Add(refreshTokenTTL), grant.authTime}
	c.refresh[refresh] = signIn
	c.mu.Unlock()
	c.writeTokens(w, signIn, refresh)
}

func (c *Cognito) useRefreshToken(w http.ResponseWriter, client PoolClient, form url.Values) {
	c.mu.Lock()
	grant, found := c.refresh[form.Get("refresh_token")]
	gone := c.deleted[grant.username]
	c.mu.Unlock()
	if !found || gone || grant.clientID != client.ID || c.now().After(grant.expires) {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid_grant"})
		return
	}
	c.writeTokens(w, grant, "")
}

// The ListUsers filters the stand-in takes: an exact email, or an exact sub.
var (
	emailFilter = regexp.MustCompile(`^email\s*=\s*"([^"]+)"$`)
	subFilter   = regexp.MustCompile(`^sub\s*=\s*"([^"]+)"$`)
)

// adminAPI answers the pool's own API, as the AWS CLI and SDK call it.
func (c *Cognito) adminAPI(w http.ResponseWriter, r *http.Request) {
	var body poolCall
	if json.NewDecoder(r.Body).Decode(&body) != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"__type": "InvalidParameterException"})
		return
	}
	operation := strings.TrimPrefix(r.Header.Get("X-Amz-Target"), "AWSCognitoIdentityProviderService.")
	switch operation {
	case "ListUsers":
		c.listUsers(w, body.Filter)
	case "AdminDeleteUser":
		c.mu.Lock()
		gone := c.deleted[body.Username]
		c.deleted[body.Username] = true
		for token, grant := range c.refresh {
			if grant.username == body.Username {
				delete(c.refresh, token)
			}
		}
		c.mu.Unlock()
		if gone || body.Username == "" {
			writeJSON(w, http.StatusBadRequest, map[string]string{"__type": "UserNotFoundException"})
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{})
	default:
		c.codeCall(w, operation, body)
	}
}

// listUsers answers ListUsers for one email, with the user it stands for, or for one sub, with the user it was issued
// to once one has signed in and until they're deleted. The username is the user's sub-shaped id in the real pool; here
// it's the name signed in with, which the sub is made from.
func (c *Cognito) listUsers(w http.ResponseWriter, filter string) {
	user := func(username, email string) map[string]any {
		return map[string]any{
			"Username": username, "Enabled": true, "UserStatus": "CONFIRMED",
			"Attributes": []any{map[string]string{"Name": "sub", "Value": subOf(username)}, map[string]string{"Name": "email", "Value": email}},
		}
	}
	if match := emailFilter.FindStringSubmatch(filter); match != nil {
		writeJSON(w, http.StatusOK, map[string]any{"Users": []any{user(match[1], match[1])}})
		return
	}
	match := subFilter.FindStringSubmatch(filter)
	if match == nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"__type": "InvalidParameterException"})
		return
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	users := []any{}
	if username, ok := c.signedIn[match[1]]; ok && !c.deleted[username] {
		users = append(users, user(username, username))
	}
	writeJSON(w, http.StatusOK, map[string]any{"Users": users})
}

// subOf is the sub a username's tokens carry.
func subOf(username string) string {
	sum := sha256.Sum256([]byte(username))
	return hex.EncodeToString(sum[:16])
}

// writeTokens sends a new pair. A refresh response carries no refresh token, like a pool without rotation. Both carry
// auth_time, when the sign-in they come from happened.
func (c *Cognito) writeTokens(w http.ResponseWriter, signIn refreshGrant, refresh string) {
	access, id, err := c.tokensFor(signIn)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "server_error"})
		return
	}
	body := map[string]any{
		"access_token": access, "id_token": id, "token_type": "Bearer", "expires_in": int(accessTokenTTL.Seconds()),
	}
	if refresh != "" {
		body["refresh_token"] = refresh
	}
	writeJSON(w, http.StatusOK, body)
}

func (c *Cognito) tokensFor(signIn refreshGrant) (access, id string, err error) {
	now, username := c.now(), signIn.username
	c.mu.Lock()
	c.signedIn[subOf(username)] = username
	c.mu.Unlock()
	common := map[string]any{
		"iss": c.issuer, "sub": subOf(username), "iat": now.Unix(), "exp": now.Add(accessTokenTTL).Unix(),
		"jti": randomToken(), "origin_jti": signIn.origin, "username": username, "auth_time": signIn.authTime.Unix(),
	}
	if access, err = c.sign(common, map[string]any{"token_use": "access", "client_id": signIn.clientID, "scope": signIn.scope}); err != nil {
		return "", "", err
	}
	// The real pool signs in by email, so the username stands for it.
	id, err = c.sign(common, map[string]any{"token_use": "id", "aud": signIn.clientID, "email": username})
	return access, id, err
}

func (c *Cognito) sign(claims ...map[string]any) (string, error) {
	merged := map[string]any{}
	for _, part := range claims {
		for k, v := range part {
			merged[k] = v
		}
	}
	head, err := json.Marshal(map[string]string{"alg": "RS256", "kid": c.kid, "typ": "JWT"})
	if err != nil {
		return "", err
	}
	body, err := json.Marshal(merged)
	if err != nil {
		return "", err
	}
	input := base64.RawURLEncoding.EncodeToString(head) + "." + base64.RawURLEncoding.EncodeToString(body)
	sum := sha256.Sum256([]byte(input))
	signature, err := rsa.SignPKCS1v15(rand.Reader, c.key, crypto.SHA256, sum[:])
	if err != nil {
		return "", err
	}
	return input + "." + base64.RawURLEncoding.EncodeToString(signature), nil
}

func (c *Cognito) jwks(w http.ResponseWriter) {
	public := c.key.PublicKey
	writeJSON(w, http.StatusOK, map[string]any{"keys": []map[string]string{{
		"kid": c.kid, "kty": "RSA", "alg": "RS256", "use": "sig",
		"n": base64.RawURLEncoding.EncodeToString(public.N.Bytes()),
		"e": base64.RawURLEncoding.EncodeToString(big.NewInt(int64(public.E)).Bytes()),
	}}})
}

func randomToken() string {
	raw := make([]byte, 32)
	rand.Read(raw)
	return hex.EncodeToString(raw)
}

func writeJSON(w http.ResponseWriter, status int, body any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	json.NewEncoder(w).Encode(body)
}
