package config

import (
	"bytes"
	"os"
	"reflect"
	"slices"
	"strings"
	"testing"
	"testing/fstest"
)

// files is the built-in files with edits, each an old and a new string in one of them.
func files(t *testing.T, edits ...string) fstest.MapFS {
	t.Helper()
	out := fstest.MapFS{}
	paths := []string{"protocol.yaml", "env/local.yaml", "env/staging.yaml", "env/prod.yaml"}
	for _, path := range paths {
		raw, err := os.ReadFile(path)
		if err != nil {
			t.Fatal(err)
		}
		out[path] = &fstest.MapFile{Data: raw}
	}
	for i := 0; i+1 < len(edits); i += 2 {
		found := false
		for _, file := range out {
			if bytes.Contains(file.Data, []byte(edits[i])) {
				file.Data = bytes.Replace(file.Data, []byte(edits[i]), []byte(edits[i+1]), 1)
				found = true
				break
			}
		}
		if !found {
			t.Fatalf("no file has %q", edits[i])
		}
	}
	return out
}

func loadProblems(t *testing.T, fsys fstest.MapFS) string {
	t.Helper()
	_, _, err := load(fsys)
	if err == nil {
		t.Fatal("loaded")
	}
	return err.Error()
}

func TestBuiltInFilesLoad(t *testing.T) {
	if _, _, err := load(files(t)); err != nil {
		t.Fatal(err)
	}
	if Protocol.Sync.MaxChanges == 0 {
		t.Fatal("Protocol is empty")
	}
}

func TestForEnv(t *testing.T) {
	prod, err := ForEnv("prod")
	if err != nil || !prod.Stack.TerminationProtection {
		t.Fatalf("prod: %+v, %v", prod, err)
	}
	for _, name := range []string{"", "dev", "Prod"} {
		if _, err := ForEnv(name); err == nil || !strings.Contains(err.Error(), "use local, staging or prod") {
			t.Errorf("%q: %v", name, err)
		}
	}
}

func TestCanaryIsOneCodeDeployAccepts(t *testing.T) {
	staging, _ := ForEnv("staging")
	prod, _ := ForEnv("prod")
	if staging.Stack.CanaryPercent != 5 || staging.Stack.CanaryMinutes != 10 {
		t.Errorf("staging's canary is short, so a release there is quick to test: %+v", staging.Stack)
	}
	if prod.Stack.CanaryPercent != 10 || prod.Stack.CanaryMinutes != 5 {
		t.Errorf("prod's canary is 10%% for 5 minutes: %+v", prod.Stack)
	}
	// CodeDeploy shifts at most 99% in one step, and CloudFormation waits about 2 hours for the whole deployment.
	if problems := loadProblems(t, files(t, "canaryPercent: 5", "canaryPercent: 100")); !strings.Contains(problems, ".yaml: stack.canaryPercent is 100") {
		t.Errorf("all traffic in the first step: %s", problems)
	}
	if problems := loadProblems(t, files(t, "canaryMinutes: 5", "canaryMinutes: 101")); !strings.Contains(problems, "env/prod.yaml: stack.canaryMinutes is 101") {
		t.Errorf("longer than CloudFormation waits: %s", problems)
	}
}

func TestThrottlesStopReleasesOnlyOnProd(t *testing.T) {
	// Staging's test load goes through the API, so its throttles can come from a test rather than a release.
	for name, want := range map[string]bool{"local": false, "staging": false, "prod": true} {
		if env, _ := ForEnv(name); env.Stack.ThrottleReleaseAlarm != want {
			t.Errorf("%s: throttleReleaseAlarm %v", name, env.Stack.ThrottleReleaseAlarm)
		}
	}
}

func TestPerformanceDashboardOnlyOnStaging(t *testing.T) {
	// CI's performance results are published to staging's account, where its nightly runs.
	for name, want := range map[string]bool{"local": false, "staging": true, "prod": false} {
		if env, _ := ForEnv(name); env.Stack.PerformanceDashboard != want {
			t.Errorf("%s: performanceDashboard %v", name, env.Stack.PerformanceDashboard)
		}
	}
}

func TestOnlyProdsUserImpactingAlarmsPage(t *testing.T) {
	// The rest email, as they always have. Staging's would only reach the pager's silent test route.
	want := map[string][]string{"local": {}, "staging": {}, "prod": {"Api5xxRate", "ApiLatency", "LambdaErrorRate", "CanaryFailures", "UpdatesBroken"}}
	for name, alarms := range want {
		if env, _ := ForEnv(name); !slices.Equal(env.Paging.Alarms, alarms) {
			t.Errorf("%s: paging.alarms %q", name, env.Paging.Alarms)
		}
	}
}

func TestCalendarPushIsOnEverywhere(t *testing.T) {
	for name, want := range map[string]string{"local": "on", "staging": "on", "prod": "on"} {
		if env, _ := ForEnv(name); env.Calendar.Push != want {
			t.Errorf("%s: calendar.push %q", name, env.Calendar.Push)
		}
	}
	if problems := loadProblems(t, files(t, "shadow (docs/releasing.md).\n  push: \"on\"", "shadow (docs/releasing.md).\n  push: \"sometimes\"")); !strings.Contains(problems, `env/prod.yaml: calendar.push is "sometimes", but it is off, shadow or on`) {
		t.Fatal(problems)
	}
}

func TestAttachmentLimits(t *testing.T) {
	a := Protocol.Attachments
	if a.MaxFileBytes != 10<<20 || a.MaxPerTask != 10 || a.MaxIDsPerDownload != 20 {
		t.Errorf("protocol: %+v", a)
	}
	// Photos are saved as JPEGs, and the rest are documents people attach to a task.
	for _, kind := range []string{"image/jpeg", "image/png", "application/pdf", "text/plain", "text/csv",
		"application/vnd.openxmlformats-officedocument.wordprocessingml.document"} {
		if !slices.Contains(a.ContentTypes, kind) {
			t.Errorf("%s isn't allowed", kind)
		}
	}
	// Staging's quota is small, so its suite can reach it.
	for name, quota := range map[string]int{"local": 20 << 20, "staging": 20 << 20, "prod": 1 << 30} {
		env, _ := ForEnv(name)
		if got := env.Attachments; got.DefaultQuotaBytes != quota || got.UploadsPerHour != 60 || got.DownloadBytesPerHour != 1<<30 {
			t.Errorf("%s: %+v", name, got)
		}
	}
}

func TestEveryEnvironmentHasACompleteFile(t *testing.T) {
	missing := files(t)
	delete(missing, "env/staging.yaml")
	if problems := loadProblems(t, missing); !strings.Contains(problems, "env/staging.yaml is missing") {
		t.Errorf("a missing file: %s", problems)
	}
	extra := files(t)
	extra["env/dev.yaml"] = extra["env/local.yaml"]
	if problems := loadProblems(t, extra); !strings.Contains(problems, "env/dev.yaml is not an environment") {
		t.Errorf("an extra file: %s", problems)
	}
	// Nothing is inherited, so a key one file leaves out is an error, not a default.
	if problems := loadProblems(t, files(t, "  terminationProtection: true\n", "")); !strings.Contains(problems, "env/prod.yaml is missing stack.terminationProtection") {
		t.Errorf("a missing key: %s", problems)
	}
	if problems := loadProblems(t, files(t, "stack:\n", "stack:\n  removalPolicy: retain\n")); !strings.Contains(problems, "field removalPolicy not found") {
		t.Errorf("an unknown key: %s", problems)
	}
	both := files(t)
	delete(both, "env/prod.yaml")
	both["protocol.yaml"].Data = bytes.Replace(both["protocol.yaml"].Data, []byte("maxChanges: 99"), []byte("maxChanges: 0"), 1)
	if problems := loadProblems(t, both); !strings.Contains(problems, "env/prod.yaml is missing") || !strings.Contains(problems, "sync.maxChanges must be positive") {
		t.Errorf("every file's problems at once: %s", problems)
	}
}

func TestRefusesUnknownAndMissingKeys(t *testing.T) {
	if problems := loadProblems(t, files(t, "  maxChanges:", "  maxChange:")); !strings.Contains(problems, "maxChange not found") {
		t.Errorf("a misspelt key: %s", problems)
	}
	if problems := loadProblems(t, files(t, "  maxClockAheadHours: 24\n", "")); !strings.Contains(problems, "protocol.yaml is missing sync.maxClockAheadHours") {
		t.Errorf("a missing key: %s", problems)
	}
}

func TestRules(t *testing.T) {
	for _, c := range []struct {
		name       string
		edits      []string
		wantInMsgs []string
	}{
		{"zero", []string{"mergedRoomBytes: 1024", "mergedRoomBytes: 0"}, []string{"sync.mergedRoomBytes must be positive"}},
		{"negative", []string{"maxClockAheadHours: 24", "maxClockAheadHours: -1"}, []string{"sync.maxClockAheadHours must be positive"}},
		{"a change past the transaction", []string{"maxChanges: 99", "maxChanges: 100"}, []string{"sync.maxChanges is 100"}},
		{"a batch past the body", []string{"clientBatchBytes: 4194304", "clientBatchBytes: 5242880"}, []string{"sync.maxBodyBytes is 5242880"}},
		{"a body past Lambda's", []string{"maxBodyBytes: 5242880", "maxBodyBytes: 6291456"}, []string{"sync.maxBodyBytes is 6291456"}},
		{"an id pattern Go can't read", []string{`idPattern: '^[\x21-\x7e]{1,200}$'`, `idPattern: '^[\x21-\x7e{1,200}$'`}, []string{"records.idPattern doesn't compile"}},
		{"an empty pattern", []string{`idPattern: '^[\x21-\x7e]{1,200}$'`, `idPattern: ''`}, []string{"records.idPattern must be set"}},
		{"a clock without its parts", []string{`pattern: '^(\d{13})-(\d{6})-([\x21-\x7e]+)$'`, `pattern: '^\d{13}-\d{6}-[\x21-\x7e]+$'`}, []string{"clock.pattern has 0 groups"}},
		{"no telemetry", []string{"maxBatchEvents: 200", "maxBatchEvents: 0"}, []string{"telemetry.maxBatchEvents must be positive"}},
		{"notes past a record", []string{"maxNotesChars: 20000", "maxNotesChars: 25600"}, []string{"records.maxNotesChars is 25600"}},
		{"no tags", []string{"maxTags: 20", "maxTags: 0"}, []string{"records.maxTags must be positive"}},
		{"a note's tags past a record", []string{"maxTags: 20", "maxTags: 40"}, []string{"a task at records.maxTitleChars, maxNotesChars, maxStartWithChars, maxTags of maxTagChars and maxLinkOffers of maxLinkOfferChars takes 103060 bytes"}},
		{"no link offers", []string{"maxLinkOffers: 100", "maxLinkOffers: 0"}, []string{"records.maxLinkOffers must be positive"}},
		{"a task's link offers past a record", []string{"maxLinkOfferChars: 32", "maxLinkOfferChars: 64"}, []string{"a task at records.maxTitleChars, maxNotesChars, maxStartWithChars, maxTags of maxTagChars and maxLinkOffers of maxLinkOfferChars takes 101080 bytes"}},
		{"no line on where to start", []string{"maxStartWithChars: 300", "maxStartWithChars: 0"}, []string{"records.maxStartWithChars must be positive"}},
		{"a line on where to start past a record", []string{"maxStartWithChars: 300", "maxStartWithChars: 500"}, []string{"a task at records.maxTitleChars, maxNotesChars, maxStartWithChars, maxTags of maxTagChars and maxLinkOffers of maxLinkOfferChars takes 98680 bytes"}},
		{"picked colours past a record", []string{"maxTagColours: 200", "maxTagColours: 300"}, []string{"records.maxTagColours is 300"}},
		{"no colour names", []string{"maxTagColourChars: 16", "maxTagColourChars: 0"}, []string{"records.maxTagColourChars must be positive"}},
		{"an empty content type", []string{"    - text/csv\n", "    - ''\n"}, []string{"attachments.contentTypes[", "must be set"}},
		{"a content type with parameters", []string{"    - text/csv\n", "    - text/csv; charset=utf-8\n"}, []string{`attachments.contentTypes has "text/csv; charset=utf-8"`}},
		{"a content type twice", []string{"    - text/csv\n", "    - text/plain\n"}, []string{`attachments.contentTypes has "text/plain" twice`}},
		{"a file past one PUT", []string{"maxFileBytes: 10485760", "maxFileBytes: 5368709121"}, []string{"attachments.maxFileBytes is 5368709121"}},
		{"downloads past one batch read", []string{"maxIdsPerDownload: 20", "maxIdsPerDownload: 100"}, []string{"attachments.maxIdsPerDownload is 100"}},
		{"a quota under one file", []string{"defaultQuotaBytes: 1073741824", "defaultQuotaBytes: 1048576"}, []string{"env/prod.yaml: attachments.defaultQuotaBytes is 1048576"}},
		{"downloads under one file", []string{"downloadBytesPerHour: 1073741824", "downloadBytesPerHour: 1048576"}, []string{"attachments.downloadBytesPerHour is 1048576"}},
		{
			"every problem at once",
			[]string{"maxChanges: 99", "maxChanges: 0", "maxRecordBytes: 102400", "maxRecordBytes: 2097152"},
			[]string{"sync.maxChanges must be positive", "sync.maxBodyBytes is 5242880"},
		},
	} {
		problems := loadProblems(t, files(t, c.edits...))
		for _, want := range c.wantInMsgs {
			if !strings.Contains(problems, want) {
				t.Errorf("%s: %q doesn't say %q", c.name, problems, want)
			}
		}
	}
}

// The server takes more tags, longer names and more picked colours than the apps write, so a later app can allow more
// without a server release.
func TestTagLimits(t *testing.T) {
	r := Protocol.Records
	if r.MaxTags != 20 || r.MaxTagChars != 64 || r.MaxTagColours != 200 || r.MaxTagColourChars != 16 {
		t.Errorf("protocol: %+v", r)
	}
}

// The server takes more answered link offers, and longer fingerprints, than the apps keep (50 of 12), so a later app can
// keep more without a server release.
func TestLinkOfferLimits(t *testing.T) {
	r := Protocol.Records
	if r.MaxLinkOffers != 100 || r.MaxLinkOfferChars != 32 {
		t.Errorf("protocol: %+v", r)
	}
}

// The server takes a longer line on where to start than the apps write (200), so a later app can allow more without a
// server release.
func TestStartWithLimit(t *testing.T) {
	if r := Protocol.Records; r.MaxStartWithChars != 300 {
		t.Errorf("protocol: %+v", r)
	}
}

// A list, like attachments.contentTypes, needs at least one entry, and each entry a value.
func TestListsAreNeverEmpty(t *testing.T) {
	type lists struct {
		Types []string `yaml:"types"`
	}
	if got := positive(reflect.ValueOf(lists{}), "attachments."); !slices.Equal(got, []string{"attachments.types must list at least one"}) {
		t.Errorf("an empty list: %q", got)
	}
	if got := positive(reflect.ValueOf(lists{[]string{"text/csv", ""}}), ""); !slices.Equal(got, []string{"types[1] must be set"}) {
		t.Errorf("an empty entry: %q", got)
	}
	// Unless it says empty is a choice, as paging.alarms does where nothing pages. Its entries still need values.
	type optional struct {
		Alarms []string `yaml:"alarms" empty:"allowed"`
	}
	if got := positive(reflect.ValueOf(optional{[]string{}}), ""); len(got) != 0 {
		t.Errorf("an empty list that may be: %q", got)
	}
	if got := positive(reflect.ValueOf(optional{[]string{""}}), "paging."); !slices.Equal(got, []string{"paging.alarms[0] must be set"}) {
		t.Errorf("an empty entry in a list that may be empty: %q", got)
	}
}

// CI's check that app.gen.ts was regenerated after the YAML changed.
func TestTypeScriptIsCurrent(t *testing.T) {
	want, err := TypeScript()
	if err != nil {
		t.Fatal(err)
	}
	got, err := os.ReadFile("app.gen.ts")
	if err != nil {
		t.Fatal(err)
	}
	if !bytes.Equal(got, want) {
		t.Fatal("app.gen.ts is out of date: run go generate in config/")
	}
}
