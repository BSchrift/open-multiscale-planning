package api

import (
	"encoding/json"
	"io"
	"math"
	"net/http"
	"regexp"
	"slices"
	"strconv"
	"time"

	"github.com/BSchrift/open-multiscale-planning/backend/internal/obs"
	"github.com/BSchrift/open-multiscale-planning/config"
)

// POST /v1/logs takes OpenTelemetry events in OTLP/HTTP JSON, the standard path and wire format, so the app could
// export to any OTel collector instead. Each kept event becomes a client_event log line.
//
// Only what a device says about how it runs is kept, never what a person wrote: listed events and attributes, numbers,
// and strings that look like identifiers, so free text can't ride along in an allowed field.

const maxTelemetryBytes = 64 << 10

// Each line repeats its device's attributes, so what one request may write is capped: the bytes of its lines, as a
// multiple of the request's own, and the bytes of any one line. Lines the app writes are under 1 KiB, a crash's under 3, and the app's
// requests carry more than its lines repeat, so it never meets either.
const (
	telemetryLogFactor    = 4
	maxTelemetryLineBytes = 4 << 10
)

// What the app did, by the only words its trail has (frontend/src/core/crashes.ts), and the seconds into its run.
const trailStep = `(start|shown|hidden|offline|online|synced|sync-failed|error\.[A-Za-z]{1,48}|screen\.[a-z][a-z-]{0,30}):[0-9]{1,9}`

// The most the app sends at once, from config/protocol.yaml.
var maxTelemetryRecords = config.Protocol.Telemetry.MaxBatchEvents

var (
	telemetryEvents = set("app.start", "app.last_session", "app.heartbeat", "app.hidden", "device.memory_warning", "exception",
		"app.update.check", "app.update.rollback", "app.update.installed",
		"app.sync.count", "app.energy.sample", "app.energy.daily", "app.energy.exception",
		// Milestones, by name only, and how long screens take to open (docs/performance.md, Milestones and screens). The
		// nightly totals count the milestones they list (internal/totals), so a new one goes there too.
		"app.setup.finished", "app.task.first", "app.week.planned", "app.inbox.emptied", "app.stretch.planned", "app.screen.open",
		// A crash or a freeze, and a screen that didn't draw (docs/performance.md, Crashes).
		"app.crash", "app.screen.blank")
	// Resource attributes describe the device and this run of the app; record attributes describe the event.
	telemetryResource = set("service.version", "app.version", "app.build", "os.name", "os.version", "device.id", "device.model.identifier",
		"session.id", "deployment.environment.name", "app.platform")
	telemetryAttributes = set("app.screen.name", "app.page_loads", "app.uptime", "app.memory_warnings", "app.last_session.state",
		"app.screen.open.median_ms", "app.screen.open.slowest_ms",
		"process.memory.usage", "process.memory.peak", "browser.dom.nodes",
		"exception.type", "code.file.path", "code.line.number", "code.column.number",
		"app.update.outcome", "app.update.failure", "app.update.build", "app.update.from",
		// Battery: syncs since the last heartbeat, the battery's state, and the energy the app used (docs/performance.md, Battery).
		"sync.count", "sync.bytes", "sync.minutes", "device.battery.charging", "device.low_power", "device.thermal_state",
		"energy.process", "energy.cpu_percent", "energy.idle_wakeups_per_s", "energy.window_visible",
		"energy.day", "energy.cpu_seconds", "energy.gpu_seconds", "energy.cellular_bytes", "energy.wifi_bytes",
		"energy.foreground_seconds", "energy.background_seconds", "energy.hang_seconds",
		"energy.exception.kind", "energy.exception.cpu_seconds", "energy.exception.disk_bytes", "code.function",
		// What crashed or froze, and the app, the web bundle and the system as they were then, which may have been updated since.
		"app.crash.id", "app.crash.kind", "app.crash.process", "app.crash.exception", "app.crash.signal", "app.crash.code", "app.crash.hang_ms",
		"app.crash.version", "app.crash.build", "app.crash.bundle", "app.crash.os", "app.crash.day", "app.crash.stack",
		"app.screen.blank.seconds", "app.trail")
	// The + is for a stack frame, as a binary and an offset into it: App+0x28a3c.
	telemetryString = regexp.MustCompile(`^[A-Za-z0-9._,/:+-]{1,80}$`)
	// The two attributes longer than that, each in a form of its own that no sentence fits: a crash's stack, as places in
	// binaries with a count each, App+0x28a3c:1, and what the app did before, as steps with the seconds into its run each,
	// screen.settings:42.
	telemetryLong = map[string]struct {
		max  int
		form *regexp.Regexp
	}{
		"app.crash.stack": {1500, regexp.MustCompile(`^[A-Za-z0-9._+-]{1,60}\+0x[0-9a-f]{1,16}:[0-9]{1,9}(,[A-Za-z0-9._+-]{1,60}\+0x[0-9a-f]{1,16}:[0-9]{1,9})*$`)},
		"app.trail":       {400, regexp.MustCompile(`^` + trailStep + `(,` + trailStep + `)*$`)},
	}
	// The bundle's build, its commit time in seconds, as the apps name it on every request.
	telemetryBuild = regexp.MustCompile(`^[1-9][0-9]{0,11}$`)
	// Failed update checks that say nothing against the release: release.json out of reach, as offline, and what only the
	// person can put right on that device (UpdateStatus in frontend/src/core/updates.ts).
	updateNotBroken = set("fetch", "app-space", "read-only", "needs-admin", "older-app")
)

func set(names ...string) map[string]bool {
	out := make(map[string]bool, len(names))
	for _, name := range names {
		out[name] = true
	}
	return out
}

type otlpKeyValue struct {
	Key   string `json:"key"`
	Value struct {
		StringValue *string      `json:"stringValue"`
		IntValue    *json.Number `json:"intValue"` // proto3 JSON writes int64 as a string, and either form is accepted
		DoubleValue *float64     `json:"doubleValue"`
		BoolValue   *bool        `json:"boolValue"`
	} `json:"value"`
}

type otlpLogs struct {
	ResourceLogs []struct {
		Resource struct {
			Attributes []otlpKeyValue `json:"attributes"`
		} `json:"resource"`
		ScopeLogs []struct {
			LogRecords []struct {
				TimeUnixNano string         `json:"timeUnixNano"`
				EventName    string         `json:"eventName"`
				Attributes   []otlpKeyValue `json:"attributes"`
			} `json:"logRecords"`
		} `json:"scopeLogs"`
	} `json:"resourceLogs"`
}

// passes reports whether a string may be kept as this attribute's value.
func passes(key, value string) bool {
	if long, ok := telemetryLong[key]; ok {
		return len(value) <= long.max && long.form.MatchString(value)
	}
	return telemetryString.MatchString(value)
}

// allowed returns the attributes in the list whose values pass, as log attributes, each key once: the first that passes.
func allowed(list []otlpKeyValue, names map[string]bool) []any {
	var out []any
	seen := map[string]bool{}
	for _, kv := range list {
		if !names[kv.Key] || seen[kv.Key] {
			continue
		}
		n := len(out)
		v := kv.Value
		switch {
		case v.StringValue != nil && passes(kv.Key, *v.StringValue):
			out = append(out, kv.Key, *v.StringValue)
		case v.IntValue != nil:
			if n, err := v.IntValue.Float64(); err == nil {
				out = append(out, kv.Key, n)
			}
		case v.DoubleValue != nil && !math.IsInf(*v.DoubleValue, 0) && !math.IsNaN(*v.DoubleValue):
			out = append(out, kv.Key, *v.DoubleValue)
		case v.BoolValue != nil:
			out = append(out, kv.Key, *v.BoolValue)
		}
		seen[kv.Key] = len(out) > n
	}
	return out
}

// brokenUpdateDevice is the device whose update this event says broke, or "": one that went back to an older version, or
// couldn't download or install an update.
func brokenUpdateDevice(event string, about, fields []any) string {
	text := func(attrs []any, key string) string {
		for i := 0; i+1 < len(attrs); i += 2 {
			if attrs[i] == key {
				value, _ := attrs[i+1].(string)
				return value
			}
		}
		return ""
	}
	failed := event == "app.update.check" && text(fields, "app.update.outcome") == "failed" && !updateNotBroken[text(fields, "app.update.failure")]
	if event != "app.update.rollback" && !failed {
		return ""
	}
	return text(about, "device.id")
}

// lineBytes is at least the length of a client_event line with these attributes: its time, level and message take
// under 100 bytes, each attribute its key and value with 6 bytes of quotes and separators, and a number at most 24.
// Strings need no escaping, as passes allows no character that does.
func lineBytes(attrs []any) int {
	n := 100
	for i := 0; i+1 < len(attrs); i += 2 {
		n += len(attrs[i].(string)) + 6
		if v, ok := attrs[i+1].(string); ok {
			n += len(v)
		} else {
			n += 24
		}
	}
	return n
}

func (s *Server) telemetry(w http.ResponseWriter, r *http.Request, sub string) outcome {
	body, err := io.ReadAll(http.MaxBytesReader(w, r.Body, maxTelemetryBytes))
	if err != nil {
		writeJSON(w, http.StatusRequestEntityTooLarge, map[string]string{"error": "too_large"})
		return outcome{status: http.StatusRequestEntityTooLarge, errorType: "too_large"}
	}
	var req otlpLogs
	if err := json.Unmarshal(body, &req); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid"})
		return outcome{status: http.StatusBadRequest, errorType: "invalid"}
	}
	// The integration suites' users report as anyone does. Their lines say so, for the totals and the alarm to leave out.
	test := s.TestClientID != "" && ClientFrom(r.Context()) == s.TestClientID
	kept, rejected, budget := 0, 0, telemetryLogFactor*len(body)
	for _, resource := range req.ResourceLogs {
		about := allowed(resource.Resource.Attributes, telemetryResource)
		for _, scope := range resource.ScopeLogs {
			for _, record := range scope.LogRecords {
				if !telemetryEvents[record.EventName] || kept >= maxTelemetryRecords {
					rejected++
					continue
				}
				attrs := []any{"user", obs.HashSub(sub), "event", record.EventName}
				if ns, err := strconv.ParseInt(record.TimeUnixNano, 10, 64); err == nil {
					attrs = append(attrs, "at", time.Unix(0, ns).UTC().Format(time.RFC3339))
				}
				// The device's attributes go on every line, as the dashboard's queries group each event by them.
				fields := allowed(record.Attributes, telemetryAttributes)
				// Apps from before sync counts came every 5 minutes send one a minute and don't say so.
				if record.EventName == "app.sync.count" && !slices.Contains(fields, any("sync.minutes")) {
					fields = append(fields, "sync.minutes", 1)
				}
				if test {
					attrs = append(attrs, "client", "test")
				}
				if build := r.Header.Get("X-Multiscale-Build"); telemetryBuild.MatchString(build) {
					attrs = append(attrs, "build", json.Number(build))
				}
				// A key of its own, with no dots, since that's all a Contributor Insights rule reads. The alarm on broken updates
				// counts the different devices it names (infrastructure/lib/stack.ts).
				if device := brokenUpdateDevice(record.EventName, about, fields); device != "" && !test {
					attrs = append(attrs, "brokenUpdateDevice", device)
				}
				attrs = append(append(attrs, about...), fields...)
				size := lineBytes(attrs)
				if size > maxTelemetryLineBytes || size > budget {
					rejected++
					continue
				}
				kept++
				budget -= size
				s.Log.Info("client_event", attrs...)
			}
		}
	}
	// OTLP's answer: an empty object, or how many records were dropped.
	response := map[string]any{}
	if rejected > 0 {
		response["partialSuccess"] = map[string]int{"rejectedLogRecords": rejected}
	}
	writeJSON(w, http.StatusOK, response)
	return outcome{status: http.StatusOK, attrs: []any{"events", kept, "rejected", rejected}}
}
