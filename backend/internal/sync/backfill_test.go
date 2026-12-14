package sync_test

import (
	"bytes"
	"context"
	"log/slog"
	"strings"
	"testing"
	"time"

	"github.com/aws/aws-sdk-go-v2/service/dynamodb"

	msync "github.com/BSchrift/open-multiscale-planning/backend/internal/sync"
)

// beforeRetention writes records as the API did before retention shipped: a deleted one took no TTL attribute.
func beforeRetention(t *testing.T, s *msync.Store, user string, changes ...msync.Change) {
	t.Helper()
	old := &msync.Store{DB: s.DB, Table: s.Table}
	mustSync(t, old, user, 0, changes...)
}

func backfill(s *msync.Store, client msync.BackfillDB, now *time.Time, log *bytes.Buffer) *msync.Backfill {
	return &msync.Backfill{
		DB: client, Table: s.Table, Expiry: s.Expiry, Now: func() time.Time { return *now },
		Log: slog.New(slog.NewJSONHandler(log, nil)), Env: "test",
	}
}

func runBackfill(t *testing.T, b *msync.Backfill, dryRun bool) msync.BackfillStats {
	t.Helper()
	stats, err := b.Run(context.Background(), "req-1", dryRun)
	if err != nil {
		t.Fatal(err)
	}
	return stats
}

func TestBackfillGivesRecordsDeletedBeforeRetentionTheirTTL(t *testing.T) {
	s, cleanup, now, client := expiringStore(t)
	deletedAt := expiryNow.AddDate(0, -2, 0)
	c := fresh(deletedAt, "d1")
	beforeRetention(t, s, "abc",
		task("gone", msync.Fields{"title": {V: "Oil the hinges", C: c}, "deleted_at": {V: at(deletedAt), C: c}}),
		task("open", msync.Fields{"title": {V: "Sand the door", C: c}}),
		msync.Change{Type: "attachment", ID: "a1", Fields: msync.Fields{"task_id": {V: "gone", C: c}, "deleted_at": {V: at(deletedAt), C: c}}},
	)
	// Written since: it has its TTL already, which the backfill leaves as it is.
	recent := expiryNow.Add(-time.Hour)
	mustSync(t, s, "xyz", 0, task("recent", msync.Fields{"title": {V: "Paint", C: fresh(recent, "d2")}, "deleted_at": {V: at(recent), C: fresh(recent, "d2")}}))
	for _, sk := range []string{"rec#task#gone", "rec#attachment#a1"} {
		if _, ok := item(t, client, s.Table, "abc", sk)["expires_at"]; ok {
			t.Fatalf("%s has a TTL before the backfill", sk)
		}
	}
	recentTTL := num(t, item(t, client, s.Table, "xyz", "rec#task#recent")["expires_at"])

	var log bytes.Buffer
	b := backfill(s, client, now, &log)

	// A dry run counts what it would fill in and writes nothing.
	if got := runBackfill(t, b, true); got != (msync.BackfillStats{Found: 2}) {
		t.Fatalf("dry run %+v", got)
	}
	if _, ok := item(t, client, s.Table, "abc", "rec#task#gone")["expires_at"]; ok {
		t.Fatal("the dry run wrote a TTL")
	}

	if got := runBackfill(t, b, false); got != (msync.BackfillStats{Found: 2, Set: 2}) {
		t.Fatalf("run %+v", got)
	}
	want := deletedAt.AddDate(0, 0, 30).Unix()
	for _, sk := range []string{"rec#task#gone", "rec#attachment#a1"} {
		if got := num(t, item(t, client, s.Table, "abc", sk)["expires_at"]); got != want {
			t.Errorf("%s ttl %d, want %d", sk, got, want)
		}
	}
	if _, ok := item(t, client, s.Table, "abc", "rec#task#open")["expires_at"]; ok {
		t.Error("an open task took a TTL")
	}
	if got := num(t, item(t, client, s.Table, "xyz", "rec#task#recent")["expires_at"]); got != recentTTL {
		t.Errorf("recent ttl moved to %d", got)
	}

	// Idempotent: a second run finds nothing left to fill in.
	if got := runBackfill(t, b, false); got != (msync.BackfillStats{}) {
		t.Fatalf("second run %+v", got)
	}

	// Its log lines carry counts only: no user, record or title.
	for _, line := range strings.Split(strings.TrimSpace(log.String()), "\n") {
		if !strings.Contains(line, `"msg":"expiry_backfill"`) || strings.Contains(line, "abc") || strings.Contains(line, "gone") || strings.Contains(line, "hinges") {
			t.Errorf("log line %s", line)
		}
	}
	if !strings.Contains(log.String(), `"dry_run":true`) || !strings.Contains(log.String(), `"set":2`) {
		t.Errorf("log %s", log.String())
	}

	// Now the record goes as any other: the cleanup, standing in for TTL, removes both, the attachment's file with it.
	if stats := cleanUp(t, cleanup); stats.Marked != 1 {
		t.Fatalf("cleanup %+v", stats)
	}
	*now = now.Add(time.Minute)
	if stats := cleanUp(t, cleanup); stats.Removed != 2 {
		t.Fatalf("cleanup %+v", stats)
	}
}

// writeFirstDB pushes a change from Write ahead of the backfill's first update, as a device syncing mid-run would.
type writeFirstDB struct {
	msync.BackfillDB
	Write func()
}

func (d *writeFirstDB) UpdateItem(ctx context.Context, in *dynamodb.UpdateItemInput, opts ...func(*dynamodb.Options)) (*dynamodb.UpdateItemOutput, error) {
	if d.Write != nil {
		d.Write()
		d.Write = nil
	}
	return d.BackfillDB.UpdateItem(ctx, in, opts...)
}

func TestBackfillLeavesARecordWrittenAgainSinceItsScan(t *testing.T) {
	s, _, now, client := expiringStore(t)
	deletedAt := expiryNow.AddDate(0, -2, 0)
	c := fresh(deletedAt, "d1")
	beforeRetention(t, s, "abc", task("gone", msync.Fields{"title": {V: "Oil the hinges", C: c}, "deleted_at": {V: at(deletedAt), C: c}}))
	// Restored by an app from before retention, between the scan and the write: it's open again, so no expiry.
	restore := func() {
		beforeRetention(t, s, "abc", task("gone", msync.Fields{"deleted_at": {V: nil, C: fresh(expiryNow, "d1")}}))
	}
	var log bytes.Buffer
	b := backfill(s, &writeFirstDB{BackfillDB: client, Write: restore}, now, &log)
	if got := runBackfill(t, b, false); got != (msync.BackfillStats{Found: 1, Changed: 1}) {
		t.Fatalf("run %+v", got)
	}
	if _, ok := item(t, client, s.Table, "abc", "rec#task#gone")["expires_at"]; ok {
		t.Error("a restored record took the old deletion's TTL")
	}
}
