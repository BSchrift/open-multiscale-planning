package integration

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"mime"
	"mime/multipart"
	"mime/quotedprintable"
	"net/mail"
	"os"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/aws/aws-sdk-go-v2/aws"
	awsconfig "github.com/aws/aws-sdk-go-v2/config"
	"github.com/aws/aws-sdk-go-v2/service/lambda"
	"github.com/aws/aws-sdk-go-v2/service/s3"
	"github.com/aws/smithy-go"

	"github.com/BSchrift/open-multiscale-planning/backend/internal/fakes/pooltest"
)

// TestNightlySignInCodes checks the real user pool against the list the stand-in passes with each change: what we count
// on it for once codes from an authenticator app are on. Each check has a throwaway account, deleted when it ends, and
// signs in on the real pages with real codes. Only with MULTISCALE_SIGN_IN_CHECKS=1, which staging's nightly sets, since
// one check leaves a setup for ten minutes.
func TestNightlySignInCodes(t *testing.T) {
	needs(t)
	if target.local() {
		// The local stack's pool is the stand-in, which its own tests check (internal/fakes/pooltest).
		return
	}
	needs(t, signInCodes)
	if os.Getenv("MULTISCALE_SIGN_IN_CHECKS") != "1" {
		t.Skip("needs: MULTISCALE_SIGN_IN_CHECKS=1, which staging's nightly sets")
	}
	ctx := context.Background()
	account := target.file.AWS
	cfg, err := awsconfig.LoadDefaultConfig(ctx, awsconfig.WithSharedConfigProfile(account.Profile), awsconfig.WithRegion(account.Region))
	if err != nil {
		t.Fatal("no AWS sign-in for this environment")
	}
	secret, err := ssmSecret(account, "/multiscale/"+target.Env+"/sign-in/server-client-secret")
	if err != nil {
		t.Fatalf("the server's sign-in client's secret: %s", awsProblem(err))
	}
	accounts := throwaways{lambda.NewFromConfig(cfg), target.outputs["ThrowawayFunction"]}
	inbox := &mailbox{client: s3.NewFromConfig(cfg), bucket: target.outputs["CheckMailbox"], since: time.Now().Add(-time.Minute), read: map[string]email{}}
	pool := pooltest.Pool{
		Pages:   target.outputs["CognitoDomain"],
		API:     strings.TrimSuffix(target.cognitoEndpoint(), "/"),
		App:     pooltest.Client{ID: target.outputs["AppClientId"], Redirect: target.file.Auth.SignInCallbackURLs[0]},
		Server:  pooltest.Client{ID: target.outputs["ServerClientId"], Secret: secret, Redirect: target.APIURL + "/account/authenticator/callback"},
		Make:    accounts.make,
		TurnOff: func(t *testing.T, username string) { t.Helper(); accounts.call(t, "turnOffCode", username) },
		Mail:    inbox.nth,
		Now:     time.Now,
		Wait:    time.Sleep,
	}
	// The suites' own client signs in by password with no page, and the pool gives such a sign-in the extra permission.
	// It fails until that client has a secret too, which it needs before anyone's codes can be turned on.
	t.Run("the suites' own client can't set up an authenticator app with a password alone", func(t *testing.T) {
		made := accounts.make(t)
		signedIn, err := target.passwordSignIn(&testUser{made.Username, made.Password})
		if err != nil {
			return
		}
		if _, refusal := pool.Call(t, "AssociateSoftwareToken", map[string]any{"AccessToken": signedIn.access}); refusal == "" {
			t.Error("a stolen password and that client's id are enough to turn codes on and lock someone out")
		}
	})
	pooltest.Run(t, func(*testing.T) pooltest.Pool { return pool })
}

// awsProblem is AWS's name for an error, since its message can name the account, a role or an address.
func awsProblem(err error) string {
	var api smithy.APIError
	if errors.As(err, &api) {
		return api.ErrorCode()
	}
	return "no answer from AWS"
}

// throwaways are accounts made and deleted by the stack's function for them (infrastructure/throwaway).
type throwaways struct {
	client   *lambda.Client
	function string
}

func (a throwaways) make(t *testing.T) pooltest.Account {
	t.Helper()
	var made struct{ Username, Password string }
	if err := json.Unmarshal(a.call(t, "make", ""), &made); err != nil || made.Username == "" {
		t.Fatal("no throwaway account was made")
	}
	t.Cleanup(func() { a.call(t, "delete", made.Username) })
	return pooltest.Account{Username: made.Username, Password: made.Password}
}

func (a throwaways) call(t *testing.T, action, username string) []byte {
	t.Helper()
	in, _ := json.Marshal(map[string]string{"action": action, "username": username})
	out, err := a.client.Invoke(context.Background(), &lambda.InvokeInput{FunctionName: aws.String(a.function), Payload: in})
	if err != nil {
		t.Fatalf("throwaway accounts, %s: %s", action, awsProblem(err))
	}
	// Never the payload: an account's password may be in it.
	if out.FunctionError != nil {
		t.Fatalf("throwaway accounts, %s: the function failed, and its log says why", action)
	}
	return out.Payload
}

type email struct {
	to, text string
	at       time.Time
}

// mailbox is the bucket each email to a throwaway account is put in as it came. Anyone can write to it, so it reads only
// what came since the run began, and keeps only what's to a throwaway account.
type mailbox struct {
	client *s3.Client
	bucket string
	since  time.Time
	mu     sync.Mutex
	read   map[string]email
}

// nth waits for an address's nth email. Cognito's usually takes a few seconds.
func (m *mailbox) nth(t *testing.T, to string, n int) string {
	t.Helper()
	for deadline := time.Now().Add(3 * time.Minute); time.Now().Before(deadline); time.Sleep(3 * time.Second) {
		found, err := m.to(to)
		if err != nil {
			t.Fatalf("the mailbox: %s", awsProblem(err))
		}
		if len(found) >= n {
			return found[n-1].text
		}
	}
	t.Fatalf("email %d never came. The pool sends 50 a day at most", n)
	return ""
}

// to is every email to an address, oldest first.
func (m *mailbox) to(address string) ([]email, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	ctx := context.Background()
	pages := s3.NewListObjectsV2Paginator(m.client, &s3.ListObjectsV2Input{Bucket: aws.String(m.bucket)})
	for pages.HasMorePages() {
		page, err := pages.NextPage(ctx)
		if err != nil {
			return nil, err
		}
		for _, object := range page.Contents {
			if _, done := m.read[*object.Key]; done || aws.ToTime(object.LastModified).Before(m.since) {
				continue
			}
			out, err := m.client.GetObject(ctx, &s3.GetObjectInput{Bucket: aws.String(m.bucket), Key: object.Key})
			if err != nil {
				return nil, err
			}
			// One that can't be read is left, not a failure.
			got, _ := readEmail(io.LimitReader(out.Body, 64<<10))
			out.Body.Close()
			if !strings.HasPrefix(got.to, "throwaway-") {
				got = email{}
			}
			got.at = aws.ToTime(object.LastModified)
			m.read[*object.Key] = got
		}
	}
	var found []email
	for _, e := range m.read {
		if strings.EqualFold(e.to, address) {
			found = append(found, e)
		}
	}
	slices.SortFunc(found, func(a, b email) int { return a.at.Compare(b.at) })
	return found, nil
}

func readEmail(raw io.Reader) (email, error) {
	message, err := mail.ReadMessage(raw)
	if err != nil {
		return email{}, err
	}
	to, err := mail.ParseAddress(message.Header.Get("To"))
	if err != nil {
		return email{}, err
	}
	text, err := emailText(message.Header.Get("Content-Type"), message.Header.Get("Content-Transfer-Encoding"), message.Body)
	return email{to: to.Address, text: text}, err
}

// emailText is a message's text as sent, or its first part's.
func emailText(contentType, encoding string, body io.Reader) (string, error) {
	kind, params, _ := mime.ParseMediaType(contentType)
	if strings.HasPrefix(kind, "multipart/") {
		part, err := multipart.NewReader(body, params["boundary"]).NextRawPart()
		if err != nil {
			return "", fmt.Errorf("an email with no part: %w", err)
		}
		return emailText(part.Header.Get("Content-Type"), part.Header.Get("Content-Transfer-Encoding"), part)
	}
	switch strings.ToLower(encoding) {
	case "base64":
		body = base64.NewDecoder(base64.StdEncoding, body)
	case "quoted-printable":
		body = quotedprintable.NewReader(body)
	}
	text, err := io.ReadAll(body)
	return string(text), err
}

// With no target, as every guard test: the three ways an email's text can be sent, with a colour that looks like a code.
func TestReadingTheCodeInAnEmail(t *testing.T) {
	const head = "To: \"\" <a@check-mail.example.test>\r\nFrom: no-reply@example.test\r\n"
	html := `<p style="color:#123456">Your verification code is 004217.</p>`
	for name, raw := range map[string]string{
		"plain":            head + "Content-Type: text/html\r\n\r\n" + html,
		"quoted-printable": head + "Content-Type: text/html; charset=UTF-8\r\nContent-Transfer-Encoding: quoted-printable\r\n\r\n" + strings.ReplaceAll(strings.Replace(html, " code", " co=\r\nde", 1), `style="`, `style=3D"`),
		"base64 in a part": head + "Content-Type: multipart/alternative; boundary=x\r\n\r\n--x\r\nContent-Type: text/html\r\nContent-Transfer-Encoding: base64\r\n\r\n" + base64.StdEncoding.EncodeToString([]byte(html)) + "\r\n--x--\r\n",
	} {
		got, err := readEmail(strings.NewReader(raw))
		if err != nil || got.to != "a@check-mail.example.test" || pooltest.EmailedCode(t, got.text) != "004217" {
			t.Errorf("%s: %+v, %v", name, got, err)
		}
	}
	if _, err := readEmail(strings.NewReader("not an email")); err == nil {
		t.Error("read something that isn't an email")
	}
}
