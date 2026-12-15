package sync

// The expiry backfill, run once in each environment by the deploy (infrastructure/lib/stack.ts, ExpiryBackfill). A
// record deleted before retention shipped was written with no TTL attribute, and an up-to-date app only fills in the
// expiry of a record it holds, so one no device still holds would stay in the table for good, and an attachment's file
// in the bucket with it. This gives each such record the TTL attribute a write would give it today. Then TTL removes it
// as any other, the Streams consumer raises the mark and takes an attachment's file with it, and on staging the cleanup
// does the same.

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"strings"
	"time"

	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/service/dynamodb"
	"github.com/aws/aws-sdk-go-v2/service/dynamodb/types"

	"github.com/BSchrift/open-multiscale-planning/backend/internal/ddb"
)

// backfillReadUnitsPerSecond paces the backfill's scan of the whole table, as staging's cleanup is paced
// (config/retention.yaml), so it never takes a partition's 3,000 read units a second from the apps.
const backfillReadUnitsPerSecond = 500

// BackfillDB is the part of DynamoDB the backfill uses.
type BackfillDB interface {
	Scan(context.Context, *dynamodb.ScanInput, ...func(*dynamodb.Options)) (*dynamodb.ScanOutput, error)
	UpdateItem(context.Context, *dynamodb.UpdateItemInput, ...func(*dynamodb.Options)) (*dynamodb.UpdateItemOutput, error)
}

// Backfill gives records with an expiry but no TTL attribute their TTL attribute.
type Backfill struct {
	DB    BackfillDB
	Table string
	// Expiry says how long a deleted record is kept, as the store's does.
	Expiry *Expiry
	Now    func() time.Time
	Log    *slog.Logger
	Env    string
	// Wait waits between pages. Nil waits on a timer, and stops early if ctx ends.
	Wait func(ctx context.Context, d time.Duration) error
}

// BackfillStats is what one run found and did: counts only.
type BackfillStats struct {
	// Found is how many records have an expiry and no TTL attribute.
	Found int
	// Set is how many took their TTL attribute; none on a dry run.
	Set int
	// Changed counts records written again between the scan and the update. That write gave them the TTL attribute
	// they need, if any, so the backfill leaves them.
	Changed int
}

// Run makes one pass over the table and logs what it found. A dry run counts and writes nothing. Running it again is
// safe: what took its TTL attribute isn't found again.
func (b *Backfill) Run(ctx context.Context, requestID string, dryRun bool) (BackfillStats, error) {
	start := b.Now()
	stats, err := b.pass(ctx, dryRun)
	attrs := []any{"request_id", requestID, "dry_run", dryRun, "found", stats.Found, "set", stats.Set, "changed", stats.Changed,
		"duration_ms", b.Now().Sub(start).Milliseconds()}
	if err != nil {
		attrs = append(append(attrs, "outcome", "failed"), ErrorAttrs(err)...)
	} else {
		attrs = append(attrs, "outcome", "ok")
	}
	b.Log.Info("expiry_backfill", attrs...)
	return stats, err
}

// shortcut: one Lambda run scans the whole table, which at the paced rate covers a few GB within the retention
// function's 5 minutes. A table past that needs the scan split over runs, resuming from its last key.
func (b *Backfill) pass(ctx context.Context, dryRun bool) (BackfillStats, error) {
	var stats BackfillStats
	var start map[string]types.AttributeValue
	for {
		out, err := b.DB.Scan(ctx, &dynamodb.ScanInput{
			TableName:              aws.String(b.Table),
			ExclusiveStartKey:      start,
			Limit:                  aws.Int32(scanPageItems),
			ReturnConsumedCapacity: types.ReturnConsumedCapacityTotal,
			FilterExpression:       aws.String("begins_with(sk, :rec) AND attribute_not_exists(#expires)"),
			// Only what the expiry counts from, as a write works it out.
			ProjectionExpression:     aws.String("pk, sk, seq, #fields.#expires, #fields.deleted_at"),
			ExpressionAttributeNames: map[string]string{"#expires": ttlAttribute, "#fields": "fields"},
			ExpressionAttributeValues: map[string]types.AttributeValue{
				":rec": &types.AttributeValueMemberS{Value: ddb.RecordPrefix},
			},
		})
		if err != nil {
			return stats, fmt.Errorf("backfill: scan: %w", err)
		}
		for _, item := range out.Items {
			pk, _ := item["pk"].(*types.AttributeValueMemberS)
			if pk == nil || !strings.HasPrefix(pk.Value, "user#") {
				continue
			}
			fields, err := fieldsFromItem(item)
			if err != nil {
				// An open record whose fields hold neither: nothing to count from.
				continue
			}
			expires, ok := recordExpiry(fields, b.Expiry)
			if !ok {
				continue
			}
			stats.Found++
			if dryRun {
				continue
			}
			set, err := b.set(ctx, item, expires)
			if err != nil {
				return stats, err
			}
			if set {
				stats.Set++
			} else {
				stats.Changed++
			}
		}
		if len(out.LastEvaluatedKey) == 0 {
			return stats, nil
		}
		start = out.LastEvaluatedKey
		if err := pace(ctx, backfillReadUnitsPerSecond, b.Wait, out.ConsumedCapacity); err != nil {
			return stats, fmt.Errorf("backfill: scan: %w", err)
		}
	}
}

// set writes the TTL attribute unless the record was written again since the scan, and reports whether it did.
func (b *Backfill) set(ctx context.Context, item map[string]types.AttributeValue, expires time.Time) (bool, error) {
	_, err := b.DB.UpdateItem(ctx, &dynamodb.UpdateItemInput{
		TableName:                 aws.String(b.Table),
		Key:                       map[string]types.AttributeValue{"pk": item["pk"], "sk": item["sk"]},
		UpdateExpression:          aws.String("SET #expires = :expires"),
		ConditionExpression:       aws.String("seq = :seq AND attribute_not_exists(#expires)"),
		ExpressionAttributeNames:  map[string]string{"#expires": ttlAttribute},
		ExpressionAttributeValues: map[string]types.AttributeValue{":expires": number(expires.Unix()), ":seq": item["seq"]},
	})
	var failed *types.ConditionalCheckFailedException
	if errors.As(err, &failed) {
		return false, nil
	}
	if err != nil {
		return false, fmt.Errorf("backfill: update: %w", err)
	}
	return true, nil
}
