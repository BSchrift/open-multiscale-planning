package gcal

import (
	"context"
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"slices"
	"strings"
	"time"

	"github.com/aws/smithy-go"
	"golang.org/x/oauth2"

	"github.com/BSchrift/open-multiscale-planning/backend/internal/api"
	"github.com/BSchrift/open-multiscale-planning/backend/internal/obs"
)

const (
	// The names of the secrets under a deployment's prefix.
	SecretClientID     = "google/client-id"
	SecretClientSecret = "google/client-secret"
	SecretState        = "google/state-secret"
	// SecretRefreshToken is the deployment's one connection from before each person had their own, which the migration
	// release copied to its person's own. It is read only to delete it.
	SecretRefreshToken = "google/refresh-token"

	// StateTTL is how long a consent link works.
	StateTTL = 10 * time.Minute

	GoogleAuthURL   = "https://accounts.google.com/o/oauth2/auth"
	GoogleTokenURL  = "https://oauth2.googleapis.com/token"
	GoogleRevokeURL = "https://oauth2.googleapis.com/revoke"
)

// Scopes are the narrowest that do the job: making and managing Time blocks, reading other calendars' events, and listing calendars.
var Scopes = []string{
	"https://www.googleapis.com/auth/calendar.app.created",
	"https://www.googleapis.com/auth/calendar.events.readonly",
	"https://www.googleapis.com/auth/calendar.calendarlist.readonly",
}

// ErrNoSecret is what Secrets.Get returns for a secret that isn't set.
var ErrNoSecret = errors.New("gcal: secret not set")

// ErrNotConnected is what Connections.Get returns for a person with no connection of their own.
var ErrNotConnected = errors.New("gcal: not connected")

// errUnreadable is what Connections.Get returns for a stored token that will never open: sealed for someone else, or by
// another key. Not KMS being unreachable or throttled, which a later run gets past.
var errUnreadable = errors.New("gcal: the connection doesn't open")

// errConnectionChanged is what Connections.Delete returns when the connection was replaced since it was read.
var errConnectionChanged = errors.New("gcal: the connection changed")

// Secrets holds the Google client secret, the state key and the connection.
type Secrets interface {
	Get(ctx context.Context, name string) (string, error)
	Put(ctx context.Context, name, value string) error
	// Delete removes a secret, and succeeds when it isn't set.
	Delete(ctx context.Context, name string) error
}

// States remembers the one consent a user may finish, which is what makes a state single-use.
type States interface {
	Put(ctx context.Context, sub, nonce string) error
	// Consume reports whether nonce was the one to finish, and uses it up if so.
	Consume(ctx context.Context, sub, nonce string) (bool, error)
}

// connection is one person's Google connection: the refresh token the worker uses for them, and whose it is. The JSON is
// the legacy secret's form.
type connection struct {
	RefreshToken string `json:"refresh_token"`
	Sub          string `json:"sub"`
	// Account names the Google account, by accountID, so that one Google account connects to one person. Empty in the
	// legacy secret.
	Account string `json:"-"`
	// Revoked is set once Google refused the token: their runs stop until they connect again or disconnect.
	Revoked bool `json:"-"`
	// Disconnected is set once they disconnected while Google couldn't remove Time blocks: the app shows them
	// unconnected, and the connection is kept only for the schedule's runs to try the removal again (Disconnect).
	Disconnected bool `json:"-"`
	// sealed is the stored, encrypted token as read, so a change can be made only to the connection that was read.
	sealed []byte
	// legacy marks the deployment's one connection from before, read from SecretRefreshToken.
	legacy bool
}

// Connections keeps each person's connection, with its refresh token encrypted for them alone. DynamoConnections is the
// deployed one.
type Connections interface {
	// Peek returns sub's own connection without opening its token: its account, whether Google refused it, and what's
	// stored, for a change to that connection alone. It returns ErrNotConnected for none.
	Peek(ctx context.Context, sub string) (connection, error)
	// Get returns sub's own connection with its token, or ErrNotConnected.
	Get(ctx context.Context, sub string) (connection, error)
	// Holder returns who holds a Google account's connection, or "" for no one.
	Holder(ctx context.Context, account string) (string, error)
	// Put stores conn as its person's connection, claiming its Google account and releasing previous's, only if what's
	// stored is still previous, as Peek read it, or nothing for a zero previous. It returns errConnectionChanged if not,
	// and api.ErrAccountTaken when someone else holds the account.
	Put(ctx context.Context, conn connection, previous connection) error
	// MarkRevoked records that Google refused conn's token, if conn is still what's stored.
	MarkRevoked(ctx context.Context, conn connection) error
	// MarkDisconnected records that conn's person disconnected with Time blocks still to remove, if conn is still what's
	// stored.
	MarkDisconnected(ctx context.Context, conn connection) error
	// Delete removes conn and releases its account. It succeeds when there's nothing to remove, and returns
	// errConnectionChanged when conn was replaced since it was read, leaving the new one.
	Delete(ctx context.Context, conn connection) error
	// Has reports whether sub has a connection of their own that Google hasn't refused and they haven't disconnected,
	// without opening it.
	Has(ctx context.Context, sub string) (bool, error)
	// Each calls fn with the sub of every person with a connection of their own that Google hasn't refused, disconnected
	// ones included, so the schedule's runs remove their Time blocks.
	Each(ctx context.Context, fn func(sub string) error) error
}

// accountID names a Google account by a hash of its address, which is what its primary calendar's id is. A hash, so the
// table holds no address.
//
// shortcut: an address changed in Google gets a new id, so the account could be connected to a second person; read
// Google's own account id, with the openid scope, if that matters.
func accountID(address string) string {
	sum := sha256.Sum256([]byte("google-account:" + strings.ToLower(address)))
	return hex.EncodeToString(sum[:])
}

// legacyConnection reads the deployment's one connection from before, for its deletion.
//
// shortcut: remove it, with retireLegacy and the grants on the parameter, once every deployment logs it retired.
func (g *Google) legacyConnection(ctx context.Context) (connection, error) {
	var conn connection
	raw, err := g.Secrets.Get(ctx, SecretRefreshToken)
	if err != nil {
		return conn, err
	}
	if err := json.Unmarshal([]byte(raw), &conn); err != nil {
		// The error text could quote the secret.
		return conn, errors.New("gcal: stored connection is malformed")
	}
	conn.legacy = true
	return conn, nil
}

// awsError names an AWS failure by its code, such as AccessDeniedException, for a log line: never its message.
func awsError(err error) []any {
	var apiErr smithy.APIError
	if errors.As(err, &apiErr) {
		return []any{"aws_error", apiErr.ErrorCode()}
	}
	return nil
}

// missingScopes returns the scopes asked for that a consent's token doesn't carry. Google lists the granted ones; someone
// can untick any of them on its consent screen.
func missingScopes(token *oauth2.Token) []string {
	granted, ok := token.Extra("scope").(string)
	if !ok {
		return nil
	}
	have := strings.Fields(granted)
	var missing []string
	for _, scope := range Scopes {
		if !slices.Contains(have, scope) {
			missing = append(missing, scope)
		}
	}
	return missing
}

func (g *Google) oauthConfig(ctx context.Context) (*oauth2.Config, error) {
	id, err := g.Secrets.Get(ctx, SecretClientID)
	if err != nil {
		return nil, fmt.Errorf("gcal: client id: %w", err)
	}
	secret, err := g.Secrets.Get(ctx, SecretClientSecret)
	if err != nil {
		return nil, fmt.Errorf("gcal: client secret: %w", err)
	}
	return &oauth2.Config{
		ClientID: id, ClientSecret: secret, RedirectURL: g.RedirectURL, Scopes: Scopes,
		Endpoint: oauth2.Endpoint{AuthURL: g.AuthURL, TokenURL: g.TokenURL},
	}, nil
}

type stateClaims struct {
	Sub     string `json:"sub"`
	Nonce   string `json:"nonce"`
	Expires int64  `json:"exp"`
	// Return is the app's address the consent goes back to, one of ReturnURLs.
	Return string `json:"ret"`
}

// returnAllowed reports whether to is one of ReturnURLs, or, for a loopback one listed without a port, the same at any
// port.
func (g *Google) returnAllowed(to string) bool {
	if to != "" && slices.Contains(g.ReturnURLs, to) {
		return true
	}
	u, err := url.Parse(to)
	if err != nil || u.Scheme != "http" || u.Port() == "" || u.User != nil || u.RawQuery != "" || u.Fragment != "" {
		return false
	}
	host := u.Hostname()
	return (host == "localhost" || host == "127.0.0.1") && slices.Contains(g.ReturnURLs, "http://"+host+u.EscapedPath())
}

func signState(key, payload string) string {
	mac := hmac.New(sha256.New, []byte(key))
	mac.Write([]byte(payload))
	return base64.RawURLEncoding.EncodeToString(mac.Sum(nil))
}

// Connect returns the consent URL, whose callback sends the browser back to the app at returnTo to finish it. Starting a
// new consent cancels any earlier one. A returnTo that isn't one of ReturnURLs is refused with api.ErrInvalidReturn.
func (g *Google) Connect(ctx context.Context, sub, returnTo string) (string, error) {
	if !g.returnAllowed(returnTo) {
		return "", api.ErrInvalidReturn
	}
	cfg, err := g.oauthConfig(ctx)
	if err != nil {
		return "", err
	}
	key, err := g.Secrets.Get(ctx, SecretState)
	if err != nil {
		return "", fmt.Errorf("gcal: state key: %w", err)
	}
	random := make([]byte, 16)
	if _, err := rand.Read(random); err != nil {
		return "", err
	}
	nonce := hex.EncodeToString(random)
	if err := g.States.Put(ctx, sub, nonce); err != nil {
		return "", err
	}
	claims, err := json.Marshal(stateClaims{sub, nonce, g.Now().Add(StateTTL).Unix(), returnTo})
	if err != nil {
		return "", err
	}
	payload := base64.RawURLEncoding.EncodeToString(claims)
	// prompt=consent because Google only returns a refresh token on a fresh consent.
	return cfg.AuthCodeURL(payload+"."+signState(key, payload), oauth2.AccessTypeOffline, oauth2.ApprovalForce), nil
}

// readState checks the signature and age, and uses nothing up.
func (g *Google) readState(ctx context.Context, state string) (stateClaims, error) {
	var claims stateClaims
	key, err := g.Secrets.Get(ctx, SecretState)
	if err != nil {
		return claims, fmt.Errorf("gcal: state key: %w", err)
	}
	payload, signature, ok := strings.Cut(state, ".")
	if !ok || !hmac.Equal([]byte(signature), []byte(signState(key, payload))) {
		return claims, api.ErrInvalidState
	}
	decoded, err := base64.RawURLEncoding.DecodeString(payload)
	if err != nil {
		return claims, api.ErrInvalidState
	}
	if err := json.Unmarshal(decoded, &claims); err != nil || claims.Sub == "" {
		return stateClaims{}, api.ErrInvalidState
	}
	if g.Now().Unix() > claims.Expires {
		return stateClaims{}, api.ErrInvalidState
	}
	return claims, nil
}

// verifyState checks the signature and age and uses the state up, in that order so a forged state can't cancel a real one.
func (g *Google) verifyState(ctx context.Context, state string) (string, error) {
	claims, err := g.readState(ctx, state)
	if err != nil {
		return "", err
	}
	fresh, err := g.States.Consume(ctx, claims.Sub, claims.Nonce)
	if err != nil {
		return "", err
	}
	if !fresh {
		return "", api.ErrInvalidState
	}
	return claims.Sub, nil
}

// Callback takes Google's redirect after a consent and returns where to send the browser: the app's address the consent
// started from, carrying Google's code and the state for the app to finish it with. It stores nothing and uses nothing
// up. A state that is forged, expired, or from before consents returned to the app is refused with api.ErrInvalidState.
func (g *Google) Callback(ctx context.Context, state, code string) (string, error) {
	claims, err := g.readState(ctx, state)
	if err != nil {
		return "", err
	}
	back, err := url.Parse(claims.Return)
	if err != nil || claims.Return == "" {
		return "", api.ErrInvalidState
	}
	// Named apart from sign-in's code and state, which come back to the same address.
	back.RawQuery = url.Values{"calendar_code": {code}, "calendar_state": {state}}.Encode()
	return back.String(), nil
}

// Finish finishes a consent for sub, the person signed in to the app that the callback sent it back to: it stores the
// token as their connection, makes sure Time blocks exists, and starts a run. A consent someone else started is refused
// with api.ErrInvalidState, and used up. A Google account already connected to someone else is refused with
// api.ErrAccountTaken, before anything is made in it: revoking access, by either person, would end both connections, and
// each would make its own Time blocks there. The refused token is dropped, not revoked, since revoking it would end the
// other person's connection too.
func (g *Google) Finish(ctx context.Context, sub, state, code string) error {
	owner, err := g.verifyState(ctx, state)
	if err != nil {
		return err
	}
	if owner != sub {
		g.Log.Info("calendar_connect_refused", "user", obs.HashSub(sub), "reason", "started_by_another")
		return api.ErrInvalidState
	}
	cfg, err := g.oauthConfig(ctx)
	if err != nil {
		return err
	}
	token, err := cfg.Exchange(context.WithValue(ctx, oauth2.HTTPClient, googleClient()), code)
	if err != nil {
		return err
	}
	if token.RefreshToken == "" {
		return errors.New("gcal: consent returned no refresh token")
	}
	if missing := missingScopes(token); len(missing) > 0 {
		g.Log.Info("calendar_connect_refused", "user", obs.HashSub(sub), "reason", "scopes_missing", "missing", missing)
		return api.ErrScopesMissing
	}
	svc, err := g.serviceFor(ctx, cfg, token)
	if err != nil {
		return err
	}
	primary, err := svc.CalendarList.Get("primary").Context(ctx).Do()
	if err != nil {
		return err
	}
	account := accountID(primary.Id)
	if holder, err := g.Connections.Holder(ctx, account); err != nil {
		return err
	} else if holder != "" && holder != sub {
		g.Log.Info("calendar_connect_refused", "user", obs.HashSub(sub), "reason", "account_taken")
		return api.ErrAccountTaken
	}
	stored, err := g.calendarRecord(ctx, sub)
	if err != nil {
		return err
	}
	existing, _ := stored["calendar_id"].V.(string)
	calendarID, created, err := ensureCalendar(ctx, svc, existing)
	if err != nil {
		return err
	}
	// Over the connection as read, without opening it, so one that won't open never stops a new consent. Another consent
	// of theirs landing meanwhile is older than this one, so it goes round and replaces it.
	for attempt := 0; ; attempt++ {
		var previous connection
		previous, err = g.Connections.Peek(ctx, sub)
		if err != nil && !errors.Is(err, ErrNotConnected) {
			return err
		}
		err = g.Connections.Put(ctx, connection{RefreshToken: token.RefreshToken, Sub: sub, Account: account}, previous)
		if !errors.Is(err, errConnectionChanged) || attempt == 2 {
			break
		}
	}
	if errors.Is(err, api.ErrAccountTaken) && created {
		// Someone else connected the same account a moment ago, so the calendar just made there is a second one. One found
		// there already is kept: it may be theirs.
		_ = svc.Calendars.Delete(calendarID).Context(ctx).Do()
	}
	if err != nil {
		return err
	}
	if err := g.writeCalendar(ctx, sub, stored, map[string]any{"connected": true, "calendar_id": calendarID, "last_error": nil}); err != nil {
		return err
	}
	// A first run that can't start now still happens at the next schedule, so this isn't worth failing a good consent.
	_ = g.Trigger(ctx, sub)
	return nil
}

// Refresh starts a run for this person, if they are connected. Has opens no token.
func (g *Google) Refresh(ctx context.Context, sub string) error {
	connected, err := g.Connections.Has(ctx, sub)
	if err != nil || !connected {
		return err
	}
	return g.Trigger(ctx, sub)
}

// Disconnect ends this person's connection, as DeleteConnection does, and the app shows it unconnected, with what it
// copied from Google deleted. When Google can't be reached, or asks to slow down, to remove Time blocks, the app still
// shows it unconnected, and the connection is kept, marked, only for the schedule's runs to try the removal again until
// it's done (Run). Time blocks' id stays in the calendar record for those tries, and for a consent meanwhile to keep it.
func (g *Google) Disconnect(ctx context.Context, sub string) error {
	values := map[string]any{"connected": false, "calendar_id": nil, "last_error": nil}
	if err := g.DeleteConnection(ctx, sub); errors.Is(err, errRemovalWaits) {
		own, peekErr := g.Connections.Peek(ctx, sub)
		if peekErr != nil {
			// Only the legacy connection to remove it with, which isn't kept apart for runs: they try again themselves.
			return err
		}
		if err := g.Connections.MarkDisconnected(ctx, own); err != nil {
			return err
		}
		g.Log.Info("calendar_disconnect", "user", obs.HashSub(sub), "removal", "waiting", "error_type", errorCode(err))
		delete(values, "calendar_id")
	} else if err != nil {
		return err
	}
	stored, err := g.calendarRecord(ctx, sub)
	if err != nil {
		return err
	}
	return g.dropCopies(ctx, sub, stored, values)
}

// DeleteConnection ends this person's connection: Time blocks is removed from their Google, Google's access is revoked,
// the stored token is deleted, their own and the legacy one if it is theirs, and their Google account's claim released.
// It succeeds when they have none, so it can run again. A consent finishing at the same moment is ended too, by going
// round again. A delete of Time blocks that Google didn't answer, or asked to slow down for, fails it with errRemovalWaits
// before the revoke loses the way back to it. Disconnect calls it; deleting an account calls Forget.
func (g *Google) DeleteConnection(ctx context.Context, sub string) error {
	return g.endConnection(ctx, sub, "calendar_disconnect", "user", obs.HashSub(sub))
}

// Forget is what deleting an account does with Google (account.Google): DeleteConnection, called before the records go,
// since it reads Time blocks' id from the calendar record; with the records already gone, it still revokes and deletes.
// It writes no record, and its log line counts without saying who, since the account is going. When Time blocks' removal
// waits, it fails with the connection kept, so the deletion's next run removes Time blocks.
func (g *Google) Forget(ctx context.Context, sub string) error {
	return g.endConnection(ctx, sub, "calendar_forget")
}

// errRemovalWaits is what ending a connection returns when Google couldn't remove Time blocks for a passing reason. The
// connection is kept, to try again with.
var errRemovalWaits = errors.New("gcal: Time blocks is still to remove")

func (g *Google) endConnection(ctx context.Context, sub string, msg string, attrs ...any) error {
	for attempt := 0; ; attempt++ {
		err := g.deleteConnection(ctx, sub, msg, attrs)
		if !errors.Is(err, errConnectionChanged) || attempt == 2 {
			return err
		}
	}
}

func (g *Google) deleteConnection(ctx context.Context, sub string, msg string, attrs []any) error {
	// Read as stored, then opened: one that won't open is still deleted, without the revoke it can't make.
	own, err := g.Connections.Peek(ctx, sub)
	if err != nil && !errors.Is(err, ErrNotConnected) {
		return err
	}
	failed := []string{}
	if own.Sub != "" {
		opened, err := g.Connections.Get(ctx, sub)
		if err == nil && string(opened.sealed) == string(own.sealed) {
			own = opened
		} else {
			failed = append(failed, "unreadable")
		}
	}
	legacy, err := g.legacyConnection(ctx)
	if err != nil && !errors.Is(err, ErrNoSecret) {
		return err
	}
	var tokens []string
	if own.RefreshToken != "" {
		tokens = append(tokens, own.RefreshToken)
	}
	if legacy.Sub == sub && legacy.RefreshToken != own.RefreshToken {
		tokens = append(tokens, legacy.RefreshToken)
	}
	if len(tokens) == 0 && own.Sub == "" {
		// Channels an earlier end couldn't forget, with no access left to stop them.
		return g.stopChannels(ctx, sub, "")
	}
	stored, err := g.calendarRecord(ctx, sub)
	if err != nil {
		return err
	}
	// Access already removed there, or Time blocks already deleted, or a lasting refusal, still disconnects here.
	if id := fieldString(stored, "calendar_id"); id != "" && len(tokens) > 0 {
		svc, err := g.service(ctx, tokens[0])
		if err == nil {
			err = svc.Calendars.Delete(id).Context(ctx).Do()
		}
		if err != nil && (unreachable(err) || errorCode(err) == ErrorRateLimited && !refusedForGood(err)) {
			return fmt.Errorf("%w: %w", errRemovalWaits, err)
		}
		if err != nil && !hasStatus(err, http.StatusNotFound, http.StatusGone) && errorCode(err) != ErrorRevoked {
			failed = append(failed, "delete_calendar")
		}
	}
	// Before the revoke: Google takes a stop only from the access that made the channel, so after it they'd deliver
	// until they expired.
	token := ""
	if len(tokens) > 0 {
		token = tokens[0]
	}
	if err := g.stopChannels(ctx, sub, token); err != nil {
		failed = append(failed, "stop_channels")
	}
	for _, token := range tokens {
		if err := g.revoke(ctx, token); err != nil {
			failed = append(failed, "revoke")
		}
	}
	g.Log.Info(msg, append(attrs, "google_failed", failed)...)
	if own.Sub != "" {
		if err := g.Connections.Delete(ctx, own); err != nil {
			return err
		}
	}
	if legacy.Sub == sub {
		if err := g.Secrets.Delete(ctx, SecretRefreshToken); err != nil {
			return err
		}
	}
	// A connection made meanwhile, by a consent, goes round again.
	if _, err := g.Connections.Peek(ctx, sub); !errors.Is(err, ErrNotConnected) {
		if err == nil {
			return errConnectionChanged
		}
		return err
	}
	return nil
}

// revoke asks Google to stop honouring a refresh token. Google answers 400 for one it already doesn't.
func (g *Google) revoke(ctx context.Context, token string) error {
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, g.RevokeURL, strings.NewReader(url.Values{"token": {token}}.Encode()))
	if err != nil {
		return err
	}
	req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	res, err := googleClient().Do(req)
	if err != nil {
		return err
	}
	res.Body.Close()
	if res.StatusCode != http.StatusOK && res.StatusCode != http.StatusBadRequest {
		return fmt.Errorf("gcal: revoke answered %d", res.StatusCode)
	}
	return nil
}
