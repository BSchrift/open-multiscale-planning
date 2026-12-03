package gcal

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"errors"
	mathrand "math/rand/v2"
	"net/http"
	"time"

	"google.golang.org/api/calendar/v3"
	"google.golang.org/api/googleapi"

	"github.com/BSchrift/open-multiscale-planning/backend/internal/obs"
)

// Channels don't renew themselves, and Google's limit on their life isn't documented, so the worker renews each from the
// expiry Google gave it, and a channel it can't renew keeps delivering until then.
const (
	// renewWithin is how long before a channel expires the worker replaces it: a day and a half of schedules, each
	// trying again, before the old one stops.
	renewWithin = 36 * time.Hour
	// A new channel asks for a life between channelLife and channelLife plus channelLifeSpread, at random, so the
	// renewals of everyone who connected on one day spread out rather than all landing on one day.
	channelLife       = 5 * 24 * time.Hour
	channelLifeSpread = 2 * 24 * time.Hour
	// refusedFor is how long the worker waits to ask again after Google refused to watch a calendar, as it does for
	// some, such as holidays and birthdays.
	refusedFor = 7 * 24 * time.Hour
	// listCalendar is how the channel on a person's calendar list names its calendar.
	listCalendar = ""
)

// watcher keeps one person's channels during a pass: it makes a channel for each calendar the pass reads, and for their
// calendar list, renews those due, and once the pass is done stops those no calendar wants any more. A failure with
// Google is counted and left for the next run, which tries again: reading the calendar never waits on it. A nil watcher,
// for push off or no channel key, does nothing.
type watcher struct {
	g      *Google
	svc    *calendar.Service
	sub    string
	key    string
	now    time.Time
	counts *runCounts
	// have is the person's channels and refusals as the pass found them, by calendar.
	have map[string][]channel
	// wanted is each calendar the pass watched, and stale the channels it replaced.
	wanted map[string]bool
	stale  []channel
	// renewAll makes every channel anew, and asks again about every calendar Google refused: a resync's.
	renewAll bool
}

// watcher returns the person's watcher for a pass, or nil when push is off or there's no channel key.
func (g *Google) watcher(ctx context.Context, svc *calendar.Service, sub string, counts *runCounts) (*watcher, error) {
	if g.Push != PushShadow && g.Push != PushOn {
		return nil, nil
	}
	key, err := g.Secrets.Get(ctx, SecretChannelKey)
	if errors.Is(err, ErrNoSecret) {
		counts.noChannelKey = true
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	chans, err := g.Channels.Of(ctx, sub)
	if err != nil {
		return nil, err
	}
	w := &watcher{g: g, svc: svc, sub: sub, key: key, now: g.Now(), counts: counts, have: map[string][]channel{}, wanted: map[string]bool{}}
	for _, ch := range chans {
		w.have[ch.Calendar] = append(w.have[ch.Calendar], ch)
	}
	counts.watching = true
	return w, nil
}

// watch makes sure Google is watching cal, whose events are in zone, or the calendar list for listCalendar, through a
// channel that isn't due for renewal. It's called before the calendar is read, so a change made after the read always
// notifies.
func (w *watcher) watch(ctx context.Context, cal, zone string) {
	if w == nil {
		return
	}
	w.wanted[cal] = true
	var old []channel
	for _, ch := range w.have[cal] {
		switch {
		case w.renewAll:
		case ch.Refused && w.now.Before(ch.Expires):
			w.counts.pollOnly++
			return
		case !ch.Refused && ch.Expires.After(w.now.Add(renewWithin)) && ch.Zone == zone:
			return
		}
		old = append(old, ch)
	}
	_, err := w.make(ctx, cal, zone)
	switch {
	case refusedPush(err):
		refusal := channel{ID: "refused-" + randomID(), Sub: w.sub, Calendar: cal, Expires: w.now.Add(refusedFor), Refused: true}
		if err := w.g.Channels.Put(ctx, refusal); err != nil {
			w.counts.watchFailed++
			return
		}
		w.counts.pollOnly++
	case err != nil:
		w.counts.watchFailed++
		return
	case len(old) > 0:
		w.counts.renewed++
	}
	// Replaced only once the new one is stored: until then the old one, if still live, keeps delivering.
	w.stale = append(w.stale, old...)
}

// make asks Google to watch cal and stores the channel it made, stopping it again if it can't be stored.
func (w *watcher) make(ctx context.Context, cal, zone string) (channel, error) {
	id := randomID()
	asked := &calendar.Channel{
		Id: id, Type: "web_hook", Address: w.g.NotifyURL, Token: channelToken(w.key, id),
		Expiration: w.now.Add(channelLife + time.Duration(mathrand.Int64N(int64(channelLifeSpread)))).UnixMilli(),
	}
	var made *calendar.Channel
	var err error
	if cal == listCalendar {
		made, err = w.svc.CalendarList.Watch(asked).Context(ctx).Do()
	} else {
		made, err = w.svc.Events.Watch(cal, asked).Context(ctx).Do()
	}
	if err != nil {
		return channel{}, err
	}
	ch := channel{ID: id, Sub: w.sub, Calendar: cal, ResourceID: made.ResourceId, Expires: time.UnixMilli(made.Expiration), Zone: zone}
	if err := w.g.Channels.Put(ctx, ch); err != nil {
		w.stop(ctx, ch)
		return channel{}, err
	}
	return ch, nil
}

// finish stops the channels the pass replaced, and those on calendars it no longer reads: set to ignore, or gone.
func (w *watcher) finish(ctx context.Context) {
	if w == nil {
		return
	}
	for cal, chans := range w.have {
		if !w.wanted[cal] {
			w.stale = append(w.stale, chans...)
		}
	}
	for _, ch := range w.stale {
		w.stop(ctx, ch)
	}
}

// stop asks Google to stop a channel, if it's one, and forgets it. Google answering that it has no such channel, or any
// failure, still forgets it: it expires by itself within a week, and the webhook rejects what it sends meanwhile.
func (w *watcher) stop(ctx context.Context, ch channel) {
	if w.svc != nil && !ch.Refused && w.now.Before(ch.Expires) {
		_ = w.svc.Channels.Stop(&calendar.Channel{Id: ch.ID, ResourceId: ch.ResourceID}).Context(ctx).Do()
	}
	if err := w.g.Channels.Delete(ctx, ch); err != nil {
		w.counts.watchFailed++
	}
}

// randomID is a channel's id: nobody can guess it, and it's within Google's alphabet for one.
func randomID() string {
	random := make([]byte, 16)
	rand.Read(random)
	return hex.EncodeToString(random)
}

// refusedPush reports Google refusing to watch a calendar it can't watch at all.
func refusedPush(err error) bool {
	var apiErr *googleapi.Error
	if !errors.As(err, &apiErr) || apiErr.Code != http.StatusBadRequest {
		return false
	}
	for _, item := range apiErr.Errors {
		if item.Reason == "pushNotSupportedForRequestedResource" {
			return true
		}
	}
	return false
}

// stopChannels stops and forgets every channel of this person's, with the token their connection ends with, before
// it's revoked: Google takes a stop only from the access that made the channel. With no token, or none that opens, it
// only forgets them, and they lapse within a week.
func (g *Google) stopChannels(ctx context.Context, sub, token string) error {
	if g.Channels == nil {
		return nil
	}
	chans, err := g.Channels.Of(ctx, sub)
	if err != nil || len(chans) == 0 {
		return err
	}
	w := &watcher{g: g, sub: sub, now: g.Now(), counts: &runCounts{}}
	if token != "" {
		if w.svc, err = g.service(ctx, token); err != nil {
			w.svc = nil
		}
	}
	for _, ch := range chans {
		w.stop(ctx, ch)
	}
	if w.counts.watchFailed > 0 {
		return errors.New("gcal: a channel wasn't forgotten")
	}
	return nil
}

// logChannels says what a pass did with the person's channels, in a line of its own, when it kept them.
func (g *Google) logChannels(requestID, sub string, counts runCounts) {
	attrs := []any{"request_id", requestID, "user", obs.HashSub(sub)}
	switch {
	case counts.noChannelKey:
		g.Log.Info("calendar_channels", append(attrs, "outcome", "no_channel_key")...)
	case counts.watching:
		metrics := map[string]int{
			"CalendarChannelsRenewed": counts.renewed, "CalendarChannelRenewFailures": counts.watchFailed, "CalendarPollOnlySources": counts.pollOnly,
		}
		if counts.countedMissed {
			metrics["CalendarMissedChanges"] = counts.missed
		}
		g.Log.Info("calendar_channels", append(append(attrs, "outcome", "ok"), obs.Metrics(g.Env, g.Now(), metrics)...)...)
	}
}
