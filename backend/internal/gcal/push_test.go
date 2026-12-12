package gcal

import (
	"context"
	"encoding/json"
	"errors"
	"strconv"
	"strings"
	stdsync "sync"
	"testing"
	"time"

	"github.com/BSchrift/open-multiscale-planning/backend/internal/api"
)

// memChannels keeps channels in memory, as DynamoChannels does in the table, each change as one conditional write.
type memChannels struct {
	mu       stdsync.Mutex
	channels map[string]channel
	finds    int
}

func (m *memChannels) Put(_ context.Context, ch channel) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	if m.channels == nil {
		m.channels = map[string]channel{}
	}
	m.channels[ch.ID] = ch
	return nil
}

func (m *memChannels) Of(_ context.Context, sub string) ([]channel, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	var chans []channel
	for _, id := range sortedKeys(m.channels) {
		if ch := m.channels[id]; ch.Sub == sub {
			chans = append(chans, ch)
		}
	}
	return chans, nil
}

func (m *memChannels) Delete(_ context.Context, ch channel) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	delete(m.channels, ch.ID)
	return nil
}

func (m *memChannels) Find(_ context.Context, id string) (channel, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.finds++
	ch, ok := m.channels[id]
	if !ok || ch.Refused {
		return channel{}, ErrNoChannel
	}
	return ch, nil
}

func (m *memChannels) Claim(_ context.Context, ch channel, at time.Time) (bool, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	stored, ok := m.channels[ch.ID]
	if !ok || at.Sub(stored.QueuedAt) < notifyDelay {
		return false, nil
	}
	stored.QueuedAt = at
	m.channels[ch.ID] = stored
	return true, nil
}

func (m *memChannels) Release(_ context.Context, ch channel, at time.Time) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	if stored, ok := m.channels[ch.ID]; ok && stored.QueuedAt.Equal(at) {
		stored.QueuedAt = time.Time{}
		m.channels[ch.ID] = stored
	}
	return nil
}

func (m *memChannels) Notified(_ context.Context, ch channel, number int64) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	if stored, ok := m.channels[ch.ID]; ok && number > stored.LastMessage {
		stored.LastMessage = number
		m.channels[ch.ID] = stored
	}
	return nil
}

const channelKey = "channel-key"

// pushWorld is a world with push on, a channel key in SSM, and one channel on a calendar of testSub's.
type pushWorld struct {
	*world
	channels *memChannels
	ch       channel
}

func newPushWorld(t *testing.T) *pushWorld {
	t.Helper()
	w := &pushWorld{world: newWorld(t), channels: &memChannels{}}
	w.g.Push = PushOn
	w.g.Channels = w.channels
	w.secrets.values[SecretChannelKey] = channelKey
	w.ch = channel{ID: "chan-1", Sub: testSub, Calendar: "work@example.test", ResourceID: "res-work", Expires: w.now.Add(6 * 24 * time.Hour)}
	w.channels.Put(context.Background(), w.ch)
	return w
}

// genuine is the notification Google sends for the channel, numbered n.
func (w *pushWorld) genuine(ch channel, n int) api.Notification {
	return api.Notification{
		ChannelID: ch.ID, Token: signState(channelKey, ch.ID), ResourceID: ch.ResourceID, State: "exists", MessageNumber: strconv.Itoa(n),
	}
}

func (w *pushWorld) notify(n api.Notification) {
	w.t.Helper()
	if err := w.g.Notify(context.Background(), n); err != nil {
		w.t.Fatal(err)
	}
}

func TestANotificationQueuesARunOfThatCalendarAMinuteLater(t *testing.T) {
	w := newPushWorld(t)
	w.notify(w.genuine(w.ch, 2))
	if len(w.queued) != 1 || w.queued[0] != (Job{Sub: testSub, Trigger: TriggerNotify, Calendar: "work@example.test", Delay: time.Minute}) {
		t.Fatalf("%+v", w.queued)
	}
	if lines := w.notifyLines(); len(lines) != 1 || lines[0]["outcome"] != "accepted" || lines[0]["user"] == nil || lines[0]["CalendarNotifications"] != 1.0 {
		t.Fatalf("%+v", lines)
	}
}

// notifyLines returns the webhook's log lines, parsed.
func (w *pushWorld) notifyLines() []map[string]any {
	w.t.Helper()
	var lines []map[string]any
	for _, line := range strings.Split(strings.TrimSpace(w.logs.String()), "\n") {
		var decoded map[string]any
		if err := json.Unmarshal([]byte(line), &decoded); err != nil {
			w.t.Fatalf("log %q: %v", line, err)
		}
		if decoded["msg"] == "calendar_notify" {
			lines = append(lines, decoded)
		}
	}
	return lines
}

func TestEachCheckOnANotificationRejectsItAlone(t *testing.T) {
	cases := map[string]func(w *pushWorld, n *api.Notification){
		"wrong token":    func(_ *pushWorld, n *api.Notification) { n.Token = signState("another-key", n.ChannelID) },
		"no token":       func(_ *pushWorld, n *api.Notification) { n.Token = "" },
		"wrong resource": func(_ *pushWorld, n *api.Notification) { n.ResourceID = "res-home" },
		"unknown channel": func(_ *pushWorld, n *api.Notification) {
			n.ChannelID, n.Token = "chan-9", signState(channelKey, "chan-9")
		},
		"malformed channel":  func(_ *pushWorld, n *api.Notification) { n.ChannelID = strings.Repeat("x", 65) },
		"unknown state":      func(_ *pushWorld, n *api.Notification) { n.State = "deleted-by-a-prober" },
		"no message number":  func(_ *pushWorld, n *api.Notification) { n.MessageNumber = "" },
		"bad message number": func(_ *pushWorld, n *api.Notification) { n.MessageNumber = "-3" },
		"expired channel": func(w *pushWorld, _ *api.Notification) {
			w.now = w.ch.Expires
		},
		"push off": func(w *pushWorld, _ *api.Notification) { w.g.Push = PushOff },
	}
	for name, spoil := range cases {
		t.Run(name, func(t *testing.T) {
			w := newPushWorld(t)
			n := w.genuine(w.ch, 5)
			spoil(w, &n)
			w.notify(n)
			if len(w.queued) != 0 {
				t.Fatalf("queued %+v", w.queued)
			}
			if strings.Contains(w.logs.String(), signState(channelKey, w.ch.ID)) || strings.Contains(w.logs.String(), w.ch.ID) {
				t.Fatalf("the log names the channel or its token: %s", w.logs)
			}
			if lines := w.notifyLines(); len(lines) != 1 || lines[0]["outcome"] == "accepted" {
				t.Fatalf("%+v", lines)
			}
			// A header a prober sets is never written to the log as it came.
			if strings.Contains(w.logs.String(), "deleted-by-a-prober") {
				t.Fatalf("%s", w.logs)
			}
		})
	}
}

func TestAForgedNotificationCostsNoRead(t *testing.T) {
	w := newPushWorld(t)
	n := w.genuine(w.ch, 2)
	n.Token = "forged"
	w.notify(n)
	if w.channels.finds != 0 {
		t.Fatal("a forged token reached the table")
	}
	if !strings.Contains(w.logs.String(), `"CalendarNotificationsRejected":1`) {
		t.Fatalf("not counted: %s", w.logs)
	}
}

func TestTheSyncHelloDoesNothing(t *testing.T) {
	w := newPushWorld(t)
	n := w.genuine(w.ch, 1)
	n.State = "sync"
	w.notify(n)
	if len(w.queued) != 0 || w.channels.finds != 0 {
		t.Fatalf("queued %+v, %d reads", w.queued, w.channels.finds)
	}
}

func TestABurstOfNotificationsQueuesOneRunAMinute(t *testing.T) {
	w := newPushWorld(t)
	for i := 2; i < 12; i++ {
		w.notify(w.genuine(w.ch, i))
		w.now = w.now.Add(time.Second)
	}
	if len(w.queued) != 1 {
		t.Fatalf("ten in ten seconds queued %d runs", len(w.queued))
	}
	if got := w.channels.channels[w.ch.ID].LastMessage; got != 11 {
		t.Fatalf("last message %d", got)
	}
	w.now = w.now.Add(time.Minute)
	w.notify(w.genuine(w.ch, 12))
	if len(w.queued) != 2 {
		t.Fatalf("a minute on queued %d runs", len(w.queued))
	}
}

func TestANotificationOnlyEverRunsItsChannelsPerson(t *testing.T) {
	w := newPushWorld(t)
	other := channel{ID: "chan-2", Sub: "other-user", Calendar: "home@example.test", ResourceID: "res-home", Expires: w.ch.Expires}
	w.channels.Put(context.Background(), other)

	// One person's channel with the other's resource id is refused rather than run for either.
	n := w.genuine(w.ch, 2)
	n.ResourceID = other.ResourceID
	w.notify(n)
	if len(w.queued) != 0 {
		t.Fatalf("%+v", w.queued)
	}
	w.notify(w.genuine(other, 2))
	if len(w.queued) != 1 || w.queued[0].Sub != "other-user" || w.queued[0].Calendar != "home@example.test" {
		t.Fatalf("%+v", w.queued)
	}
}

func TestANotificationThatCantBeQueuedIsTakenAgain(t *testing.T) {
	w := newPushWorld(t)
	w.g.Queue = queueFunc(func(context.Context, []Job) error { return errors.New("SQS is down") })
	if err := w.g.Notify(context.Background(), w.genuine(w.ch, 2)); err == nil {
		t.Fatal("a notification that wasn't queued was answered as taken")
	}
	// Google sends it again, with the same number, and this time it's queued.
	w.g.Queue = queueFunc(func(_ context.Context, jobs []Job) error {
		w.queued = append(w.queued, jobs...)
		return nil
	})
	w.notify(w.genuine(w.ch, 2))
	if len(w.queued) != 1 {
		t.Fatalf("%+v", w.queued)
	}
}

func TestNoChannelKeyRejectsEveryNotification(t *testing.T) {
	w := newPushWorld(t)
	delete(w.secrets.values, SecretChannelKey)
	w.notify(w.genuine(w.ch, 2))
	if len(w.queued) != 0 {
		t.Fatalf("%+v", w.queued)
	}
}

// A message number only ever informs the log: a replayed or out-of-order one, or one inflated by someone holding a
// channel's token, is debounced like any other, so it can't stop the next real notification being taken.
func TestAReplayedOrInflatedNumberIsDebouncedNotRejected(t *testing.T) {
	w := newPushWorld(t)
	w.notify(w.genuine(w.ch, 5))
	w.notify(w.genuine(w.ch, 5))
	w.notify(w.genuine(w.ch, 9223372036854775807))
	if len(w.queued) != 1 {
		t.Fatalf("%+v", w.queued)
	}
	lines := w.notifyLines()
	if lines[1]["outcome"] != "debounced" || lines[1]["stale"] != true || lines[1]["CalendarNotificationsRejected"] != 0.0 {
		t.Fatalf("%+v", lines[1])
	}
	w.now = w.now.Add(time.Minute)
	w.notify(w.genuine(w.ch, 6))
	if len(w.queued) != 2 {
		t.Fatalf("a real notification after an inflated number wasn't taken: %+v", w.queued)
	}
}

// Notifications at once, as Google sends for a bulk edit or a prober replays, queue one run between them.
func TestNotificationsAtOnceQueueOneRun(t *testing.T) {
	w := newPushWorld(t)
	var mu stdsync.Mutex
	w.g.Queue = queueFunc(func(_ context.Context, jobs []Job) error {
		mu.Lock()
		defer mu.Unlock()
		w.queued = append(w.queued, jobs...)
		return nil
	})
	var wg stdsync.WaitGroup
	for i := range 20 {
		wg.Add(1)
		go func() {
			defer wg.Done()
			w.g.Notify(context.Background(), w.genuine(w.ch, i+2))
		}()
	}
	wg.Wait()
	if len(w.queued) != 1 {
		t.Fatalf("%d runs queued", len(w.queued))
	}
}
