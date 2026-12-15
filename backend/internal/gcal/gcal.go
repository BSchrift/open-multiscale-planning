// Package gcal keeps each connected person's Time blocks calendar in Google matching their plan, and mirrors their other
// calendars into their calendar record. Each person connects their own Google account and has their own run: one
// compares what should be there with what is and fixes the difference, so a failed run or an edit made in Google is put
// right by the next run with no overwrite logic of its own. One person's run never touches another's connection, records
// or Google account, so their failures stay theirs. The one retry is a run a minute after one that couldn't reach Google,
// so a passing outage doesn't wait for the half-hourly schedule.
package gcal

import (
	"cmp"
	"context"
	"crypto/sha256"
	"encoding/binary"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"net/url"
	"reflect"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"time"
	// Lambda's base image has no time zone database, and all-day events need their calendar's zone.
	_ "time/tzdata"

	"golang.org/x/oauth2"
	"google.golang.org/api/calendar/v3"
	"google.golang.org/api/googleapi"
	"google.golang.org/api/option"

	"github.com/BSchrift/open-multiscale-planning/backend/internal/obs"
	"github.com/BSchrift/open-multiscale-planning/backend/internal/sync"
)

const (
	// CalendarName is the calendar the worker owns.
	CalendarName = "Time blocks"
	// CalendarRecordID is the id of the one calendar record.
	CalendarRecordID = "calendar"

	// The values of last_error. The app turns them into its attention line.
	ErrorRevoked       = "calendar_revoked"
	ErrorRateLimited   = "calendar_rate_limited"
	ErrorFailed        = "calendar_failed"
	ErrorTooManyEvents = "too_many_events"

	// TriggerRetry names the one run that follows a run that couldn't reach Google.
	TriggerRetry = "retry"
	// TriggerStream names a run for a person whose plan changed.
	TriggerStream = "stream"

	window = 8 * 7 * 24 * time.Hour
	// The server has no zone for the person, so this covers the start of today in every zone.
	lookBack  = 24 * time.Hour
	eventText = "Edit in app"
	// calendarDescription marks the Time blocks the worker makes, so that one Google made but whose answer was lost on the
	// way back is found and used rather than made again. A calendar has no private properties, as an event does, so the
	// mark is its description.
	calendarDescription = "Made by Multiscale."
	// For a block whose task or practice is gone.
	fallbackTitle = "Time block"
	// Titles come from devices with limits far above what Google takes.
	maxTitleRunes = 1000
	clockDevice   = "calendar"
	instantFormat = "2006-01-02T15:04:05Z"
)

// Leaves room for the other fields under the store's limit on a record.
var maxEventBytes = sync.MaxRecordBytes * 4 / 5

// Variables only so tests can shorten them.
var (
	// callTimeout is how long one call to Google may take, the token refresh included. Without it a call that never
	// answers holds the run until Lambda stops it at its own limit, with nothing recorded for the app to show.
	callTimeout = 20 * time.Second
	// retryDelay is how long after a run that couldn't reach Google its follow-up comes: long enough for a dropped
	// connection or a passing 5xx to clear.
	retryDelay = time.Minute
)

// retryRoom is what the follow-up needs left of Lambda's time once it has waited, so Lambda's limit never stops it
// partway.
const retryRoom = 2 * time.Minute

// spreadOver is the window the schedule spreads people's runs across, each at a fixed offset of its own, so Google and the
// worker see a steady rate rather than everyone at once, and each person's runs stay one schedule apart. 15 minutes is
// SQS's longest delay.
const spreadOver = 15 * time.Minute

// Records is the part of the sync store the worker uses.
type Records interface {
	List(ctx context.Context, sub, recordType string) ([]sync.Change, error)
	Fetch(ctx context.Context, sub, recordType string, ids []string) (map[string]sync.Fields, error)
	BlocksEndingAfter(ctx context.Context, sub string, from time.Time) ([]sync.Change, error)
	Push(ctx context.Context, sub string, cursor int64, changes []sync.Change) (sync.Stats, error)
}

// Google is every person's connection to their own Google account. It implements api.Calendar.
type Google struct {
	Records     Records
	Secrets     Secrets
	Connections Connections
	States      States
	Log         *slog.Logger
	Env         string
	Now         func() time.Time
	// APIURL is empty for the real Calendar API.
	AuthURL, TokenURL, RevokeURL, APIURL string
	RedirectURL                          string
	// ReturnURLs are the app's own addresses, the ones sign-in returns to, where the callback sends a consent back to be
	// finished. A loopback one listed without a port takes any port, as a web app run locally has.
	ReturnURLs []string
	// Trigger starts one person's run, from the API's side.
	Trigger func(ctx context.Context, sub string) error
	// Queue starts many people's runs, from the worker's side: the schedule's and the stream's.
	Queue Queue
	// Retry asks whatever runs the worker for one more run of this person after a delay: the queue, deployed, or the local
	// stack's loop, so a test's clock decides. Nil waits within the run and runs again there.
	Retry func(ctx context.Context, sub string, after time.Duration) error
	// Push is the environment's calendar.push: off, shadow or on.
	Push string
	// Channels keeps the channels Google posts notifications for, and NotifyURL is where it posts them: the webhook.
	Channels  Channels
	NotifyURL string
}

// Job is one person's run, for whatever runs the worker to start.
type Job struct {
	Sub     string `json:"sub"`
	Trigger string `json:"trigger"`
	// Calendar is the Google calendar a notification said changed, or "" for the person's calendar list. Only
	// TriggerNotify sets it.
	Calendar string `json:"calendar,omitempty"`
	// Delay is how long the run waits before it starts.
	Delay time.Duration `json:"-"`
}

// Queue starts people's runs: SQS when deployed, the local stack's loop locally.
type Queue interface {
	Send(ctx context.Context, jobs []Job) error
}

type runCounts struct {
	inserted, updated, deleted, blocks, read, sources int
	// Channels: whether the pass kept them, how many it renewed, how many watches or stops failed, how many calendars
	// Google won't watch, and whether there was no key to make them with.
	watching                       bool
	renewed, watchFailed, pollOnly int
	noChannelKey                   bool
	// pass is the kind of pass the run made, and missed the changes a shadow schedule's found that no notification had.
	pass          string
	countedMissed bool
	missed        int
}

// passOptions are a full pass's: renewAll makes every channel anew, for a resync, and countMissed counts what
// notifications missed, for shadow's schedule.
type passOptions struct {
	renewAll, countMissed bool
}

func (c runCounts) changed() int { return c.inserted + c.updated + c.deleted }

// Run makes one pass for one person. A failure is recorded for the app and in the metrics, and returns nil since the next
// run fixes it, which comes a minute later when Google couldn't be reached. Only a failure that couldn't be recorded is
// returned, so their run is tried again. Google refusing their token is theirs to fix by connecting again: it's recorded
// for the app, their stored token is deleted, and it isn't a failure of the worker's.
//
// calendars are the calendars a notification's run reads, and only those, when push is on or in shadow.
func (g *Google) Run(ctx context.Context, sub, trigger, requestID string, calendars ...string) error {
	start := g.Now()
	attrs := []any{"request_id", requestID, "trigger", trigger, "user", obs.HashSub(sub)}
	finish := func(extra ...any) {
		attrs = append(attrs, "duration_ms", g.Now().Sub(start).Milliseconds())
		g.Log.Info("calendar_run", append(attrs, extra...)...)
	}
	failed := func(code string) []any {
		return append([]any{"outcome", "failed", "error_type", code}, obs.Metrics(g.Env, g.Now(), map[string]int{"CalendarRunFailures": 1})...)
	}

	conn, err := g.Connections.Get(ctx, sub)
	if errors.Is(err, ErrNotConnected) {
		// A success: not connected is the person's choice, so the alarm on the worker going quiet mustn't fire.
		finish(append([]any{"outcome", "not_connected"}, obs.Metrics(g.Env, g.Now(), map[string]int{
			"CalendarEventsChanged": 0, "CalendarRunFailures": 0,
		})...)...)
		return nil
	}
	if errors.Is(err, errUnreadable) {
		if peeked, peekErr := g.Connections.Peek(ctx, sub); peekErr == nil && (peeked.Revoked || peeked.Disconnected) {
			conn, err = peeked, nil
		}
	}
	if errors.Is(err, errUnreadable) {
		// Never opens, and there's no legacy one for them: they connect again, as the app asks, and it's marked so their
		// runs stop failing. Counted as a failure, once, since a release that sealed tokens wrongly would look like this.
		finish(append([]any{"outcome", "unreadable", "error_type", ErrorRevoked}, append(obs.Metrics(g.Env, g.Now(), map[string]int{
			"CalendarRunFailures": 1,
		}), awsError(err)...)...)...)
		return g.markUnreadable(ctx, sub)
	}
	if err != nil {
		finish(append(failed(ErrorFailed), awsError(err)...)...)
		return err
	}
	if conn.Disconnected {
		// They disconnected while Google couldn't remove Time blocks: this run is another try at it, and nothing else. Not a
		// failure of the worker's while Google still can't: the next run tries again.
		if err := g.Disconnect(ctx, sub); err != nil {
			finish(append(failed(ErrorFailed), awsError(err)...)...)
			return err
		}
		finish(append([]any{"outcome", "disconnecting"}, obs.Metrics(g.Env, g.Now(), map[string]int{
			"CalendarEventsChanged": 0, "CalendarRunFailures": 0,
		})...)...)
		return nil
	}
	if conn.Revoked {
		// Already said: Google refused their token, and they've yet to connect again or disconnect. Google isn't asked.
		finish(append([]any{"outcome", "revoked"}, obs.Metrics(g.Env, g.Now(), map[string]int{
			"CalendarEventsChanged": 0, "CalendarRunFailures": 0,
		})...)...)
		return nil
	}

	counts, err := g.passFor(ctx, conn, trigger, calendars)
	attrs = append(attrs, "pass", counts.pass, "inserted", counts.inserted, "updated", counts.updated, "deleted", counts.deleted,
		"blocks", counts.blocks, "events_read", counts.read, "sources", counts.sources)
	g.logChannels(requestID, sub, counts)
	if err == nil {
		// Every success emits CalendarEventsChanged, even at zero: the alarm on the worker going quiet counts these.
		finish(append([]any{"outcome", "ok"}, obs.Metrics(g.Env, g.Now(), map[string]int{
			"CalendarEventsChanged": counts.changed(), "CalendarRunFailures": 0,
		})...)...)
		return nil
	}
	if errors.Is(err, errConnectionGone) {
		// A success: a disconnect or another user's consent ended it, and has already said so in the record.
		finish(append([]any{"outcome", "connection_gone"}, obs.Metrics(g.Env, g.Now(), map[string]int{
			"CalendarEventsChanged": counts.changed(), "CalendarRunFailures": 0,
		})...)...)
		return nil
	}
	// Google refusing one person, for their token, their quota, a permission or their organisation's policy, is theirs:
	// counted apart, and as a run that didn't fail, so that one person can't roll back a release. Only a removed token
	// counts as the worker running, since that's the person's choice; a run held back otherwise doesn't, so trouble for
	// everyone shows as the worker going quiet.
	code := errorCode(err)
	revoked := tokenRefused(err)
	switch {
	case revoked:
		finish(append([]any{"outcome", "revoked"}, obs.Metrics(g.Env, g.Now(), map[string]int{
			"CalendarEventsChanged": counts.changed(), "CalendarRunFailures": 0, "CalendarRevoked": 1,
		})...)...)
	case code == ErrorRateLimited:
		finish(append([]any{"outcome", "rate_limited", "error_type", code}, obs.Metrics(g.Env, g.Now(), map[string]int{
			"CalendarRunFailures": 0, "CalendarRateLimited": 1,
		})...)...)
	case refusedForGood(err):
		finish(append([]any{"outcome", "refused", "error_type", code}, obs.Metrics(g.Env, g.Now(), map[string]int{
			"CalendarRunFailures": 0,
		})...)...)
	case trigger != TriggerRetry && unreachable(err):
		// Counted apart: its follow-up a minute later counts as a failed run if Google still can't be reached. Among a
		// deployment's few runs, one passing 5xx or dropped connection counted at once rolled releases back.
		finish(append([]any{"outcome", "failed", "error_type", code}, append(obs.Metrics(g.Env, g.Now(), map[string]int{
			"CalendarRunFailures": 0, "CalendarUnreachable": 1,
		}), awsError(err)...)...)...)
	default:
		finish(append(failed(code), awsError(err)...)...)
	}
	// On a context of its own, with a call's limit, so a run whose context ended still says why it failed.
	recordCtx, cancel := context.WithTimeout(context.WithoutCancel(ctx), callTimeout)
	defer cancel()
	if err := g.recordFailure(recordCtx, conn, code, revoked); err != nil {
		return err
	}
	if revoked {
		// Nothing can stop them now: they're forgotten, and lapse in Google within a week.
		_ = g.stopChannels(recordCtx, sub, "")
	}
	if trigger == TriggerRetry || !unreachable(err) {
		return nil
	}
	return g.retry(ctx, sub, requestID)
}

// Dispatch starts a run for every connected person, each at its own offset within spreadOver. The schedule's first
// deletes the legacy connection, once it's been copied; its outcome is logged, and never stops the runs.
func (g *Google) Dispatch(ctx context.Context, trigger, requestID string) error {
	start := g.Now()
	if trigger == "schedule" {
		g.retireLegacy(ctx, requestID)
	}
	var jobs []Job
	err := g.Connections.Each(ctx, func(sub string) error {
		jobs = append(jobs, Job{Sub: sub, Trigger: trigger, Delay: offset(sub)})
		return nil
	})
	if err != nil {
		return err
	}
	if err := g.Queue.Send(ctx, jobs); err != nil {
		return err
	}
	attrs := []any{"request_id", requestID, "trigger", trigger, "people", len(jobs), "duration_ms", g.Now().Sub(start).Milliseconds()}
	if len(jobs) == 0 {
		// With no one to run, this is the run that keeps the alarm on the worker going quiet from firing.
		attrs = append(attrs, obs.Metrics(g.Env, g.Now(), map[string]int{"CalendarEventsChanged": 0, "CalendarRunFailures": 0})...)
	}
	g.Log.Info("calendar_dispatch", attrs...)
	return nil
}

// Wake starts a run now for each of these people who is connected: those whose plan changed.
func (g *Google) Wake(ctx context.Context, subs []string, requestID string) error {
	var jobs []Job
	for _, sub := range subs {
		connected, err := g.Connections.Has(ctx, sub)
		if err != nil {
			return err
		}
		if connected {
			jobs = append(jobs, Job{Sub: sub, Trigger: TriggerStream})
		}
	}
	if len(jobs) == 0 {
		return nil
	}
	if err := g.Queue.Send(ctx, jobs); err != nil {
		return err
	}
	g.Log.Info("calendar_dispatch", "request_id", requestID, "trigger", TriggerStream, "people", len(jobs))
	return nil
}

// retireLegacy deletes the deployment's one connection from before, once its person's own connection exists, which the
// migration release made from it. It never deletes one whose person has no connection of their own, whose token would
// then be lost. It logs calendar_legacy_retirement and CalendarLegacyUnmigrated, 1 while one is kept.
func (g *Google) retireLegacy(ctx context.Context, requestID string) {
	legacy, err := g.legacyConnection(ctx)
	if errors.Is(err, ErrNoSecret) {
		return
	}
	outcome := "retired"
	if err == nil {
		// Their own, refused by Google or not: it was made from the legacy one, or since.
		if _, err = g.Connections.Peek(ctx, legacy.Sub); errors.Is(err, ErrNotConnected) {
			outcome, err = "kept_unmigrated", nil
		}
	}
	if err == nil && outcome == "retired" {
		err = g.Secrets.Delete(ctx, SecretRefreshToken)
	}
	attrs := []any{"request_id", requestID}
	if err != nil {
		outcome = "failed"
		attrs = append(attrs, awsError(err)...)
	}
	unmigrated := 0
	if outcome != "retired" {
		unmigrated = 1
	}
	g.Log.Info("calendar_legacy_retirement", append(append(attrs, "outcome", outcome),
		obs.Metrics(g.Env, g.Now(), map[string]int{"CalendarLegacyUnmigrated": unmigrated})...)...)
}

// offset is a person's fixed place in the schedule's spread.
func offset(sub string) time.Duration {
	sum := sha256.Sum256([]byte(sub))
	return time.Duration(binary.BigEndian.Uint64(sum[:8])%uint64(spreadOver/time.Second)) * time.Second
}

// unreachable reports a run that failed on the way to Google: no answer, or a 5xx. Not Google refusing, which a run a
// minute later wouldn't change.
func unreachable(err error) bool {
	var retrieve *oauth2.RetrieveError
	if errors.As(err, &retrieve) {
		return retrieve.Response != nil && retrieve.Response.StatusCode >= 500
	}
	var apiErr *googleapi.Error
	if errors.As(err, &apiErr) {
		return apiErr.Code >= 500
	}
	var netErr *url.Error
	return errors.As(err, &netErr)
}

// retry has one more run of this person follow, retryDelay later, and only one, so an outage costs a run a minute at most.
func (g *Google) retry(ctx context.Context, sub, requestID string) error {
	if g.Retry != nil {
		return g.Retry(ctx, sub, retryDelay)
	}
	if deadline, ok := ctx.Deadline(); ok && time.Until(deadline) < retryDelay+retryRoom {
		return nil
	}
	wait := time.NewTimer(retryDelay)
	defer wait.Stop()
	select {
	case <-ctx.Done():
		return nil
	case <-wait.C:
	}
	return g.Run(ctx, sub, TriggerRetry, requestID)
}

// errConnectionGone stops a run whose connection ended while it ran. A disconnect can end it while a run is under way,
// and has already shown them unconnected, which the run's own writes would undo. Connections.Has reads no token, so the
// checks for it cost no decrypt.
var errConnectionGone = errors.New("gcal: the connection ended during the run")

func (g *Google) pass(ctx context.Context, conn connection, opts passOptions) (runCounts, error) {
	counts := runCounts{pass: passFull}
	stored, err := g.calendarRecord(ctx, conn.Sub)
	if err != nil {
		return counts, err
	}
	svc, err := g.service(ctx, conn.RefreshToken)
	if err != nil {
		return counts, err
	}
	calendarID, _ := stored["calendar_id"].V.(string)
	ensured, _, err := ensureCalendar(ctx, svc, calendarID)
	if err != nil {
		return counts, err
	}
	// Written at once: losing the id to a later failure would leave the next run making another calendar.
	store := func() error {
		if ensured == fieldString(stored, "calendar_id") {
			return nil
		}
		if err := g.writeCalendar(ctx, conn.Sub, stored, map[string]any{"calendar_id": ensured}); err != nil {
			return err
		}
		reread, err := g.calendarRecord(ctx, conn.Sub)
		stored = reread
		return err
	}
	if err := store(); err != nil {
		return counts, err
	}

	now := g.Now()
	from, to := now.Add(-lookBack), now.Add(window)
	want, err := g.desiredEvents(ctx, conn.Sub, from, to)
	if err != nil {
		return counts, err
	}
	counts.blocks = len(want)
	err = reconcile(ctx, svc, ensured, want, now, from, to, &counts)
	// Once a run: a new calendar Google refuses too fails the run, which waits for the next as any failure does.
	if refused(err) {
		if ensured, _, err = newCalendar(ctx, svc, ensured); err != nil {
			return counts, err
		}
		if err := store(); err != nil {
			return counts, err
		}
		err = reconcile(ctx, svc, ensured, want, now, from, to, &counts)
	}
	if err != nil {
		return counts, err
	}

	watching, err := g.watcher(ctx, svc, conn.Sub, &counts)
	if err != nil {
		return counts, err
	}
	var before []channel
	if watching != nil {
		watching.renewAll = opts.renewAll
		for _, chans := range watching.have {
			before = append(before, chans...)
		}
	}
	// Before the list is read, as each calendar is watched before it's read, so a change made after the read notifies.
	watching.watch(ctx, listCalendar, "")
	events, sourceChanges, err := g.readSources(ctx, svc, conn.Sub, ensured, from, to, &counts, watching.watch)
	if err != nil {
		return counts, err
	}
	still, err := g.Connections.Has(ctx, conn.Sub)
	if err != nil {
		return counts, err
	}
	if !still {
		return counts, errConnectionGone
	}
	watching.finish(ctx)
	if opts.countMissed && watching != nil {
		counts.countedMissed = true
		counts.missed = g.missedChanges(ctx, stored, events, before, now)
	}
	if len(sourceChanges) > 0 {
		if _, err := g.Records.Push(ctx, conn.Sub, 0, sourceChanges); err != nil {
			return counts, err
		}
	}
	kept, lastError := fitEvents(events)
	values := map[string]any{"connected": true, "events": kept, "last_error": lastError}
	// Every device downloads the whole record again when any field moves, so a run that changed nothing leaves it alone.
	if counts.changed() > 0 || len(changedFields(stored, values)) > 0 {
		values["synced_at"] = instant(now)
	}
	return counts, g.writeCalendar(ctx, conn.Sub, stored, values)
}

// EventID derives an event's id from its block's, so inserting twice can't make a duplicate. Lowercase hex is inside
// Google's id alphabet, which block ids aren't.
func EventID(blockID string) string {
	sum := sha256.Sum256([]byte(blockID))
	return hex.EncodeToString(sum[:])
}

func instant(at time.Time) string { return at.UTC().Format(instantFormat) }

func (g *Google) service(ctx context.Context, refreshToken string) (*calendar.Service, error) {
	cfg, err := g.oauthConfig(ctx)
	if err != nil {
		return nil, err
	}
	return g.serviceFor(ctx, cfg, &oauth2.Token{RefreshToken: refreshToken})
}

// googleClient makes calls to Google with callTimeout as their limit.
func googleClient() *http.Client { return &http.Client{Timeout: callTimeout} }

func (g *Google) serviceFor(ctx context.Context, cfg *oauth2.Config, token *oauth2.Token) (*calendar.Service, error) {
	// oauth2 refreshes the token with the context's client, and the client it returns keeps that one's limit.
	ctx = context.WithValue(ctx, oauth2.HTTPClient, googleClient())
	opts := []option.ClientOption{option.WithHTTPClient(cfg.Client(ctx, token))}
	if g.APIURL != "" {
		opts = append(opts, option.WithEndpoint(g.APIURL))
	}
	return calendar.NewService(ctx, opts...)
}

// ensureCalendar returns the Time blocks calendar's id, making a new one when there is none, the person deleted it, Google
// refuses it, or it isn't one the worker made. Devices can write the id, so it can name any calendar the person has. The
// worker's carry its mark, or for those made before the mark its name; one passing for the worker's without being it is
// caught by Google refusing the worker's writes there, which the scope the app holds makes it do. created says whether
// this call made the calendar.
func ensureCalendar(ctx context.Context, svc *calendar.Service, id string) (_ string, created bool, _ error) {
	if id != "" {
		got, err := svc.Calendars.Get(id).Context(ctx).Do()
		if err == nil && (got.Description == calendarDescription || got.Summary == CalendarName) {
			return id, false, nil
		}
		if err != nil && !unreadable(err) {
			return "", false, err
		}
	}
	return newCalendar(ctx, svc, id)
}

// newCalendar makes Time blocks, or uses a marked one already in the account, which a create whose answer was lost leaves
// behind. It never picks skip, the calendar being replaced, and never writes to it.
func newCalendar(ctx context.Context, svc *calendar.Service, skip string) (_ string, created bool, _ error) {
	marked, err := markedCalendar(ctx, svc, skip)
	if err != nil || marked != "" {
		return marked, false, err
	}
	made, err := svc.Calendars.Insert(&calendar.Calendar{Summary: CalendarName, Description: calendarDescription}).Context(ctx).Do()
	if err != nil {
		return "", false, err
	}
	return made.Id, true, nil
}

// markedCalendar returns the id of a Time blocks the worker made in this account, other than skip, or "". Only the
// account's own count: someone else's Time blocks shared with this person carries the same mark. Hidden ones count, since
// hiding a calendar in Google's list keeps it.
func markedCalendar(ctx context.Context, svc *calendar.Service, skip string) (string, error) {
	var found string
	err := svc.CalendarList.List().ShowHidden(true).Pages(ctx, func(page *calendar.CalendarList) error {
		for _, c := range page.Items {
			if found == "" && c.Id != skip && c.Description == calendarDescription && c.AccessRole == "owner" {
				found = c.Id
			}
		}
		return nil
	})
	return found, err
}

// refused reports Google refusing the worker's write in a calendar: one the app didn't make. Not a 403 for the person's
// quota or rate.
func refused(err error) bool {
	return hasStatus(err, http.StatusForbidden) && errorCode(err) == ErrorFailed
}

func hasStatus(err error, statuses ...int) bool {
	var apiErr *googleapi.Error
	return errors.As(err, &apiErr) && slices.Contains(statuses, apiErr.Code)
}

// unreadable reports a calendar Google won't let the person read any more, though it's still in their list: one shared
// with them and then unshared, or deleted by its owner. Not a 403 for their quota, rate or permissions, which is theirs.
func unreadable(err error) bool {
	return hasStatus(err, http.StatusNotFound, http.StatusGone) || hasStatus(err, http.StatusForbidden) && errorCode(err) == ErrorFailed
}

func fieldString(fields sync.Fields, name string) string {
	value, _ := fields[name].V.(string)
	return value
}

func isDeleted(fields sync.Fields) bool { return fields["deleted_at"].V != nil }

// desiredEvents returns the event each live block in the window should have, by event id. It reads only the blocks
// that end after the window starts, and the tasks and practices those in the window name.
func (g *Google) desiredEvents(ctx context.Context, sub string, from, to time.Time) (map[string]*calendar.Event, error) {
	blocks, err := g.Records.BlocksEndingAfter(ctx, sub, from)
	if err != nil {
		return nil, err
	}
	type windowBlock struct {
		id         string
		task       string
		practice   string
		start, end time.Time
	}
	var live []windowBlock
	named := map[string][]string{}
	for _, block := range blocks {
		start, end, ok := blockTimes(block.Fields)
		if !ok || isDeleted(block.Fields) || block.Fields["cancelled"].V == true || !end.After(from) || !start.Before(to) {
			continue
		}
		b := windowBlock{block.ID, fieldString(block.Fields, "task_id"), fieldString(block.Fields, "practice_id"), start, end}
		live = append(live, b)
		if b.task != "" {
			named["task"] = append(named["task"], b.task)
		}
		if b.practice != "" {
			named["practice"] = append(named["practice"], b.practice)
		}
	}
	titles := map[string]string{}
	for _, recordType := range []string{"task", "practice"} {
		if len(named[recordType]) == 0 {
			continue
		}
		records, err := g.Records.Fetch(ctx, sub, recordType, named[recordType])
		if err != nil {
			return nil, err
		}
		for id, fields := range records {
			titles[recordType+"#"+id] = fieldString(fields, "title")
		}
	}

	want := map[string]*calendar.Event{}
	for _, b := range live {
		title := titles["task#"+b.task]
		if title == "" {
			title = titles["practice#"+b.practice]
		}
		if title == "" {
			title = fallbackTitle
		}
		id := EventID(b.id)
		want[id] = &calendar.Event{
			Id: id, Summary: truncate(title, maxTitleRunes), Description: eventText, Status: "confirmed",
			Start:     &calendar.EventDateTime{DateTime: b.start.UTC().Format(time.RFC3339)},
			End:       &calendar.EventDateTime{DateTime: b.end.UTC().Format(time.RFC3339)},
			Reminders: &calendar.EventReminders{UseDefault: false, ForceSendFields: []string{"UseDefault"}},
		}
	}
	return want, nil
}

// blockTimes reads a block's times, with ended_at as its end. Devices write these, so a block with times that make no
// event, including one ended before it began, reports false rather than failing every run.
func blockTimes(fields sync.Fields) (start, end time.Time, ok bool) {
	start, err := time.Parse(time.RFC3339, fieldString(fields, "start"))
	if err != nil {
		return start, end, false
	}
	end, ok = sync.BlockEnd(fields)
	return start, end, ok && end.After(start)
}

func truncate(s string, limit int) string {
	if len(s) <= limit {
		return s
	}
	runes := []rune(s)
	if len(runes) <= limit {
		return s
	}
	return string(runes[:limit])
}

func reconcile(ctx context.Context, svc *calendar.Service, calendarID string, want map[string]*calendar.Event, now, from, to time.Time, counts *runCounts) error {
	existing := map[string]*calendar.Event{}
	err := svc.Events.List(calendarID).TimeMin(from.Format(time.RFC3339)).TimeMax(to.Format(time.RFC3339)).SingleEvents(true).
		Pages(ctx, func(page *calendar.Events) error {
			for _, e := range page.Items {
				existing[e.Id] = e
			}
			return nil
		})
	if err != nil {
		return err
	}

	for _, id := range sortedKeys(want) {
		event := want[id]
		have, listed := existing[id]
		ended := !eventEnd(event).After(now)
		switch {
		case !listed && ended, listed && ended && !eventEnd(have).After(now), listed && same(have, event):
			continue
		case listed:
			if _, err := svc.Events.Update(calendarID, id, event).Context(ctx).Do(); err != nil {
				return err
			}
			counts.updated++
		default:
			_, err := svc.Events.Insert(calendarID, event).Context(ctx).Do()
			switch {
			case err == nil:
				counts.inserted++
			case hasStatus(err, http.StatusConflict):
				// The id is taken by an event outside the window, or one the person deleted, which keeps its id for good.
				if _, err := svc.Events.Update(calendarID, id, event).Context(ctx).Do(); err != nil {
					return err
				}
				counts.updated++
			default:
				return err
			}
		}
	}

	for _, id := range sortedKeys(existing) {
		if _, wanted := want[id]; wanted || !eventEnd(existing[id]).After(now) {
			continue
		}
		err := svc.Events.Delete(calendarID, id).Context(ctx).Do()
		switch {
		case err == nil:
			counts.deleted++
		case !hasStatus(err, http.StatusNotFound, http.StatusGone):
			return err
		}
	}
	return nil
}

func sortedKeys[V any](m map[string]V) []string {
	keys := make([]string, 0, len(m))
	for key := range m {
		keys = append(keys, key)
	}
	slices.Sort(keys)
	return keys
}

func parseEventTime(at *calendar.EventDateTime) time.Time {
	if at == nil {
		return time.Time{}
	}
	if t, err := time.Parse(time.RFC3339, at.DateTime); err == nil {
		return t
	}
	t, _ := time.Parse(time.DateOnly, at.Date)
	return t
}

func eventEnd(e *calendar.Event) time.Time { return parseEventTime(e.End) }

// same says whether an event in Google already matches, by the fields the worker sets.
func same(have, want *calendar.Event) bool {
	if have.Summary != want.Summary || have.Description != want.Description {
		return false
	}
	if have.Start == nil || have.End == nil || have.Start.DateTime == "" || have.End.DateTime == "" {
		return false
	}
	if !parseEventTime(have.Start).Equal(parseEventTime(want.Start)) || !eventEnd(have).Equal(eventEnd(want)) {
		return false
	}
	return have.Reminders == nil || (!have.Reminders.UseDefault && len(have.Reminders.Overrides) == 0)
}

// readSources lists the person's calendars and reads the events of those not set to ignore. It returns the events for
// the calendar record and the changes to the calendar_source records: the worker owns the name, the device the mode.
func (g *Google) readSources(ctx context.Context, svc *calendar.Service, sub, ownCalendar string, from, to time.Time, counts *runCounts, watch func(ctx context.Context, cal, zone string)) ([]map[string]any, []sync.Change, error) {
	stored, err := g.Records.List(ctx, sub, "calendar_source")
	if err != nil {
		return nil, nil, err
	}
	byGoogleID := map[string]sync.Change{}
	for _, source := range stored {
		byGoogleID[fieldString(source.Fields, "google_id")] = source
	}

	var (
		events  = []map[string]any{}
		changes []sync.Change
		listed  = map[string]bool{}
	)
	err = svc.CalendarList.List().Pages(ctx, func(page *calendar.CalendarList) error {
		for _, cal := range page.Items {
			if cal.Id == ownCalendar {
				continue
			}
			listed[cal.Id] = true
			counts.sources++
			source, known := byGoogleID[cal.Id]
			values := map[string]any{}
			switch {
			case !known:
				source.ID = EventID(cal.Id)
				values = map[string]any{"google_id": cal.Id, "name": cal.Summary, "mode": "block"}
			default:
				if fieldString(source.Fields, "name") != cal.Summary {
					values["name"] = cal.Summary
				}
				if isDeleted(source.Fields) {
					values["deleted_at"] = nil
				}
			}
			if len(values) > 0 {
				changes = append(changes, g.change("calendar_source", source.ID, source.Fields, values))
			}
			if fieldString(source.Fields, "mode") == "ignore" {
				continue
			}
			watch(ctx, cal.Id, cal.TimeZone)
			read, err := readCalendar(ctx, svc, cal, from, to)
			if unreadable(err) {
				// Unshared or deleted, but still listed: skipped, so the calendars after it are still read and watched.
				var apiErr *googleapi.Error
				errors.As(err, &apiErr)
				g.Log.Info("calendar_source_unreadable", "user", obs.HashSub(sub), "status", apiErr.Code)
				continue
			}
			if err != nil {
				return err
			}
			counts.read += len(read)
			events = append(events, read...)
		}
		return nil
	})
	if err != nil {
		return nil, nil, err
	}
	for _, id := range sortedKeys(byGoogleID) {
		if source := byGoogleID[id]; !listed[id] && !isDeleted(source.Fields) {
			changes = append(changes, g.change("calendar_source", source.ID, source.Fields, map[string]any{"deleted_at": instant(g.Now())}))
		}
	}
	return events, changes, nil
}

func readCalendar(ctx context.Context, svc *calendar.Service, cal *calendar.CalendarListEntry, from, to time.Time) ([]map[string]any, error) {
	zone, err := time.LoadLocation(cal.TimeZone)
	if err != nil {
		zone = time.UTC
	}
	var events []map[string]any
	err = svc.Events.List(cal.Id).TimeMin(from.Format(time.RFC3339)).TimeMax(to.Format(time.RFC3339)).SingleEvents(true).
		Pages(ctx, func(page *calendar.Events) error {
			for _, e := range page.Items {
				start, startOK := eventInstant(e.Start, zone)
				end, endOK := eventInstant(e.End, zone)
				if !startOK || !endOK {
					continue
				}
				event := map[string]any{"id": e.Id, "calendar": cal.Id, "title": truncate(e.Summary, maxTitleRunes), "start": start, "end": end}
				if e.Start.DateTime == "" {
					event["all_day"] = true
				}
				events = append(events, event)
			}
			return nil
		})
	return events, err
}

// eventInstant gives an event's time in the form devices compare as text. An all-day date is midnight in its calendar's zone.
func eventInstant(at *calendar.EventDateTime, zone *time.Location) (string, bool) {
	if at == nil {
		return "", false
	}
	if at.DateTime != "" {
		t, err := time.Parse(time.RFC3339, at.DateTime)
		return instant(t), err == nil
	}
	t, err := time.ParseInLocation(time.DateOnly, at.Date, zone)
	return instant(t), err == nil
}

// fitEvents keeps the soonest events that fit in one record, and says when some were left out.
func fitEvents(events []map[string]any) ([]any, any) {
	slices.SortFunc(events, func(a, b map[string]any) int {
		return cmp.Or(strings.Compare(a["start"].(string), b["start"].(string)), strings.Compare(a["id"].(string), b["id"].(string)))
	})
	kept, size := []any{}, 0
	for _, event := range events {
		encoded, _ := json.Marshal(event)
		size += len(encoded) + 1
		if size > maxEventBytes {
			return kept, ErrorTooManyEvents
		}
		kept = append(kept, event)
	}
	return kept, nil
}

func (g *Google) calendarRecord(ctx context.Context, sub string) (sync.Fields, error) {
	records, err := g.Records.List(ctx, sub, "calendar")
	if err != nil {
		return nil, err
	}
	for _, record := range records {
		if record.ID == CalendarRecordID {
			return record.Fields, nil
		}
	}
	return nil, nil
}

// writeCalendar writes the fields that differ from what's stored, plus anything never written yet.
func (g *Google) writeCalendar(ctx context.Context, sub string, stored sync.Fields, values map[string]any) error {
	changed := changedFields(stored, values)
	if len(changed) == 0 {
		return nil
	}
	_, err := g.Records.Push(ctx, sub, 0, []sync.Change{g.change("calendar", CalendarRecordID, stored, changed)})
	return err
}

// dropCopies writes values to the calendar record with no events, and deletes every calendar_source, in one push. What
// the app copied from Google, the events' titles and the calendars' names, goes when the connection does: on a
// disconnect, and when Google refuses the token or it won't open. A deleted source goes after the deleted period, as
// anything deleted does, and a run after connecting again within it brings it back with the mode the person chose.
func (g *Google) dropCopies(ctx context.Context, sub string, stored sync.Fields, values map[string]any) error {
	values["events"] = []any{}
	sources, err := g.Records.List(ctx, sub, "calendar_source")
	if err != nil {
		return err
	}
	var changes []sync.Change
	if changed := changedFields(stored, values); len(changed) > 0 {
		changes = append(changes, g.change("calendar", CalendarRecordID, stored, changed))
	}
	for _, source := range sources {
		if !isDeleted(source.Fields) {
			changes = append(changes, g.change("calendar_source", source.ID, source.Fields, map[string]any{"deleted_at": instant(g.Now())}))
		}
	}
	if len(changes) == 0 {
		return nil
	}
	_, err = g.Records.Push(ctx, sub, 0, changes)
	return err
}

func changedFields(stored sync.Fields, values map[string]any) map[string]any {
	changed := map[string]any{}
	for name, value := range values {
		if field, ok := stored[name]; !ok || !reflect.DeepEqual(field.V, value) {
			changed[name] = value
		}
	}
	return changed
}

var clockWall = regexp.MustCompile(`^\d{13}`)

// change builds a write that wins over what's stored even if a device with a clock ahead of this one wrote there, which
// would otherwise freeze the field until real time caught up.
func (g *Google) change(recordType, id string, stored sync.Fields, values map[string]any) sync.Change {
	wall := g.Now().UnixMilli()
	for name := range values {
		if digits := clockWall.FindString(stored[name].C); digits != "" {
			if ms, err := strconv.ParseInt(digits, 10, 64); err == nil && ms >= wall {
				wall = ms + 1
			}
		}
	}
	clock := fmt.Sprintf("%013d-000000-%s", wall, clockDevice)
	fields := make(sync.Fields, len(values))
	for name, value := range values {
		fields[name] = sync.Field{V: value, C: clock}
	}
	return sync.Change{Type: recordType, ID: id, Fields: fields}
}

// recordFailure tells the app why a run failed. For a token Google refused, it then marks the connection, unless the
// person connected again meanwhile, so their runs stop until they connect again or disconnect; the sealed token stays
// for a disconnect to revoke.
func (g *Google) recordFailure(ctx context.Context, conn connection, code string, revoked bool) error {
	if still, err := g.Connections.Has(ctx, conn.Sub); err != nil || !still {
		return err
	}
	stored, err := g.calendarRecord(ctx, conn.Sub)
	if err != nil {
		return err
	}
	write := g.writeCalendar(ctx, conn.Sub, stored, map[string]any{"last_error": code})
	if code == ErrorRevoked {
		write = g.dropCopies(ctx, conn.Sub, stored, map[string]any{"last_error": code, "connected": false})
	}
	if write != nil {
		return write
	}
	if !revoked {
		return nil
	}
	return g.Connections.MarkRevoked(ctx, conn)
}

// markUnreadable tells the app to connect again, and marks the connection that won't open, as one Google refused is.
func (g *Google) markUnreadable(ctx context.Context, sub string) error {
	conn, err := g.Connections.Peek(ctx, sub)
	if errors.Is(err, ErrNotConnected) {
		return nil
	}
	if err != nil {
		return err
	}
	stored, err := g.calendarRecord(ctx, sub)
	if err != nil {
		return err
	}
	if err := g.dropCopies(ctx, sub, stored, map[string]any{"connected": false, "last_error": ErrorRevoked}); err != nil {
		return err
	}
	return g.Connections.MarkRevoked(ctx, conn)
}

// tokenRefused reports Google refusing the token itself: invalid_grant from the token endpoint, which is the person
// removing access, or the token expiring. Not a 401 from the Calendar API just after Google honoured it.
func tokenRefused(err error) bool {
	var retrieve *oauth2.RetrieveError
	return errors.As(err, &retrieve) && retrieve.ErrorCode == "invalid_grant"
}

// refusedForGood reports Google refusing one person in a way that lasts until they or their organisation change it: a
// permission unticked, their quota, or their organisation's policy.
func refusedForGood(err error) bool {
	var retrieve *oauth2.RetrieveError
	if errors.As(err, &retrieve) {
		return retrieve.ErrorCode == "admin_policy_enforced"
	}
	var apiErr *googleapi.Error
	if !errors.As(err, &apiErr) || apiErr.Code != http.StatusForbidden {
		return false
	}
	for _, item := range apiErr.Errors {
		if item.Reason == "insufficientPermissions" || item.Reason == "quotaExceeded" {
			return true
		}
	}
	return false
}

func errorCode(err error) string {
	var retrieve *oauth2.RetrieveError
	if errors.As(err, &retrieve) && (retrieve.ErrorCode == "invalid_grant" || retrieve.ErrorCode == "admin_policy_enforced") {
		return ErrorRevoked
	}
	var apiErr *googleapi.Error
	if !errors.As(err, &apiErr) {
		return ErrorFailed
	}
	switch apiErr.Code {
	case http.StatusUnauthorized:
		return ErrorRevoked
	case http.StatusTooManyRequests:
		return ErrorRateLimited
	case http.StatusForbidden:
		for _, item := range apiErr.Errors {
			switch item.Reason {
			case "rateLimitExceeded", "userRateLimitExceeded", "quotaExceeded":
				return ErrorRateLimited
			case "insufficientPermissions":
				// Connecting again, with every permission ticked, is the fix, which is what the app says for this.
				return ErrorRevoked
			}
		}
	}
	return ErrorFailed
}
