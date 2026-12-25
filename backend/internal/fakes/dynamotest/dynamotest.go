// Package dynamotest gives a test a fresh table in DynamoDB Local. It sits apart from fakes because cmd/local imports
// fakes, and this package would bring testing into that binary.
package dynamotest

import (
	"context"
	"fmt"
	"os"
	"sync/atomic"
	"testing"

	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/credentials"
	"github.com/aws/aws-sdk-go-v2/service/dynamodb"

	"github.com/BSchrift/open-multiscale-planning/backend/internal/fakes"
)

var tableSeq atomic.Int64

// Table returns a client for the DynamoDB Local at DYNAMODB_ENDPOINT and a new table on it named after prefix, deleted
// when the test ends. Without DYNAMODB_ENDPOINT, as under plain go test, it skips the test.
func Table(t *testing.T, prefix string) (*dynamodb.Client, string) {
	t.Helper()
	endpoint := os.Getenv("DYNAMODB_ENDPOINT")
	if endpoint == "" {
		t.Skip("DYNAMODB_ENDPOINT not set: start DynamoDB Local to run this test")
	}
	client := dynamodb.New(dynamodb.Options{
		Region:       "us-west-2",
		BaseEndpoint: aws.String(endpoint),
		Credentials:  credentials.NewStaticCredentialsProvider("dummy", "dummy", ""),
	})
	// The PID keeps names apart across the packages go test runs at once, and the sequence within one.
	table := fmt.Sprintf("%s-test-%d-%d", prefix, os.Getpid(), tableSeq.Add(1))
	// No stream, since no test on these tables reads one. DynamoDB Local looks a table's stream up on every request, which
	// takes longer the more streams and stream records the server has ever held, those of deleted tables and of the
	// integration suite before these tests included.
	if _, err := client.CreateTable(context.Background(), fakes.TableShape(table)); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		client.DeleteTable(context.Background(), &dynamodb.DeleteTableInput{TableName: aws.String(table)})
	})
	return client, table
}
