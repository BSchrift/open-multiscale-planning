package totals

import (
	"context"
	"encoding/json"
	"errors"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/service/cloudwatchlogs"
	"github.com/aws/aws-sdk-go-v2/service/cloudwatchlogs/types"
)

// logs answers each query with the rows given for it, in the order the queries start, once it has said Running.
type logs struct {
	rows     [][]map[string]string
	status   types.QueryStatus
	rejected *types.RejectedLogEventsInfo

	started []*cloudwatchlogs.StartQueryInput
	asked   map[string]int
	put     []*cloudwatchlogs.PutLogEventsInput
}

func (l *logs) StartQuery(_ context.Context, in *cloudwatchlogs.StartQueryInput, _ ...func(*cloudwatchlogs.Options)) (*cloudwatchlogs.StartQueryOutput, error) {
	l.started = append(l.started, in)
	return &cloudwatchlogs.StartQueryOutput{QueryId: aws.String(string(rune('a' + len(l.started) - 1)))}, nil
}

func (l *logs) GetQueryResults(_ context.Context, in *cloudwatchlogs.GetQueryResultsInput, _ ...func(*cloudwatchlogs.Options)) (*cloudwatchlogs.GetQueryResultsOutput, error) {
	if l.asked == nil {
		l.asked = map[string]int{}
	}
	id := aws.ToString(in.QueryId)
	if l.asked[id]++; l.asked[id] == 1 {
		return &cloudwatchlogs.GetQueryResultsOutput{Status: types.QueryStatusRunning}, nil
	}
	out := &cloudwatchlogs.GetQueryResultsOutput{Status: l.status}
	if out.Status == "" {
		out.Status = types.QueryStatusComplete
	}
	if n := int(id[0] - 'a'); n < len(l.rows) {
		for _, row := range l.rows[n] {
			var fields []types.ResultField
			for name, value := range row {
				fields = append(fields, types.ResultField{Field: aws.String(name), Value: aws.String(value)})
			}
			out.Results = append(out.Results, fields)
		}
	}
	return out, nil
}

func (l *logs) PutLogEvents(_ context.Context, in *cloudwatchlogs.PutLogEventsInput, _ ...func(*cloudwatchlogs.Options)) (*cloudwatchlogs.PutLogEventsOutput, error) {
	l.put = append(l.put, in)
	return &cloudwatchlogs.PutLogEventsOutput{RejectedLogEventsInfo: l.rejected}, nil
}

func job(l *logs) *Job {
	return &Job{
		Logs: l, From: "api", To: "totals",
		Now:  func() time.Time { return time.Date(2026, 12, 26, 9, 0, 0, 0, time.UTC) },
		Wait: func(context.Context, time.Duration) error { return nil },
	}
}

func messages(l *logs) []string {
	var out []string
	for _, put := range l.put {
		for _, event := range put.LogEvents {
			out = append(out, aws.ToString(event.Message))
		}
	}
	return out
}

func TestAddsUpTheDay(t *testing.T) {
	l := &logs{rows: [][]map[string]string{
		{
			{"app.platform": "mobile", "version": "0.1.0-eeeeeee", "devices": "2", "newest": "500"},
			{"app.platform": "web", "version": "0.1.0-eeeeeee", "devices": "4", "newest": "500"},
			{"app.platform": "mobile", "version": "0.1.0-ddddddd", "devices": "5", "newest": "400"},
			{"app.platform": "mobile", "version": "0.1.0-ccccccc", "devices": "1", "newest": "300"},
			{"app.platform": "mobile", "version": "0.1.0-bbbbbbb", "devices": "3", "newest": "200"},
			{"app.platform": "mobile", "version": "0.1.0-aaaaaaa", "devices": "1", "newest": "100"},
		},
		{
			{"event": "app.update.check", "app.platform": "mobile", "app.update.outcome": "ready", "devices": "2", "times": "3"},
			{"event": "app.update.rollback", "app.platform": "desktop", "devices": "1", "times": "1"},
			{"event": "app.update.installed", "app.platform": "desktop", "devices": "2", "times": "2"},
			{"event": "app.week.planned", "app.platform": "web", "devices": "3", "times": "4"},
		},
	}}
	n, err := job(l).Run(context.Background(), "yesterday")
	if err != nil {
		t.Fatal(err)
	}
	want := []string{
		`{"day":"2026-12-25","total":"devices","platform":"desktop","devices":0}`,
		`{"day":"2026-12-25","total":"devices","platform":"mobile","devices":12}`,
		`{"day":"2026-12-25","total":"devices","platform":"web","devices":4}`,
		`{"day":"2026-12-25","total":"versions","platform":"mobile","version":"0.1.0-ccccccc","devices":1}`,
		`{"day":"2026-12-25","total":"versions","platform":"mobile","version":"0.1.0-ddddddd","devices":5}`,
		`{"day":"2026-12-25","total":"versions","platform":"mobile","version":"0.1.0-eeeeeee","devices":2}`,
		`{"day":"2026-12-25","total":"versions","platform":"mobile","version":"older","devices":4}`,
		`{"day":"2026-12-25","total":"versions","platform":"web","version":"0.1.0-eeeeeee","devices":4}`,
		`{"day":"2026-12-25","total":"updates","platform":"desktop","outcome":"installed","devices":2,"times":2}`,
		`{"day":"2026-12-25","total":"updates","platform":"desktop","outcome":"rolled-back","devices":1,"times":1}`,
		`{"day":"2026-12-25","total":"updates","platform":"mobile","outcome":"ready","devices":2,"times":3}`,
		`{"day":"2026-12-25","total":"milestones","platform":"web","milestone":"app.week.planned","devices":3,"times":4}`,
	}
	if got := messages(l); !slices.Equal(got, want) || n != len(want) {
		t.Fatalf("%d lines:\n%s", n, strings.Join(got, "\n"))
	}
	day := time.Date(2026, 12, 25, 0, 0, 0, 0, time.UTC)
	for _, q := range l.started {
		if aws.ToString(q.LogGroupName) != "api" || aws.ToInt64(q.StartTime) != day.Unix() || aws.ToInt64(q.EndTime) != day.AddDate(0, 0, 1).Unix() {
			t.Errorf("queried %s from %d to %d", aws.ToString(q.LogGroupName), aws.ToInt64(q.StartTime), aws.ToInt64(q.EndTime))
		}
		// The suites' users, whose lines the API marks (internal/api/telemetry.go).
		if !strings.Contains(aws.ToString(q.QueryString), "not ispresent(client)") {
			t.Errorf("counts the test users: %s", aws.ToString(q.QueryString))
		}
	}
	for _, put := range l.put {
		if aws.ToString(put.LogGroupName) != "totals" || aws.ToString(put.LogStreamName) != Stream {
			t.Errorf("wrote to %s %s", aws.ToString(put.LogGroupName), aws.ToString(put.LogStreamName))
		}
		for _, event := range put.LogEvents {
			if aws.ToInt64(event.Timestamp) != day.UnixMilli() {
				t.Errorf("dated %d", aws.ToInt64(event.Timestamp))
			}
		}
	}
}

// An app can send any short word, so a total names only what these list: nothing that came from one device is kept.
func TestKeepsNoWordItDoesNotKnow(t *testing.T) {
	const device = "9d2f7c1e-0000-4000-8000-123456789abc"
	l := &logs{rows: [][]map[string]string{
		{{"app.platform": device, "version": device, "devices": "1", "newest": "900"}, {"app.platform": "web", "version": device, "devices": "1", "newest": "900"}},
		{{"event": "app.update.check", "app.platform": "web", "app.update.outcome": device, "devices": "1", "times": "1"}},
	}}
	if _, err := job(l).Run(context.Background(), "2026-12-24"); err != nil {
		t.Fatal(err)
	}
	got := strings.Join(messages(l), "\n")
	if strings.Contains(got, device) {
		t.Fatalf("kept a device's id:\n%s", got)
	}
	for _, want := range []string{`"platform":"other"`, `"version":"older"`, `"outcome":"other"`, `"day":"2026-12-24"`} {
		if !strings.Contains(got, want) {
			t.Errorf("no %s:\n%s", want, got)
		}
	}
}

func TestRefusesADayThatIsNotOver(t *testing.T) {
	for _, day := range []string{"2026-12-26", "2026-12-27", "today", ""} {
		l := &logs{}
		if _, err := job(l).Run(context.Background(), day); err == nil || len(l.started) > 0 {
			t.Errorf("%q: %v", day, err)
		}
	}
}

func TestFailsRatherThanWriteLessThanTheDay(t *testing.T) {
	for _, status := range []types.QueryStatus{types.QueryStatusFailed, types.QueryStatusTimeout, types.QueryStatusCancelled, types.QueryStatusUnknown} {
		l := &logs{status: status}
		if _, err := job(l).Run(context.Background(), "yesterday"); err == nil || len(l.put) > 0 {
			t.Errorf("%s: %v, %d writes", status, err, len(l.put))
		}
	}
	// CloudWatch answers a write over 14 days late with success, and drops it.
	l := &logs{rejected: &types.RejectedLogEventsInfo{TooOldLogEventEndIndex: aws.Int32(1)}}
	if _, err := job(l).Run(context.Background(), "2026-12-01"); err == nil {
		t.Error("no error for a day CloudWatch dropped")
	}
	// A query still running when the function is about to stop.
	stopped := errors.New("out of time")
	j := job(&logs{})
	j.Wait = func(context.Context, time.Duration) error { return stopped }
	if _, err := j.Run(context.Background(), "yesterday"); !errors.Is(err, stopped) {
		t.Errorf("%v", err)
	}
}

func TestLinesAreJSONTheDashboardReads(t *testing.T) {
	l := &logs{}
	if _, err := job(l).Run(context.Background(), "yesterday"); err != nil {
		t.Fatal(err)
	}
	// A day with nothing to report still has each platform's 0, which tells it from a night that never ran.
	got := messages(l)
	if len(got) != 3 {
		t.Fatalf("%q", got)
	}
	for _, message := range got {
		var line map[string]any
		if err := json.Unmarshal([]byte(message), &line); err != nil || line["devices"] != float64(0) {
			t.Errorf("%s: %v", message, err)
		}
	}
}
