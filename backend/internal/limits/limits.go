// Package limits counts what each person's devices ask of the API, all of them together, against the limits in
// config/env: requests to the signed-in routes by the hour, and the bytes of /sync requests that carry changes by the
// day. The gateway's throttle is shared by everyone; these are each person's own, so one account's devices, or one
// device sending the same request over and over, run out of their own room and no one else's, and the table's writes
// stay bounded per person.
//
// Beside each person's records, in their own partition, it keeps:
//   - meta#requests: this hour's start and the requests counted in it;
//   - meta#sync_bytes: today's start and the bytes counted in it.
//
// Like the files' meta#rate, neither has a sequence number, so pulls never return them, and sync writes only rec# items,
// so no app can change them. Each holds its window rather than expiring by TTL: TTL's removals reach the retention
// function's stream, which reads them as expired records.
package limits

import (
	"context"
	"errors"
	"fmt"
	"strconv"
	"time"

	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/service/dynamodb"
	"github.com/aws/aws-sdk-go-v2/service/dynamodb/types"

	"github.com/BSchrift/open-multiscale-planning/backend/internal/ddb"
	"github.com/BSchrift/open-multiscale-planning/config"
)

const (
	requestsKey  = "meta#requests"
	syncBytesKey = "meta#sync_bytes"
	// maxAttempts bounds the tries when other requests start the same window first.
	maxAttempts = 3
)

// DB is the part of DynamoDB the counts use.
type DB interface {
	UpdateItem(context.Context, *dynamodb.UpdateItemInput, ...func(*dynamodb.Options)) (*dynamodb.UpdateItemOutput, error)
}

// Counter counts each person's requests and /sync bytes. *Counter is what api.Server's Limits takes.
type Counter struct {
	DB              DB
	Table           string
	RequestsPerHour int64
	SyncBytesPerDay int64
	Now             func() time.Time
}

// ForEnv is a counter with an environment's limits.
func ForEnv(db DB, table string, env config.EnvConfig) *Counter {
	return &Counter{DB: db, Table: table, RequestsPerHour: int64(env.API.RequestsPerHour), SyncBytesPerDay: int64(env.API.SyncBytesPerDay), Now: time.Now}
}

// Request counts one request. It returns zero once counted, or, past this hour's limit, when the next hour starts.
func (c *Counter) Request(ctx context.Context, sub string) (time.Time, error) {
	hour := c.Now().UTC().Truncate(time.Hour)
	return c.count(ctx, sub, requestsKey, hour, hour.Add(time.Hour), 1, c.RequestsPerHour)
}

// SyncBytes counts the bytes of a /sync request that carries changes. It returns zero once counted, or, past today's
// limit, when the next UTC day starts.
func (c *Counter) SyncBytes(ctx context.Context, sub string, bytes int64) (time.Time, error) {
	day := c.Now().UTC().Truncate(24 * time.Hour)
	return c.count(ctx, sub, syncBytesKey, day, day.Add(24*time.Hour), bytes, c.SyncBytesPerDay)
}

// count adds n to the window in sk, if the window has room for it. Most requests fall in a window already started, so
// they take one conditional write; the first in a new window takes two.
func (c *Counter) count(ctx context.Context, sub, sk string, window, next time.Time, n, limit int64) (time.Time, error) {
	if n > limit {
		return next, nil
	}
	key := map[string]types.AttributeValue{"pk": ddb.Str(ddb.UserKey(sub)), "sk": ddb.Str(sk)}
	names := map[string]string{"#window": "window", "#count": "count"}
	for attempt := 1; ; attempt++ {
		_, err := c.DB.UpdateItem(ctx, &dynamodb.UpdateItemInput{
			TableName:                           aws.String(c.Table),
			Key:                                 key,
			UpdateExpression:                    aws.String("ADD #count :n"),
			ConditionExpression:                 aws.String("#window = :window AND #count <= :room"),
			ExpressionAttributeNames:            names,
			ExpressionAttributeValues:           map[string]types.AttributeValue{":n": num(n), ":window": num(window.Unix()), ":room": num(limit - n)},
			ReturnValuesOnConditionCheckFailure: types.ReturnValuesOnConditionCheckFailureAllOld,
		})
		var failed *types.ConditionalCheckFailedException
		if !errors.As(err, &failed) {
			return time.Time{}, wrap(err)
		}
		// This window, with no room left.
		if at, ok := failed.Item["window"].(*types.AttributeValueMemberN); ok && at.Value == strconv.FormatInt(window.Unix(), 10) {
			return next, nil
		}
		// Another window, or none: this request starts this one, unless another just did. Any other, not only an earlier
		// one: a clock that goes back, as the local stack's does in tests, starts its window afresh rather than failing.
		_, err = c.DB.UpdateItem(ctx, &dynamodb.UpdateItemInput{
			TableName:                 aws.String(c.Table),
			Key:                       key,
			UpdateExpression:          aws.String("SET #window = :window, #count = :n"),
			ConditionExpression:       aws.String("attribute_not_exists(#window) OR #window <> :window"),
			ExpressionAttributeNames:  names,
			ExpressionAttributeValues: map[string]types.AttributeValue{":n": num(n), ":window": num(window.Unix())},
		})
		if !errors.As(err, &failed) {
			return time.Time{}, wrap(err)
		}
		if attempt == maxAttempts {
			return time.Time{}, errors.New("limits: the window kept moving")
		}
	}
}

func wrap(err error) error {
	if err == nil {
		return nil
	}
	return fmt.Errorf("limits: count: %w", err)
}

func num(n int64) types.AttributeValue {
	return &types.AttributeValueMemberN{Value: strconv.FormatInt(n, 10)}
}
