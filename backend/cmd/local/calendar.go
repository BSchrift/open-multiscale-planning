package main

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"log"
	"net/http"
	"slices"
	"strings"
	stdsync "sync"
	"time"

	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/credentials"
	"github.com/aws/aws-sdk-go-v2/service/dynamodb"
	"github.com/aws/aws-sdk-go-v2/service/dynamodbstreams"
	streamtypes "github.com/aws/aws-sdk-go-v2/service/dynamodbstreams/types"
	"github.com/aws/aws-sdk-go-v2/service/kms"
	"github.com/aws/aws-sdk-go-v2/service/ssm"

	"github.com/BSchrift/open-multiscale-planning/backend/internal/ddb"
	"github.com/BSchrift/open-multiscale-planning/backend/internal/fakes"
	"github.com/BSchrift/open-multiscale-planning/backend/internal/gcal"
	"github.com/BSchrift/open-multiscale-planning/backend/internal/obs"
	"github.com/BSchrift/open-multiscale-planning/backend/internal/sync"
)

const (
	// The deployed triggers: the stream's batch window and the schedule.
	streamWindow     = 60 * time.Second
	scheduleInterval = 30 * time.Minute
)

// buildCalendar wires the worker to Moto and the Google stand-in, with this server standing in for its triggers and its
// queue. Moto stands in for KMS too, with a key made at start.
func buildCalendar(ctx context.Context, cfg config, client *dynamodb.Client, store *sync.Store, clock *fakes.Clock, logs io.Writer) (*gcal.Google, *calendarLoop, *fakes.Google, error) {
	const clientID, clientSecret = "local-google-client", "local-google-secret"
	secrets := &gcal.SSMSecrets{
		Client: ssm.New(ssm.Options{
			Region: "us-west-2", BaseEndpoint: aws.String(cfg.SSMEndpoint),
			Credentials: credentials.NewStaticCredentialsProvider("dummy", "dummy", ""),
		}),
		Prefix: cfg.SSMPrefix,
	}
	keys := kms.New(kms.Options{
		Region: "us-west-2", BaseEndpoint: aws.String(cfg.SSMEndpoint),
		Credentials: credentials.NewStaticCredentialsProvider("dummy", "dummy", ""),
	})
	tokenKey, err := keys.CreateKey(ctx, &kms.CreateKeyInput{Description: aws.String("local Google tokens")})
	if err != nil {
		return nil, nil, nil, err
	}
	key, channelKey := make([]byte, 32), make([]byte, 32)
	if _, err := rand.Read(key); err != nil {
		return nil, nil, nil, err
	}
	if _, err := rand.Read(channelKey); err != nil {
		return nil, nil, nil, err
	}
	for name, value := range map[string]string{
		gcal.SecretClientID: clientID, gcal.SecretClientSecret: clientSecret, gcal.SecretState: hex.EncodeToString(key),
		gcal.SecretChannelKey: hex.EncodeToString(channelKey),
	} {
		if err := secrets.Put(ctx, name, value); err != nil {
			return nil, nil, nil, err
		}
	}

	base := strings.TrimSuffix(cfg.Issuer, "/cognito")
	loop := &calendarLoop{
		now: clock.Now, lastRun: clock.Now(),
		stream: &streamReader{
			tables: client, tableName: cfg.Table,
			client: dynamodbstreams.New(dynamodbstreams.Options{
				Region: "us-west-2", BaseEndpoint: aws.String(cfg.Endpoint),
				Credentials: credentials.NewStaticCredentialsProvider("dummy", "dummy", ""),
			}),
			iterators: map[string]*string{}, closed: map[string]bool{}, last: map[string]*string{},
		},
		pending: map[string]time.Time{}, retryAt: map[string]time.Time{},
	}
	google := &gcal.Google{
		Records: store, Secrets: secrets, States: &gcal.DynamoStates{DB: client, Table: cfg.Table},
		Channels:    &gcal.DynamoChannels{DB: client, Table: cfg.Table},
		Connections: &gcal.DynamoConnections{DB: client, Table: cfg.Table, KMS: keys, KeyID: aws.ToString(tokenKey.KeyMetadata.KeyId), Env: cfg.Env, Now: clock.Now},
		Log:         obs.NewLogger(logs), Env: cfg.Env, Now: clock.Now,
		AuthURL: base + "/google/o/oauth2/auth", TokenURL: base + "/google/token", RevokeURL: base + "/google/revoke", APIURL: base + "/google/calendar/v3/",
		RedirectURL: base + "/calendar/callback",
		NotifyURL:   base + "/calendar/notify",
		Trigger:     func(ctx context.Context, sub string) error { return loop.run(ctx, sub, "refresh") },
		Queue:       loop,
		Retry:       loop.retryAfter,
		// The web app at any local port, the iPhone app, and the Mac app built for the local stack.
		ReturnURLs: []string{"http://localhost/auth/callback", "http://127.0.0.1/auth/callback", "multiscale://auth/callback", "multiscale-local://auth/callback"},
	}
	loop.worker = google
	return google, loop, fakes.NewGoogle(clientID, clientSecret, clock.Now), nil
}

// calendarLoop decides when each person's run happens, from the local stream and the clock a test controls. It is the
// worker's queue too, and the webhook's: a tick runs each job at once rather than after its delay, so the schedule's
// spread doesn't wait on the test's clock. Only a retry and a notification's run wait, for a tick after their time.
type calendarLoop struct {
	worker *gcal.Google
	stream *streamReader
	now    func() time.Time

	mu stdsync.Mutex
	// pending is when each person's first change since their last run arrived.
	pending map[string]time.Time
	retryAt map[string]time.Time
	// lastRun is the last run of anyone's. Any run puts the schedule off, as it did with one connection, so a test's held
	// clock decides when the schedule comes.
	lastRun time.Time
	// runs counts runs, so a tick can tell whether the stream's wake ran anyone.
	runs int

	// queued is what the queue holds. The webhook sends to it from a request, outside l.mu, so it has a lock of its own.
	queueMu stdsync.Mutex
	queued  []queuedJob
}

// queuedJob is a job and when a tick may run it.
type queuedJob struct {
	gcal.Job
	due time.Time
}

func (l *calendarLoop) run(ctx context.Context, sub, trigger string) error {
	l.mu.Lock()
	defer l.mu.Unlock()
	return l.runLocked(ctx, sub, trigger)
}

// runLocked runs one person. Any run of theirs does what a waiting retry or stream run would, so it takes their place.
func (l *calendarLoop) runLocked(ctx context.Context, sub, trigger string, calendars ...string) error {
	l.lastRun = l.now()
	l.runs++
	delete(l.pending, sub)
	delete(l.retryAt, sub)
	return l.worker.Run(ctx, sub, trigger, "", calendars...)
}

// Send queues jobs: the worker's, from inside a tick, and the webhook's, from a request. A notification's run is due
// after its delay, by the test's clock; every other job at once.
func (l *calendarLoop) Send(_ context.Context, jobs []gcal.Job) error {
	l.queueMu.Lock()
	defer l.queueMu.Unlock()
	for _, job := range jobs {
		due := l.now()
		if job.Trigger == gcal.TriggerNotify {
			due = due.Add(job.Delay)
		}
		l.queued = append(l.queued, queuedJob{job, due})
	}
	return nil
}

// runQueued runs the queued jobs that are due, of the kind asked for, each person once, and reports how many ran. A
// person's notifications make one run of every calendar they name, as the deployed worker's batch does.
func (l *calendarLoop) runQueued(ctx context.Context, notifications bool) (int, error) {
	now := l.now()
	l.queueMu.Lock()
	var due []gcal.Job
	kept := l.queued[:0]
	for _, q := range l.queued {
		if (q.Trigger == gcal.TriggerNotify) == notifications && !now.Before(q.due) {
			due = append(due, q.Job)
		} else {
			kept = append(kept, q)
		}
	}
	l.queued = kept
	l.queueMu.Unlock()
	var subs []string
	calendars := map[string][]string{}
	triggers := map[string]string{}
	for _, job := range due {
		// A notification for someone no longer connected runs nothing, deployed, so here it doesn't count as a run.
		if job.Trigger == gcal.TriggerNotify {
			if connected, err := l.worker.Connections.Has(ctx, job.Sub); err != nil || !connected {
				continue
			}
		}
		if _, seen := triggers[job.Sub]; !seen {
			subs = append(subs, job.Sub)
			triggers[job.Sub] = job.Trigger
		}
		if job.Trigger == gcal.TriggerNotify && !slices.Contains(calendars[job.Sub], job.Calendar) {
			calendars[job.Sub] = append(calendars[job.Sub], job.Calendar)
		}
	}
	for _, sub := range subs {
		if err := l.runLocked(ctx, sub, triggers[sub], calendars[sub]...); err != nil {
			return len(subs), err
		}
	}
	return len(subs), nil
}

// resyncHandler stands in for an operator's resync (scripts/calendar-resync.sh): of the person whose sub the body
// names, at once, or of everyone, through the queue as the deployed worker's Dispatch does.
func (l *calendarLoop) resyncHandler(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Sub string `json:"sub"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		http.Error(w, "bad body", http.StatusBadRequest)
		return
	}
	l.mu.Lock()
	defer l.mu.Unlock()
	var err error
	if body.Sub != "" {
		err = l.runLocked(r.Context(), body.Sub, gcal.TriggerResync)
	} else if err = l.worker.Dispatch(r.Context(), gcal.TriggerResync, ""); err == nil {
		_, err = l.runQueued(r.Context(), false)
	}
	if err != nil {
		http.Error(w, "resync failed", http.StatusInternalServerError)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// retryAfter has a tick run the person again once after has passed. The worker asks from inside a run, which already
// holds l.mu.
func (l *calendarLoop) retryAfter(_ context.Context, sub string, after time.Duration) error {
	l.retryAt[sub] = l.now().Add(after)
	return nil
}

// tick runs whatever is due, the stream's runs first, then retries, then notifications', then the schedule, and returns
// which kind ran.
func (l *calendarLoop) tick(ctx context.Context) (string, error) {
	l.mu.Lock()
	defer l.mu.Unlock()
	woken, err := l.stream.poll(ctx)
	if err != nil {
		return "", err
	}
	now := l.now()
	for _, sub := range woken {
		if _, waiting := l.pending[sub]; !waiting {
			l.pending[sub] = now
		}
	}
	due := func(times map[string]time.Time, after time.Duration) []string {
		var subs []string
		for sub, at := range times {
			if !now.Before(at.Add(after)) {
				subs = append(subs, sub)
			}
		}
		slices.Sort(subs)
		return subs
	}
	// A wake for people no longer connected runs no one, and counts as nothing having run.
	if subs := due(l.pending, streamWindow); len(subs) > 0 {
		for _, sub := range subs {
			delete(l.pending, sub)
		}
		if err := l.worker.Wake(ctx, subs, ""); err != nil {
			return gcal.TriggerStream, err
		}
		if ran, err := l.runQueued(ctx, false); err != nil || ran > 0 {
			return gcal.TriggerStream, err
		}
	}
	if subs := due(l.retryAt, 0); len(subs) > 0 {
		for _, sub := range subs {
			if err := l.runLocked(ctx, sub, gcal.TriggerRetry); err != nil {
				return gcal.TriggerRetry, err
			}
		}
		return gcal.TriggerRetry, nil
	}
	if ran, err := l.runQueued(ctx, true); err != nil || ran > 0 {
		return gcal.TriggerNotify, err
	}
	if now.Sub(l.lastRun) >= scheduleInterval {
		l.lastRun = now
		if err := l.worker.Dispatch(ctx, "schedule", ""); err != nil {
			return "schedule", err
		}
		_, err := l.runQueued(ctx, false)
		return "schedule", err
	}
	return "", nil
}

func (l *calendarLoop) tickEvery(every time.Duration) {
	for range time.Tick(every) {
		if _, err := l.tick(context.Background()); err != nil {
			log.Printf("calendar tick: %v", err)
		}
	}
}

// tickHandler lets a test run what's due now rather than wait for the background tick.
func (l *calendarLoop) tickHandler(w http.ResponseWriter, r *http.Request) {
	ran, err := l.tick(r.Context())
	if err != nil {
		http.Error(w, "tick failed", http.StatusInternalServerError)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(map[string]string{"ran": ran})
}

// streamReader follows the table's stream through every shard, keeping what the deployed trigger's filter keeps.
type streamReader struct {
	tables    tableDescriber
	tableName string
	client    streamsAPI
	iterators map[string]*string
	closed    map[string]bool
	// last is the sequence number of the last record read from each shard, where a new iterator carries on from.
	last map[string]*string
}

// tableDescriber is the part of DynamoDB the reader uses, to find the table's stream.
type tableDescriber interface {
	DescribeTable(context.Context, *dynamodb.DescribeTableInput, ...func(*dynamodb.Options)) (*dynamodb.DescribeTableOutput, error)
}

// streamsAPI is the part of DynamoDB Streams the reader uses.
type streamsAPI interface {
	DescribeStream(context.Context, *dynamodbstreams.DescribeStreamInput, ...func(*dynamodbstreams.Options)) (*dynamodbstreams.DescribeStreamOutput, error)
	GetShardIterator(context.Context, *dynamodbstreams.GetShardIteratorInput, ...func(*dynamodbstreams.Options)) (*dynamodbstreams.GetShardIteratorOutput, error)
	GetRecords(context.Context, *dynamodbstreams.GetRecordsInput, ...func(*dynamodbstreams.Options)) (*dynamodbstreams.GetRecordsOutput, error)
}

// wakePrefixes are the deployed filter's: the worker's inputs, never the calendar record it writes.
var wakePrefixes = []string{"rec#time_block#", "rec#task#", "rec#practice#", "rec#calendar_source#"}

// wakesWorker returns whose record a stream record changed, if it is one that wakes the worker.
func wakesWorker(record streamtypes.Record) (string, bool) {
	if record.Dynamodb == nil {
		return "", false
	}
	pk, _ := record.Dynamodb.Keys["pk"].(*streamtypes.AttributeValueMemberS)
	sk, ok := record.Dynamodb.Keys["sk"].(*streamtypes.AttributeValueMemberS)
	if pk == nil || !ok || !slices.ContainsFunc(wakePrefixes, func(prefix string) bool { return strings.HasPrefix(sk.Value, prefix) }) {
		return "", false
	}
	return ddb.CutUser(pk.Value)
}

// poll reads all new stream records and returns whose should wake the worker.
func (s *streamReader) poll(ctx context.Context) ([]string, error) {
	described, err := s.tables.DescribeTable(ctx, &dynamodb.DescribeTableInput{TableName: aws.String(s.tableName)})
	if err != nil {
		return nil, err
	}
	stream, err := s.client.DescribeStream(ctx, &dynamodbstreams.DescribeStreamInput{StreamArn: described.Table.LatestStreamArn})
	if err != nil {
		return nil, err
	}
	var woken []string
	for _, shard := range stream.StreamDescription.Shards {
		id := aws.ToString(shard.ShardId)
		if s.closed[id] {
			continue
		}
		iterator, seen := s.iterators[id]
		if !seen {
			if iterator, err = s.open(ctx, described.Table.LatestStreamArn, shard.ShardId, nil); err != nil {
				return nil, err
			}
		}
		reopened := false
		for iterator != nil {
			out, err := s.client.GetRecords(ctx, &dynamodbstreams.GetRecordsInput{ShardIterator: iterator})
			// An iterator lasts 15 minutes, which a laptop's sleep outlasts, so one is opened again after the last record
			// read. Once per poll: a new one that expires at once is something else.
			var expired *streamtypes.ExpiredIteratorException
			if errors.As(err, &expired) && !reopened {
				reopened = true
				if iterator, err = s.open(ctx, described.Table.LatestStreamArn, shard.ShardId, s.last[id]); err != nil {
					return nil, err
				}
				continue
			}
			if err != nil {
				return nil, err
			}
			for _, record := range out.Records {
				if sub, ok := wakesWorker(record); ok && !slices.Contains(woken, sub) {
					woken = append(woken, sub)
				}
				if record.Dynamodb != nil && record.Dynamodb.SequenceNumber != nil {
					s.last[id] = record.Dynamodb.SequenceNumber
				}
			}
			iterator = out.NextShardIterator
			if len(out.Records) == 0 {
				break
			}
		}
		if iterator == nil {
			s.closed[id] = true
		}
		s.iterators[id] = iterator
	}
	return woken, nil
}

// open returns an iterator on a shard from just after the record numbered after, or from its start when nothing has
// been read from it.
func (s *streamReader) open(ctx context.Context, stream, shard, after *string) (*string, error) {
	in := &dynamodbstreams.GetShardIteratorInput{StreamArn: stream, ShardId: shard, ShardIteratorType: streamtypes.ShardIteratorTypeTrimHorizon}
	if after != nil {
		in.ShardIteratorType, in.SequenceNumber = streamtypes.ShardIteratorTypeAfterSequenceNumber, after
	}
	out, err := s.client.GetShardIterator(ctx, in)
	if err != nil {
		return nil, err
	}
	return out.ShardIterator, nil
}
