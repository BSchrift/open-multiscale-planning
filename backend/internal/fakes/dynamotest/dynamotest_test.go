package dynamotest

import (
	"context"
	"testing"

	"github.com/aws/aws-sdk-go-v2/service/dynamodb"
)

// With one, the tests slow down with everything written to the server before them, until a package passes go test's time
// limit. Table says why.
func TestATestsTableHasNoStream(t *testing.T) {
	client, table := Table(t, "stream")
	out, err := client.DescribeTable(context.Background(), &dynamodb.DescribeTableInput{TableName: &table})
	if err != nil {
		t.Fatal(err)
	}
	if out.Table.StreamSpecification != nil || out.Table.LatestStreamArn != nil {
		t.Fatalf("stream %+v", out.Table.StreamSpecification)
	}
}
