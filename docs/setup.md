# Setup

Everything from a new AWS account to the app on your phone, in order. Each deployment is your own: your AWS accounts, your Google OAuth client, your Apple team. Your identifiers go only in your own config folder, outside this repo, starting from the committed `config/*.example.yaml` files.

Run every command from the repo root in zsh, the macOS default, unless a step says otherwise. Expect about two hours, most of it waiting on consoles.

Two environments exist, `staging` and `prod`. Each has its own AWS account, table, Cognito pool, secrets, schedule, alarms, Google client and app build. A third account, `control`, manages the other two and holds your domain if you have one. Do everything on staging first.

## 1. Tools

- Node 26 and Go 1.26.
- Xcode 16 or later, for iPhone. TestFlight uploads need Xcode 27, or [GitHub Actions](#testflight-from-github-actions) makes them.
- Docker, only for the local test suite.
- Git, for your config folder.
- AWS CLI v2, which `make deploy` also uses. **Update it first** if `aws --version` shows anything older than 2.20 or `exe/x86_64` on an Apple silicon Mac. Old versions can't read the `sso-session` profiles created in step 2, and x86 builds need Rosetta.

  ```sh
  curl -o /tmp/AWSCLIV2.pkg https://awscli.amazonaws.com/AWSCLIV2.pkg
  sudo installer -pkg /tmp/AWSCLIV2.pkg -target /
  aws --version
  ```

CDK is a local dev dependency, so don't install it globally.

## 2. AWS accounts and credentials

Three accounts, all under one AWS Organizations organization: `multiscale-control` is the management account, and `multiscale-staging` and `multiscale-prod` are member accounts created from it. You sign in to all three as one user.

1. Create an account at <https://aws.amazon.com> and name it `multiscale-control`. Turn on MFA for the root user, then stop using root. Do the rest of this step in this account.
2. Open **AWS Organizations** and choose **Create an organization**.
3. Choose **Add an AWS account > Create an AWS account**. Name it `multiscale-staging` and give it an email no other AWS account uses, such as `you+multiscale-staging@example.com` if your provider supports `+`. Leave the role name as it is. Do the same for `multiscale-prod`. Each takes a few minutes to appear.
4. Switch the console region to **US West (Oregon)**, open **IAM Identity Center** and choose **Enable**.
5. Under **Users**, add yourself. Accept the emailed invitation and set a password and MFA.
6. Under **Permission sets**, create a predefined one using **AdministratorAccess**.
7. Under **AWS accounts**, select all three accounts, choose **Assign users or groups**, and assign your user with that permission set.
8. Copy the **AWS access portal URL** from the Identity Center dashboard.
9. Make one CLI profile per account. Run `aws configure sso` three times: `multiscale` as the session name, that URL as the start URL, `us-west-2` as the region, then pick the account and name the profile after it.

   ```sh
   aws configure sso   # multiscale-control
   aws configure sso   # multiscale-staging
   aws configure sso   # multiscale-prod
   for p in multiscale-control multiscale-staging multiscale-prod; do
     aws sts get-caller-identity --profile $p --query Account --output text
   done
   ```

   Note each profile's 12-digit account id. When the session expires, run `aws sso login --sso-session multiscale`.
10. In the organization's management account, open **Billing and Cost Management > Budgets** and create a budget, for example a monthly cost budget for the whole organization. Until the management account uses Budgets, AWS refuses the $5 budget each environment creates in a member account with `Account ... is a linked account. To enable budgets for your account, ask the payer account to enable budgets first`.

One account also works. Skip the Organizations parts, 2 and 3 above, assign the permission set to that one account and make one profile. Use the same account id and profile in all three config files in step 4, and that profile wherever this guide names `multiscale-control`, `multiscale-staging` or `multiscale-prod`.

## 3. The domain (optional)

A domain is optional. Each environment gets a zone under it and serves its API at `api.<zone>`, its sign-in page at `auth.<zone>`, releases at `downloads.<zone>` and `release.<zone>`, and the web app at the zone itself, so the apps, the sign-in page and Google's redirect use your name rather than AWS's. Without one, the API and sign-in keep their AWS addresses and there's nowhere to release updates to: skip this step and step 6, and leave out the `dns` sections in step 4.

1. Open the AWS access portal, sign in to `multiscale-control`, and open **Route 53 > Registered domains > Register domains**.
2. Register the domain and confirm the contact email Route 53 sends. Registration can take from minutes to a day.

Route 53 also creates a hosted zone for the domain and points the domain at it. Keep it: the control stack uses it. Note its id, which starts with `Z`, from **Route 53 > Hosted zones**, or:

```sh
aws route53 list-hosted-zones-by-name --dns-name example.com --profile multiscale-control \
  --query "HostedZones[?Name=='example.com.'].Id" --output text   # your domain; the id follows /hostedzone/
```

## 4. The config folder

Your config lives in a folder of its own, kept in a private Git repository of yours, so it never goes near this public one. Every command reads it from `MULTISCALE_CONFIG_DIR`. Without that variable, commands read `config/` in this repo, where git ignores your files.

1. Create an empty private repository, for example `multiscale-config` on GitHub, and clone it:

   ```sh
   git clone git@github.com:<you>/multiscale-config.git ~/multiscale-config
   echo 'export MULTISCALE_CONFIG_DIR="$HOME/multiscale-config"' >> ~/.zshrc
   source ~/.zshrc
   for e in control staging prod; do cp config/$e.example.yaml "$MULTISCALE_CONFIG_DIR/$e.yaml"; done
   ```

2. Fill in all three files. The first deploy refuses any example value still in them. Keep account ids in quotes: without them YAML reads a number, and loading stops.

   `control.yaml`:

   | Field | Value |
   | --- | --- |
   | `aws.account` | The control account's id, from step 2. |
   | `aws.region` | `us-west-2`, unless you have a reason to move. |
   | `aws.profile` | `multiscale-control`. |
   | `dns.domain` | Your domain from step 3, such as `example.com`. Without one, delete the `dns` section. The public site goes on `www.` of it, and every app build links to its privacy page from Settings; a build with no domain shows no link. |
   | `dns.hostedZoneId` | The id of the zone Route 53 made for the domain in step 3, such as `Z0123456789ABCDEFGHIJ`. |
   | `dns.txt` | Optional. TXT values on the domain itself, such as `google-site-verification=…` from Google Search Console. |

   `staging.yaml` and `prod.yaml`:

   | Field | Value |
   | --- | --- |
   | `aws.account` | That environment's account id, from step 2. |
   | `aws.region` | `us-west-2`, unless you have a reason to move. |
   | `aws.profile` | `multiscale-staging` or `multiscale-prod`. |
   | `alarmEmail` | Where alarms and budget alerts go. |
   | `auth.cognitoDomainPrefix` | A globally unique name for the sign-in page, such as `multiscale-staging-` plus something of yours. Lowercase, without `aws`, `amazon` or `cognito`. |
   | `auth.signInCallbackUrls` | Leave as they are. iPhone returns to `multiscale://`, and a desktop install to `multiscale://` on prod and `multiscale-staging://` on staging. |
   | `dns.zone` | This environment's zone under your domain, such as `staging.example.com` and `app.example.com`. Without a domain, delete the `dns` section. |
   | `integration.testUser` | The email of a dedicated test user, created in step 8. No email is ever sent to it. |
   | `integration.historyUser` | Staging only: the email of the history-scale test's own user, created in step 8. `make test-history ENV=staging` seeds its account, and staging's deployed web suite (`make test-deployed`, and the release pipeline's staging step) signs in as it too, so the pipeline needs it. |
   | `integration.capabilities` | Keep `googleClient`, set up in step 9. Add `secondUser` to also prove one user can't read another's records; it needs `integration.secondTestUser`, a second test user's email, and the deploy creates that user. Add `testCalendar` only if the test user is connected to a dedicated Google account, and only on staging. Each person connects their own Google account, so the test user's leaves yours alone, but a Google account connects to one person at a time: use one only the test user connects. |
   | `app.bundleId` | Optional. The Mac app's id, if you want your own, such as `com.yourname.multiscale`. Add it as `app:` with `bundleId:` below it. |
   | `paging.busArn` | Optional, prod only: the ARN of a central pager's EventBridge bus, in another account in the same Region, which `config/env/prod.yaml`'s `paging.alarms` go to as well as emailing. Add it as `paging:` with `busArn:` below it. Without it nothing pages. [releasing.md](releasing.md#paging) covers it, and the order to turn it on in. |
   | `files` | Leave it out: `make files-key` writes it in step 7. It holds the public keys CloudFront checks attachments' download links against, and `signWith`, the one the API signs with. |

   No password or secret goes in these files. Test-user passwords go to SSM in step 8. The app's own settings, its limits and what differs between staging and prod for everyone, aren't copied here: they're public, in `config/protocol.yaml` and `config/env/`, as [config.md](config.md) explains.

3. Commit them. `make deploy` adds `<env>.outputs.json`, the stack's outputs, and `<env>.deployed`, the commit it deployed and when. Commit after each deploy, and the repository records what is live with which config.

   ```sh
   (cd "$MULTISCALE_CONFIG_DIR" && git add -A && git commit -m "Config" && git push)
   ```

## 5. Bootstrap

Once per account and region. Bootstrapping an account twice is harmless, so this works for one shared account too:

```sh
cd infrastructure
npm ci
for p in multiscale-control multiscale-staging multiscale-prod; do
  AWS_PROFILE=$p npx cdk bootstrap "aws://$(aws sts get-caller-identity --profile $p --query Account --output text)/us-west-2"
done
# With a domain, the www page's stack lives in us-east-1, where CloudFront takes certificates.
AWS_PROFILE=multiscale-control npx cdk bootstrap "aws://$(aws sts get-caller-identity --profile multiscale-control --query Account --output text)/us-east-1"
cd ..
```

## 6. Deploy control

Only with a domain. Deploy it before staging and prod, which delegate their zones from it.

```sh
make deploy ENV=control
```

Every `make deploy` signs in with the `aws.profile` and `aws.region` in that environment's file, and stops if the signed-in account isn't its `aws.account`. This one lets the staging and prod accounts add their zones under the domain's zone. It never changes the domain's zone itself, apart from those records and `www`, and deleting the stack leaves it alone.

It also deploys `Multiscale-site` first: the pages in `site/` at `https://www.<your domain>`, served by CloudFront from a private bucket with a certificate it validates in the domain's zone. The first deploy takes about 10 minutes while the certificate and distribution come up. Google's consent screen setup asks for a home page and a privacy policy, which are `https://www.<your domain>/` and `https://www.<your domain>/privacy.html`.

To add a zone to staging or prod later, set its `dns.zone`, run `make deploy ENV=control` again, then deploy that environment. To remove one, do it the other way round: delete that environment's `dns` section and deploy it, which removes its record from the domain's zone while control still allows that, then deploy control. To rename one, remove it, then add the new name.

## 7. Deploy staging

With a domain, first give the API's edge its header. CloudFront adds it to every request it sends the API, and the API refuses a request that comes without it, so nothing gets round the edge's limits ([releasing.md](releasing.md#the-edge-limit)). It's a String parameter, not a SecureString, because CloudFormation can only put a String into CloudFront's settings. Make it once per environment, before that environment's first deploy with a domain:

```sh
aws ssm put-parameter --profile multiscale-staging --region us-west-2 --name /multiscale/staging/origin-verify \
  --type String --value "$(openssl rand -hex 32)"
```

Then:

```sh
make files-key
make deploy
```

`ENV=staging` is the default for both.

`make files-key` makes the key pair attachments' download links are signed with. The private key goes to SSM at `/multiscale/staging/files/<name>`, where only the API reads it, and the public half to `files` in `staging.yaml`, which the stack gives CloudFront to check each link against. The name is `k` and today's date unless you pass `NAME=`. Attachments stay off until it exists: a deploy without it has no files bucket or files host, and the API answers `/files/*` as not configured. Run it once; to change the key later, see [Rotating the files signing key](#rotating-the-files-signing-key).

To turn attachments on for an environment that's already deployed, run `make files-key` for it, then `make pipeline-config` if the release pipeline is set up, then deploy. The pipeline deploys from its own copy of `<env>.yaml`, and a copy without `files` takes the files host away again; the bucket stays, with what's in it.

`make deploy` checks `staging.yaml`, builds the five Lambdas for arm64, deploys `Multiscale-staging`, and writes `staging.outputs.json` and `staging.deployed` to your config folder. CDK asks you to approve the new IAM roles the first time: answer `y`.

Then:

- Open the email from AWS Notifications and choose **Confirm subscription**, or alarms won't reach you. With a domain there are two: the second is the edge's alarm topic, in us-east-1 beside its metrics.
- Commit the config folder, as in step 4.
- Load the outputs into your shell. Later steps use these:

  ```sh
  out() { node -p "require('$MULTISCALE_CONFIG_DIR/$1.outputs.json').$2"; }
  ```

The worker-silent alarm only watches a connected calendar: while none is connected, each run counts as a success.

## 8. Create the Cognito users

The `make` targets pick their profile from your config. Plain `aws` commands, in this step and the next two, use the one you export:

```sh
export AWS_PROFILE=multiscale-staging AWS_REGION=us-west-2
```

Self sign-up is off, so accounts exist only if you make them. Create one for yourself and the test user from `integration.testUser`. The integration suite signs in as the test user, so it never touches your data. Its password goes to SSM in the staging account, where the tests read it.

```sh
POOL=$(out staging UserPoolId)

# Your user. Use your own email. The password prompt doesn't echo.
EMAIL=you@example.com
aws cognito-idp admin-create-user --user-pool-id "$POOL" --username "$EMAIL" \
  --user-attributes Name=email,Value="$EMAIL" Name=email_verified,Value=true --message-action SUPPRESS
read -rs "PASSWORD?Password: "; echo
aws cognito-idp admin-set-user-password --user-pool-id "$POOL" --username "$EMAIL" --password "$PASSWORD" --permanent

# The test user: integration.testUser in staging.yaml.
TEST_EMAIL=integration-test@example.com
aws cognito-idp admin-create-user --user-pool-id "$POOL" --username "$TEST_EMAIL" \
  --user-attributes Name=email,Value="$TEST_EMAIL" Name=email_verified,Value=true --message-action SUPPRESS
TEST_PASSWORD=$(openssl rand -hex 16)Aa1-
aws cognito-idp admin-set-user-password --user-pool-id "$POOL" --username "$TEST_EMAIL" --password "$TEST_PASSWORD" --permanent
aws ssm put-parameter --type SecureString --name /multiscale/staging/test-user-password --value "$TEST_PASSWORD"
unset TEST_PASSWORD
```

To change a stored password later, add `--overwrite`.

With `secondUser` in `integration.capabilities`, the deploy creates the user in `integration.secondTestUser` itself, verified and sent no email like the test user above, with a new password it stores as `/multiscale/staging/second-test-user-password` and never prints. Each deploy leaves a user that's already there alone. If that email already belongs to a user in the pool and no password is stored for it, the deploy stops and says so, rather than reset someone's password: name another user. Taking `secondUser` out leaves the user and its password where they are.

For `make test-history ENV=staging`, make one more user. The history-scale test seeds a made-up five-year account into it, about 40,000 records that stay there, so it has a user of its own rather than sharing the test user. Put its email in `integration.historyUser` in `staging.yaml`, then:

```sh
# The history user: integration.historyUser in staging.yaml.
HISTORY_EMAIL=history-test@example.com
aws cognito-idp admin-create-user --user-pool-id "$POOL" --username "$HISTORY_EMAIL" \
  --user-attributes Name=email,Value="$HISTORY_EMAIL" Name=email_verified,Value=true --message-action SUPPRESS
HISTORY_PASSWORD=$(openssl rand -hex 16)Aa1-
aws cognito-idp admin-set-user-password --user-pool-id "$POOL" --username "$HISTORY_EMAIL" --password "$HISTORY_PASSWORD" --permanent
aws ssm put-parameter --type SecureString --name /multiscale/staging/history-user-password --value "$HISTORY_PASSWORD"
unset HISTORY_PASSWORD
```

Passwords need 8 characters with upper case, lower case, a digit and a symbol.

## 9. Create the Google OAuth client

Staging and prod each get their own client. Use a Google account you are happy to test with on staging, because connecting creates a **Time blocks** calendar there.

1. At <https://console.cloud.google.com>, create a project named `multiscale-staging`.
2. Under **APIs & Services > Library**, enable **Google Calendar API**.
3. Open **Google Auth Platform** and choose **Get started**. Enter the app name and your email, pick **External** as the audience, and finish.
4. Under **Data Access > Add or remove scopes**, add these three, pasting each into **Manually add scopes**, then save:
   - `https://www.googleapis.com/auth/calendar.app.created`
   - `https://www.googleapis.com/auth/calendar.events.readonly`
   - `https://www.googleapis.com/auth/calendar.calendarlist.readonly`
5. Under **Clients > Create client**, choose **Web application**. Add one **Authorized redirect URI**, the exact output of:

   ```sh
   out staging GoogleRedirectUri
   ```

   Copy the client id and client secret.
6. **Move it to In production.** Under **Audience**, choose **Publish app** and confirm. Don't skip this: refresh tokens on a project in Testing expire after 7 days. You don't need to submit for verification.
7. Store the secrets. Each person's connection is stored when they connect, in the table, encrypted with the stack's own KMS key, so there's no token to store here.

   ```sh
   read -r "CLIENT_ID?Client id: "
   read -rs "CLIENT_SECRET?Client secret: "; echo
   aws ssm put-parameter --type SecureString --name /multiscale/staging/google/client-id --value "$CLIENT_ID"
   aws ssm put-parameter --type SecureString --name /multiscale/staging/google/client-secret --value "$CLIENT_SECRET"
   aws ssm put-parameter --type SecureString --name /multiscale/staging/google/state-secret --value "$(openssl rand -base64 32)"
   aws ssm put-parameter --type SecureString --name /multiscale/staging/google/channel-key --value "$(openssl rand -base64 32)"
   unset CLIENT_SECRET
   ```

   The channel key signs the token on each channel Google keeps for push notifications, so the webhook can tell
   Google's from a forgery. Without it, the webhook rejects every notification and the worker makes no channels, so
   `calendar.push` works as `off` ([releasing.md](releasing.md#google-calendar-push)).

## 10. Connect Google

You can do this from **Settings > Google Calendar > Connect** in the app once it's installed. To connect before any build exists, ask the API directly, signed in as yourself:

```sh
TOKEN=$(aws cognito-idp initiate-auth --client-id "$(out staging TestClientId)" --auth-flow USER_PASSWORD_AUTH \
  --auth-parameters "{\"USERNAME\":\"$EMAIL\",\"PASSWORD\":\"$PASSWORD\"}" \
  --query AuthenticationResult.AccessToken --output text)
curl -s -X POST -H "Authorization: Bearer $TOKEN" -d '{"return":"multiscale://auth/callback"}' "$(out staging ApiUrl)/calendar/connect" |
  node -p 'const b = require("fs").readFileSync(0, "utf8"); try { JSON.parse(b).url ?? b } catch { b }'
# Paste the multiscale:// address the browser was sent to after Google.
read -r BACK
node -p 'const q = new URL(process.argv[1]).searchParams; JSON.stringify({ code: q.get("calendar_code"), state: q.get("calendar_state") })' "$BACK" |
  curl -s -X POST -H "Authorization: Bearer $TOKEN" -d @- "$(out staging ApiUrl)/calendar/finish"
unset PASSWORD TOKEN BACK
```

`$EMAIL` and `$PASSWORD` are your own from step 8.

It prints the consent URL, decoded from the JSON response so its `&`s are intact, or the error if there's no URL. Open the URL within a few minutes. Google warns that it hasn't verified the app, which is expected for your own client: choose **Advanced**, then **Go to (app name)**, and allow the three scopes. Google then sends the browser back to the app's address, `multiscale://auth/callback?calendar_code=…&calendar_state=…`, where the app would finish it signed in. With no app installed the browser can't open it: copy it from the address bar, or from the network panel of the browser's developer tools, and paste it for the second request, which finishes it as you. It answers nothing when it worked, or the error. Afterwards a **Time blocks** calendar appears in that Google account, and the worker keeps it matching your plan, running for each connected person every 30 minutes.

## 11. Run the integration suite against staging

```sh
make test-integration ENV=staging
make smoke
```

Both read `staging.yaml` and `staging.outputs.json` from your config folder, and the test-user passwords from SSM with the file's profile and region. The suite signs in with the stack's test client, which allows password sign-in; the app's client doesn't.

The suite signs in as the test user, uses unique ids per run and cleans up. Other suites, and the pipeline's nightly run, may sync as the same user meanwhile, so a test counts and orders only the records its own run wrote; locally, `TestFeedTestsHoldWhileAnotherDeviceWrites` runs those tests again with another device writing as the same user. Its records stay behind as deleted rows in the test user's data until the deleted period ends, minutes on staging and 30 days on prod, as [retention.md](retention.md) describes. Run one suite at a time against a deployment. Tests that need a fake clock or injected failures are listed as skipped. Google checks skip unless `testCalendar` is set. `make smoke` is the fast subset, and also confirms that a log line and the `SyncRecordsMerged` and `ItemCollectionSizeGB` metrics arrive in CloudWatch, which can take a few minutes. The second shows DynamoDB reporting each user's size, which the alarm in [sync.md](sync.md) watches. It warns if the calendar worker hasn't run yet, which is normal within 30 minutes of a first deploy.

Check the `Multiscale-staging` dashboard under **CloudWatch > Dashboards**. Nothing should be red.

Then the retention suite, which writes one record of each kind as the test user and waits out staging's periods, minutes long, while staging's cleanup removes what expires. It takes about 35 minutes, and `make test-deployed` runs it too:

```sh
make test-retention
```

The browser tests can also sign in to staging, as two devices of the same test user. They run the app at `http://localhost:5199`, so Cognito has to allow that as a sign-in callback. Add `http://localhost:5199/auth/callback` to `auth.signInCallbackUrls` in `staging.yaml`, run `make deploy` again, then:

```sh
(cd frontend && npm ci && npx playwright install chromium)   # once
make test-e2e ENV=staging
```

This builds the app from `staging.outputs.json`, signs in through the Cognito sign-in page as `integration.testUser`, with its password from SSM, and runs only the signed-in tests. Everything they create is deleted at the end, apart from the test user's settings. The sign-in expiry test needs the local stack's clock, so it's listed as skipped. Against prod it also needs `CONFIRM_PROD=yes`, and the same callback in `prod.yaml`.

Before a release, check this checkout's web bundle against the oldest one prod serves, on the same callback:

```sh
make test-compat ENV=staging
```

This reads the version each of prod's surfaces serves, the web app's `version.json` and each feed, and takes the oldest by build (`frontend/scripts/compat-base.ts`), since one person's devices can run all of them at once and the widest gap is the one to test. It builds the web bundle at that version's commit and at this checkout, both for staging, and serves them from `http://localhost:5199`. One browser opens each in turn on the same data, as an update and a rollback after a failed trial do on a device, and then an old and a new device sign in as the test user and sync captures, dates, ticks and deletes both ways. `BASE=<commit>` picks a different old bundle. `make test-deployed` runs it against staging, and `make test-compat` and `make test-e2e` run it against a local stack, with `origin/main` as the old bundle when there's no config folder, as in CI.

The iPhone app's tests can do the same on the Simulator, with the `multiscale://auth/callback` callback that's already in the example config:

```sh
make test-ios ENV=staging
```

This runs only the signed-in test: the app signs in from Settings as the test user, captures an item, then deletes it, and the test checks both reached staging by signing in with the test client. Against prod it also needs `CONFIRM_PROD=yes`. With the default `ENV=local`, `make test-ios` starts its own local stack for that test, or lists it as skipped where Docker isn't running.

### The history-scale test

`make test-history` measures how the apps hold up on a large account, against the budgets in [performance.md](performance.md): a made-up five years of one heavy user's weeks, about 40,000 records, a fifth of them deleted. It seeds them through the sync API, then signs in as a new browser, a new Mac install and a new iPhone, and times each one's first sync to a usable app, Today and Week, and on the web an edit's save. It's slow, so it runs on demand and before releases, not on every PR.

```sh
make test-history                          # a local stack it starts, seeded each run
make test-history ENV=staging              # integration.historyUser, from step 8
HISTORY_REPORT_ONLY=1 make test-history    # every number against its budget, failing only on missing records
```

It fails when a budget is missed or a part fails, such as an iPhone that isn't usable within the 25 minutes it's allowed, and prints each number beside its budget either way. With `HISTORY_REPORT_ONLY=1` those are only reported: it fails only when a device holds fewer live records than were seeded (a first sync leaves out what was deleted before it began), or the history wasn't seeded, since those are about whether the data arrived rather than how fast. `SKIP_IOS=1` leaves out the iPhone, much the slowest part.

On staging it signs in through the hosted sign-in page as the history user: the browser at `http://localhost:5199`, so it needs the `http://localhost:5199/auth/callback` callback the browser tests above need, and the Mac app at `multiscale-staging://auth/callback` and the iPhone at `multiscale://auth/callback`, which the example config already has. The first run seeds the account, paced to 500 write units a second, half of what one user's partition takes, so the table's throttling alarm stays quiet; `HISTORY_WRITE_UNITS` changes the pace. Every record has a fixed id and clock, so later runs write nothing, though they still send every batch. When the made-up records change, `HISTORY.version` in `frontend/src/core/history-testing.ts` goes up, so a reseed's clocks win; records the new version no longer makes stay behind, and a fresh history user starts clean.

`make test-deployed` runs it on staging with `HISTORY_REPORT_ONLY=1`, and `SKIP_HISTORY=1` leaves it out. A release checks staging the same way, so a missed budget never holds up a release; a device missing records still fails it.

## 12. Deploy prod

Prod always takes an explicit `ENV=prod`, for its own files key too. With a domain, make `/multiscale/prod/origin-verify` first, as in step 7, with `--profile multiscale-prod` and a value of its own:

```sh
make files-key ENV=prod
make deploy ENV=prod
```

Then repeat for prod, replacing `staging` with `prod` everywhere, starting with `export AWS_PROFILE=multiscale-prod AWS_REGION=us-west-2` for plain `aws` commands:

1. Confirm prod's alarm subscription emails, two with a domain, and commit the config folder.
2. Step 8: create your user and the test user in the prod pool, with the password at `/multiscale/prod/test-user-password`.
3. Step 9: a new Google project and client `multiscale-prod`, with prod's redirect URI, moved to **In production**, and the four `/multiscale/prod/google/*` parameters.
4. Step 10: connect your real Google account.
5. Optionally, run the suite. It's safe, because it stays inside the test user:

   ```sh
   make test-integration ENV=prod CONFIRM_PROD=yes
   make smoke ENV=prod CONFIRM_PROD=yes
   ```

`Multiscale-prod` has termination protection on. Tables and user pools have deletion protection and are retained even if a stack is deleted, so check for leftovers if you ever tear down.

## 13. Build the desktop app

Builds take the environment, so a staging install and a prod install each reach their own backend. A build reads `<env>.outputs.json` and `<env>.yaml` from your config folder, and the domain in `control.yaml` for the privacy policy's link.

```sh
cd frontend
npm ci
ENV=prod npm run electron:build
cd ..
```

Open the disk image in `frontend/release/prod/` and drag **Multiscale** to Applications. Sign in with the prod user from step 12.

A disk image built on this Mac opens as it is. A downloaded one opens without a warning only once it's notarized, which `scripts/mac-app.sh` and the Mac release do when step 15's Developer ID and App Store Connect key are set up. Until then the build is signed ad hoc, and macOS refuses to open a downloaded copy until you choose **Open Anyway** under **System Settings > Privacy & Security**.

With a domain, release instead, and the installed apps keep themselves up to date. See [Releasing updates](#releasing-updates).

## 14. Install on your phone with a free personal team

This needs only an Apple ID, no membership.

1. In Xcode, open **Settings > Accounts** and add your Apple ID. Select it, choose **Manage Certificates**, and add an **Apple Development** certificate.
2. Find your team id, the 10 characters after `OU=`:

   ```sh
   security find-certificate -c "Apple Development" -p | openssl x509 -noout -subject
   ```

3. Create your signing config, which git ignores:

   ```sh
   cp frontend/ios/App/Config.example.xcconfig frontend/ios/App/Config.local.xcconfig
   ```

   In it, set `DEVELOPMENT_TEAM` to that id. A free team also needs a bundle id nobody else has registered, so uncomment `MULTISCALE_BUNDLE_ID` and use something of your own, such as `com.yourname.multiscale`. Leave `MULTISCALE_EXTENSIONS` commented out.
4. Build and open the project:

   ```sh
   cd frontend
   npm ci
   ENV=prod npm run ios:sync
   open ios/App/App.xcodeproj
   cd ..
   ```

5. Connect the phone by cable, unlock it and tap **Trust**. Once Xcode has seen the phone, turn on **Settings > Privacy & Security > Developer Mode** on the phone and let it restart.
6. In Xcode, choose your phone as the run destination and press **Run**. If it reports a signing problem, open the **App** target's **Signing & Capabilities** and check that your Personal Team is selected.
7. The first launch is refused. On the phone, open **Settings > General > VPN & Device Management**, select your Apple ID and tap **Trust**. Then run again.

Limits of a free team:

- The install stops launching after **7 days**. Reconnect and press **Run** again. Your data stays.
- Three apps per device at a time.
- App Groups aren't available, so the share sheet and the Home Screen widgets, which read what the app writes there, are left out of the build. Everything else works, including notifications and the Control Center capture button, which only opens the app and so needs no App Group. On iOS 18, add it from Control Center's controls.

## 15. What changes with a paid membership

The Apple Developer Program costs about $99 a year; check the current price when you enroll.

1. Enroll at <https://developer.apple.com/programs/>.
2. In `frontend/ios/App/Config.local.xcconfig`, set `DEVELOPMENT_TEAM` to the paid team's id and uncomment `MULTISCALE_EXTENSIONS = YES`. That one setting builds in the share sheet, and App Groups now provision automatically.
3. In Xcode, press **Run** again.
4. Installs now last a year instead of 7 days. TestFlight builds, if you prefer them, last 90 days.
5. Sign the Mac app with your Developer ID. In Xcode, open **Settings > Accounts**, select the paid team, choose **Manage Certificates**, and add a **Developer ID Application** certificate. Only the team's Account Holder can. Check that the keychain has it:

   ```sh
   security find-identity -v -p codesigning
   ```

   Every Mac build now signs with it, and with the hardened runtime. A Mac without one, such as a contributor's, still builds the app, signed ad hoc.
6. Let `codesign` use the certificate's key without asking, since a build can't answer a prompt: in **Keychain Access**, under **login > My Certificates**, expand the certificate, open its private key, and under **Access Control** add `/usr/bin/codesign`.
7. Make the key that notarizes it. In App Store Connect, open **Users and Access > Integrations > App Store Connect API** and generate a team key with **Developer** access, or **Admin** to upload to TestFlight as well (see [TestFlight](#testflight)). Download it, which you can do only once, and move it into your config folder with the name it came with, `AuthKey_<key id>.p8`. Save the **Issuer ID** shown above the keys beside it:

   ```sh
   echo '<issuer id>' > "$MULTISCALE_CONFIG_DIR/asc-issuer-id"
   chmod 600 "$MULTISCALE_CONFIG_DIR"/AuthKey_*.p8 "$MULTISCALE_CONFIG_DIR/asc-issuer-id"
   ```

   `ENV=<env> MULTISCALE_CONFIG_DIR=<config folder> scripts/mac-app.sh` now notarizes the Mac app and its disk image, staples Apple's ticket to both so that they open offline too, and checks them with `spctl` and `xcrun stapler validate`. It stops if any of that fails. Without the key, it says so and builds the app signed but not notarized. To replace the key, revoke it in App Store Connect and swap both files.
8. Let GitHub Actions build, sign and notarize the Mac app for each commit that needs a new one, which the release pipeline checks and publishes. It needs the certificate and key from items 5 and 7 in a GitHub environment that only `main` can use: see [Setting up the Mac release](releasing.md#setting-up-the-mac-release). When you replace either, set its secret again.

## Real-phone checklist

A Simulator can't prove these, so check them once on a real phone:

- [ ] Force-quit the app, wait for a block's notification, and tap each action. The answer is recorded.
- [ ] A notification fires with no network.
- [ ] Hold to drag and pinch to zoom feel right on Week.
- [ ] Key screens stay quick with a year or more of data.
- [ ] The Control Center capture button opens Capture.
- [ ] With a paid team: the share sheet saves into Inbox.
- [ ] With a paid team: the widgets on the Home Screen, the Lock Screen and in StandBy show the day, move on at a block's start and end, and a Start or Pause on the medium Now and next applies when the app opens, with its toast. XCUITest can't place a widget, so this is the one look at them in place.

## TestFlight

With a paid membership, testers can install the iPhone app from TestFlight instead of Xcode. A TestFlight build is a prod build of one commit, so it takes prod's updates like any other prod build. `make testflight` archives it, signs it for App Store Connect and uploads it, and a prod release does the same as its last step. App Store Connect takes only builds made with Xcode 27 or later from April 2027, and warns of it before then, so on a Mac with an older Xcode, upload [from GitHub Actions](#testflight-from-github-actions) instead. Once that's set up, GitHub Actions uploads a build by itself for each push to main that changes the iPhone app's native code, and the release pipeline switches the iPhone feed once testers can install it.

Once:

1. **The App Store Connect key** from step 15, with **Admin** access. Signing for App Store Connect uses Apple's cloud-managed distribution certificates, and keys with Developer or App Manager access are refused them. If your key has less, generate an Admin one the same way and swap it for the old one, since the config folder holds only one. The issuer id stays the same.
2. **The App Group the share sheet and the widgets share.** A build from the command line can't register it, so register it once in the [developer account](https://developer.apple.com/account/resources/identifiers/list/applicationGroup): add `group.<bundle id>`, where the bundle id is `MULTISCALE_BUNDLE_ID` from `frontend/ios/App/Config.xcconfig` or your `Config.local.xcconfig`. Then open the identifiers `<bundle id>`, `<bundle id>.share` and `<bundle id>.capture` (the widget extension, with the Capture control), and on each, choose **Configure** beside **App Groups** and select it. An identifier added to the group later needs the same, before the next build.
3. **Check the signing.** `make testflight EXPORT_ONLY=1` archives and exports the app without uploading it, and says where it put it.
4. **The app record.** In App Store Connect, choose **Apps > + > New App**: iOS, a name, your bundle id and any SKU. Then fill in the app's **TestFlight > Test Information**.
5. **An account for Beta App Review.** External testers get a build once Beta App Review has passed it, and the reviewer has to sign in. Make a prod account for them with an address of your own choosing. It prints the email and where the password is, never the password itself:

   ```sh
   make review-user EMAIL=app-review@example.com
   export AWS_PROFILE=multiscale-prod AWS_REGION=us-west-2
   aws ssm get-parameter --with-decryption --name /multiscale/prod/review-user-password --query Parameter.Value --output text
   ```

   Paste the email and the password into **Test Information > Sign-in required**.

Each build:

- `make testflight` uploads the checkout's commit, so commit first. The build number is the commit's time, as a release's is. It stops before building when Xcode is older than 26, App Store Connect has no app record yet, or it already has that build, and before uploading when the archived app has a symbolic link, which App Store Connect refuses. It then waits while App Store Connect processes the build, usually within half an hour, stopping with Apple's reasons if App Store Connect refuses the upload, gives it to the external group **Testers**, describes it with its commit's subject, submits it for Beta App Review, and prints the group's public link. The first run makes the group, with the public link on and no limit. `node scripts/testflight.ts testers <config folder> <build>` in `frontend` does that step again on its own, for a build whose upload finished but whose wait ran out.
- The app declares that it uses no encryption beyond HTTPS, so uploads ask no export compliance questions.

Testers need an account as well as an invitation, since self sign-up is off:

```sh
make tester EMAIL=tester@example.com
```

It makes the account in prod's pool, or staging's with `ENV=staging`, and Cognito emails the tester a temporary password, which they replace when they first sign in. It refuses an email that already has an account. A pool without its own email setup sends from Cognito's default address, which allows 50 emails a day and can land in spam. The temporary password lasts 7 days unless the pool says otherwise; to send a new one:

```sh
aws cognito-idp admin-create-user --user-pool-id "$(out prod UserPoolId)" --username tester@example.com \
  --message-action RESEND --desired-delivery-mediums EMAIL
```

Then send them the **Testers** group's public link, which each upload prints and GitHub Actions shows in its run's summary. A build reaches them once Beta App Review has passed it; later builds of the same version usually pass at once. Members of your App Store Connect team can also be internal testers, who need no review.

### TestFlight from GitHub Actions

`.github/workflows/testflight.yml` runs the same `scripts/testflight.sh` on one of GitHub's Macs, with Xcode 27, for a commit on `main`. It runs for each push to `main`, and uploads only when the iPhone app's native code differs from TestFlight's latest build's, however that was uploaded, since Beta App Review sees each build and GitHub's Macs are shared with CI. Every hour, `.github/workflows/testflight-review.yml` tells the release pipeline which build testers can install, so it can switch the iPhone feed: see [iPhone apps from TestFlight](releasing.md#iphone-apps-from-testflight). Both run in the `release` environment, which holds the App Store Connect key and may need your approval ([releasing.md](releasing.md#the-release-environment)).

Once, after steps 1, 2 and 4 above:

1. **The key and the build's config.** Setting up the Mac release puts `ASC_API_KEY`, `ASC_KEY_ID`, `ASC_ISSUER_ID` and `MAC_BUILD_CONFIG` in the environment ([releasing.md](releasing.md#setting-up-the-mac-release)), and the TestFlight upload reads the same. The key must be the Admin one, which notarizes as well.
2. **Your team id**, which the iPhone app takes from `DEVELOPMENT_TEAM` in your `Config.local.xcconfig` on a Mac. As a secret, it stays out of the run's log, which anyone can read on a public repository:

   ```sh
   repo=<owner>/<repo>
   gh secret set APPLE_TEAM_ID --env release --repo "$repo" \
     --body "$(sed -n 's/^DEVELOPMENT_TEAM *= *//p' frontend/ios/App/Config.local.xcconfig)"
   ```

3. **The release pipeline's part,** so it switches the iPhone feed: [Setting up TestFlight from GitHub Actions](releasing.md#setting-up-testflight-from-github-actions).

By hand, it uploads whatever the native code:

```sh
gh workflow run testflight.yml --ref main                               # main's latest commit
gh workflow run testflight.yml --ref main -f commit=<full commit hash>  # a commit on main, such as prod's
```

If `release` has a reviewer, approve each run's deployment to it, in the run's page on GitHub, the runs each push starts included. The run builds the iPhone app as `make testflight` does, with the share sheet, and stops before building in the same cases. Xcode makes a development certificate on the runner to sign the archive, and the run revokes it at the end, so they don't pile up under the account's certificates. It revokes only certificates whose private key is on that runner, never yours. The upload itself is signed with the team's cloud-managed distribution certificate.

## Run it locally

No AWS and no config folder needed. Start the stand-ins and the local API, which also serves a stand-in sign-in that accepts anyone:

```sh
make up
cd backend && DYNAMODB_ENDPOINT=http://localhost:8000 SSM_ENDPOINT=http://localhost:5001 go run ./cmd/local
```

It listens on `localhost:8787`, which app builds without an `ENV` use by default. In another terminal, `make dev` serves the app in a browser, and `cd frontend && npm run electron:dev` opens the desktop app. `make down` stops the stand-ins, and their data goes with them.

To run several side by side, `scripts/local-stack.sh` starts all three on free ports, prints the API's URL as `LOCAL_API_URL=...`, and removes everything when stopped. Pass that variable to `npm run dev` or an app build to use it.

App builds share `frontend/dist` and the iOS build folders, so `npm run build`, `npm run ios:sync`, `npm run electron:build`, `make test-ios` and the Electron part of `make test-e2e` take turns: one started while another runs says it's waiting and starts once the other is done.

## Day to day

| Job | Command |
| --- | --- |
| Deploy staging | `make deploy` |
| Deploy prod | `make deploy ENV=prod` |
| Let staging and prod delegate from the domain | `make deploy ENV=control` |
| Check a deployment's wiring | `make smoke` |
| Every suite against a deployment | `make test-deployed`, `make test-deployed ENV=prod CONFIRM_PROD=yes` |
| Watch records expire on staging | `make test-retention` |
| Unit and integration suites, no AWS | `make test` |
| App and iPhone tests, no AWS | `make test-e2e`, `make test-ios` |
| A five-year account timed against its budgets | `make test-history`, `make test-history ENV=staging` |
| This checkout's web bundle beside prod's, on one device and syncing | `make test-compat`, `make test-compat ENV=staging` |
| Upload the iPhone app to TestFlight | `make testflight` |
| Make a tester's account | `make tester EMAIL=<their email>` |
| Show or raise one person's storage quota | `make storage-quota ENV=prod EMAIL=… GB=5` |
| Rotate the key attachments' download links are signed with | `make files-key`, `make files-key ENV=prod`, then the steps below |

Each signs in with the profile in its environment's file. After a deploy, commit your config folder.

### Storage quotas

Each person may store `attachments.defaultQuotaBytes` of attachments, from `config/env/<env>.yaml`: 1 GiB on prod. `make storage-quota ENV=prod EMAIL=… GB=5` raises one person's to 5 GiB, found by their email in Cognito, by writing `meta#quota` in their partition of the table. Without `GB` it prints their usage and quota, and `GB=default` removes the raise. It signs in with the profile in `<env>.yaml`, staging unless you say `ENV=prod`. No route writes `meta#quota` and sync writes only records, so the apps can't raise their own.

### Rotating the files signing key

CloudFront trusts every key in `files.keys`, and the API signs with `files.signWith`, so a new key goes in beside the old one:

1. `make files-key` (with `ENV=prod` for prod) adds a new key, leaving `signWith` as it was. Run `make pipeline-config` if the release pipeline is set up, so it deploys the same `<env>.yaml`, then deploy. CloudFront now trusts both.
2. Set `files.signWith` to the new key's name, run `make pipeline-config` again if you use it, and deploy again. The API signs with the new key from then on, and a version still taking traffic in the canary signs with the old one, which CloudFront still trusts.
3. Once that deploy has finished, canary included, wait 5 minutes for the last link signed with the old key to expire. Then delete the old key from `files.keys`, `make pipeline-config`, deploy, and delete its private key with `aws ssm delete-parameter --name /multiscale/<env>/files/<old name>`.

The script prints these steps with the names filled in.

### Releasing updates

Each main commit releases through the release pipeline: see [releasing.md](releasing.md). With the Mac release set up, the pipeline publishes each new Mac app that GitHub Actions builds, and with [TestFlight from GitHub Actions](#testflight-from-github-actions), GitHub Actions uploads each new iPhone app and the pipeline switches its feed.

The web app keeps its data in the browser and syncs like the apps. It opens in one tab at a time, and it doesn't send reminders.

Where the browser keeps it:

- **In SQLite on the browser's private file system (OPFS)**, run in a worker, in browsers released since March 2023, Safari 16.4 or later among them. Each change is on disk once it's saved, so a reload straight after an edit keeps it, and an edit takes the same time however long the history is.
- **When Safari closes the file.** Safari ends the process that holds every page's files when it likes, as while a page is out of sight, and the database's file closes for good. The page opens it again in a new worker and does what had failed once more, all of a change or none of it. A change leaves a mark in `meta` (`last_commit`) as it commits, so one that had been saved as the file closed isn't saved twice. When it can't be opened, the page says to reload.
- **In memory, saved whole to IndexedDB** 200 ms after each change, where OPFS isn't available, such as a private window in Safari. A reload within those 200 ms loses the last change. This is how every browser kept it before OPFS.
- **Moving to OPFS** happens the first time a browser opens a bundle with OPFS: it moves the database file from IndexedDB, and then removes it there.
- **A browser that refuses OPFS on one load,** and not the next, gets a copy in IndexedDB for that load, filled from the server. The app goes on opening that copy until everything written in it has synced, photos and files included. Then it goes back to OPFS and removes the copy. A copy that never filled, with nobody signed in to sync it, is left where it is instead, so it doesn't hide the plan on OPFS. Three rare cases are left as they are:
  - A load that is offline too leaves the copy unfilled. Once something is written in it by someone signed in, the app shows only that until it's online, and then everything.
  - Someone who signs in while a copy is left, and signs out before the app loads again, isn't asked about the copy's changes. They stay in it, but its photos and files that haven't uploaded are erased.
  - A copy that has no account yet goes to whoever signs in next, as any plan made before signing in does.

Before the first release, make each environment's signing key in your config folder: `node frontend/scripts/release-files.ts key "$MULTISCALE_CONFIG_DIR/<env>.release-key.pem"`. Apps built after that carry its public half and install only bundles it signed, so keep it backed up. A lost key means building and installing the apps again with a new one.

How the apps update:

- **Most releases change only the web bundle**, which both apps download by themselves: soon after starting, every six hours, and on coming back after an hour away. The Mac app switches to it when its window closes or at its next launch. The phone switches at its next launch, or on returning after half an hour in the background. **Settings > Updates** shows the version, checks on request, and has **Restart to update** for a downloaded update.
- **A release that changes native code**, such as Electron's main process, a Swift plugin or a Capacitor plugin, can't reach older apps this way. Each bundle names the native code it was built for, and an app skips a bundle that doesn't match. For the Mac app that includes the API, sign-in and release addresses its main process allows the page to reach, so moving any of them also needs a new Mac app. A Mac app with the updater downloads the new app by itself and installs it when it quits or the Mac restarts, or on **Restart to update** ([docs/releasing.md](releasing.md#how-a-mac-app-updates-itself)). On an older Mac app, Settings and a notice at the foot of the sidebar say the update needs the new Mac app, and **How to update** gives the four steps with a link to the disk image, which is why the disk image goes up before the feed. **Later** hides the notice until the app next opens. On the phone, Settings says the update needs a new version of the app: run it from Xcode again. How the Mac app is signed doesn't count, since a signature changes nothing a bundle can call: apps signed ad hoc keep taking bundles released with a Developer ID.
- **A bundle that doesn't start** within 20 seconds is rolled back to the one before it and never tried again.

Releases are only as safe as the key: the apps check every bundle's signature and every file's hash before installing it, and the Mac app checks them again each time it loads it, so someone who got into the bucket still couldn't change what runs.

### What the apps report

Signed-in apps send OpenTelemetry events in OTLP/HTTP JSON to the API's `POST /v1/logs`: a start, how the last run ended, a heartbeat and the number of syncs every 5 minutes, memory warnings and uncaught errors, with memory figures on iPhone. They say when someone reaches one of five milestones, such as planning a week, and how long each screen takes to open ([performance.md](performance.md), "Milestones and screens"). For battery, the Mac app adds its processes' CPU and idle wakeups with each heartbeat, and the iPhone app MetricKit's daily report ([performance.md](performance.md), "Battery"). They also report each update check's result, with why a failed one failed, and any update the app rolled back; the dashboard's **Update checks** and **Updates rolled back** panels show them, and the `UpdatesBroken` alarm watches for several devices at once ([releasing.md](releasing.md#updates-that-break)). Diagnostics in Settings turns all of it off for that device: what's queued is dropped, and what the phone kept while it was off is never sent. The API keeps only listed events and attributes, and only numbers and identifier-like strings, so nothing a person wrote is logged. The API adds the build each request names, as `build`, and `client` as `test` for the integration suites' users. Each night the day is added up into totals with no account or device in them, kept for 13 months ([performance.md](performance.md#daily-totals)). Each kept event is a `client_event` line in the API's log group, which Logs Insights can query:

```sh
aws logs start-query --log-group-name "$(out staging ApiLogGroup)" --start-time $(($(date +%s) - 86400)) --end-time $(date +%s) \
  --query-string 'filter msg = "client_event" | fields @timestamp, event, `app.screen.name`, `process.memory.usage`, `app.last_session.state` | sort @timestamp desc'
```

Then `aws logs get-query-results --query-id <the id it printed>`. The app speaks plain OTLP, so an OpenTelemetry collector could receive it instead of the API. The API keeps each listed attribute once per line, and writes at most four times a request's size to the logs, in lines of at most 4 KiB; what doesn't fit is counted in its answer's `rejectedLogRecords`.

The dashboard's **Battery** section reads the same lines, report-only and split by version so a release's change shows as a step: syncs per active hour on every platform, the Mac app's idle wakeups and CPU with its window closed on battery, and the iPhone's MetricKit totals per device per day and its CPU and disk exceptions. [performance.md](performance.md) lists the events.

Telemetry says how often each error happens and where, never its message. To see why, ask for the device's diagnostic log: **Settings > Diagnostics > Export diagnostic log** saves a JSON file, through the share sheet on iPhone, a save dialog on the Mac, and a download in a browser. It holds the device's last 7 days of errors with their messages and stacks, warnings, each sync and how it ended, and the page hiding, showing and going offline, with the build, the platform, the database, the sync state and what waits to sync. Each device keeps its own and never sends it; sign-in tokens, cookies and signed links are scrubbed from it, and it names records only by id. Its `device.deviceId` is the `device.id` in `client_event` lines, so the two can be read together.

Costs should stay under $1 a month per environment. Attachments add about $0.006 a person a month at typical use, nearly all of it S3 storage. A domain adds its yearly fee and $0.50 a month for each hosted zone, three in all, and the API's edge, about $8 a month per environment: AWS WAF's $5 web ACL and $1 for each of its three rules, plus $0.60 per million requests, and CloudFront's requests past its free tier, about $1 per million ([releasing.md](releasing.md#the-edge-limit)). An AWS Budget emails `alarmEmail` above $15 a month. It covers the whole account, so with both environments in one account you may get two alerts for one overrun.

## Restoring the table from a backup

Point-in-time recovery restores into a new table. However you bring its items back into the stack's table, finish by giving the table a new generation. Every device then starts over and re-sends what the backup is missing. Skip it and a device that synced after the backup can lose that work:

```sh
export AWS_PROFILE=multiscale-prod AWS_REGION=us-west-2
aws dynamodb put-item --table-name "$(out prod TableName)" \
  --item "{\"pk\":{\"S\":\"meta\"},\"sk\":{\"S\":\"generation\"},\"value\":{\"S\":\"$(uuidgen)\"}}"
```

Restored items keep their `expires_at`, so TTL removes any that expired since the backup, as [retention.md](retention.md) describes. Attachments' files aren't in the table's backup, so an attachment restored after its file was removed has no file to download.
