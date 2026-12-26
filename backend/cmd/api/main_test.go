package main

import (
	"bytes"
	"compress/gzip"
	"context"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"path"
	"strings"
	"testing"
	"time"

	"github.com/aws/aws-lambda-go/events"
	"github.com/aws/aws-sdk-go-v2/aws"
	lambdasdk "github.com/aws/aws-sdk-go-v2/service/lambda"
	lambdatypes "github.com/aws/aws-sdk-go-v2/service/lambda/types"

	"github.com/BSchrift/open-multiscale-planning/backend/internal/account"
	"github.com/BSchrift/open-multiscale-planning/backend/internal/api"
	"github.com/BSchrift/open-multiscale-planning/backend/internal/obs"
	"github.com/BSchrift/open-multiscale-planning/backend/internal/sync"
)

func gatewayEvent(method, path, query, body string, claims map[string]string) events.APIGatewayV2HTTPRequest {
	event := events.APIGatewayV2HTTPRequest{RawPath: path, RawQueryString: query, Body: body}
	event.Headers = map[string]string{"content-type": "application/json"}
	event.RequestContext.RequestID = "req-1"
	event.RequestContext.HTTP.Method = method
	if claims != nil {
		event.RequestContext.Authorizer = &events.APIGatewayV2HTTPRequestContextAuthorizerDescription{
			JWT: &events.APIGatewayV2HTTPRequestContextAuthorizerJWTDescription{Claims: claims},
		}
	}
	return event
}

func TestAdapterPassesTheRequestThrough(t *testing.T) {
	var got struct{ method, path, query, body, sub, contentType string }
	handle := adapter(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		raw, _ := io.ReadAll(r.Body)
		got.method, got.path, got.query, got.body = r.Method, r.URL.Path, r.URL.RawQuery, string(raw)
		got.sub, got.contentType = api.SubFrom(r.Context()), r.Header.Get("Content-Type")
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(201)
		io.WriteString(w, `{"ok":`)
		io.WriteString(w, `true}`)
	}))
	res, err := handle(context.Background(), gatewayEvent("POST", "/sync", "a=1", `{"x":1}`, map[string]string{"sub": "user-1"}))
	if err != nil {
		t.Fatal(err)
	}
	if got.method != "POST" || got.path != "/sync" || got.query != "a=1" || got.body != `{"x":1}` || got.sub != "user-1" || got.contentType != "application/json" {
		t.Fatalf("%+v", got)
	}
	if res.StatusCode != 201 || res.Body != `{"ok":true}` || res.Headers["Content-Type"] != "application/json" {
		t.Fatalf("%+v", res)
	}
}

func TestAdapterPassesOnTheClientSignedInThrough(t *testing.T) {
	got := "unset"
	handle := adapter(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { got = api.ClientFrom(r.Context()) }))
	handle(context.Background(), gatewayEvent("POST", "/v1/logs", "", "{}", map[string]string{"sub": "user-1", "client_id": "tests"}))
	if got != "tests" {
		t.Fatalf("got %q", got)
	}
	handle(context.Background(), gatewayEvent("POST", "/v1/logs", "", "{}", map[string]string{"sub": "user-1"}))
	if got != "" {
		t.Fatalf("got %q from a token that names no client", got)
	}
}

func TestAdapterPassesOnWhenTheSignInWas(t *testing.T) {
	var got time.Time
	handle := adapter(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { got = api.AuthTimeFrom(r.Context()) }))
	handle(context.Background(), gatewayEvent("POST", "/account/delete", "", "{}", map[string]string{"sub": "user-1", "auth_time": "1800000000"}))
	if !got.Equal(time.Unix(1800000000, 0)) {
		t.Fatalf("got %v", got)
	}
	handle(context.Background(), gatewayEvent("POST", "/account/delete", "", "{}", map[string]string{"sub": "user-1", "auth_time": "soon"}))
	if !got.IsZero() {
		t.Fatalf("got %v from a claim that isn't a time", got)
	}
}

func TestAdapterDecodesABase64Body(t *testing.T) {
	var body string
	handle := adapter(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		raw, _ := io.ReadAll(r.Body)
		body = string(raw)
	}))
	event := gatewayEvent("POST", "/sync", "", base64.StdEncoding.EncodeToString([]byte("hello")), nil)
	event.IsBase64Encoded = true
	res, err := handle(context.Background(), event)
	if err != nil || body != "hello" || res.StatusCode != 200 {
		t.Fatalf("%q %+v %v", body, res, err)
	}

	event.Body = "not base64!"
	res, err = handle(context.Background(), event)
	if err != nil || res.StatusCode != 400 {
		t.Fatalf("%+v %v", res, err)
	}
}

// API Gateway reads a response body as text unless it's marked as base64, so a gzipped one goes base64 and arrives as
// the bytes the handler wrote.
func TestAdapterSendsAnEncodedBodyAsBase64(t *testing.T) {
	compressed := []byte{0x1f, 0x8b, 0x08, 0x00, 0xff, 0xfe}
	handle := adapter(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Encoding", "gzip")
		w.Write(compressed)
	}))
	res, err := handle(context.Background(), gatewayEvent("POST", "/sync", "", "{}", nil))
	if err != nil || !res.IsBase64Encoded || res.Headers["Content-Encoding"] != "gzip" {
		t.Fatalf("%+v %v", res, err)
	}
	if got, err := base64.StdEncoding.DecodeString(res.Body); err != nil || !bytes.Equal(got, compressed) {
		t.Fatalf("body %q %v", res.Body, err)
	}
}

func TestAdapterOverTheRealSyncRouteGzipsWhenAsked(t *testing.T) {
	changes := make([]sync.Change, 50)
	for i := range changes {
		changes[i] = sync.Change{Type: "task", ID: fmt.Sprintf("r%02d", i), Fields: sync.Fields{"title": {V: "Paint the fence", C: "1800000000000-000000-a"}}}
	}
	server := &api.Server{Sync: fixedSync{sync.Response{Cursor: 50, Changes: changes}}, Log: obs.NewLogger(io.Discard), Now: time.Now}
	event := gatewayEvent("POST", "/sync", "", `{"cursor":0,"changes":[]}`, map[string]string{"sub": "user-1"})
	// As API Gateway passes headers on: in lower case.
	event.Headers["accept-encoding"] = "gzip, deflate, br"
	res, err := adapter(server.Handler())(context.Background(), event)
	if err != nil || res.StatusCode != 200 || !res.IsBase64Encoded || res.Headers["Content-Encoding"] != "gzip" || res.Headers["Vary"] != "Accept-Encoding" {
		t.Fatalf("%+v %v", res, err)
	}
	raw, _ := base64.StdEncoding.DecodeString(res.Body)
	zr, err := gzip.NewReader(bytes.NewReader(raw))
	if err != nil {
		t.Fatal(err)
	}
	var got sync.Response
	if err := json.NewDecoder(zr).Decode(&got); err != nil || got.Cursor != 50 || len(got.Changes) != 50 {
		t.Fatalf("%+v %v", got, err)
	}

	delete(event.Headers, "accept-encoding")
	res, err = adapter(server.Handler())(context.Background(), event)
	if err != nil || res.IsBase64Encoded || res.Headers["Content-Encoding"] != "" || !strings.HasPrefix(res.Body, `{"cursor":50,`) {
		t.Fatalf("%+v %v", res, err)
	}
}

type fixedSync struct{ res sync.Response }

func (f fixedSync) Sync(context.Context, string, sync.Request) (sync.Response, sync.Stats, error) {
	return f.res, sync.Stats{}, nil
}

func TestAdapterGivesNoSubWithoutAnAuthorizer(t *testing.T) {
	sub := "unset"
	handle := adapter(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { sub = api.SubFrom(r.Context()) }))
	if _, err := handle(context.Background(), gatewayEvent("GET", "/calendar/callback", "state=s", "", nil)); err != nil {
		t.Fatal(err)
	}
	if sub != "" {
		t.Fatalf("sub %q", sub)
	}
}

func TestAdapterOverTheRealRoutesFailsClosedWithoutASub(t *testing.T) {
	server := &api.Server{Log: obs.NewLogger(io.Discard), Now: time.Now}
	res, err := adapter(server.Handler())(context.Background(), gatewayEvent("POST", "/sync", "", "{}", nil))
	if err != nil || res.StatusCode != 401 {
		t.Fatalf("%+v %v", res, err)
	}
}

type fakeInvoker struct {
	in  *lambdasdk.InvokeInput
	err error
}

func (f *fakeInvoker) Invoke(_ context.Context, in *lambdasdk.InvokeInput, _ ...func(*lambdasdk.Options)) (*lambdasdk.InvokeOutput, error) {
	f.in = in
	return &lambdasdk.InvokeOutput{}, f.err
}

func TestAnAccountJobStartsWithoutWaitingForIt(t *testing.T) {
	invoker := &fakeInvoker{}
	if err := startJob(invoker, "the-account-function")(context.Background(), account.Job{Kind: account.JobExport, Sub: "user-1"}); err != nil {
		t.Fatal(err)
	}
	if aws.ToString(invoker.in.FunctionName) != "the-account-function" || invoker.in.InvocationType != lambdatypes.InvocationTypeEvent {
		t.Fatalf("%+v", invoker.in)
	}
	if string(invoker.in.Payload) != `{"job":"export","sub":"user-1"}` {
		t.Fatalf("payload %s", invoker.in.Payload)
	}
}

// countedSync is fixedSync that counts its calls.
type countedSync struct {
	fixedSync
	calls int
}

func (c *countedSync) Sync(ctx context.Context, sub string, req sync.Request) (sync.Response, sync.Stats, error) {
	c.calls++
	return c.fixedSync.Sync(ctx, sub, req)
}

// signedInRoutes are the routes that need a sub, by method and path.
var signedInRoutes = map[string]bool{
	"POST /sync": true, "POST /calendar/connect": true, "POST /calendar/finish": true, "POST /calendar/refresh": true, "POST /calendar/disconnect": true,
	"POST /v1/logs": true, "POST /files/upload": true, "POST /files/download": true, "GET /files/usage": true,
	"POST /account/export": true, "GET /account/export": true, "POST /account/delete": true,
}

func FuzzAdapter(f *testing.F) {
	f.Add("POST", "/sync", "a=1", `{"x":1}`, false, "user-1", "", "", true)
	f.Add("POST", "/sync", "", base64.StdEncoding.EncodeToString([]byte(`{"cursor":0,"changes":[]}`)), true, "user-1", "1800000000", "gzip, deflate, br", true)
	f.Add("POST", "/sync", "", `{"cursor":0,"changes":[]}`, false, "user-1", "soon", "gzip", true)
	f.Add("POST", "/sync", "", "!!!", true, "", "", "", false)
	for _, path := range []string{"//sync", "/../sync", "/./sync", "/%73ync", "/sync/", "/sync%2F", "/sync%zz", "", "sync", "/sync?x=1#y"} {
		f.Add("POST", path, "", "{}", false, "", "", "", false)
	}
	for _, method := range []string{"post", "HEAD", "", "BAD METHOD", "GET", "CONNECT"} {
		f.Add(method, "/files/usage", "", "", false, "", "", "", true)
		f.Add(method, "/sync", "", "{}", false, "", "", "", false)
	}
	for _, route := range []string{"GET /calendar/callback", "POST /calendar/notify", "POST /account/status", "POST /account/delete", "GET /account/export"} {
		method, path, _ := strings.Cut(route, " ")
		f.Add(method, path, "state=s&code=c", "{}", false, "", "", "", false)
		f.Add(method, path, "state=s&code=c", `{"confirm":"DELETE","sub":"user-1"}`, false, "user-1", "1800000000", "", true)
	}
	changes := make([]sync.Change, 50)
	for i := range changes {
		changes[i] = sync.Change{Type: "task", ID: fmt.Sprintf("r%02d", i), Fields: sync.Fields{"title": {V: "Paint the fence", C: "1800000000000-000000-a"}}}
	}
	now := time.UnixMilli(1800000000000)
	f.Fuzz(func(t *testing.T, method, rawPath, query, body string, b64 bool, sub, authTime, acceptEncoding string, hasAuthorizer bool) {
		syncer := &countedSync{fixedSync: fixedSync{sync.Response{Cursor: 50, Changes: changes}}}
		var logs bytes.Buffer
		server := &api.Server{Sync: syncer, Log: obs.NewLogger(&logs), Now: func() time.Time { return now }}
		var seen struct {
			reached bool
			sub     string
			at      time.Time
			header  http.Header
		}
		handler := server.Handler()
		recorder := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			seen.reached, seen.sub, seen.at = true, api.SubFrom(r.Context()), api.AuthTimeFrom(r.Context())
			handler.ServeHTTP(w, r)
			seen.header = w.Header().Clone()
		})
		var claims map[string]string
		if hasAuthorizer {
			claims = map[string]string{"sub": sub, "auth_time": authTime}
		}
		event := gatewayEvent(method, rawPath, query, body, claims)
		event.IsBase64Encoded = b64
		event.Headers["accept-encoding"] = acceptEncoding

		res, err := adapter(recorder)(context.Background(), event)
		if err != nil {
			t.Fatal(err)
		}
		if _, decodeErr := base64.StdEncoding.DecodeString(body); b64 && decodeErr != nil {
			if res.StatusCode != 400 || seen.reached {
				t.Fatalf("an undecodable body: %d, reached %v", res.StatusCode, seen.reached)
			}
			return
		}
		target := rawPath
		if query != "" {
			target += "?" + query
		}
		parsed, reqErr := http.NewRequest(method, target, nil)
		if reqErr != nil {
			if res.StatusCode != 400 || seen.reached {
				t.Fatalf("a request NewRequest refuses: %d, reached %v", res.StatusCode, seen.reached)
			}
			return
		}
		if !seen.reached {
			t.Fatal("the handler was not reached")
		}

		if !hasAuthorizer || sub == "" {
			if seen.sub != "" || syncer.calls != 0 {
				t.Fatalf("sub %q, synced %d times", seen.sub, syncer.calls)
			}
			asked := method
			if asked == "" || asked == "HEAD" {
				asked = "GET"
			}
			p := parsed.URL.Path
			clean := p != "" && path.Clean(p) == p
			if signedInRoutes[asked+" "+p] && clean {
				if res.StatusCode != 401 {
					t.Fatalf("%s %s: %d", method, target, res.StatusCode)
				}
			} else if res.StatusCode >= 200 && res.StatusCode < 300 {
				t.Fatalf("%s %s: %d without a sub", method, target, res.StatusCode)
			}
		}

		_, claimOK := api.AuthTimeClaim(authTime)
		if seen.at.IsZero() == (hasAuthorizer && claimOK) {
			t.Fatalf("auth time %v for claim %q", seen.at, authTime)
		}

		if res.Headers["Content-Encoding"] != "" {
			raw, err := base64.StdEncoding.DecodeString(res.Body)
			if !res.IsBase64Encoded || err != nil {
				t.Fatalf("an encoded body not as base64: %v", err)
			}
			zr, err := gzip.NewReader(bytes.NewReader(raw))
			if err != nil {
				t.Fatal(err)
			}
			if plain, err := io.ReadAll(zr); err != nil || !json.Valid(plain) {
				t.Fatalf("gunzipped body: %v", err)
			}
		} else if res.IsBase64Encoded {
			t.Fatal("a plain body marked as base64")
		}

		if len(res.Headers) != len(seen.header) {
			t.Fatalf("headers %v, handler's %v", res.Headers, seen.header)
		}
		for name, values := range seen.header {
			if res.Headers[name] != strings.Join(values, ", ") {
				t.Fatalf("%s: %q, handler's %q", name, res.Headers[name], values)
			}
		}
	})
}

func TestEdgeOnlyRefusesWhatTheGatewayDeliveredWithoutCloudFrontsHeader(t *testing.T) {
	var reached []events.APIGatewayV2HTTPRequest
	handle := edgeOnly("the-secret", func(_ context.Context, event events.APIGatewayV2HTTPRequest) (events.APIGatewayV2HTTPResponse, error) {
		reached = append(reached, event)
		return events.APIGatewayV2HTTPResponse{StatusCode: 200}, nil
	})
	viaGateway := func(header string) events.APIGatewayV2HTTPRequest {
		event := gatewayEvent("POST", "/account/status", "", "{}", nil)
		event.RequestContext.APIID = "abc123"
		if header != "" {
			event.Headers[originHeader] = header
		}
		return event
	}
	for _, header := range []string{"", "a-guess"} {
		res, err := handle(context.Background(), viaGateway(header))
		if err != nil || res.StatusCode != 403 || res.Body != `{"error":"direct_request"}` || res.Headers["Content-Type"] != "application/json" {
			t.Fatalf("header %q: %+v %v", header, res, err)
		}
	}
	if len(reached) != 0 {
		t.Fatalf("a request round the edge reached the API: %+v", reached)
	}
	// Through CloudFront. The routes never see the header, so nothing can log it.
	if res, err := handle(context.Background(), viaGateway("the-secret")); err != nil || res.StatusCode != 200 {
		t.Fatalf("%+v %v", res, err)
	}
	if _, kept := reached[0].Headers[originHeader]; kept || len(reached) != 1 {
		t.Fatalf("%+v", reached)
	}
	// The release canary invokes the function itself, with no gateway to name. Whoever may invoke it can already act as
	// anyone, so the header would prove nothing.
	if res, err := handle(context.Background(), gatewayEvent("POST", "/sync", "", "{}", map[string]string{"sub": "release-canary"})); err != nil || res.StatusCode != 200 {
		t.Fatalf("%+v %v", res, err)
	}
}
