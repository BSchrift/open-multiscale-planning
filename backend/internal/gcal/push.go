package gcal

import (
	"context"
	"crypto/hmac"
	"errors"
	"fmt"
	"regexp"
	"strconv"
	"time"

	"github.com/BSchrift/open-multiscale-planning/backend/internal/api"
	"github.com/BSchrift/open-multiscale-planning/backend/internal/obs"
)

// Google tells the webhook when a calendar the worker watches changes, so the worker reads that calendar then instead
// of reading every calendar on a schedule. Google doesn't sign its notifications, so the webhook trusts only what it can
// check against what the worker stored when it made the channel: an id nobody can guess, a token only we can make, and
// the resource id Google gave. A notification carries no data either way, so the most a forged or replayed one can do is
// have the worker read one person's calendar from Google again, at most once a minute.

// The values of the environment's calendar.push (config/app.go).
const (
	PushOff    = "off"
	PushShadow = "shadow"
	PushOn     = "on"
)

const (
	// SecretChannelKey signs each channel's token, so a notification's token proves Google got it from us.
	SecretChannelKey = "google/channel-key"
	// TriggerNotify names a run for a person whose calendar Google said changed.
	TriggerNotify = "notify"
	// notifyDelay is how long after a notification its run comes, and how long further notifications for the same
	// channel queue nothing, since that run reads whatever they announced. It bounds the reads a burst of changes, or a
	// flood of replayed notifications, can cause to one a calendar a minute.
	notifyDelay = time.Minute
)

// googleChannelID is the alphabet and length Google takes for a channel id, checked before anything is read for one.
var googleChannelID = regexp.MustCompile(`^[A-Za-z0-9\-_+/=]{1,64}$`)

// ErrNoChannel is what Channels.Find returns for an id it doesn't hold.
var ErrNoChannel = errors.New("gcal: no such channel")

// channel is one watch Google keeps for the worker: on one of a person's calendars, or on their list of calendars.
type channel struct {
	ID  string
	Sub string
	// Calendar is the watched calendar's Google id, or "" for the person's calendar list.
	Calendar   string
	ResourceID string
	Expires    time.Time
	// LastMessage is the highest message number taken from Google for the channel, and QueuedAt when a notification
	// last queued a run. Only the webhook sets them.
	LastMessage int64
	QueuedAt    time.Time
	// Refused marks no channel but Google's refusal to watch Calendar, until Expires, when the worker asks again. The
	// calendar is read in each full pass meanwhile.
	Refused bool
	// Zone is the calendar's time zone when it was watched, which its all-day events fall in, so a notification's run
	// reads it without asking Google for its list of calendars.
	Zone string
}

// Channels keeps every person's channels. DynamoChannels is the deployed one.
type Channels interface {
	// Put stores a channel the worker made.
	Put(ctx context.Context, ch channel) error
	// Find returns the channel with this id, or ErrNoChannel.
	Find(ctx context.Context, id string) (channel, error)
	// Of returns every channel and refusal of this person's.
	Of(ctx context.Context, sub string) ([]channel, error)
	// Delete removes a channel or refusal. It succeeds when there's nothing to remove.
	Delete(ctx context.Context, ch channel) error
	// Notified records number as ch's last message number, if it's above the one stored, and queuedAt as when a run was
	// last queued for it, unless queuedAt is zero.
	Notified(ctx context.Context, ch channel, number int64, queuedAt time.Time) error
}

// channelToken is the token a channel is made with, which Google echoes in every notification.
func channelToken(key, id string) string { return signState(key, id) }

// Notify takes a notification Google posted to the webhook and queues a run of the calendar it names, a minute from
// now, for the person whose channel it is. Every notification it rejects returns nil, as one it takes does, so a prober
// learns nothing from the answer. Only a notification it couldn't check or queue returns an error, which the webhook
// answers with a 500 so that Google sends it again; nothing is recorded for it first, so the one sent again isn't
// taken for a replay.
func (g *Google) Notify(ctx context.Context, n api.Notification) error {
	now := g.Now()
	attrs := []any{"state", n.State}
	finish := func(outcome string, extra ...any) {
		accepted := 0
		if outcome == "accepted" || outcome == "sync" || outcome == "debounced" {
			accepted = 1
		}
		g.Log.Info("calendar_notify", append(append(attrs, "outcome", outcome), append(extra, obs.Metrics(g.Env, now, map[string]int{
			"CalendarNotifications": accepted, "CalendarNotificationsRejected": 1 - accepted,
		})...)...)...)
	}
	if g.Push == PushOff || g.Push == "" {
		finish("push_off")
		return nil
	}
	if !googleChannelID.MatchString(n.ChannelID) {
		finish("rejected", "reason", "malformed")
		return nil
	}
	// The channel by a hash, so a log line never holds an id that, with its token, would make a notification.
	attrs = append(attrs, "channel", obs.HashSub(n.ChannelID))
	key, err := g.Secrets.Get(ctx, SecretChannelKey)
	if errors.Is(err, ErrNoSecret) {
		finish("rejected", "reason", "no_key")
		return nil
	}
	if err != nil {
		finish("failed", awsError(err)...)
		return fmt.Errorf("gcal: channel key: %w", err)
	}
	// Before anything is read, so a forged notification costs no more than this.
	if !hmac.Equal([]byte(n.Token), []byte(channelToken(key, n.ChannelID))) {
		finish("rejected", "reason", "token")
		return nil
	}
	switch n.State {
	case "sync":
		// Google's hello on every new channel, which can arrive before the worker has stored it.
		finish("sync")
		return nil
	case "exists", "not_exists":
	default:
		finish("rejected", "reason", "state")
		return nil
	}
	number, err := strconv.ParseInt(n.MessageNumber, 10, 64)
	if err != nil || number <= 0 {
		finish("rejected", "reason", "message_number")
		return nil
	}
	ch, err := g.Channels.Find(ctx, n.ChannelID)
	if errors.Is(err, ErrNoChannel) {
		finish("rejected", "reason", "unknown")
		return nil
	}
	if err != nil {
		finish("failed", awsError(err)...)
		return err
	}
	attrs = append(attrs, "user", obs.HashSub(ch.Sub))
	switch {
	case ch.ResourceID != n.ResourceID:
		finish("rejected", "reason", "resource")
		return nil
	case !now.Before(ch.Expires):
		finish("rejected", "reason", "expired")
		return nil
	case number <= ch.LastMessage:
		finish("rejected", "reason", "replay")
		return nil
	}
	// The job names what the channel was stored with, never anything from the request, so a notification can only ever
	// run the person whose channel it is, and read their calendar.
	var queuedAt time.Time
	outcome := "debounced"
	if now.Sub(ch.QueuedAt) >= notifyDelay {
		job := Job{Sub: ch.Sub, Trigger: TriggerNotify, Calendar: ch.Calendar, Delay: notifyDelay}
		if err := g.Queue.Send(ctx, []Job{job}); err != nil {
			finish("failed", awsError(err)...)
			return err
		}
		queuedAt, outcome = now, "accepted"
	}
	if err := g.Channels.Notified(ctx, ch, number, queuedAt); err != nil {
		finish("failed", awsError(err)...)
		return err
	}
	finish(outcome)
	return nil
}
