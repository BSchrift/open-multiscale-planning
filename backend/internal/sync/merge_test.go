package sync

import (
	"bytes"
	"encoding/json"
	"fmt"
	"maps"
	"os"
	"path/filepath"
	"reflect"
	"slices"
	"strconv"
	"testing"
)

// A file in testdata/merge is one record's history, shared with the client's tests. Starting from current, applying
// each entry of incoming in order changes applied[i] fields, and applying them in ANY order ends at expected.
type mergeCase struct {
	Name     string   `json:"name"`
	Current  Fields   `json:"current"`
	Incoming []Fields `json:"incoming"`
	Applied  []int    `json:"applied"`
	Expected Fields   `json:"expected"`
}

func loadMergeCases(t *testing.T) map[string]mergeCase {
	t.Helper()
	paths, err := filepath.Glob("../../testdata/merge/*.json")
	if err != nil || len(paths) == 0 {
		t.Fatalf("no merge cases found: %v", err)
	}
	cases := map[string]mergeCase{}
	for _, path := range paths {
		raw, err := os.ReadFile(path)
		if err != nil {
			t.Fatal(err)
		}
		var c mergeCase
		dec := json.NewDecoder(bytes.NewReader(raw))
		dec.UseNumber()
		dec.DisallowUnknownFields()
		if err := dec.Decode(&c); err != nil {
			t.Fatalf("%s: %v", path, err)
		}
		cases[filepath.Base(path)] = c
	}
	return cases
}

func permutations(n int) [][]int {
	if n == 0 {
		return [][]int{{}}
	}
	var out [][]int
	for _, p := range permutations(n - 1) {
		for i := 0; i <= len(p); i++ {
			next := append(append(append([]int{}, p[:i]...), n-1), p[i:]...)
			out = append(out, next)
		}
	}
	return out
}

func TestSharedMergeCases(t *testing.T) {
	for file, c := range loadMergeCases(t) {
		t.Run(file, func(t *testing.T) {
			state := c.Current
			for i, incoming := range c.Incoming {
				next, changed := MergeFields(state, incoming)
				if changed != c.Applied[i] {
					t.Errorf("step %d changed %d fields, want %d", i, changed, c.Applied[i])
				}
				state = next
			}
			if !reflect.DeepEqual(state, c.Expected) {
				t.Errorf("in order: got %v, want %v", state, c.Expected)
			}

			for _, order := range permutations(len(c.Incoming)) {
				state := c.Current
				for _, i := range order {
					state, _ = MergeFields(state, c.Incoming[i])
				}
				if !reflect.DeepEqual(state, c.Expected) {
					t.Errorf("order %v: got %v, want %v", order, state, c.Expected)
				}
			}
		})
	}
}

func TestMergeFieldsDoesNotChangeItsInput(t *testing.T) {
	current := Fields{"title": {V: "Paint the fence", C: "1800000000000-000000-a"}}
	MergeFields(current, Fields{"title": {V: "Paint the gate", C: "1800000000001-000000-a"}})
	if current["title"].V != "Paint the fence" {
		t.Fatal("MergeFields changed the map it was given")
	}
}

// fieldsFrom makes a record from fuzz bytes, three to a field: few names, values and clocks, so that names and clocks
// collide often. Every clock matches the protocol's pattern, devices a and ab order by prefix, and wall 0 gives the
// lowest clock, which fills use.
func fieldsFrom(b []byte) Fields {
	fields := Fields{}
	for i := 0; i+2 < len(b); i += 3 {
		fields[fmt.Sprintf("f%d", b[i]%4)] = Field{V: json.Number(strconv.Itoa(int(b[i+1] % 3))), C: clockFrom(b[i+2])}
	}
	return fields
}

func clockFrom(c byte) string {
	return fmt.Sprintf("%013d-%06d-%s", c%4, (c/4)%2, []string{"a", "ab", "b"}[(c/8)%3])
}

// sameClockApart is whether some name has the same clock in a and b but a different value.
func sameClockApart(a, b Fields) bool {
	for name, field := range a {
		if other, ok := b[name]; ok && other.C == field.C && other.V != field.V {
			return true
		}
	}
	return false
}

func FuzzMergeFields(f *testing.F) {
	f.Add([]byte{}, []byte{}, []byte{})
	f.Add([]byte("\x00\x00\x00\x00\x00\x00"), []byte("\x00\x00\x00\x00\x01\x00"), []byte("\x00\x00\x00"))
	f.Add([]byte("\x00\x01\x01\x01\x01\x02"), []byte("\x00\x02\x02\x01\x01\x01"), []byte("\x00\x01\x0a"))
	f.Add([]byte("\x00\x00\x00"), []byte("\x00\x01\x08"), []byte("\x00\x02\x10"))
	f.Add([]byte("\x03\x00\x07\x02\x01\x03"), []byte{}, []byte("\x03\x02\x07"))
	f.Fuzz(func(t *testing.T, ab, bb, cb []byte) {
		a, b, c := fieldsFrom(ab), fieldsFrom(bb), fieldsFrom(cb)
		aBefore, bBefore := maps.Clone(a), maps.Clone(b)
		merged, changed := MergeFields(a, b)
		if !reflect.DeepEqual(a, aBefore) || !reflect.DeepEqual(b, bBefore) {
			t.Fatal("MergeFields changed its input")
		}

		won := 0
		for name := range merged {
			if _, inA := a[name]; !inA {
				if _, inB := b[name]; !inB {
					t.Fatalf("%s is in neither", name)
				}
			}
		}
		for _, name := range allNames(a, b) {
			have, inA := a[name]
			want := have
			if field, inB := b[name]; inB && (!inA || field.C > have.C) {
				want = field
				won++
			}
			if merged[name] != want {
				t.Fatalf("%s: got %v, want %v", name, merged[name], want)
			}
			if inA && merged[name].C < have.C {
				t.Fatalf("%s: clock went down", name)
			}
		}
		if changed != won {
			t.Fatalf("changed %d, want %d", changed, won)
		}

		if again, n := MergeFields(merged, b); n != 0 || !reflect.DeepEqual(again, merged) {
			t.Fatalf("not idempotent: %d", n)
		}

		if !sameClockApart(a, b) {
			if back, _ := MergeFields(b, a); !reflect.DeepEqual(back, merged) {
				t.Fatalf("order matters:\n%v\n%v", merged, back)
			}
		}
		if !sameClockApart(a, b) && !sameClockApart(a, c) && !sameClockApart(b, c) {
			parts := []Fields{a, b, c}
			var first Fields
			for _, order := range permutations(3) {
				state := Fields(nil)
				for _, i := range order {
					state, _ = MergeFields(state, parts[i])
				}
				if first == nil {
					first = state
				} else if !reflect.DeepEqual(state, first) {
					t.Fatalf("order %v: %v, want %v", order, state, first)
				}
			}
		}
	})
}

func allNames(a, b Fields) []string {
	var names []string
	for name := range a {
		names = append(names, name)
	}
	for name := range b {
		if _, ok := a[name]; !ok {
			names = append(names, name)
		}
	}
	return names
}

func FuzzCombine(f *testing.F) {
	f.Add([]byte{})
	f.Add([]byte("\x03\x00\x00\x00\x03\x00\x01\x01\x04\x01\x02\x02"))
	f.Add([]byte("\x06\x00\x00\x00\x00\x00\x00\x07\x00\x00\x00\x05\x00\x01\x08\x06\x00\x02\x00"))
	f.Fuzz(func(t *testing.T, data []byte) {
		keys := []struct{ recordType, id string }{{"task", "a"}, {"task", "a#b"}, {"memo", "a"}}
		var changes []Change
		for i := 0; i < len(data) && len(changes) < 12; {
			key, n := keys[int(data[i])%3], int(data[i]/3)%3
			end := min(len(data), i+1+3*n)
			changes = append(changes, Change{Type: key.recordType, ID: key.id, Fields: fieldsFrom(data[i+1 : end])})
			i = end
		}
		var before []Change
		for _, c := range changes {
			before = append(before, Change{c.Type, c.ID, maps.Clone(c.Fields)})
		}

		combined := combine(changes)
		if !reflect.DeepEqual(changes, before) {
			t.Fatal("combine changed its input")
		}
		var want []Change
		for _, c := range changes {
			i := slices.IndexFunc(want, func(w Change) bool { return w.Type == c.Type && w.ID == c.ID })
			if i < 0 {
				want = append(want, Change{c.Type, c.ID, maps.Clone(c.Fields)})
				continue
			}
			want[i].Fields, _ = MergeFields(want[i].Fields, c.Fields)
		}
		if len(combined) != len(want) {
			t.Fatalf("%d changes, want %d", len(combined), len(want))
		}
		for i := range want {
			if combined[i].Type != want[i].Type || combined[i].ID != want[i].ID || !reflect.DeepEqual(map[string]Field(combined[i].Fields), map[string]Field(want[i].Fields)) {
				t.Fatalf("change %d: %+v, want %+v", i, combined[i], want[i])
			}
		}
	})
}
