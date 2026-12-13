// Package ddb holds the table's key schema and the small DynamoDB helpers every package that reads the table shares.
package ddb

import (
	"context"
	"iter"
	"strings"

	"github.com/aws/aws-sdk-go-v2/service/dynamodb"
	"github.com/aws/aws-sdk-go-v2/service/dynamodb/types"
)

const (
	// UserPrefix starts the partition key of each person's items.
	UserPrefix = "user#"
	// RecordPrefix starts the sort key of each synced record: rec#<type>#<id>.
	RecordPrefix = "rec#"
)

// UserKey is the partition key of a person's items.
func UserKey(sub string) string { return UserPrefix + sub }

// CutUser returns whose partition key pk is, and false when it isn't a person's.
func CutUser(pk string) (string, bool) { return strings.CutPrefix(pk, UserPrefix) }

// Str is a string attribute.
func Str(s string) types.AttributeValue { return &types.AttributeValueMemberS{Value: s} }

// StringAttr is a string attribute's value, or "" when value is missing or not a string.
func StringAttr(value types.AttributeValue) string {
	s, _ := value.(*types.AttributeValueMemberS)
	if s == nil {
		return ""
	}
	return s.Value
}

// Pages runs the query and yields each page's items, following LastEvaluatedKey to the last page. A failed query
// yields its error once and stops.
func Pages(ctx context.Context, db dynamodb.QueryAPIClient, in *dynamodb.QueryInput) iter.Seq2[[]map[string]types.AttributeValue, error] {
	return func(yield func([]map[string]types.AttributeValue, error) bool) {
		page := *in
		for {
			out, err := db.Query(ctx, &page)
			if err != nil {
				yield(nil, err)
				return
			}
			if !yield(out.Items, nil) || len(out.LastEvaluatedKey) == 0 {
				return
			}
			page.ExclusiveStartKey = out.LastEvaluatedKey
		}
	}
}
