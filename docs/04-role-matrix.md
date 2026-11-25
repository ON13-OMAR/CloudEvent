# 4 - Role and permission matrix

Three roles, mirrored by the Cognito groups `attendee`, `organizer`, `admin`. The role used for authorisation is **always** read from the
`cognito:groups` claim of the verified access token (`packages/shared/src/middlewares/authenticate.js`); nothing the client sends can change
it, and the frontend's role-aware navigation is cosmetic (a hidden button is not authorisation). Anything not listed is denied.

Legend: ✅ allowed - ❌ 403 - _own_ = only resources the caller owns - _own events_ = events the caller organizes. Denials are returned as
**401** (no/invalid token) or **403** (not allowed) and every 403 is written to the audit log.

| Action                                                   |      Attendee      |       Organizer        |     Admin     | Where it is enforced (backend)                                                                                |
| -------------------------------------------------------- | :----------------: | :--------------------: | :-----------: | ------------------------------------------------------------------------------------------------------------- |
| Register / login / refresh                               |     ✅ public      |           ✅           |      ✅       | `auth-service/src/routes/auth.routes.js` (rate limiters in `packages/shared/src/middlewares/rateLimiters.js`) |
| Become organizer or admin by self-registering            |         ❌         |           -            |       -       | `auth.service.register` fixes the group to `attendee`; zod `.strict()` rejects `role` (ST-18)                 |
| Browse / search events                                   | ✅ published only  |   ✅ published + own   |    ✅ all     | `authenticate`; visibility filter in `event-service/src/services/event.service.js` (`listEvents`, `canSee`)   |
| View an event (drafts)                                   |     published      | published + own drafts |      all      | `event.service.getEvent` -> 404 for others (no existence leak)                                                |
| Weather, map                                             |         ✅         |           ✅           |      ✅       | `authenticate`; same visibility rule as the event                                                             |
| Create / edit / delete venue                             |         ❌         |          own           |      all      | `venue.routes.js` `requireRole(organizer, admin)` + creator-or-admin check in `venue.service.assertCanManage` |
| Create event                                             |         ❌         |           ✅           |      ✅       | `event.routes.js` `requireRole(organizer, admin)`; `organizerId` taken from `req.user`                        |
| Edit / status / delete / banner of an event              |         ❌         |       own events       |      all      | `requireRole` + `requireEventOwner` (`event-service/src/middlewares/eventOwnership.js`)                       |
| Register for an event / join waiting list                |         ✅         |           ❌           |      ❌       | `registration-service/src/routes/index.js` `requireRole(attendee)`                                            |
| List my tickets                                          |       ✅ own       |           ❌           |      ❌       | `requireRole(attendee)`; query filtered by `userId = req.user.sub`                                            |
| View a ticket (by id)                                    |        own         | tickets of own events  |      all      | `registration.service.getRegistration` (owner / event organizer / admin, else 403 - ST-05)                    |
| Cancel a registration                                    |        own         |           ❌           |      any      | `requireRole(attendee, admin)` + owner-or-admin in `registration.service.cancelRegistration`                  |
| Check an attendee in                                     |         ❌         |       own events       |      all      | `requireRole(organizer, admin)` + organizer-of-event check in `checkin.service.js`                            |
| Attendee list, waiting list                              |         ❌         |       own events       |      all      | `registration.service.listForEvent` (owner or admin)                                                          |
| Leave feedback                                           | only if checked in |           ❌           |      ❌       | `requireRole(attendee)` + `feedback.service.leaveFeedback` (status `checked_in`, event ended, once)           |
| Read feedback                                            |         ❌         |       own events       |      all      | `feedback.service.listFeedback`                                                                               |
| Announcements                                            |         ❌         | own events (3 / 24 h)  |      all      | `notification-service/src/routes/index.js` + `eventAccess.requireOwnedEvent` + `announcement.service`         |
| Event report + CSV                                       |         ❌         |       own events       |      all      | `report.service` via `requireOwnedEvent`                                                                      |
| Own notification history                                 |       ✅ own       |         ✅ own         |    ✅ own     | partition key = caller's `sub` (`notification.repository.listForUser`); `nextToken` bound to the caller       |
| Users, roles, status                                     |         ❌         |           ❌           | ✅ (not self) | `requireRole(admin)`; self-protection in `adminUser.service.js` (409)                                         |
| Platform statistics, audit log                           |         ❌         |           ❌           |      ✅       | `requireRole(admin)`                                                                                          |
| Invoke the `event-internal` Lambda                       |         -          |           -            |       -       | **IAM**: only `cloudevents-registration-api-role` has `lambda:InvokeFunction` on it (ST-11)                   |
| Write to S3 / send e-mail / read other services' secrets |         -          |           -            |       -       | **IAM** per-Lambda least-privilege roles (`infra/iam/policies/*.json`, ST-11)                                 |

## Enforcement order on every protected route

`authenticate` (401) -> `requireRole` (403) -> `validate` (400) -> ownership middleware or service check (403/404) -> controller -> service -> data.
Ownership rules compare the resource owner with `req.user.sub`; ids from the URL are never trusted to select a _user_, and `userId` /
`organizerId` are never read from request bodies.

## Evidence

Integration tests for each row (401/403 matrix) live in `services/*/tests/integration`; the deployed-stack checks are
E2E-18/19/28/41/44/45/47 ([13](13-integrated-testing.md)) and ST-03/04/05/10/18/20 ([12](12-security-tests.md)).
