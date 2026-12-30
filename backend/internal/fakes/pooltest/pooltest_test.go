package pooltest_test

import (
	"net/http/httptest"
	"testing"
	"time"

	"github.com/BSchrift/open-multiscale-planning/backend/internal/fakes"
	"github.com/BSchrift/open-multiscale-planning/backend/internal/fakes/pooltest"
)

// standIn is a new pool in memory, whose time passes only when a check waits.
func standIn(t *testing.T) pooltest.Pool {
	t.Helper()
	clock := &fakes.Clock{}
	clock.Set(time.Unix(1800000000, 0))
	pool, err := fakes.NewCognito("http://issuer.test", "app", clock.Now)
	if err != nil {
		t.Fatal(err)
	}
	pool.Pages = true
	pool.AddClient(fakes.PoolClient{ID: "server", Secret: "the-servers", Scopes: []string{"openid", fakes.AdminScope}})
	srv := httptest.NewServer(pool)
	t.Cleanup(srv.Close)
	p := pooltest.Pool{
		Pages: srv.URL, API: srv.URL, Now: clock.Now, Wait: func(d time.Duration) { clock.Set(clock.Now().Add(d)) },
		App:    pooltest.Client{ID: "app", Redirect: "multiscale://auth/callback"},
		Server: pooltest.Client{ID: "server", Secret: "the-servers", Redirect: "https://api.test/account/authenticator/callback"},
		Make: func(*testing.T) pooltest.Account {
			account := pooltest.Account{Username: "ada@example.test", Password: "Correct-horse-1"}
			pool.MakeAccount(account.Username, account.Password)
			return account
		},
		Mail: func(t *testing.T, to string, n int) string {
			t.Helper()
			mail := pool.Mail(to)
			if len(mail) != n {
				t.Fatalf("%d emails to %s, want %d", len(mail), to, n)
			}
			return mail[n-1]
		},
	}
	p.TurnOff = func(t *testing.T, username string) {
		t.Helper()
		if _, refusal := p.Call(t, "AdminSetUserMFAPreference", map[string]any{"Username": username, "SoftwareTokenMfaSettings": map[string]bool{"Enabled": false}}); refusal != "" {
			t.Fatal(refusal)
		}
	}
	return p
}

func TestTheStandInDoesWhatWeCountOnThePoolFor(t *testing.T) { pooltest.Run(t, standIn) }
