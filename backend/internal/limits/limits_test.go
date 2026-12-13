package limits_test

import (
	"context"
	stdsync "sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/BSchrift/open-multiscale-planning/backend/internal/fakes/dynamotest"
	"github.com/BSchrift/open-multiscale-planning/backend/internal/limits"
)

var start = time.Date(2030, 6, 1, 10, 20, 0, 0, time.UTC)

func newCounter(t *testing.T, now *time.Time) *limits.Counter {
	t.Helper()
	client, table := dynamotest.Table(t, "limits")
	return &limits.Counter{DB: client, Table: table, RequestsPerHour: 3, SyncBytesPerDay: 1000, Now: func() time.Time { return *now }}
}

func TestRequestsCountByTheHour(t *testing.T) {
	now := start
	c := newCounter(t, &now)
	ctx := context.Background()
	for i := 0; i < 3; i++ {
		if retry, err := c.Request(ctx, "abc"); err != nil || !retry.IsZero() {
			t.Fatalf("request %d: %v %v", i+1, retry, err)
		}
	}
	retry, err := c.Request(ctx, "abc")
	if err != nil || !retry.Equal(time.Date(2030, 6, 1, 11, 0, 0, 0, time.UTC)) {
		t.Fatalf("past the limit: %v %v", retry, err)
	}
	// Someone else's requests are their own.
	if retry, err := c.Request(ctx, "def"); err != nil || !retry.IsZero() {
		t.Fatalf("another person: %v %v", retry, err)
	}
	now = time.Date(2030, 6, 1, 11, 0, 0, 0, time.UTC)
	for i := 0; i < 3; i++ {
		if retry, err := c.Request(ctx, "abc"); err != nil || !retry.IsZero() {
			t.Fatalf("next hour, request %d: %v %v", i+1, retry, err)
		}
	}
	if retry, _ := c.Request(ctx, "abc"); retry.IsZero() {
		t.Fatal("the next hour took a fourth")
	}
	// A clock that goes back, as the local stack's can, starts that hour afresh.
	now = start
	if retry, err := c.Request(ctx, "abc"); err != nil || !retry.IsZero() {
		t.Fatalf("an earlier hour again: %v %v", retry, err)
	}
}

func TestSyncBytesCountByTheDay(t *testing.T) {
	now := start
	c := newCounter(t, &now)
	ctx := context.Background()
	if retry, err := c.SyncBytes(ctx, "abc", 600); err != nil || !retry.IsZero() {
		t.Fatalf("first: %v %v", retry, err)
	}
	if retry, err := c.SyncBytes(ctx, "abc", 400); err != nil || !retry.IsZero() {
		t.Fatalf("up to the limit: %v %v", retry, err)
	}
	tomorrow := time.Date(2030, 6, 2, 0, 0, 0, 0, time.UTC)
	if retry, err := c.SyncBytes(ctx, "abc", 1); err != nil || !retry.Equal(tomorrow) {
		t.Fatalf("past the limit: %v %v", retry, err)
	}
	// Bytes don't count as requests, nor requests as bytes.
	if retry, err := c.Request(ctx, "abc"); err != nil || !retry.IsZero() {
		t.Fatalf("a request: %v %v", retry, err)
	}
	now = tomorrow.Add(time.Minute)
	if retry, err := c.SyncBytes(ctx, "abc", 1000); err != nil || !retry.IsZero() {
		t.Fatalf("the next day: %v %v", retry, err)
	}
	// One request bigger than a whole day's is never taken, even as the day's first.
	now = tomorrow.Add(24 * time.Hour)
	if retry, _ := c.SyncBytes(ctx, "abc", 1001); retry.IsZero() {
		t.Fatal("took more than a day's bytes at once")
	}
}

// Requests racing each other, as a person's devices do, never get past the limit between them, and each is answered.
func TestRacingRequestsNeverPassTheLimit(t *testing.T) {
	now := start
	c := newCounter(t, &now)
	c.RequestsPerHour = 10
	var taken, refused atomic.Int64
	var wg stdsync.WaitGroup
	for i := 0; i < 30; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			retry, err := c.Request(context.Background(), "abc")
			switch {
			case err != nil:
				t.Error(err)
			case retry.IsZero():
				taken.Add(1)
			default:
				refused.Add(1)
			}
		}()
	}
	wg.Wait()
	if taken.Load() != 10 || refused.Load() != 20 {
		t.Fatalf("taken %d, refused %d", taken.Load(), refused.Load())
	}
}
