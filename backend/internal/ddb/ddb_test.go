package ddb

import (
	"context"
	"errors"
	"slices"
	"testing"

	"github.com/aws/aws-sdk-go-v2/service/dynamodb"
	"github.com/aws/aws-sdk-go-v2/service/dynamodb/types"
)

// pagedDB serves its pages in order, each pointing at the next by its index, and records the start key of each query.
type pagedDB struct {
	pages  [][]string
	starts []string
	err    error
}

func (p *pagedDB) Query(_ context.Context, in *dynamodb.QueryInput, _ ...func(*dynamodb.Options)) (*dynamodb.QueryOutput, error) {
	if p.err != nil {
		return nil, p.err
	}
	i := 0
	if in.ExclusiveStartKey != nil {
		p.starts = append(p.starts, StringAttr(in.ExclusiveStartKey["sk"]))
		i = int(StringAttr(in.ExclusiveStartKey["sk"])[0] - '0')
	}
	out := &dynamodb.QueryOutput{}
	for _, sk := range p.pages[i] {
		out.Items = append(out.Items, map[string]types.AttributeValue{"sk": Str(sk)})
	}
	if i+1 < len(p.pages) {
		out.LastEvaluatedKey = map[string]types.AttributeValue{"sk": Str(string(rune('0' + i + 1)))}
	}
	return out, nil
}

func TestPagesFollowsEveryPage(t *testing.T) {
	db := &pagedDB{pages: [][]string{{"a", "b"}, {}, {"c"}}}
	var got []string
	for items, err := range Pages(context.Background(), db, &dynamodb.QueryInput{}) {
		if err != nil {
			t.Fatal(err)
		}
		for _, item := range items {
			got = append(got, StringAttr(item["sk"]))
		}
	}
	if !slices.Equal(got, []string{"a", "b", "c"}) || !slices.Equal(db.starts, []string{"1", "2"}) {
		t.Fatalf("items %v, start keys %v", got, db.starts)
	}
}

func TestPagesStopsWhenTheLoopDoes(t *testing.T) {
	db := &pagedDB{pages: [][]string{{"a"}, {"b"}}}
	for range Pages(context.Background(), db, &dynamodb.QueryInput{}) {
		break
	}
	if len(db.starts) != 0 {
		t.Fatalf("queried again from %v", db.starts)
	}
}

func TestPagesYieldsAFailureOnce(t *testing.T) {
	failure := errors.New("throttled")
	var errs []error
	for items, err := range Pages(context.Background(), &pagedDB{err: failure}, &dynamodb.QueryInput{}) {
		if items != nil {
			t.Fatalf("items with the error: %v", items)
		}
		errs = append(errs, err)
	}
	if len(errs) != 1 || !errors.Is(errs[0], failure) {
		t.Fatalf("errors %v", errs)
	}
}

func TestUserKeys(t *testing.T) {
	if sub, ok := CutUser(UserKey("abc")); !ok || sub != "abc" {
		t.Fatalf("%q %v", sub, ok)
	}
	if _, ok := CutUser("meta"); ok {
		t.Fatal("a non-user key was a user's")
	}
}
