// Package totals adds up a day of what the apps report (internal/api/telemetry.go), once it's over: how many devices were
// active, which versions they ran, how their updates went and which milestones they reached. The reports are kept for a
// month and the totals for 13, in a log group of their own, so a total holds no account, no device id and no word an app
// made up. See docs/performance.md, Daily totals.
//
// They're log lines rather than CloudWatch metrics because CloudWatch keeps every metric for 15 months, and nothing can
// shorten that.
package totals

import (
	"cmp"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"maps"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/service/cloudwatchlogs"
	"github.com/aws/aws-sdk-go-v2/service/cloudwatchlogs/types"
)

const (
	// Stream is the log stream the totals go to, which the stack makes.
	Stream = "totals"
	// newestVersions is how many versions are named for each platform. The rest are added up as "older".
	newestVersions = 3
	pollEvery      = time.Second
)

var (
	platforms = []string{"desktop", "mobile", "web"}
	// The states a check can end in (UpdateStatus in frontend/src/core/updates.ts).
	outcomes   = []string{"current", "ready", "needs-app", "app-downloading", "app-ready", "failed"}
	milestones = []string{"app.setup.finished", "app.task.first", "app.week.planned", "app.inbox.emptied", "app.stretch.planned"}
	// A bundle's version ends in its commit, shortened: too short to be a device's id.
	version = regexp.MustCompile(`^\d+\.\d+\.\d+-[0-9a-f]{7,12}$`)
)

// reports are the day's lines from the apps, but for the integration suites' users, whose lines the API marks.
const reports = "filter msg = \"client_event\" and not ispresent(client) and ispresent(`device.id`)"

// Each device once, by the version it ran last. Any report counts, since a heartbeat comes only every 5 minutes and a
// phone is often open for less.
const devicesQuery = reports + "\n| stats latest(`service.version`) as version, latest(build) as release by `device.id`, `app.platform`" +
	"\n| stats count(*) as devices, max(release) as newest by `app.platform`, version" +
	"\n| sort newest desc\n| limit 10000"

func eventsQuery() string {
	names := append([]string{"app.update.check", "app.update.rollback", "app.update.installed"}, milestones...)
	return reports + "\n| filter event in [\"" + strings.Join(names, `", "`) + "\"]" +
		"\n| stats count_distinct(`device.id`) as devices, count(*) as times by event, `app.platform`, `app.update.outcome`\n| limit 10000"
}

// Logs is what the job needs of CloudWatch Logs.
type Logs interface {
	StartQuery(context.Context, *cloudwatchlogs.StartQueryInput, ...func(*cloudwatchlogs.Options)) (*cloudwatchlogs.StartQueryOutput, error)
	GetQueryResults(context.Context, *cloudwatchlogs.GetQueryResultsInput, ...func(*cloudwatchlogs.Options)) (*cloudwatchlogs.GetQueryResultsOutput, error)
	PutLogEvents(context.Context, *cloudwatchlogs.PutLogEventsInput, ...func(*cloudwatchlogs.Options)) (*cloudwatchlogs.PutLogEventsOutput, error)
}

// Job reads the reports in one log group and writes their totals to another.
type Job struct {
	Logs     Logs
	From, To string
	Now      func() time.Time
	// Wait sleeps between looks at a query's results. Nil sleeps for real.
	Wait func(context.Context, time.Duration) error
}

// line is one total: a count of devices, and of times where that can be more, by what the other fields name.
type line struct {
	Day       string `json:"day"`
	Total     string `json:"total"`
	Platform  string `json:"platform"`
	Version   string `json:"version,omitempty"`
	Outcome   string `json:"outcome,omitempty"`
	Milestone string `json:"milestone,omitempty"`
	Devices   int    `json:"devices"`
	Times     int    `json:"times,omitempty"`
}

// Run writes the totals of a day, as 2026-12-25 or "yesterday", in UTC, and says how many lines. Another run for the same
// day writes them again rather than adding to them, so whatever reads them takes each total's largest.
func (j *Job) Run(ctx context.Context, day string) (int, error) {
	today := j.Now().UTC().Truncate(24 * time.Hour)
	start := today.AddDate(0, 0, -1)
	if day != "yesterday" {
		var err error
		if start, err = time.Parse(time.DateOnly, day); err != nil {
			return 0, fmt.Errorf("totals: %w", err)
		}
	}
	if !start.Before(today) {
		return 0, fmt.Errorf("totals: %s isn't over", day)
	}
	devices, err := j.query(ctx, start, devicesQuery)
	if err != nil {
		return 0, err
	}
	events, err := j.query(ctx, start, eventsQuery())
	if err != nil {
		return 0, err
	}
	lines := append(deviceLines(devices), eventLines(events)...)
	return len(lines), j.write(ctx, start, lines)
}

func deviceLines(rows []map[string]string) []line {
	active, versions := map[string]int{}, map[line]int{}
	for _, platform := range platforms {
		active[platform] = 0
	}
	named := map[string]int{}
	// Newest first.
	for _, row := range rows {
		platform, count := known(platforms, row["app.platform"]), number(row["devices"])
		active[platform] += count
		name := "older"
		if version.MatchString(row["version"]) && named[platform] < newestVersions {
			name = row["version"]
			named[platform]++
		}
		versions[line{Total: "versions", Platform: platform, Version: name}] += count
	}
	var out []line
	for _, platform := range slices.Sorted(maps.Keys(active)) {
		out = append(out, line{Total: "devices", Platform: platform, Devices: active[platform]})
	}
	for key, count := range versions {
		key.Devices = count
		out = append(out, key)
	}
	slices.SortFunc(out[len(active):], byName)
	return out
}

func eventLines(rows []map[string]string) []line {
	counts := map[line][2]int{}
	for _, row := range rows {
		key := line{Total: "updates", Platform: known(platforms, row["app.platform"])}
		switch event := row["event"]; event {
		case "app.update.check":
			key.Outcome = known(outcomes, row["app.update.outcome"])
		case "app.update.rollback":
			key.Outcome = "rolled-back"
		case "app.update.installed":
			key.Outcome = "installed"
		default:
			key.Total, key.Milestone = "milestones", known(milestones, event)
		}
		sum := counts[key]
		counts[key] = [2]int{sum[0] + number(row["devices"]), sum[1] + number(row["times"])}
	}
	var out []line
	for key, count := range counts {
		key.Devices, key.Times = count[0], count[1]
		out = append(out, key)
	}
	slices.SortFunc(out, byName)
	return out
}

// byName puts updates before milestones, then goes by platform and what's counted.
func byName(a, b line) int {
	return cmp.Or(-cmp.Compare(a.Total, b.Total), cmp.Compare(a.Platform, b.Platform), cmp.Compare(a.Version+a.Outcome+a.Milestone, b.Version+b.Outcome+b.Milestone))
}

func known(names []string, name string) string {
	if slices.Contains(names, name) {
		return name
	}
	return "other"
}

func number(value string) int {
	n, _ := strconv.Atoi(value)
	return n
}

// query runs one Logs Insights query over the day's reports and returns its rows.
func (j *Job) query(ctx context.Context, start time.Time, query string) ([]map[string]string, error) {
	started, err := j.Logs.StartQuery(ctx, &cloudwatchlogs.StartQueryInput{
		LogGroupName: aws.String(j.From),
		StartTime:    aws.Int64(start.Unix()),
		// In whole seconds, so ending on the day's last would leave out most of it. The next midnight is inclusive, which
		// counts a report from that very instant in both days.
		EndTime:     aws.Int64(start.AddDate(0, 0, 1).Unix()),
		QueryString: aws.String(query),
	})
	if err != nil {
		return nil, fmt.Errorf("totals: start query: %w", err)
	}
	for {
		out, err := j.Logs.GetQueryResults(ctx, &cloudwatchlogs.GetQueryResultsInput{QueryId: started.QueryId})
		if err != nil {
			return nil, fmt.Errorf("totals: query results: %w", err)
		}
		switch out.Status {
		case types.QueryStatusComplete:
			rows := make([]map[string]string, len(out.Results))
			for i, fields := range out.Results {
				rows[i] = map[string]string{}
				for _, field := range fields {
					rows[i][aws.ToString(field.Field)] = aws.ToString(field.Value)
				}
			}
			return rows, nil
		case types.QueryStatusScheduled, types.QueryStatusRunning:
			if err := j.wait(ctx); err != nil {
				return nil, fmt.Errorf("totals: query: %w", err)
			}
		default:
			return nil, fmt.Errorf("totals: query ended %s", out.Status)
		}
	}
}

func (j *Job) wait(ctx context.Context) error {
	if j.Wait != nil {
		return j.Wait(ctx, pollEvery)
	}
	select {
	case <-ctx.Done():
		return ctx.Err()
	case <-time.After(pollEvery):
		return nil
	}
}

// write puts the lines in the totals' log group, dated the day they're of.
func (j *Job) write(ctx context.Context, start time.Time, lines []line) error {
	events := make([]types.InputLogEvent, len(lines))
	for i, l := range lines {
		l.Day = start.Format(time.DateOnly)
		message, err := json.Marshal(l)
		if err != nil {
			return fmt.Errorf("totals: %w", err)
		}
		events[i] = types.InputLogEvent{Timestamp: aws.Int64(start.UnixMilli()), Message: aws.String(string(message))}
	}
	out, err := j.Logs.PutLogEvents(ctx, &cloudwatchlogs.PutLogEventsInput{LogGroupName: aws.String(j.To), LogStreamName: aws.String(Stream), LogEvents: events})
	if err != nil {
		return fmt.Errorf("totals: write: %w", err)
	}
	if out.RejectedLogEventsInfo != nil {
		return errors.New("totals: CloudWatch dropped the lines: it takes none over 14 days old")
	}
	return nil
}
