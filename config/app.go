package config

// The app's own settings: protocol.yaml, the limits and formats the server and every app share, and env/<name>.yaml,
// each environment's settings. Unlike a deployment's YAML, they're public and built in. Go embeds them and checks them
// as the package loads, so a binary with a bad value stops at start, and go generate copies them to app.gen.ts, so
// TypeScript never parses them.

import (
	"bytes"
	"embed"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"path"
	"reflect"
	"regexp"
	"slices"
	"strings"
	"unicode/utf8"

	"go.yaml.in/yaml/v3"
)

//go:generate go run ./cmd/gen

//go:embed protocol.yaml env/*.yaml
var builtIn embed.FS

// Protocol is protocol.yaml.
var Protocol, envs = mustLoad(builtIn)

// The environments, each with its own file in env/.
var envNames = []string{"local", "staging", "prod"}

// EnvConfig is one environment's settings.
type EnvConfig struct {
	Stack       Stack            `yaml:"stack" json:"stack"`
	Attachments AttachmentQuotas `yaml:"attachments" json:"attachments"`
	API         APILimits        `yaml:"api" json:"api"`
	Calendar    CalendarSettings `yaml:"calendar" json:"calendar"`
	Paging      Paging           `yaml:"paging" json:"paging"`
}

// Paging is which of the stack's alarms page someone, through the central pager whose bus the private config names.
// The rest only email.
type Paging struct {
	// Alarms are the alarms that page, by their ids in the stack. Empty where none do.
	Alarms []string `yaml:"alarms" json:"alarms" empty:"allowed"`
}

// CalendarSettings is how the calendar worker learns that a Google calendar changed.
type CalendarSettings struct {
	// Push is off, shadow or on. Off: the worker reads every calendar on its schedule, as it always has. Shadow: Google
	// also tells the webhook when a calendar changes, and the worker reads it then, but the schedule still reads
	// everything and counts the changes no notification reported. On: the worker reads a calendar when Google says it
	// changed, and the schedule only renews Google's channels. docs/releasing.md has the rollout and the resync.
	Push string `yaml:"push" json:"push"`
}

var calendarPushModes = []string{"off", "shadow", "on"}

// check is what positive can't see: a mode the worker doesn't know.
func (c CalendarSettings) check() []string {
	if !slices.Contains(calendarPushModes, c.Push) {
		return []string{fmt.Sprintf("calendar.push is %q, but it is off, shadow or on", c.Push)}
	}
	return nil
}

// Stack is how the environment's AWS stack is deployed.
type Stack struct {
	TerminationProtection bool `yaml:"terminationProtection" json:"terminationProtection"`
	CanaryPercent         int  `yaml:"canaryPercent" json:"canaryPercent"`
	CanaryMinutes         int  `yaml:"canaryMinutes" json:"canaryMinutes"`
	// ThrottleReleaseAlarm is whether DynamoDB throttling the API's requests stops and rolls back a release.
	ThrottleReleaseAlarm bool `yaml:"throttleReleaseAlarm" json:"throttleReleaseAlarm"`
	// PerformanceDashboard is whether the stack has the performance KPIs' dashboard, and lets the release role publish
	// CI's results to it.
	PerformanceDashboard bool `yaml:"performanceDashboard" json:"performanceDashboard"`
}

// check is what positive can't see: the limits CodeDeploy and CloudFormation put on a Lambda canary.
func (s Stack) check() []string {
	var problems []string
	if s.CanaryPercent > maxCanaryPercent {
		problems = append(problems, fmt.Sprintf("stack.canaryPercent is %d, but CodeDeploy shifts at most %d%% in one step", s.CanaryPercent, maxCanaryPercent))
	}
	if s.CanaryMinutes > maxCanaryMinutes {
		problems = append(problems, fmt.Sprintf("stack.canaryMinutes is %d, but CloudFormation stops waiting for the alias after about 2 hours, so it can be at most %d", s.CanaryMinutes, maxCanaryMinutes))
	}
	return problems
}

// APILimits is how much each person's devices may ask of the API, all of them together.
type APILimits struct {
	// RequestsPerHour counts every request to a signed-in route.
	RequestsPerHour int `yaml:"requestsPerHour" json:"requestsPerHour"`
	// SyncBytesPerDay counts the bodies of the /sync requests that carry changes, by the UTC day.
	SyncBytesPerDay int `yaml:"syncBytesPerDay" json:"syncBytesPerDay"`
}

// check is what positive can't see: a day that no full /sync request fits in.
func (a APILimits) check(sync Sync) []string {
	if a.SyncBytesPerDay < sync.MaxBodyBytes {
		return []string{fmt.Sprintf("api.syncBytesPerDay is %d, under the %d bytes one /sync request may take", a.SyncBytesPerDay, sync.MaxBodyBytes)}
	}
	return nil
}

// AttachmentQuotas is how much each person may store and move, in bytes and counts.
type AttachmentQuotas struct {
	DefaultQuotaBytes    int `yaml:"defaultQuotaBytes" json:"defaultQuotaBytes"`
	UploadsPerHour       int `yaml:"uploadsPerHour" json:"uploadsPerHour"`
	DownloadBytesPerHour int `yaml:"downloadBytesPerHour" json:"downloadBytesPerHour"`
}

// check is what positive can't see: a quota or an hour's downloads that no file fits in.
func (q AttachmentQuotas) check(files Attachments) []string {
	var problems []string
	if q.DefaultQuotaBytes < files.MaxFileBytes {
		problems = append(problems, fmt.Sprintf("attachments.defaultQuotaBytes is %d, under the %d bytes one file may take", q.DefaultQuotaBytes, files.MaxFileBytes))
	}
	if q.DownloadBytesPerHour < files.MaxFileBytes {
		problems = append(problems, fmt.Sprintf("attachments.downloadBytesPerHour is %d, under the %d bytes one file may take", q.DownloadBytesPerHour, files.MaxFileBytes))
	}
	return problems
}

// ForEnv is an environment's settings, by its name. Any other name is an error, so a Lambda given a wrong ENV_NAME
// stops at start.
func ForEnv(name string) (EnvConfig, error) {
	env, ok := envs[name]
	if !ok {
		return EnvConfig{}, fmt.Errorf("config: no environment %q: use local, staging or prod", name)
	}
	return env, nil
}

type ProtocolConfig struct {
	Sync        Sync         `yaml:"sync" json:"sync"`
	Records     Records      `yaml:"records" json:"records"`
	Clock       Clock        `yaml:"clock" json:"clock"`
	Telemetry   Telemetry    `yaml:"telemetry" json:"telemetry"`
	Attachments Attachments  `yaml:"attachments" json:"attachments"`
	Account     AccountRules `yaml:"account" json:"account"`
}

// AccountRules is what the server and the apps agree on about deleting an account.
type AccountRules struct {
	MaxSignInAgeMinutes int `yaml:"maxSignInAgeMinutes" json:"maxSignInAgeMinutes"`
}

// Sync is the sync API's limits.
type Sync struct {
	MaxChanges         int `yaml:"maxChanges" json:"maxChanges"`
	MaxRecordBytes     int `yaml:"maxRecordBytes" json:"maxRecordBytes"`
	MergedRoomBytes    int `yaml:"mergedRoomBytes" json:"mergedRoomBytes"`
	ClientBatchBytes   int `yaml:"clientBatchBytes" json:"clientBatchBytes"`
	MaxBodyBytes       int `yaml:"maxBodyBytes" json:"maxBodyBytes"`
	MaxClockAheadHours int `yaml:"maxClockAheadHours" json:"maxClockAheadHours"`
}

type Records struct {
	IDPattern         string `yaml:"idPattern" json:"idPattern"`
	MaxNotesChars     int    `yaml:"maxNotesChars" json:"maxNotesChars"`
	MaxTitleChars     int    `yaml:"maxTitleChars" json:"maxTitleChars"`
	MaxTags           int    `yaml:"maxTags" json:"maxTags"`
	MaxTagChars       int    `yaml:"maxTagChars" json:"maxTagChars"`
	MaxTagColours     int    `yaml:"maxTagColours" json:"maxTagColours"`
	MaxTagColourChars int    `yaml:"maxTagColourChars" json:"maxTagColourChars"`
	MaxLinkOffers     int    `yaml:"maxLinkOffers" json:"maxLinkOffers"`
	MaxLinkOfferChars int    `yaml:"maxLinkOfferChars" json:"maxLinkOfferChars"`
}

// Clock is the format of a field's clock.
type Clock struct {
	Pattern    string `yaml:"pattern" json:"pattern"`
	MaxCounter int    `yaml:"maxCounter" json:"maxCounter"`
}

type Telemetry struct {
	MaxBatchEvents int `yaml:"maxBatchEvents" json:"maxBatchEvents"`
}

// Attachments is what the server and the apps agree on about photos and files on tasks.
type Attachments struct {
	MaxFileBytes      int      `yaml:"maxFileBytes" json:"maxFileBytes"`
	MaxPerTask        int      `yaml:"maxPerTask" json:"maxPerTask"`
	MaxIDsPerDownload int      `yaml:"maxIdsPerDownload" json:"maxIdsPerDownload"`
	ContentTypes      []string `yaml:"contentTypes" json:"contentTypes"`
}

const (
	// A sync request's changes and the user's counter are written in one DynamoDB transaction, of 100 actions at most.
	transactionActions = 100
	// Lambda refuses a request over 6 MB before any code runs, and the event around the body takes some of that.
	lambdaRequestBytes = 6 << 20
	eventRoomBytes     = 256 << 10
	// CodeDeploy shifts at most 99% in one step. It would wait 2,880 minutes, but CloudFormation stops waiting for a Lambda
	// alias's deployment after about 2 hours and rolls the stack back: every prod release with a day's canary did, on
	// 2026-11-09. The check before traffic and the last shift need some of those 2 hours too.
	maxCanaryPercent = 99
	maxCanaryMinutes = 100
	// What a record's other fields and every field's clock take beside its longest values: several times a note's.
	recordRoomBytes = 4 << 10
	// A tag's or a link offer's quotes and comma in a list, and a picked colour's quotes, colon and comma in a map.
	tagJSONBytes    = len(`"",`)
	colourJSONBytes = len(`"":"",`)
	// The most one S3 PUT takes, and the most keys one DynamoDB batch read takes.
	maxPutBytes   = 5 << 30
	batchReadKeys = 100
)

// mediaType is a content type with no parameters, as an attachment's record names it.
var mediaType = regexp.MustCompile(`^[a-z0-9][a-z0-9.+-]*/[a-z0-9][a-z0-9.+-]*$`)

func (p ProtocolConfig) check() []string {
	s := p.Sync
	var problems []string
	if s.MaxChanges > transactionActions-1 {
		problems = append(problems, fmt.Sprintf("sync.maxChanges is %d, but the changes and the counter share one transaction of %d actions", s.MaxChanges, transactionActions))
	}
	if batch := s.ClientBatchBytes + s.MaxRecordBytes + s.MergedRoomBytes; s.MaxBodyBytes < batch {
		problems = append(problems, fmt.Sprintf("sync.maxBodyBytes is %d, but a device's request reaches clientBatchBytes, maxRecordBytes and mergedRoomBytes together, %d", s.MaxBodyBytes, batch))
	}
	if s.MaxBodyBytes > lambdaRequestBytes-eventRoomBytes {
		problems = append(problems, fmt.Sprintf("sync.maxBodyBytes is %d, leaving the request no room under Lambda's %d", s.MaxBodyBytes, lambdaRequestBytes))
	}
	// A character takes up to 4 bytes in UTF-8, and the record's other fields need room beside a full description.
	if notes := p.Records.MaxNotesChars * utf8.UTFMax; notes > s.MaxRecordBytes*4/5 {
		problems = append(problems, fmt.Sprintf("records.maxNotesChars is %d, but at 4 bytes a character that leaves a record under a fifth of sync.maxRecordBytes, %d, for its other fields", p.Records.MaxNotesChars, s.MaxRecordBytes))
	}
	// A task or a note at every limit still fits a record, its other fields beside it. A title is cut at maxTitleChars,
	// by the server for a note and by the apps for a task. Only a task has link offers, whose fingerprints are ASCII, a
	// byte a character, so a task at its limits is the larger.
	r := p.Records
	if task := (r.MaxTitleChars+r.MaxNotesChars+r.MaxTags*r.MaxTagChars)*utf8.UTFMax + r.MaxTags*tagJSONBytes + r.MaxLinkOffers*(r.MaxLinkOfferChars+tagJSONBytes); task > s.MaxRecordBytes-recordRoomBytes {
		problems = append(problems, fmt.Sprintf("a task at records.maxTitleChars, maxNotesChars, maxTags of maxTagChars and maxLinkOffers of maxLinkOfferChars takes %d bytes, leaving under %d of sync.maxRecordBytes, %d, for its other fields", task, recordRoomBytes, s.MaxRecordBytes))
	}
	// Every colour picked leaves a third of the settings record for its availability, reminders and plans.
	if colours := r.MaxTagColours * ((r.MaxTagChars+r.MaxTagColourChars)*utf8.UTFMax + colourJSONBytes); colours > s.MaxRecordBytes*2/3 {
		problems = append(problems, fmt.Sprintf("records.maxTagColours is %d, but that many picked colours take %d bytes, leaving under a third of sync.maxRecordBytes, %d, for the settings record's other fields", r.MaxTagColours, colours, s.MaxRecordBytes))
	}
	if _, err := regexp.Compile(p.Records.IDPattern); err != nil {
		problems = append(problems, fmt.Sprintf("records.idPattern doesn't compile: %v", err))
	}
	// The apps read a clock's wall time, counter and device from its groups.
	if clock, err := regexp.Compile(p.Clock.Pattern); err != nil {
		problems = append(problems, fmt.Sprintf("clock.pattern doesn't compile: %v", err))
	} else if clock.NumSubexp() != 3 {
		problems = append(problems, fmt.Sprintf("clock.pattern has %d groups, not the 3 for wall time, counter and device", clock.NumSubexp()))
	}
	a := p.Attachments
	if a.MaxFileBytes > maxPutBytes {
		problems = append(problems, fmt.Sprintf("attachments.maxFileBytes is %d, but one S3 PUT takes at most %d", a.MaxFileBytes, maxPutBytes))
	}
	if a.MaxIDsPerDownload > batchReadKeys-1 {
		problems = append(problems, fmt.Sprintf("attachments.maxIdsPerDownload is %d, but the files and the rate counter share one batch read of %d keys", a.MaxIDsPerDownload, batchReadKeys))
	}
	seen := map[string]bool{}
	for _, kind := range a.ContentTypes {
		switch {
		case kind == "":
		case !mediaType.MatchString(kind):
			problems = append(problems, fmt.Sprintf("attachments.contentTypes has %q, which isn't a lowercase type/subtype with no parameters", kind))
		case seen[kind]:
			problems = append(problems, fmt.Sprintf("attachments.contentTypes has %q twice", kind))
		}
		seen[kind] = true
	}
	return problems
}

func mustLoad(fsys fs.FS) (ProtocolConfig, map[string]EnvConfig) {
	protocol, envs, err := load(fsys)
	if err != nil {
		panic(fmt.Sprintf("config: %v", err))
	}
	return protocol, envs
}

// load reads and checks every file, and lists every problem it finds in any of them.
func load(fsys fs.FS) (ProtocolConfig, map[string]EnvConfig, error) {
	var problems []error
	var protocol ProtocolConfig
	if err := read(fsys, "protocol.yaml", &protocol); err != nil {
		problems = append(problems, err)
	} else {
		for _, problem := range append(positive(reflect.ValueOf(protocol), ""), protocol.check()...) {
			problems = append(problems, fmt.Errorf("protocol.yaml: %s", problem))
		}
	}
	found, _ := fs.Glob(fsys, "env/*.yaml")
	for _, file := range found {
		if name := strings.TrimSuffix(path.Base(file), ".yaml"); !slices.Contains(envNames, name) {
			problems = append(problems, fmt.Errorf("%s is not an environment: they're local, staging and prod", file))
		}
	}
	envs := map[string]EnvConfig{}
	for _, name := range envNames {
		file := "env/" + name + ".yaml"
		var env EnvConfig
		err := read(fsys, file, &env)
		switch {
		case errors.Is(err, fs.ErrNotExist):
			problems = append(problems, fmt.Errorf("%s is missing: every environment has a complete file", file))
		case err != nil:
			problems = append(problems, err)
		default:
			found := append(append(positive(reflect.ValueOf(env), ""), env.Stack.check()...), env.Calendar.check()...)
			found = append(found, env.API.check(protocol.Sync)...)
			for _, problem := range append(found, env.Attachments.check(protocol.Attachments)...) {
				problems = append(problems, fmt.Errorf("%s: %s", file, problem))
			}
			envs[name] = env
		}
	}
	return protocol, envs, errors.Join(problems...)
}

// read decodes one file strictly: an unknown key fails, and so does a missing one, since nothing has a default.
func read(fsys fs.FS, path string, into any) error {
	raw, err := fs.ReadFile(fsys, path)
	if err != nil {
		return err
	}
	decoder := yaml.NewDecoder(bytes.NewReader(raw))
	decoder.KnownFields(true)
	if err := decoder.Decode(into); errors.Is(err, io.EOF) {
		return fmt.Errorf("%s is empty", path)
	} else if err != nil {
		return fmt.Errorf("%s: %w", path, err)
	}
	var doc yaml.Node
	if err := yaml.Unmarshal(raw, &doc); err != nil {
		return fmt.Errorf("%s: %w", path, err)
	}
	have := map[string]bool{}
	keys(&doc, "", have)
	var missing []string
	for _, key := range fields(reflect.TypeOf(into).Elem(), "") {
		if !have[key] {
			missing = append(missing, key)
		}
	}
	if len(missing) > 0 {
		return fmt.Errorf("%s is missing %s", path, strings.Join(missing, ", "))
	}
	return nil
}

// keys adds the dotted path of every key in a YAML document.
func keys(node *yaml.Node, prefix string, into map[string]bool) {
	if node.Kind == yaml.DocumentNode {
		for _, child := range node.Content {
			keys(child, prefix, into)
		}
		return
	}
	if node.Kind != yaml.MappingNode {
		return
	}
	for i := 0; i+1 < len(node.Content); i += 2 {
		key := prefix + node.Content[i].Value
		into[key] = true
		keys(node.Content[i+1], key+".", into)
	}
}

// fields is the dotted path of every value a struct holds, by its YAML names.
func fields(t reflect.Type, prefix string) []string {
	var out []string
	for i := range t.NumField() {
		field := t.Field(i)
		name := prefix + strings.Split(field.Tag.Get("yaml"), ",")[0]
		if field.Type.Kind() == reflect.Struct {
			out = append(out, fields(field.Type, name+".")...)
		} else {
			out = append(out, name)
		}
	}
	return out
}

// positive names every number that isn't above zero, every empty string and every empty list, but a list tagged
// empty:"allowed", where none is a choice. Every limit and count here needs a value.
func positive(v reflect.Value, prefix string) []string {
	var problems []string
	for i := range v.NumField() {
		name := prefix + strings.Split(v.Type().Field(i).Tag.Get("yaml"), ",")[0]
		switch field := v.Field(i); field.Kind() {
		case reflect.Struct:
			problems = append(problems, positive(field, name+".")...)
		case reflect.Int:
			if field.Int() <= 0 {
				problems = append(problems, name+" must be positive")
			}
		case reflect.String:
			if field.String() == "" {
				problems = append(problems, name+" must be set")
			}
		case reflect.Slice:
			if field.Len() == 0 && v.Type().Field(i).Tag.Get("empty") != "allowed" {
				problems = append(problems, name+" must list at least one")
			}
			for j := range field.Len() {
				if item := field.Index(j); item.Kind() == reflect.String && item.String() == "" {
					problems = append(problems, fmt.Sprintf("%s[%d] must be set", name, j))
				}
			}
		}
	}
	return problems
}

const header = `// Generated from protocol.yaml and env/*.yaml by go generate in config/, after Go checked them. Edit those, not
// this: see docs/config.md.
`

const forEnv = `
export type EnvName = keyof typeof envs;
export type EnvConfig = (typeof envs)[EnvName];

/** An environment's settings, by its name. Throws on any other name, so a build can't go ahead with none. */
export function forEnv(env: string): EnvConfig {
  if (!Object.hasOwn(envs, env)) throw new Error(` + "`No environment ${JSON.stringify(env)} in config/env: use local, staging or prod.`" + `);
  return envs[env as EnvName];
}
`

// TypeScript is app.gen.ts, the checked files as constants for the web app, the infrastructure and scripts.
func TypeScript() ([]byte, error) {
	var out bytes.Buffer
	out.WriteString(header)
	protocol, err := asJSON(Protocol, "")
	if err != nil {
		return nil, err
	}
	fmt.Fprintf(&out, "\nexport const protocol = %s as const;\n", protocol)
	out.WriteString("\nexport const envs = {\n")
	for _, name := range envNames {
		env, err := asJSON(envs[name], "  ")
		if err != nil {
			return nil, err
		}
		fmt.Fprintf(&out, "  %q: %s,\n", name, env)
	}
	out.WriteString("} as const;\n")
	out.WriteString(forEnv)
	return out.Bytes(), nil
}

func asJSON(value any, indent string) ([]byte, error) {
	var out bytes.Buffer
	encoder := json.NewEncoder(&out)
	encoder.SetEscapeHTML(false)
	encoder.SetIndent(indent, "  ")
	if err := encoder.Encode(value); err != nil {
		return nil, err
	}
	return bytes.TrimSuffix(out.Bytes(), []byte("\n")), nil
}
