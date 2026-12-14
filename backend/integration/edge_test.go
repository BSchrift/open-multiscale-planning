package integration

import (
	"io"
	"net/http"
	"strings"
	"testing"
	"time"
)

// The edge (infrastructure/lib/edge.ts): CloudFront, with WAF's limits per sign-in token and per address, in front of
// the gateway, and the API refusing whatever reaches the gateway another way. The limits themselves aren't driven here:
// tripping one takes thousands of requests through the gateway's throttle, which every suite on the deployment shares.
// Neither request signs in, so neither counts against a test user.

func needsEdge(t *testing.T) {
	t.Helper()
	needs(t)
	if target.APIOrigin == "" {
		t.Skip("only a deployment with a zone has the edge")
	}
}

func TestTheAPIIsServedThroughCloudFront(t *testing.T) {
	needsEdge(t)
	res := request(t, "POST", "/account/status", "", nil)
	if res.header.Get("X-Amz-Cf-Id") == "" || res.status != 401 || res.errorCode() != "invalid_token" {
		t.Fatalf("%d %v %s", res.status, res.header, truncated(res.body))
	}
}

func TestARequestRoundTheEdgeIsRefused(t *testing.T) {
	needsEdge(t)
	// Straight to the gateway's own name, which CloudFront sends to, without the header CloudFront adds.
	client := &http.Client{Timeout: 30 * time.Second}
	got, err := client.Post("https://"+target.APIOrigin+"/account/status", "application/json", strings.NewReader("{}"))
	if err != nil {
		t.Fatal(err)
	}
	defer got.Body.Close()
	raw, err := io.ReadAll(got.Body)
	if err != nil {
		t.Fatal(err)
	}
	if res := (response{got.StatusCode, raw, got.Header}); res.status != 403 || res.errorCode() != "direct_request" {
		t.Fatalf("%d %s", res.status, truncated(res.body))
	}
}
