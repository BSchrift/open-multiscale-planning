package backend

import (
	"bytes"
	"cmp"
	"encoding/json"
	"errors"
	"flag"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"testing"
)

var update = flag.Bool("update", false, "write licenses.json afresh")

// The Lambdas, as scripts/deploy.sh and scripts/pipeline.sh build them. cmd/local is for development alone.
var lambdas = []string{"api", "calendar", "retention", "canary", "account"}

type licensed struct {
	Name    string `json:"name"`
	Version string `json:"version"`
	// Text is its license's place in the list of texts, which many share.
	Text int `json:"text"`
}

// licenses is what's compiled into the Lambdas, with each module's license: its LICENSE and NOTICE files, and those
// beside any package of its that's used, as for code it holds from elsewhere.
func licenses(t *testing.T) []byte {
	t.Helper()
	args := []string{"list", "-tags", "lambda.norpc", "-deps", "-json=Dir,Standard,Module"}
	for _, name := range lambdas {
		args = append(args, "./cmd/"+name)
	}
	cmd := exec.Command("go", args...)
	cmd.Env = append(os.Environ(), "GOOS=linux", "GOARCH=arm64", "CGO_ENABLED=0")
	cmd.Stderr = os.Stderr
	out, err := cmd.Output()
	if err != nil {
		t.Fatal(err)
	}
	type module struct{ Path, Version, Dir string }
	files := map[module]map[string]bool{}
	for dec := json.NewDecoder(bytes.NewReader(out)); ; {
		var pkg struct {
			Dir      string
			Standard bool
			Module   *struct {
				module
				Replace *module
			}
		}
		if err := dec.Decode(&pkg); errors.Is(err, io.EOF) {
			break
		} else if err != nil {
			t.Fatal(err)
		}
		// Go's own code is listed by hand below; a module replaced or without a version is this repo's.
		if pkg.Standard || pkg.Module == nil || pkg.Module.Replace != nil || pkg.Module.Version == "" {
			continue
		}
		mod := pkg.Module.module
		if files[mod] == nil {
			files[mod] = map[string]bool{}
		}
		for dir := pkg.Dir; ; dir = filepath.Dir(dir) {
			for _, pattern := range []string{"LICENSE*", "LICENCE*", "COPYING*", "NOTICE*"} {
				found, err := filepath.Glob(filepath.Join(dir, pattern))
				if err != nil {
					t.Fatal(err)
				}
				for _, file := range found {
					files[mod][file] = true
				}
			}
			if dir == mod.Dir {
				break
			}
		}
	}

	var list struct {
		Packages []licensed `json:"packages"`
		Texts    []string   `json:"texts"`
	}
	add := func(name, version, text string) {
		at := slices.Index(list.Texts, text)
		if at < 0 {
			at = len(list.Texts)
			list.Texts = append(list.Texts, text)
		}
		list.Packages = append(list.Packages, licensed{name, version, at})
	}
	mods := make([]module, 0, len(files))
	for mod := range files {
		mods = append(mods, mod)
	}
	slices.SortFunc(mods, func(a, b module) int { return strings.Compare(a.Path, b.Path) })
	gomod, err := os.ReadFile("go.mod")
	if err != nil {
		t.Fatal(err)
	}
	toolchain := regexp.MustCompile(`(?m)^toolchain go(\S+)$`).FindSubmatch(gomod)
	if toolchain == nil {
		t.Fatal("go.mod names no toolchain")
	}
	for _, mod := range mods {
		var texts []string
		// The module's own first: the shortest path.
		paths := make([]string, 0, len(files[mod]))
		for path := range files[mod] {
			paths = append(paths, path)
		}
		slices.SortFunc(paths, func(a, b string) int {
			return cmp.Or(len(filepath.Dir(a))-len(filepath.Dir(b)), strings.Compare(a, b))
		})
		for _, path := range paths {
			text, err := os.ReadFile(path)
			if err != nil {
				t.Fatal(err)
			}
			texts = append(texts, strings.TrimSpace(strings.ReplaceAll(string(text), "\r\n", "\n")))
		}
		if len(texts) == 0 {
			t.Fatalf("%s has no license file", mod.Path)
		}
		add(mod.Path, strings.TrimPrefix(mod.Version, "v"), strings.Join(texts, "\n\n"))
	}
	// Go's own license is its golang.org/x modules' too, word for word.
	at := slices.IndexFunc(list.Packages, func(p licensed) bool { return p.Name == "golang.org/x/sys" })
	if at < 0 {
		t.Fatal("golang.org/x/sys, whose license stands for Go's, isn't compiled in")
	}
	list.Packages = append([]licensed{{"Go", string(toolchain[1]), list.Packages[at].Text}}, list.Packages...)
	var buf bytes.Buffer
	enc := json.NewEncoder(&buf)
	enc.SetEscapeHTML(false)
	enc.SetIndent("", " ")
	if err := enc.Encode(list); err != nil {
		t.Fatal(err)
	}
	return buf.Bytes()
}

// The app's Open source licenses page lists what the server is built from out of licenses.json, since the web app's
// build has no Go (frontend/scripts/licenses.ts).
func TestLicensesAreCurrent(t *testing.T) {
	want := licenses(t)
	if *update {
		if err := os.WriteFile("licenses.json", want, 0o644); err != nil {
			t.Fatal(err)
		}
	}
	got, err := os.ReadFile("licenses.json")
	if err != nil && !errors.Is(err, os.ErrNotExist) {
		t.Fatal(err)
	}
	if !bytes.Equal(got, want) {
		t.Fatal("licenses.json is out of date: run go test . -run Licenses -update in backend/")
	}
}
