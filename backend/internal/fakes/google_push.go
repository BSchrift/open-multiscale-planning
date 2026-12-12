package fakes

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"net/http"
	"regexp"
	"slices"
	"strconv"
	"time"

	"google.golang.org/api/calendar/v3"
)

// Google's documented defaults for a channel: its life when the watch asks for none, and the alphabet and length of its id.
const defaultChannelLife = 7 * 24 * time.Hour

var googleChannelID = regexp.MustCompile(`^[A-Za-z0-9\-_+/=]{1,64}$`)

// pushChannel is a watch Google keeps: it posts to address whenever the calendar it watches changes, or for a calendar
// list channel, whenever the account's list of calendars does.
type pushChannel struct {
	id, resourceID, token, address, account string
	// calendar is the watched calendar's id, or "" for the account's calendar list.
	calendar string
	expires  time.Time
	// messages is the last message number sent, so each notification's is higher than the one before.
	messages int
}

// Channel is a live channel, as a test sees it.
type Channel struct {
	ID         string    `json:"id"`
	ResourceID string    `json:"resource_id"`
	Token      string    `json:"token"`
	Calendar   string    `json:"calendar"`
	Address    string    `json:"address"`
	Expires    time.Time `json:"expires"`
}

// pushMessage is a notification waiting to be posted once the lock is released, since the webhook it reaches may call
// back into the stand-in.
type pushMessage struct {
	address string
	header  http.Header
}

// Channels returns an account's live channels, ordered by id.
func (g *Google) Channels(account string) []Channel {
	g.mu.Lock()
	defer g.mu.Unlock()
	var live []Channel
	for _, c := range g.channels {
		if c.account == account && g.now().Before(c.expires) {
			live = append(live, Channel{c.id, c.resourceID, c.token, c.calendar, c.address, c.expires})
		}
	}
	slices.SortFunc(live, func(a, b Channel) int { return cmpStrings(a.ID, b.ID) })
	return live
}

// RefuseWatch makes Google refuse to watch this calendar, as it does for some, such as holidays and birthdays.
func (g *Google) RefuseWatch(cal string) {
	g.mu.Lock()
	defer g.mu.Unlock()
	g.unwatchable[cal] = true
}

// AcceptWatch has Google watch a calendar it refused before.
func (g *Google) AcceptWatch(cal string) {
	g.mu.Lock()
	defer g.mu.Unlock()
	delete(g.unwatchable, cal)
}

// DropNotifications loses an account's next notifications, as Google says it sometimes does.
func (g *Google) DropNotifications(account string, count int) {
	g.mu.Lock()
	defer g.mu.Unlock()
	g.lost[account] += count
}

// SetChannelLife caps the life of channels made from now on. Zero restores Google's default.
func (g *Google) SetChannelLife(life time.Duration) {
	g.mu.Lock()
	defer g.mu.Unlock()
	g.channelLife = life
}

// resourceID is Google's opaque, stable id for what a channel watches.
func resourceID(account, cal string) string {
	sum := sha256.Sum256([]byte(account + "\x00" + cal))
	return hex.EncodeToString(sum[:12])
}

// watch makes a channel on a calendar, or on the caller's calendar list when cal is "", and sends its sync message.
func (g *Google) watch(w http.ResponseWriter, r *http.Request, cal string) {
	var body calendar.Channel
	switch err := json.NewDecoder(r.Body).Decode(&body); {
	case err != nil:
		writeGoogleError(w, http.StatusBadRequest, "parseError", "Parse Error")
		return
	case body.Type != "web_hook" && body.Type != "webhook":
		writeGoogleError(w, http.StatusBadRequest, "invalid", "Invalid channel type.")
		return
	case body.Address == "":
		writeGoogleError(w, http.StatusBadRequest, "required", "Missing channel address.")
		return
	case !googleChannelID.MatchString(body.Id):
		writeGoogleError(w, http.StatusBadRequest, "invalid", "Invalid channel id.")
		return
	case len(body.Token) > 256:
		writeGoogleError(w, http.StatusBadRequest, "invalid", "Channel token too long.")
		return
	case g.unwatchable[cal]:
		writeGoogleError(w, http.StatusBadRequest, "pushNotSupportedForRequestedResource", "Push notifications are not supported by this resource.")
		return
	}
	if _, taken := g.channels[body.Id]; taken {
		writeGoogleError(w, http.StatusBadRequest, "channelIdNotUnique", "Channel id not unique.")
		return
	}
	life := defaultChannelLife
	if g.channelLife > 0 {
		life = g.channelLife
	}
	expires := g.now().Add(life)
	if asked := time.UnixMilli(body.Expiration); body.Expiration > 0 && asked.Before(expires) {
		expires = asked
	}
	c := &pushChannel{
		id: body.Id, resourceID: resourceID(caller(r), cal), token: body.Token, address: body.Address,
		account: caller(r), calendar: cal, expires: expires,
	}
	g.channels[c.id] = c
	g.notifyLocked(c, "sync")
	writeGoogleJSON(w, http.StatusOK, calendar.Channel{
		Kind: "api#channel", Id: c.id, ResourceId: c.resourceID, Token: c.token, Expiration: c.expires.UnixMilli(),
	})
}

func (g *Google) watchEvents(w http.ResponseWriter, r *http.Request) {
	if c, ok := g.calendarOf(w, r); ok {
		g.watch(w, r, c.id)
	}
}

func (g *Google) watchCalendarList(w http.ResponseWriter, r *http.Request) { g.watch(w, r, "") }

// stopChannel takes only the account that made the channel, with the resource id watch gave.
func (g *Google) stopChannel(w http.ResponseWriter, r *http.Request) {
	var body calendar.Channel
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeGoogleError(w, http.StatusBadRequest, "parseError", "Parse Error")
		return
	}
	c, ok := g.channels[body.Id]
	if !ok || c.account != caller(r) || c.resourceID != body.ResourceId {
		writeGoogleError(w, http.StatusNotFound, "notFound", "Channel not found.")
		return
	}
	delete(g.channels, c.id)
	w.WriteHeader(http.StatusNoContent)
}

// changedLocked queues a notification for every live channel on a calendar, and on its account's calendar list when
// the list itself changed.
func (g *Google) changedLocked(cal string, listToo bool) {
	owner := g.calendars[cal]
	for _, id := range sortedChannelIDs(g.channels) {
		c := g.channels[id]
		switch {
		case c.calendar == cal && c.calendar != "":
			state := "exists"
			if owner == nil {
				state = "not_exists"
			}
			g.notifyLocked(c, state)
		case listToo && c.calendar == "" && owner != nil && c.account == owner.account:
			g.notifyLocked(c, "exists")
		}
	}
}

// listChangedLocked notifies an account's calendar list channels, for a calendar already gone from the map.
func (g *Google) listChangedLocked(account string) {
	for _, id := range sortedChannelIDs(g.channels) {
		if c := g.channels[id]; c.calendar == "" && c.account == account {
			g.notifyLocked(c, "exists")
		}
	}
}

func sortedChannelIDs(channels map[string]*pushChannel) []string {
	ids := make([]string, 0, len(channels))
	for id := range channels {
		ids = append(ids, id)
	}
	slices.Sort(ids)
	return ids
}

// notifyLocked numbers a notification and queues it, unless the channel has expired or its account's next is to be lost.
func (g *Google) notifyLocked(c *pushChannel, state string) {
	if !g.now().Before(c.expires) {
		delete(g.channels, c.id)
		return
	}
	c.messages++
	if g.lost[c.account] > 0 {
		g.lost[c.account]--
		return
	}
	header := http.Header{}
	header.Set("X-Goog-Channel-ID", c.id)
	if c.token != "" {
		header.Set("X-Goog-Channel-Token", c.token)
	}
	header.Set("X-Goog-Channel-Expiration", c.expires.UTC().Format(http.TimeFormat))
	header.Set("X-Goog-Resource-ID", c.resourceID)
	header.Set("X-Goog-Resource-State", state)
	header.Set("X-Goog-Message-Number", strconv.Itoa(c.messages))
	g.outbox = append(g.outbox, pushMessage{c.address, header})
}

// flush posts the notifications queued, in order, outside the lock. Google retries a failed one; the stand-in doesn't.
func (g *Google) flush() {
	g.mu.Lock()
	out := g.outbox
	g.outbox = nil
	g.mu.Unlock()
	for _, m := range out {
		req, err := http.NewRequest(http.MethodPost, m.address, nil)
		if err != nil {
			continue
		}
		req.Header = m.header
		if res, err := g.notifier.Do(req); err == nil {
			res.Body.Close()
		}
	}
}

func (g *Google) testChannels(w http.ResponseWriter, r *http.Request) {
	writeGoogleJSON(w, http.StatusOK, map[string]any{"channels": g.Channels(testAccount(r))})
}

func (g *Google) testDropNotifications(w http.ResponseWriter, r *http.Request) {
	var body struct{ Count int }
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil || body.Count < 0 {
		http.Error(w, "bad body", http.StatusBadRequest)
		return
	}
	g.DropNotifications(testAccount(r), body.Count)
	w.WriteHeader(http.StatusNoContent)
}

func (g *Google) testRefuseWatch(w http.ResponseWriter, r *http.Request) {
	var body struct{ Calendar string }
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil || body.Calendar == "" {
		http.Error(w, "bad body", http.StatusBadRequest)
		return
	}
	g.RefuseWatch(body.Calendar)
	w.WriteHeader(http.StatusNoContent)
}

func (g *Google) testChannelLife(w http.ResponseWriter, r *http.Request) {
	var body struct{ Seconds int }
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil || body.Seconds < 0 {
		http.Error(w, "bad body", http.StatusBadRequest)
		return
	}
	g.SetChannelLife(time.Duration(body.Seconds) * time.Second)
	w.WriteHeader(http.StatusNoContent)
}
