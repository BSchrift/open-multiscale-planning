package api

import (
	"bytes"
	"encoding/json"
	"fmt"
	"maps"
	"net/http/httptest"
	"reflect"
	"regexp"
	"slices"
	"strings"
	"testing"
	"time"
)

func clientEvents(t *testing.T, logs *bytes.Buffer) []map[string]any {
	t.Helper()
	var events []map[string]any
	for _, line := range strings.Split(strings.TrimSpace(logs.String()), "\n") {
		var decoded map[string]any
		if err := json.Unmarshal([]byte(line), &decoded); err != nil {
			t.Fatalf("log %q: %v", line, err)
		}
		if decoded["msg"] == "client_event" {
			events = append(events, decoded)
		}
	}
	return events
}

// An OTLP/HTTP JSON export, as the app sends it.
const export = `{"resourceLogs":[{
  "resource":{"attributes":[
    {"key":"service.name","value":{"stringValue":"multiscale-app"}},
    {"key":"os.name","value":{"stringValue":"ios"}},
    {"key":"app.platform","value":{"stringValue":"mobile"}},
    {"key":"service.version","value":{"stringValue":"0.1.0-cb510fd"}},
    {"key":"device.model.identifier","value":{"stringValue":"iPhone14,2"}},
    {"key":"session.id","value":{"stringValue":"s-1"}},
    {"key":"user.email","value":{"stringValue":"someone@example.test"}}]},
  "scopeLogs":[{"logRecords":[
    {"timeUnixNano":"1800000000000000000","eventName":"app.heartbeat","attributes":[
      {"key":"app.screen.name","value":{"stringValue":"week"}},
      {"key":"process.memory.usage","value":{"intValue":"220200960"}},
      {"key":"process.memory.peak","value":{"doubleValue":230000000}},
      {"key":"task.title","value":{"stringValue":"Paint the fence"}}]},
    {"timeUnixNano":"1800000000000000000","eventName":"exception","attributes":[
      {"key":"exception.type","value":{"stringValue":"TypeError"}},
      {"key":"exception.message","value":{"stringValue":"Paint the fence is undefined"}},
      {"key":"code.file.path","value":{"stringValue":"assets/index-Cc.js"}},
      {"key":"code.line.number","value":{"intValue":1}}]},
    {"timeUnixNano":"1800000000000000000","eventName":"my.own.event"},
    {"timeUnixNano":"1800000000000000000","eventName":"app.start","attributes":[
      {"key":"app.screen.name","value":{"stringValue":"a free text title"}}]}]}]}]}`

func TestTelemetryLogsOnlyAllowedEventsAndAttributes(t *testing.T) {
	s, logs := newServer(&fakeSyncer{}, nil)
	rec := do(s, "POST", "/v1/logs", export, testSub)
	if rec.Code != 200 || strings.TrimSpace(rec.Body.String()) != `{"partialSuccess":{"rejectedLogRecords":1}}` {
		t.Fatalf("%d %s", rec.Code, rec.Body)
	}
	if strings.Contains(logs.String(), "Paint the fence") || strings.Contains(logs.String(), "someone@") || strings.Contains(logs.String(), "free text") {
		t.Fatalf("leak: %s", logs)
	}
	events := clientEvents(t, logs)
	if len(events) != 3 {
		t.Fatalf("%d events: %s", len(events), logs)
	}
	beat := events[0]
	want := map[string]any{
		"event": "app.heartbeat", "os.name": "ios", "app.platform": "mobile", "service.version": "0.1.0-cb510fd",
		"device.model.identifier": "iPhone14,2", "session.id": "s-1",
		"app.screen.name": "week", "process.memory.usage": float64(220200960), "process.memory.peak": float64(230000000),
	}
	for key, value := range want {
		if beat[key] != value {
			t.Errorf("%s = %v, want %v", key, beat[key], value)
		}
	}
	if beat["user"] == nil || beat["user"] == testSub || beat["at"] != "2027-01-15T08:00:00Z" {
		t.Errorf("%+v", beat)
	}
	if events[1]["exception.type"] != "TypeError" || events[1]["code.line.number"] != float64(1) || events[1]["code.file.path"] != "assets/index-Cc.js" {
		t.Errorf("%+v", events[1])
	}
	if _, ok := events[2]["app.screen.name"]; ok {
		t.Errorf("free text kept: %+v", events[2])
	}
}

func TestTelemetryKeepsUpdateChecksAndRollbacks(t *testing.T) {
	s, logs := newServer(&fakeSyncer{}, nil)
	body := `{"resourceLogs":[{"resource":{"attributes":[{"key":"service.version","value":{"stringValue":"0.1.0-c2091ac"}}]},
  "scopeLogs":[{"logRecords":[
    {"eventName":"app.update.check","attributes":[
      {"key":"app.update.outcome","value":{"stringValue":"failed"}},
      {"key":"app.update.failure","value":{"stringValue":"rolled-back"}},
      {"key":"app.update.build","value":{"intValue":"1793979385"}}]},
    {"eventName":"app.update.rollback","attributes":[
      {"key":"app.update.build","value":{"intValue":1793979385}}]}]}]}]}`
	if rec := do(s, "POST", "/v1/logs", body, testSub); rec.Code != 200 || strings.TrimSpace(rec.Body.String()) != `{}` {
		t.Fatalf("%d %s", rec.Code, rec.Body)
	}
	events := clientEvents(t, logs)
	if len(events) != 2 {
		t.Fatalf("%d events: %s", len(events), logs)
	}
	check, rollback := events[0], events[1]
	if check["event"] != "app.update.check" || check["app.update.outcome"] != "failed" || check["app.update.failure"] != "rolled-back" || check["app.update.build"] != float64(1793979385) {
		t.Errorf("%+v", check)
	}
	if rollback["event"] != "app.update.rollback" || rollback["app.update.build"] != float64(1793979385) || rollback["service.version"] != "0.1.0-c2091ac" {
		t.Errorf("%+v", rollback)
	}
}

// The nightly totals and the broken-updates alarm leave out the integration suites' users, told by the client they sign in
// through, and tell which versions are newest by the bundle's build, which every request names.
func TestTelemetryMarksTheTestClientAndTheBundlesBuild(t *testing.T) {
	const body = `{"resourceLogs":[{"scopeLogs":[{"logRecords":[{"eventName":"app.start"}]}]}]}`
	line := func(testClient, client, build string) map[string]any {
		t.Helper()
		s, logs := newServer(&fakeSyncer{}, nil)
		s.TestClientID = testClient
		req := httptest.NewRequest("POST", "/v1/logs", strings.NewReader(body))
		req.Header.Set("X-Multiscale-Build", build)
		s.Handler().ServeHTTP(httptest.NewRecorder(), req.WithContext(WithClient(WithSub(req.Context(), testSub), client)))
		return clientEvents(t, logs)[0]
	}
	if got := line("tests", "tests", "1793979385"); got["client"] != "test" || got["build"] != float64(1793979385) {
		t.Errorf("the test client's: %+v", got)
	}
	for name, got := range map[string]map[string]any{
		"the app's client": line("tests", "app", "1793979385"),
		"no client known":  line("", "", "1793979385"),
	} {
		if _, marked := got["client"]; marked {
			t.Errorf("%s: %+v", name, got)
		}
	}
	for _, build := range []string{"", "0", "-5", "soon", "17939793851793979385"} {
		if got, has := line("tests", "app", build)["build"]; has {
			t.Errorf("build %q kept as %v", build, got)
		}
	}
}

// What the alarm counts devices by: a rollback, or an update that failed to download or install. Not a check that never
// read the release, as offline, nor what only the person can put right on that device.
func TestTelemetryNamesTheDeviceWhoseUpdateBroke(t *testing.T) {
	report := func(client, device, event, outcome, failure string) map[string]any {
		t.Helper()
		s, logs := newServer(&fakeSyncer{}, nil)
		s.TestClientID = "tests"
		attr := func(key, value string) string {
			if value == "" {
				return ""
			}
			return fmt.Sprintf(`{"key":%q,"value":{"stringValue":%q}},`, key, value)
		}
		list := func(attrs ...string) string { return "[" + strings.TrimSuffix(strings.Join(attrs, ""), ",") + "]" }
		body := fmt.Sprintf(`{"resourceLogs":[{"resource":{"attributes":%s},"scopeLogs":[{"logRecords":[{"eventName":%q,"attributes":%s}]}]}]}`,
			list(attr("device.id", device)), event, list(attr("app.update.outcome", outcome), attr("app.update.failure", failure)))
		req := httptest.NewRequest("POST", "/v1/logs", strings.NewReader(body))
		s.Handler().ServeHTTP(httptest.NewRecorder(), req.WithContext(WithClient(WithSub(req.Context(), testSub), client)))
		return clientEvents(t, logs)[0]
	}
	for _, broke := range [][3]string{
		{"app.update.rollback"},
		{"app.update.check", "failed", "download"}, {"app.update.check", "failed", "install"}, {"app.update.check", "failed", "signature"},
		{"app.update.check", "failed", "rolled-back"}, {"app.update.check", "failed", "app-download"}, {"app.update.check", "failed", "app-signature"},
		{"app.update.check", "failed", "app-mismatch"}, {"app.update.check", "failed", "app-install"},
	} {
		if got := report("app", "d-1", broke[0], broke[1], broke[2]); got["brokenUpdateDevice"] != "d-1" {
			t.Errorf("%v: %+v", broke, got)
		}
	}
	for _, fine := range [][3]string{
		{"app.start"}, {"app.update.installed"}, {"app.update.check", "current"}, {"app.update.check", "ready"}, {"app.update.check", "needs-app"},
		{"app.update.check", "app-downloading"}, {"app.update.check", "app-ready"}, {"app.update.check", "failed", "fetch"},
		{"app.update.check", "failed", "app-space"}, {"app.update.check", "failed", "read-only"}, {"app.update.check", "failed", "needs-admin"},
		{"app.update.check", "failed", "older-app"},
	} {
		if got := report("app", "d-1", fine[0], fine[1], fine[2]); got["brokenUpdateDevice"] != nil {
			t.Errorf("%v: %+v", fine, got)
		}
	}
	if got := report("tests", "d-1", "app.update.rollback", "", ""); got["brokenUpdateDevice"] != nil {
		t.Errorf("a test user's: %+v", got)
	}
	if got, has := report("app", "", "app.update.rollback", "", "")["brokenUpdateDevice"]; has {
		t.Errorf("no device: %v", got)
	}
}

// A Mac app that replaced itself reports it on its first launch, with the app builds before and after, and an app it
// refused for its signature as a check's failure, which an alarm watches.
func TestTelemetryKeepsAppUpdatesInstalledAndTheirFailures(t *testing.T) {
	s, logs := newServer(&fakeSyncer{}, nil)
	body := `{"resourceLogs":[{"resource":{"attributes":[{"key":"service.version","value":{"stringValue":"0.1.0-c2091ac"}}]},
  "scopeLogs":[{"logRecords":[
    {"eventName":"app.update.installed","attributes":[
      {"key":"app.update.from","value":{"intValue":"1793979385"}},
      {"key":"app.update.build","value":{"intValue":"1794000000"}}]},
    {"eventName":"app.update.check","attributes":[
      {"key":"app.update.outcome","value":{"stringValue":"failed"}},
      {"key":"app.update.failure","value":{"stringValue":"app-signature"}},
      {"key":"app.update.build","value":{"intValue":"1794000000"}}]}]}]}]}`
	if rec := do(s, "POST", "/v1/logs", body, testSub); rec.Code != 200 {
		t.Fatalf("%d %s", rec.Code, rec.Body)
	}
	events := clientEvents(t, logs)
	if len(events) != 2 {
		t.Fatalf("%d events: %s", len(events), logs)
	}
	installed, check := events[0], events[1]
	if installed["event"] != "app.update.installed" || installed["app.update.from"] != float64(1793979385) || installed["app.update.build"] != float64(1794000000) {
		t.Errorf("%+v", installed)
	}
	if check["app.update.failure"] != "app-signature" {
		t.Errorf("%+v", check)
	}
}

// Battery monitoring: each heartbeat's sync count and battery context, the Mac's CPU and idle wakeups for each process,
// and MetricKit's day and its CPU or disk exceptions from the iPhone, where only the top frame says where.
func TestTelemetryKeepsSyncCountsAndEnergy(t *testing.T) {
	s, logs := newServer(&fakeSyncer{}, nil)
	body := `{"resourceLogs":[{"resource":{"attributes":[{"key":"service.version","value":{"stringValue":"0.1.0-c2091ac"}}]},
  "scopeLogs":[{"logRecords":[
    {"eventName":"app.sync.count","attributes":[
      {"key":"sync.count","value":{"intValue":"3"}},
      {"key":"sync.bytes","value":{"intValue":"5120"}}]},
    {"eventName":"app.sync.count","attributes":[
      {"key":"sync.count","value":{"intValue":"1"}},
      {"key":"sync.minutes","value":{"intValue":"5"}}]},
    {"eventName":"app.heartbeat","attributes":[
      {"key":"device.battery.charging","value":{"boolValue":false}},
      {"key":"device.low_power","value":{"boolValue":true}},
      {"key":"device.thermal_state","value":{"stringValue":"fair"}}]},
    {"eventName":"app.energy.sample","attributes":[
      {"key":"energy.process","value":{"stringValue":"renderer"}},
      {"key":"energy.cpu_percent","value":{"doubleValue":0.4}},
      {"key":"energy.idle_wakeups_per_s","value":{"doubleValue":2.5}},
      {"key":"energy.window_visible","value":{"boolValue":false}}]},
    {"eventName":"app.energy.daily","attributes":[
      {"key":"energy.day","value":{"stringValue":"2026-11-15"}},
      {"key":"energy.cpu_seconds","value":{"doubleValue":100}},
      {"key":"energy.gpu_seconds","value":{"doubleValue":20}},
      {"key":"energy.cellular_bytes","value":{"intValue":"150000000"}},
      {"key":"energy.wifi_bytes","value":{"intValue":"110000000"}},
      {"key":"energy.foreground_seconds","value":{"intValue":"700"}},
      {"key":"energy.background_seconds","value":{"intValue":"40"}},
      {"key":"energy.hang_seconds","value":{"doubleValue":1.5}}]},
    {"eventName":"app.energy.exception","attributes":[
      {"key":"energy.exception.kind","value":{"stringValue":"cpu"}},
      {"key":"energy.exception.cpu_seconds","value":{"doubleValue":90}},
      {"key":"code.function","value":{"stringValue":"App+0x28a3c"}}]},
    {"eventName":"app.energy.exception","attributes":[
      {"key":"energy.exception.kind","value":{"stringValue":"disk"}},
      {"key":"energy.exception.disk_bytes","value":{"intValue":"2147483648"}},
      {"key":"code.function","value":{"stringValue":"closure #1 in Paint the fence"}}]}]}]}]}`
	if rec := do(s, "POST", "/v1/logs", body, testSub); rec.Code != 200 || strings.TrimSpace(rec.Body.String()) != `{}` {
		t.Fatalf("%d %s", rec.Code, rec.Body)
	}
	events := clientEvents(t, logs)
	if len(events) != 7 {
		t.Fatalf("%d events: %s", len(events), logs)
	}
	want := []map[string]any{
		// An app from before the count came every 5 minutes doesn't say how many it covers: one.
		{"event": "app.sync.count", "sync.count": float64(3), "sync.bytes": float64(5120), "sync.minutes": float64(1)},
		{"event": "app.sync.count", "sync.count": float64(1), "sync.minutes": float64(5)},
		{"event": "app.heartbeat", "device.battery.charging": false, "device.low_power": true, "device.thermal_state": "fair"},
		{"event": "app.energy.sample", "energy.process": "renderer", "energy.cpu_percent": 0.4, "energy.idle_wakeups_per_s": 2.5, "energy.window_visible": false},
		{"event": "app.energy.daily", "energy.day": "2026-11-15", "energy.cpu_seconds": float64(100), "energy.gpu_seconds": float64(20),
			"energy.cellular_bytes": float64(150000000), "energy.wifi_bytes": float64(110000000), "energy.foreground_seconds": float64(700),
			"energy.background_seconds": float64(40), "energy.hang_seconds": 1.5},
		{"event": "app.energy.exception", "energy.exception.kind": "cpu", "energy.exception.cpu_seconds": float64(90), "code.function": "App+0x28a3c"},
		{"event": "app.energy.exception", "energy.exception.kind": "disk", "energy.exception.disk_bytes": float64(2147483648)},
	}
	for i, fields := range want {
		for key, value := range fields {
			if events[i][key] != value {
				t.Errorf("event %d: %s = %v, want %v", i, key, events[i][key], value)
			}
		}
	}
	// A name with spaces could carry what someone wrote, so it's dropped like any other free text.
	if _, ok := events[6]["code.function"]; ok {
		t.Errorf("free text kept: %+v", events[6])
	}
}

// Whether new people get going, how long screens take, and the Mac or iPhone app's own version. Each milestone is its name
// alone: nothing sent beside it is kept. A server from before these drops them, as it does any event it doesn't list.
func TestTelemetryKeepsMilestonesScreenSpeedsAndTheAppVersion(t *testing.T) {
	s, logs := newServer(&fakeSyncer{}, nil)
	milestones := []string{"app.setup.finished", "app.task.first", "app.week.planned", "app.inbox.emptied", "app.stretch.planned"}
	records := []string{`{"eventName":"app.screen.open","attributes":[` + otlpString("app.screen.name", "week") +
		`,{"key":"app.screen.open.median_ms","value":{"intValue":"84"}},{"key":"app.screen.open.slowest_ms","value":{"intValue":412}}]}`}
	for _, name := range milestones {
		records = append(records, `{"eventName":"`+name+`","attributes":[`+otlpString("app.screen.name", "today")+","+otlpString("task.title", "Fence")+","+otlpString("week_start", "2026-11-02")+`]}`)
	}
	records = append(records, `{"eventName":"app.project.finished"}`)
	body := otlpBatch([]string{otlpString("service.version", "0.1.0-c2091ac"), otlpString("app.version", "0.1.1793979385"), otlpString("app.build", "1793979385")}, records)
	if rec := do(s, "POST", "/v1/logs", body, testSub); rec.Code != 200 || strings.TrimSpace(rec.Body.String()) != `{"partialSuccess":{"rejectedLogRecords":1}}` {
		t.Fatalf("%d %s", rec.Code, rec.Body)
	}
	events := clientEvents(t, logs)
	if len(events) != 1+len(milestones) {
		t.Fatalf("%d events: %s", len(events), logs)
	}
	if e := events[0]; e["event"] != "app.screen.open" || e["app.screen.name"] != "week" || e["app.screen.open.median_ms"] != float64(84) || e["app.screen.open.slowest_ms"] != float64(412) {
		t.Errorf("%+v", e)
	}
	for i, name := range milestones {
		if e := events[i+1]; e["event"] != name || e["app.version"] != "0.1.1793979385" || e["app.build"] != "1793979385" {
			t.Errorf("%s: %+v", name, e)
		}
	}
	if strings.Contains(logs.String(), "Fence") || strings.Contains(logs.String(), "week_start") {
		t.Errorf("content kept: %s", logs)
	}
}

// A crash's stack and what the app did before it are longer than any other value, so each is held to its own form: places in
// code and counts, and named steps and seconds. Nothing else fits in either, whatever its length.
func TestTelemetryKeepsCrashes(t *testing.T) {
	stack := "libobjc.A.dylib+0x1c20:1,libc++abi.dylib+0x5f0:1,App+0x28a3c:12"
	trail := "start:0,hidden:2,shown:16611,screen.settings:16622,error.TypeError:16630,sync-failed:16640"
	crash := func(extra ...string) string {
		return `{"eventName":"app.crash","attributes":[` + strings.Join(append([]string{
			otlpString("app.crash.id", "a3f19c02d4b7"), otlpString("app.crash.kind", "crash"), otlpString("app.crash.process", "app"),
			otlpString("app.crash.exception", "EXC_BAD_ACCESS"), otlpString("app.crash.signal", "SIGSEGV"), `{"key":"app.crash.code","value":{"intValue":1}}`,
			otlpString("app.crash.version", "0.1.0"), otlpString("app.crash.build", "1798000000"), otlpString("app.crash.bundle", "0.1.0-abc1234"),
			otlpString("app.crash.os", "26.6.2"), otlpString("app.crash.day", "2027-01-01"), otlpString("code.function", "App+0x28a3c"),
		}, extra...), ",") + `]}`
	}
	long := strings.TrimSuffix(strings.Repeat("App+0x28a3c:1,", 107), ",") // 1,497 characters.
	records := []string{
		crash(otlpString("app.crash.stack", stack), otlpString("app.trail", trail), otlpString("app.crash.reason", "Paint the fence")),
		crash(otlpString("app.crash.stack", long), `{"key":"app.crash.hang_ms","value":{"intValue":"4200"}}`),
	}
	// What someone wrote, in the long fields' own alphabet, and each a little too long or out of form.
	refused := []string{
		"Paint-the-fence", "App+0x28a3c", "App+0x28a3c:1,Paint.the.fence", "Paint the fence+0x1:1", "App+0x28a3c:1,", "App+0xZZ:1", long + ",App+0x1:1",
	}
	for _, text := range refused {
		records = append(records, crash(otlpString("app.crash.stack", text)))
	}
	badTrails := []string{"Paint-the-fence", "Paint-the-fence:3", "start:0,fence:3", "screen.Paint-the-fence:3", "start", "Paint the fence:3", "start:0,", "start:-1", strings.TrimSuffix(strings.Repeat("hidden:16611,", 31), ",")}
	for _, text := range badTrails {
		records = append(records, crash(otlpString("app.trail", text)))
	}
	s, logs := newServer(&fakeSyncer{}, nil)
	if rec := do(s, "POST", "/v1/logs", otlpBatch(nil, records), testSub); rec.Code != 200 || strings.TrimSpace(rec.Body.String()) != `{}` {
		t.Fatalf("%d %s", rec.Code, rec.Body)
	}
	events := clientEvents(t, logs)
	if len(events) != len(records) {
		t.Fatalf("%d events of %d: %s", len(events), len(records), logs)
	}
	want := map[string]any{
		"event": "app.crash", "app.crash.id": "a3f19c02d4b7", "app.crash.kind": "crash", "app.crash.process": "app", "app.crash.exception": "EXC_BAD_ACCESS",
		"app.crash.signal": "SIGSEGV", "app.crash.code": float64(1), "app.crash.version": "0.1.0", "app.crash.build": "1798000000",
		"app.crash.bundle": "0.1.0-abc1234", "app.crash.os": "26.6.2", "app.crash.day": "2027-01-01", "code.function": "App+0x28a3c",
		"app.crash.stack": stack, "app.trail": trail,
	}
	for key, value := range want {
		if events[0][key] != value {
			t.Errorf("%s = %v, want %v", key, events[0][key], value)
		}
	}
	if events[1]["app.crash.stack"] != long || events[1]["app.crash.hang_ms"] != float64(4200) {
		t.Errorf("%+v", events[1])
	}
	for i, e := range events[2:] {
		_, stack := e["app.crash.stack"]
		if _, trail := e["app.trail"]; stack || trail {
			t.Errorf("out of form, kept: %s", records[i+2])
		}
	}
	if regexp.MustCompile(`(?i)paint`).MatchString(logs.String()) {
		t.Errorf("content kept: %s", logs)
	}
	// Every other field stays as short as it was.
	s, logs = newServer(&fakeSyncer{}, nil)
	do(s, "POST", "/v1/logs", otlpBatch(nil, []string{`{"eventName":"app.crash","attributes":[` + otlpString("code.function", strings.Repeat("a", 81)) + `]}`}), testSub)
	if _, ok := clientEvents(t, logs)[0]["code.function"]; ok {
		t.Errorf("a long value kept: %s", logs)
	}
}

// A screen that didn't draw, with what the app did before.
func TestTelemetryKeepsScreensLeftBlank(t *testing.T) {
	s, logs := newServer(&fakeSyncer{}, nil)
	records := []string{
		`{"eventName":"app.screen.blank","attributes":[` + otlpString("app.screen.name", "setup") + `,{"key":"app.screen.blank.seconds","value":{"intValue":3}},` + otlpString("app.trail", "start:0,screen.setup:9") + `]}`,
	}
	if rec := do(s, "POST", "/v1/logs", otlpBatch(nil, records), testSub); rec.Code != 200 || strings.TrimSpace(rec.Body.String()) != `{}` {
		t.Fatalf("%d %s", rec.Code, rec.Body)
	}
	events := clientEvents(t, logs)
	if e := events[0]; e["event"] != "app.screen.blank" || e["app.screen.name"] != "setup" || e["app.screen.blank.seconds"] != float64(3) || e["app.trail"] != "start:0,screen.setup:9" {
		t.Errorf("%+v", e)
	}
}

func TestTelemetryRefusesWhatIsNotAnExport(t *testing.T) {
	s, _ := newServer(&fakeSyncer{}, nil)
	if rec := do(s, "POST", "/v1/logs", `not json`, testSub); rec.Code != 400 {
		t.Fatalf("%d", rec.Code)
	}
	if rec := do(s, "POST", "/v1/logs", `{"resourceLogs":"`+strings.Repeat("x", 70<<10)+`"}`, testSub); rec.Code != 413 {
		t.Fatalf("%d", rec.Code)
	}
	if rec := do(s, "POST", "/v1/logs", export, ""); rec.Code != 401 {
		t.Fatalf("%d", rec.Code)
	}
}

// clientEventBytes is how much the client_event lines in logs take up.
func clientEventBytes(logs *bytes.Buffer) (total, longest int) {
	for _, line := range strings.SplitAfter(logs.String(), "\n") {
		if strings.Contains(line, `"msg":"client_event"`) {
			total += len(line)
			longest = max(longest, len(line))
		}
	}
	return total, longest
}

func otlpString(key, value string) string {
	return `{"key":"` + key + `","value":{"stringValue":"` + value + `"}}`
}

// otlpBatch is an export of one resource and its records, each joined with commas.
func otlpBatch(resource []string, records []string) string {
	return `{"resourceLogs":[{"resource":{"attributes":[` + strings.Join(resource, ",") + `]},"scopeLogs":[{"logRecords":[` +
		strings.Join(records, ",") + `]}]}]}`
}

func TestTelemetryKeepsEachAttributeOnce(t *testing.T) {
	s, logs := newServer(&fakeSyncer{}, nil)
	body := otlpBatch(
		[]string{otlpString("app.platform", "mobile"), otlpString("app.platform", "desktop")},
		[]string{`{"eventName":"app.start","attributes":[` + otlpString("app.screen.name", "week") + "," + otlpString("app.screen.name", "today") + `]}`})
	if rec := do(s, "POST", "/v1/logs", body, testSub); rec.Code != 200 {
		t.Fatalf("%d %s", rec.Code, rec.Body)
	}
	line := logs.String()
	if strings.Count(line, `"app.platform"`) != 1 || !strings.Contains(line, `"app.platform":"mobile"`) ||
		strings.Count(line, `"app.screen.name"`) != 1 || !strings.Contains(line, `"app.screen.name":"week"`) {
		t.Fatalf("repeated keys: %s", line)
	}
}

// Each line repeats its device's attributes, so a small request of many short records could otherwise write many times
// its size.
func TestTelemetryWritesAtMostASmallMultipleOfTheRequest(t *testing.T) {
	long := strings.Repeat("a", 80)
	var device []string
	for key := range telemetryResource {
		device = append(device, otlpString(key, long))
	}
	var everything []string
	for key := range telemetryAttributes {
		everything = append(everything, otlpString(key, long))
	}
	short := strings.Repeat(`{"eventName":"app.start"},`, maxTelemetryRecords)
	short = short[:len(short)-1]
	full := strings.Repeat(`{"eventName":"exception","attributes":[`+strings.Join(everything, ",")+`]},`, maxTelemetryRecords)
	full = full[:len(full)-1]
	repeated := []string{}
	for len(strings.Join(repeated, ",")) < maxTelemetryBytes-len(short)-1000 {
		repeated = append(repeated, otlpString("device.model.identifier", long))
	}
	for name, body := range map[string]string{
		"one attribute repeated": otlpBatch(repeated, []string{short}),
		"every attribute":        otlpBatch(device, []string{short}),
		"long records":           otlpBatch(device, []string{full[:strings.LastIndex(full[:maxTelemetryBytes-2000], `},{"eventName"`)+1]}),
	} {
		if len(body) > maxTelemetryBytes {
			t.Fatalf("%s: %d bytes", name, len(body))
		}
		s, logs := newServer(&fakeSyncer{}, nil)
		if rec := do(s, "POST", "/v1/logs", body, testSub); rec.Code != 200 {
			t.Fatalf("%s: %d %s", name, rec.Code, rec.Body)
		}
		total, longest := clientEventBytes(logs)
		if total > telemetryLogFactor*len(body) || longest > maxTelemetryLineBytes {
			t.Errorf("%s: a %d-byte request wrote %d bytes, the longest line %d", name, len(body), total, longest)
		}
	}
}

func TestTelemetryKeepsAFullBatchAsTheAppSendsIt(t *testing.T) {
	device := []string{otlpString("service.name", "multiscale-app"), otlpString("service.version", "0.1.0-cb510fd"),
		otlpString("app.version", "0.1.1793979385"), otlpString("app.build", "1793979385"),
		otlpString("os.name", "ios"), otlpString("app.platform", "mobile"), otlpString("deployment.environment.name", "prod"),
		otlpString("session.id", "0b6f8f9e-6c1d-4c0e-9a51-6d2b8f3f4a10"), otlpString("device.id", "5a3c2d1e-8f7b-4a69-b0c1-2d3e4f5a6b7c"),
		otlpString("telemetry.sdk.language", "webjs"), otlpString("telemetry.sdk.name", "opentelemetry"), otlpString("telemetry.sdk.version", "2.0.1")}
	// The record as the OTel SDK's JSON exporter writes it.
	heartbeat := `{"timeUnixNano":"1800000000000000000","observedTimeUnixNano":"1800000000000000000","body":{},"eventName":"app.heartbeat","attributes":[` +
		otlpString("app.screen.name", "week") + `,{"key":"app.uptime","value":{"intValue":"3600"}}],"droppedAttributesCount":0}`
	records := make([]string, maxTelemetryRecords)
	for i := range records {
		records[i] = heartbeat
	}
	s, logs := newServer(&fakeSyncer{}, nil)
	if rec := do(s, "POST", "/v1/logs", otlpBatch(device, records), testSub); rec.Code != 200 || strings.TrimSpace(rec.Body.String()) != `{}` {
		t.Fatalf("%d %s", rec.Code, rec.Body)
	}
	if events := clientEvents(t, logs); len(events) != maxTelemetryRecords || events[0]["app.platform"] != "mobile" || events[0]["app.uptime"] != 3600.0 {
		t.Fatalf("%d kept: %+v", len(events), events[0])
	}
}

// telemetryGen builds an OTLP export from fuzz bytes, and says which of its tagged strings may be logged: every string it
// writes carries a tag MK00000 of its own, and each record's first attribute is code.line.number, its index in the body,
// so the lines say which records were kept.
type telemetryGen struct {
	data    []byte
	tags    int
	records []genRecord
	// resourceTags are each resource's tags that are logged on every kept line of it, and only there.
	resourceTags [][]string
}

type genRecord struct {
	resource int
	listed   bool
	// tags are logged on the record's line if it's kept, and nowhere else.
	tags []string
}

func (g *telemetryGen) next() byte {
	if len(g.data) == 0 {
		return 0
	}
	b := g.data[0]
	g.data = g.data[1:]
	return b
}

var (
	genEvents         = sortedKeys(telemetryEvents)
	genResourceKeys   = append(sortedKeys(telemetryResource), "MARKER.key", "app.screen.name")
	genAttributeKeys  = append(slices.DeleteFunc(sortedKeys(telemetryAttributes), func(k string) bool { return k == "code.line.number" }), "MARKER.key", "device.id")
	genDoubles        = []string{"1.7976931348623157e308", "-1.7976931348623157e308", "5e-324", "-2.2250738585072014e-308", "0"}
	genTag            = regexp.MustCompile(`MK\d{5}`)
	telemetryLineKeys = map[string]bool{"time": true, "level": true, "msg": true, "user": true, "event": true, "at": true, "brokenUpdateDevice": true}
)

func sortedKeys(m map[string]bool) []string {
	keys := slices.Collect(maps.Keys(m))
	slices.Sort(keys)
	return keys
}

// attributes writes a list of n attributes, and returns the tags allowed would log from it.
func (g *telemetryGen) attributes(out *strings.Builder, n int, keys []string, favourites []string, listed map[string]bool) []string {
	var logged []string
	seen := map[string]bool{}
	for i := range n {
		if i > 0 {
			out.WriteString(",")
		}
		key := keys[int(g.next())%len(keys)]
		if b := g.next(); b < 96 {
			key = favourites[int(b)%len(favourites)]
		}
		b := g.next()
		g.tags++
		tag := fmt.Sprintf("MK%05d", g.tags)
		text := func(s string) string { quoted, _ := json.Marshal(s); return string(quoted) }
		var value string
		passes, logs := true, false
		switch b % 15 {
		case 0:
			value, logs = `{"stringValue":`+text(tag)+`}`, true
		case 1:
			value, logs = `{"stringValue":`+text(tag+strings.Repeat("a", 80-len(tag)))+`}`, true
		case 2:
			value, passes = `{"stringValue":`+text(tag+strings.Repeat("a", 81-len(tag)))+`}`, false
		case 3:
			value, passes = `{"stringValue":`+text(tag+" MARKER")+`}`, false
		case 4:
			value, passes = `{"stringValue":`+text(tag+`"MARKER`)+`}`, false
		case 5:
			value, passes = `{"stringValue":`+text(tag+"<MARKER")+`}`, false
		case 6:
			value = `{"intValue":123}`
		case 7:
			value = `{"intValue":"123"}`
		case 8:
			value, passes = `{"intValue":"1e400"}`, false
		case 9:
			value = `{"intValue":"-0"}`
		case 10:
			value = `{"doubleValue":` + genDoubles[int(b/15)%len(genDoubles)] + `}`
		case 11:
			value = `{"boolValue":true}`
		case 12:
			value, passes = `{}`, false
		case 13:
			// allowed takes the first case that matches: the number, so the string is dropped.
			value = `{"stringValue":` + text(tag+" MARKER") + `,"intValue":7}`
		case 14:
			value, logs = `{"stringValue":`+text(tag)+`,"boolValue":true}`, true
		}
		out.WriteString(`{"key":` + text(key) + `,"value":` + value + `}`)
		// The two long fields take their own form alone, which no tag has.
		if _, long := telemetryLong[key]; long && strings.HasPrefix(value, `{"stringValue"`) && b%15 != 13 {
			passes = b%15 == 14
			logs = false
		}
		if !listed[key] || seen[key] || !passes {
			continue
		}
		seen[key] = true
		if logs {
			logged = append(logged, tag)
		}
	}
	return logged
}

func (g *telemetryGen) build() string {
	var out strings.Builder
	out.WriteString(`{"resourceLogs":[`)
	resources := 1 + int(g.next())%3
	for r := range resources {
		if r > 0 {
			out.WriteString(",")
		}
		out.WriteString(`{"resource":{"attributes":[`)
		g.resourceTags = append(g.resourceTags, g.attributes(&out, int(g.next())%10, genResourceKeys, []string{"app.platform", "os.name"}, telemetryResource))
		out.WriteString(`]},"scopeLogs":[`)
		scopes := 1 + int(g.next())%2
		for sc := range scopes {
			if sc > 0 {
				out.WriteString(",")
			}
			out.WriteString(`{"logRecords":[`)
			n := int(g.next()) % 71
			for i := 0; i < n && out.Len() < 60<<10; i++ {
				if i > 0 {
					out.WriteString(",")
				}
				event := "MARKER.event"
				if b := g.next(); b < 208 {
					event = genEvents[int(b)%len(genEvents)]
				} else if b >= 232 {
					event = ""
				}
				at := []string{"1800000000000000000", "-1", "9223372036854775807", "junk"}[g.next()%4]
				fmt.Fprintf(&out, `{"timeUnixNano":%q,"eventName":%q,"attributes":[{"key":"code.line.number","value":{"intValue":%d}}`, at, event, len(g.records))
				var attrs strings.Builder
				tags := g.attributes(&attrs, int(g.next())%6, genAttributeKeys, []string{"app.screen.name", "exception.type", "sync.count"}, telemetryAttributes)
				if attrs.Len() > 0 {
					out.WriteString("," + attrs.String())
				}
				out.WriteString("]}")
				g.records = append(g.records, genRecord{r, telemetryEvents[event], tags})
			}
			out.WriteString("]}")
		}
		out.WriteString("]}")
	}
	out.WriteString("]}")
	return out.String()
}

// genScope is the bytes of a scope of n plain listed records, for seeds.
func genScope(n int) []byte { return append([]byte{byte(n)}, make([]byte, 3*n)...) }

func FuzzTelemetry(f *testing.F) {
	for _, body := range []string{export, `{}`, `null`, `[]`, `{"resourceLogs":null}`, `not json`,
		otlpBatch([]string{otlpString("app.platform", "mobile"), otlpString("app.platform", "desktop")},
			[]string{`{"eventName":"app.start","attributes":[` + otlpString("app.screen.name", "week") + "," + otlpString("app.screen.name", "today") + `]}`}),
		sizeDropBody(),
	} {
		f.Add(uint8(0), []byte(body))
	}
	// Structured: values at 80 and 81 characters and every other kind, under listed and unlisted keys, repeated.
	var kinds []byte
	for kind := range byte(15) {
		kinds = append(kinds, kind, 0, kind, 200, 0, kind)
	}
	f.Add(uint8(1), append([]byte{0, 3, 64, 0, 1, 64, 0, 2, 0, 5, 0, 0, 5}, kinds...))
	f.Add(uint8(1), append([]byte{1, 0, 0, 2, 210, 0, 5}, append(kinds, 240, 3, 5, 0, 0, 13, 0, 0, 14, 0, 0, 1, 0, 0, 3)...))
	// More than a full batch: 3 resources of 2 scopes of 70.
	full := []byte{2}
	for range 3 {
		full = append(append(append(full, 0, 1), genScope(70)...), genScope(70)...)
	}
	f.Add(uint8(1), full)

	f.Fuzz(func(t *testing.T, mode uint8, body []byte) {
		var gen *telemetryGen
		if mode%2 == 1 {
			gen = &telemetryGen{data: body}
			body = []byte(gen.build())
		}
		s, logs := newServer(&fakeSyncer{}, nil)
		rec := do(s, "POST", "/v1/logs", string(body), testSub)
		switch {
		case rec.Code == 400 && rec.Body.String() == "{\"error\":\"invalid\"}\n":
		case rec.Code == 413 && rec.Body.String() == "{\"error\":\"too_large\"}\n" && len(body) > maxTelemetryBytes:
		case rec.Code == 200:
		default:
			t.Fatalf("%d %s", rec.Code, rec.Body)
		}
		if strings.Contains(logs.String(), "MARKER") {
			t.Fatalf("logged a value that should be dropped: %s", logs)
		}

		var lines []string
		var request map[string]any
		for _, line := range strings.Split(strings.TrimSuffix(logs.String(), "\n"), "\n") {
			if strings.Contains(line, `"msg":"client_event"`) {
				lines = append(lines, line)
			} else {
				json.Unmarshal([]byte(line), &request)
			}
		}
		if rec.Code != 200 {
			if len(lines) != 0 {
				t.Fatal("logged events from a refused request")
			}
			return
		}

		total := 0
		indexes := make([]int, len(lines))
		for i, line := range lines {
			attrs, index := checkClientEvent(t, line)
			if size := lineBytes(attrs); size < len(line) {
				t.Fatalf("lineBytes %d under the line's %d: %s", size, len(line), line)
			}
			if len(line) > maxTelemetryLineBytes {
				t.Fatalf("a line of %d bytes", len(line))
			}
			total += len(line)
			indexes[i] = index
		}
		if len(lines) > maxTelemetryRecords || total > telemetryLogFactor*len(body) {
			t.Fatalf("%d lines of %d bytes for %d", len(lines), total, len(body))
		}

		var sent otlpLogs
		if err := json.Unmarshal(body, &sent); err != nil {
			t.Fatal(err)
		}
		records := 0
		for _, resource := range sent.ResourceLogs {
			for _, scope := range resource.ScopeLogs {
				records += len(scope.LogRecords)
			}
		}
		rejected := records - len(lines)
		want := "{}\n"
		if rejected > 0 {
			want = fmt.Sprintf("{\"partialSuccess\":{\"rejectedLogRecords\":%d}}\n", rejected)
		}
		if rec.Body.String() != want || request["events"] != float64(len(lines)) || request["rejected"] != float64(rejected) {
			t.Fatalf("answered %s, logged %v, for %d records and %d lines", rec.Body, request, records, len(lines))
		}
		if gen != nil {
			checkKeptTags(t, gen, lines, indexes)
		}
	})
}

// checkClientEvent checks a line carries only listed content, each key once, and returns its attributes as lineBytes
// takes them, and its code.line.number, or -1.
func checkClientEvent(t *testing.T, line string) ([]any, int) {
	t.Helper()
	dec := json.NewDecoder(strings.NewReader(line))
	dec.UseNumber()
	if tok, err := dec.Token(); err != nil || tok != json.Delim('{') {
		t.Fatalf("not an object: %s", line)
	}
	var attrs []any
	seen := map[string]bool{}
	index := -1
	for dec.More() {
		tok, err := dec.Token()
		key, isKey := tok.(string)
		if err != nil || !isKey || seen[key] {
			t.Fatalf("key %v repeated or bad in %s", tok, line)
		}
		seen[key] = true
		var value any
		if err := dec.Decode(&value); err != nil {
			t.Fatal(err)
		}
		if !telemetryLineKeys[key] && !telemetryResource[key] && !telemetryAttributes[key] {
			t.Fatalf("unlisted key %s", key)
		}
		text, isText := value.(string)
		switch {
		case key == "event" && !telemetryEvents[text]:
			t.Fatalf("unlisted event %q", text)
		case key == "at":
			if _, err := time.Parse(time.RFC3339, text); err != nil {
				t.Fatalf("at %q", text)
			}
		case !telemetryLineKeys[key] && isText && !passes(key, text):
			t.Fatalf("%s: %q", key, text)
		case !telemetryLineKeys[key] && !isText:
			if _, ok := value.(bool); !ok {
				if _, ok := value.(json.Number); !ok {
					t.Fatalf("%s: %v", key, value)
				}
			}
		}
		if key == "code.line.number" {
			n, _ := value.(json.Number).Int64()
			index = int(n)
		}
		if key == "time" || key == "level" || key == "msg" {
			continue
		}
		if !isText {
			value = 0
		}
		attrs = append(attrs, key, value)
	}
	// The one key made here: the device the line itself is from, on an update's events alone.
	if broken := attrOf(attrs, "brokenUpdateDevice"); broken != nil {
		if event := attrOf(attrs, "event"); broken != attrOf(attrs, "device.id") || (event != "app.update.rollback" && event != "app.update.check") {
			t.Fatalf("brokenUpdateDevice %v on %s", broken, line)
		}
	}
	return attrs, index
}

// attrOf is a line's value for this key, or nil.
func attrOf(attrs []any, key string) any {
	for i := 0; i+1 < len(attrs); i += 2 {
		if attrs[i] == key {
			return attrs[i+1]
		}
	}
	return nil
}

var brokenDeviceKey = regexp.MustCompile(`"brokenUpdateDevice":"[^"]*",?`)

// checkKeptTags checks, given the records the lines say were kept, that each tag is logged exactly where it may be.
func checkKeptTags(t *testing.T, gen *telemetryGen, lines []string, indexes []int) {
	t.Helper()
	lineOf := map[int]int{}
	for i, index := range indexes {
		if index < 0 || index >= len(gen.records) || !gen.records[index].listed || (i > 0 && index <= indexes[i-1]) {
			t.Fatalf("line %d is record %d, which can't be kept", i, index)
		}
		lineOf[index] = i
	}
	where := map[string][]int{}
	for i, line := range lines {
		// The device's id a second time, as checkClientEvent has checked it is.
		line = brokenDeviceKey.ReplaceAllString(line, "")
		for _, tag := range genTag.FindAllString(line, -1) {
			where[tag] = append(where[tag], i)
		}
	}
	want := map[string][]int{}
	for index, record := range gen.records {
		line, kept := lineOf[index]
		if !kept {
			continue
		}
		for _, tag := range record.tags {
			want[tag] = append(want[tag], line)
		}
		for _, tag := range gen.resourceTags[record.resource] {
			want[tag] = append(want[tag], line)
		}
	}
	for tag := range want {
		slices.Sort(want[tag])
	}
	if !reflect.DeepEqual(where, want) {
		t.Fatalf("tags logged %v, want %v", where, want)
	}
}

// sizeDropBody is a first resource whose one record is over the line limit, with every attribute at 80 characters, and
// a second whose 200 records are small.
func sizeDropBody() string {
	var device, everything []string
	for _, key := range sortedKeys(telemetryResource) {
		device = append(device, otlpString(key, strings.Repeat("a", 80)))
	}
	for _, key := range genAttributeKeys[:len(genAttributeKeys)-2] {
		everything = append(everything, ","+otlpString(key, strings.Repeat("a", 80)))
	}
	small := make([]string, maxTelemetryRecords)
	for i := range small {
		small[i] = fmt.Sprintf(`{"eventName":"app.start","attributes":[{"key":"code.line.number","value":{"intValue":%d}}]}`, i+1)
	}
	first := otlpBatch(device, []string{`{"eventName":"app.start","attributes":[{"key":"code.line.number","value":{"intValue":0}}` + strings.Join(everything, "") + `]}`})
	second := otlpBatch(nil, small)
	return first[:len(first)-2] + "," + second[len(`{"resourceLogs":[`):]
}

// A record dropped for its size takes no place in the batch's 200.
func TestTelemetryARecordDroppedForSizeTakesNoSlot(t *testing.T) {
	s, logs := newServer(&fakeSyncer{}, nil)
	if rec := do(s, "POST", "/v1/logs", sizeDropBody(), testSub); rec.Code != 200 || rec.Body.String() != "{\"partialSuccess\":{\"rejectedLogRecords\":1}}\n" {
		t.Fatalf("%d %s", rec.Code, rec.Body)
	}
	events := clientEvents(t, logs)
	if len(events) != maxTelemetryRecords || events[0]["code.line.number"] != 1.0 || events[len(events)-1]["code.line.number"] != float64(maxTelemetryRecords) {
		t.Fatalf("%d kept, first %v", len(events), events[0])
	}
}

func TestTelemetryNumbersSentAsText(t *testing.T) {
	record := func(attrs ...string) string {
		return otlpBatch(nil, []string{`{"eventName":"app.start","attributes":[` + strings.Join(attrs, ",") + `]}`})
	}
	s, _ := newServer(&fakeSyncer{}, nil)
	// Not a number at all: the whole batch is refused.
	if rec := do(s, "POST", "/v1/logs", record(`{"key":"app.uptime","value":{"intValue":"abc"}}`), testSub); rec.Code != 400 || rec.Body.String() != "{\"error\":\"invalid\"}\n" {
		t.Fatalf("%d %s", rec.Code, rec.Body)
	}
	// Out of a float's range: that value is dropped, and a later one for the same key is kept.
	s, logs := newServer(&fakeSyncer{}, nil)
	if rec := do(s, "POST", "/v1/logs", record(`{"key":"app.uptime","value":{"intValue":"1e400"}}`, `{"key":"app.uptime","value":{"intValue":"123"}}`), testSub); rec.Code != 200 {
		t.Fatalf("%d %s", rec.Code, rec.Body)
	}
	if events := clientEvents(t, logs); len(events) != 1 || events[0]["app.uptime"] != 123.0 {
		t.Fatalf("%v", events)
	}
}
