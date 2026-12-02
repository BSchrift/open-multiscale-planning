# Google Calendar

Part of [the feature matrix](../testing.md#feature-matrix), which says how to read each cell. Update this page in the same
change as the tests: a new feature gets a row, and a test that covers a cell gets named in it.

| Feature | Web desktop | Web phone | Mac app | iPhone |
| --- | --- | --- | --- | --- |
| Connect, Refresh, a blocking calendar's events in hours and Week, Ignore, Disconnect | covered (stack/calendar: "connecting Google Calendar reads its calendars, whose events take time from planning until ignored…"; settings-sections: "Google Calendar, signed out: Connect asks for a sign-in…") | partly (settings-sections: "Google Calendar, signed out…"; settings: "edits settings in place" sets modes on seeded calendars; connecting runs at desktop size only, in the stack layer) | missing (the same page; Connect opens the system browser) | missing |
| Calendar modes and busy time with seeded calendars | covered (settings: "edits settings in place") | covered (settings: "edits settings in place") | missing | missing |
| A clash with the calendar shifts the rest of today | covered (today: "a clash with the calendar shifts the rest of today") | covered (same) | missing | missing |
| Blocks mirrored to Google, edits there overwritten, errors | n/a: server side, in backend/integration/calendar_test.go and backend/cmd/local/calendar_test.go | | | |
| Each person connects their own Google account: two at once each sync their own, one's removed access, outage, quota or slowness leaves the other syncing, a Google account connects to one person at a time | n/a: server side, in backend/integration/calendar_test.go ("TestTwoPeopleConnectedAtOnceEachSyncTheirOwn", "TestOnePersonsGoogleTroubleLeavesTheOtherSyncing", "TestAGoogleAccountConnectsToOnePersonAtATime") and backend/internal/gcal/people_test.go | | | |
| A person's token is stored encrypted for them alone, never in the clear, and goes on disconnect and account deletion | n/a: server side, in backend/internal/gcal/aws_test.go ("TestConnectionsThroughDynamoDBAndKMS", against DynamoDB Local and Moto's KMS) and connect_test.go | | | |
| The deployment's one connection from before goes once its person has their own, and never before | n/a: server side, in backend/internal/gcal/people_test.go ("TestTheScheduleRetiresTheLegacyConnectionOnceItsPersonHasTheirOwn") and backend/integration/calendar_legacy_test.go | | | |
| The schedule and the stream start each connected person's run through the queue, spread and bounded | n/a: server side, in backend/internal/gcal/people_test.go, backend/cmd/calendar/main_test.go and infrastructure/test/stack.test.ts | | | |
| Google refusing a token marks the connection and keeps it until they connect again or disconnect; a 401 from the Calendar API, a lasting 403 or an organisation's policy isn't a worker failure; a consent with a permission unticked is refused | n/a: server side, in backend/internal/gcal/review_test.go | | | |
| A connection that won't open never locks its person out, and falls back to the legacy one naming them; a disconnect goes round for a connection made while it ran; a consent stores over only the connection it read | n/a: server side, in backend/internal/gcal/review_test.go | | | |
| A run's failure names its AWS error code, never a value | n/a: server side, in backend/internal/gcal/review_test.go ("TestARunsFailureNamesTheAWSErrorCode") | | | |
| The queue mapping exists through the canary, the failure and revocation alarms, the dead-letter alarm on arrivals, and the token key used only by the two functions | n/a: infrastructure/test/stack.test.ts | | | |
| A real Google account per person on staging | missing: needs a dedicated test Google account for the test user (`testCalendar`), and a second for the second test user | | | |
