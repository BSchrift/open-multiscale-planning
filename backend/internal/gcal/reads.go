package gcal

import (
	"context"
	"encoding/json"
	"net/http"
	"slices"
	"time"

	"google.golang.org/api/calendar/v3"

	"github.com/BSchrift/open-multiscale-planning/backend/internal/sync"
)

// What a run reads. With push on, Google says when a calendar changes, so a notification reads only that calendar, a
// plan change only writes Time blocks, and the schedule makes a full pass only when a channel needs making or renewing.
// There is no backup poll: a notification Google never sends is made up by the person's next full pass, their Refresh,
// or a resync (docs/releasing.md). With shadow, every run but a notification's is still a full pass, and the schedule's
// counts the changes no notification reported. Off, every run is a full pass, as before push.

const (
	// TriggerResync names a run an operator starts, for one person or everyone, to read everything again and make every
	// channel anew: for when notifications were lost, as in an outage of the webhook.
	TriggerResync = "resync"

	// The kinds of pass, as a run's log line names them.
	passFull    = "full"
	passChanged = "changed"
	passPlan    = "plan"
	passIdle    = "idle"
)

// pushing reports whether the worker keeps channels: shadow or on.
func (g *Google) pushing() bool { return g.Push == PushShadow || g.Push == PushOn }

// passFor makes the pass this run's trigger calls for.
func (g *Google) passFor(ctx context.Context, conn connection, trigger string, calendars []string) (runCounts, error) {
	switch {
	case trigger == TriggerNotify && g.pushing() && len(calendars) > 0 && !slices.Contains(calendars, listCalendar):
		return g.readChanged(ctx, conn, calendars)
	case g.Push == PushOn && (trigger == TriggerStream || trigger == "schedule"):
		due, err := g.channelsDue(ctx, conn.Sub)
		switch {
		case err != nil:
			return runCounts{}, err
		case due:
		case trigger == TriggerStream:
			return g.writeTimeBlocks(ctx, conn)
		default:
			return runCounts{pass: passIdle}, nil
		}
	}
	return g.pass(ctx, conn, passOptions{renewAll: trigger == TriggerResync, countMissed: g.Push == PushShadow && trigger == "schedule"})
}

// channelsDue reports whether a person's channels need a full pass: their list's or a calendar's missing or due for
// renewal, or one left on a calendar now ignored or gone. It reads only the table, and with no channel key it's always
// true, so the person is read as before push.
func (g *Google) channelsDue(ctx context.Context, sub string) (bool, error) {
	if _, err := g.Secrets.Get(ctx, SecretChannelKey); err != nil {
		return true, nil
	}
	chans, err := g.Channels.Of(ctx, sub)
	if err != nil {
		return false, err
	}
	sources, err := g.Records.List(ctx, sub, "calendar_source")
	if err != nil {
		return false, err
	}
	now := g.Now()
	covered := map[string]bool{}
	for _, ch := range chans {
		if (ch.Refused && now.Before(ch.Expires)) || (!ch.Refused && ch.Expires.After(now.Add(renewWithin))) {
			covered[ch.Calendar] = true
		}
	}
	wanted := map[string]bool{listCalendar: true}
	for _, source := range sources {
		if !isDeleted(source.Fields) && fieldString(source.Fields, "mode") != "ignore" {
			wanted[fieldString(source.Fields, "google_id")] = true
		}
	}
	for cal := range wanted {
		if !covered[cal] {
			return true, nil
		}
	}
	for _, ch := range chans {
		if !wanted[ch.Calendar] {
			return true, nil
		}
	}
	return false, nil
}

// writeTimeBlocks is a plan change's pass with push on: it makes Time blocks match the plan, and reads nothing else,
// since Google says when the person's other calendars change. It trusts the calendar id it stored, and makes a full
// pass, which makes Time blocks again, only when Google says it's gone.
func (g *Google) writeTimeBlocks(ctx context.Context, conn connection) (runCounts, error) {
	counts := runCounts{pass: passPlan}
	stored, err := g.calendarRecord(ctx, conn.Sub)
	if err != nil {
		return counts, err
	}
	calendarID := fieldString(stored, "calendar_id")
	if calendarID == "" {
		return g.pass(ctx, conn, passOptions{})
	}
	svc, err := g.service(ctx, conn.RefreshToken)
	if err != nil {
		return counts, err
	}
	now := g.Now()
	from, to := now.Add(-lookBack), now.Add(window)
	want, err := g.desiredEvents(ctx, conn.Sub, from, to)
	if err != nil {
		return counts, err
	}
	counts.blocks = len(want)
	err = reconcile(ctx, svc, calendarID, want, now, from, to, &counts)
	if hasStatus(err, http.StatusNotFound, http.StatusGone) {
		return g.pass(ctx, conn, passOptions{})
	}
	if err != nil {
		return counts, err
	}
	values := map[string]any{"connected": true}
	if fieldString(stored, "last_error") != ErrorTooManyEvents {
		values["last_error"] = nil
	}
	if counts.changed() > 0 {
		values["synced_at"] = instant(now)
	}
	return counts, g.writeIfConnected(ctx, conn, stored, values)
}

// readChanged is a notification's pass: it reads only the calendars Google said changed, of those the person still
// watches and doesn't ignore, and puts their events in place of those calendars' in the calendar record.
func (g *Google) readChanged(ctx context.Context, conn connection, calendars []string) (runCounts, error) {
	counts := runCounts{pass: passChanged}
	chans, err := g.Channels.Of(ctx, conn.Sub)
	if err != nil {
		return counts, err
	}
	sources, err := g.Records.List(ctx, conn.Sub, "calendar_source")
	if err != nil {
		return counts, err
	}
	read := map[string]bool{}
	for _, source := range sources {
		if !isDeleted(source.Fields) && fieldString(source.Fields, "mode") != "ignore" {
			read[fieldString(source.Fields, "google_id")] = true
		}
	}
	now := g.Now()
	var targets []*calendar.CalendarListEntry
	for _, ch := range chans {
		// Only the person's own channels, and only a calendar named once.
		if !ch.Refused && slices.Contains(calendars, ch.Calendar) && read[ch.Calendar] && now.Before(ch.Expires) {
			targets = append(targets, &calendar.CalendarListEntry{Id: ch.Calendar, TimeZone: ch.Zone})
			read[ch.Calendar] = false
		}
	}
	if len(targets) == 0 {
		return counts, nil
	}
	stored, err := g.calendarRecord(ctx, conn.Sub)
	if err != nil {
		return counts, err
	}
	svc, err := g.service(ctx, conn.RefreshToken)
	if err != nil {
		return counts, err
	}
	from, to := now.Add(-lookBack), now.Add(window)
	fresh := map[string][]map[string]any{}
	for _, cal := range targets {
		events, err := readCalendar(ctx, svc, cal, from, to)
		// Gone from Google: its events go, and the list's own notification stops its channel.
		if err != nil && !hasStatus(err, http.StatusNotFound, http.StatusGone) {
			return counts, err
		}
		fresh[cal.Id] = events
		counts.read += len(events)
		counts.sources++
	}
	events := []map[string]any{}
	for _, event := range storedEvents(stored) {
		if _, replaced := fresh[eventCalendar(event)]; !replaced {
			events = append(events, event)
		}
	}
	for _, cal := range targets {
		events = append(events, fresh[cal.Id]...)
	}
	kept, lastError := fitEvents(events)
	values := map[string]any{"connected": true, "events": kept, "last_error": lastError}
	if len(changedFields(stored, values)) > 0 {
		values["synced_at"] = instant(now)
	}
	return counts, g.writeIfConnected(ctx, conn, stored, values)
}

// writeIfConnected writes the calendar record unless a disconnect ended the connection while the run went on, which
// has already shown the person unconnected.
func (g *Google) writeIfConnected(ctx context.Context, conn connection, stored sync.Fields, values map[string]any) error {
	still, err := g.Connections.Has(ctx, conn.Sub)
	if err != nil {
		return err
	}
	if !still {
		return errConnectionGone
	}
	return g.writeCalendar(ctx, conn.Sub, stored, values)
}

// storedEvents is the calendar record's events, as the worker wrote them. Any device can write the record, so an
// event without the text start and id the worker gives every event is left out.
func storedEvents(stored sync.Fields) []map[string]any {
	list, _ := stored["events"].V.([]any)
	events := make([]map[string]any, 0, len(list))
	for _, item := range list {
		event, _ := item.(map[string]any)
		_, hasStart := event["start"].(string)
		_, hasID := event["id"].(string)
		if hasStart && hasID {
			events = append(events, event)
		}
	}
	return events
}

func eventCalendar(event map[string]any) string {
	cal, _ := event["calendar"].(string)
	return cal
}

// missedChanges counts the calendars, watched since before the pass, whose events the pass found changed though no
// notification's run had read them, in the part of the window both this read and the last covered. A calendar whose
// notification queued a run moments ago, still to come, isn't counted.
func (g *Google) missedChanges(ctx context.Context, before sync.Fields, after []map[string]any, watched []channel, now time.Time) int {
	inner := func(event map[string]any) bool {
		start, _ := event["start"].(string)
		end, _ := event["end"].(string)
		return end > instant(now.Add(-lookBack+24*time.Hour)) && start < instant(now.Add(window-24*time.Hour))
	}
	sets := func(events []map[string]any) map[string]map[string]bool {
		byCalendar := map[string]map[string]bool{}
		for _, event := range events {
			if !inner(event) {
				continue
			}
			encoded, _ := json.Marshal(event)
			if byCalendar[eventCalendar(event)] == nil {
				byCalendar[eventCalendar(event)] = map[string]bool{}
			}
			byCalendar[eventCalendar(event)][string(encoded)] = true
		}
		return byCalendar
	}
	if fieldString(before, "last_error") == ErrorTooManyEvents {
		return 0
	}
	was, is := sets(storedEvents(before)), sets(after)
	missed := 0
	for _, ch := range watched {
		if ch.Refused || ch.Calendar == listCalendar || !now.Before(ch.Expires) || equalSets(was[ch.Calendar], is[ch.Calendar]) {
			continue
		}
		if found, err := g.Channels.Find(ctx, ch.ID); err == nil && now.Sub(found.QueuedAt) < 2*notifyDelay {
			continue
		}
		missed++
	}
	return missed
}

func equalSets(a, b map[string]bool) bool {
	if len(a) != len(b) {
		return false
	}
	for k := range a {
		if !b[k] {
			return false
		}
	}
	return true
}
