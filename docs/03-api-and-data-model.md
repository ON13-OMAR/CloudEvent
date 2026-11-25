# 3 - Services, API and data model

Conventions: JSON bodies; success returns the resource, lists return `{ items, page, pageSize, total }`; errors return
`{ "error": { "code", "message", "details" }, "requestId" }`. Every write body is validated with **zod `.strict()`** (unknown fields -> 400); ids are
validated as ObjectIds (400 if malformed, 404 if unknown); strings are trimmed, length-limited and reject `<`/`>`. Role names in the tables:
**A** attendee, **O** organizer, **Ad** admin; "owner" = the organizer who created the resource (compared with the Cognito `sub` of the verified token).

## 3.1 auth-service (shared platform component)

| Method | Path                 | Who                                     | Validation                                  | Status codes            | Rules                                                                                                                |
| ------ | -------------------- | --------------------------------------- | ------------------------------------------- | ----------------------- | -------------------------------------------------------------------------------------------------------------------- |
| POST   | `/api/auth/register` | public, rate-limited (10/h/IP)          | name 2-80 (no HTML), e-mail, password 8-128 | 201, 400, 409, 429      | Always creates an **attendee**; `role` in the body -> 400. Cognito user is deleted again if the Mongo write fails    |
| POST   | `/api/auth/login`    | public, 5 attempts/15 min per IP+e-mail | e-mail, password                            | 200, 400, 401, 403, 429 | Generic 401 for wrong password and unknown user; disabled -> 403; failures logged (`event=login_failed`) and audited |
| POST   | `/api/auth/refresh`  | public                                  | refreshToken                                | 200, 400, 401           |                                                                                                                      |
| GET    | `/api/auth/me`       | any authenticated                       | -                                           | 200, 401, 404           | Role is the one in the verified token                                                                                |

## 3.2 Event & Venue service

| Method | Path                                | Who         | Key validation                                           | Status codes            | Rules                                                                                                                                                                                                   |
| ------ | ----------------------------------- | ----------- | -------------------------------------------------------- | ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| POST   | `/api/venues`                       | O, Ad       | name, address, maxCapacity 1-100000, isOutdoor           | 201, 400, 401, 403, 502 | Address geocoded via **Nominatim**; not found -> 400 `ADDRESS_NOT_FOUND`; Nominatim down -> 502                                                                                                         |
| GET    | `/api/venues`                       | any         | `?city&q&page&pageSize<=50`                              | 200, 400                | city match is regex-escaped                                                                                                                                                                             |
| GET    | `/api/venues/:id`                   | any         | ObjectId                                                 | 200, 400, 404           |                                                                                                                                                                                                         |
| PUT    | `/api/venues/:id`                   | creator, Ad | as create                                                | 200, 400, 403, 404, 409 | Re-geocodes only if the address changed; capacity cannot drop below an upcoming event -> 409 `CAPACITY_BELOW_EVENTS`                                                                                    |
| DELETE | `/api/venues/:id`                   | creator, Ad |                                                          | 204, 403, 404, 409      | 409 `VENUE_IN_USE` when events reference it                                                                                                                                                             |
| POST   | `/api/events`                       | O, Ad       | title 3-120, category enum, ISO dates, venueId, capacity | 201, 400, 403, 404, 409 | Created as **draft**; start in the future, end > start, <= 12 h, capacity <= venue max; **venue clash** -> 409 `VENUE_CLASH`                                                                            |
| GET    | `/api/events`                       | any         | `?q&category&city&from&to&status&sort&page&pageSize<=50` | 200, 400                | Attendees see only `published`; organizers published + own; admins all; full-text search                                                                                                                |
| GET    | `/api/events/mine`                  | O, Ad       | same filters                                             | 200                     |                                                                                                                                                                                                         |
| GET    | `/api/events/:id`                   | any         | ObjectId                                                 | 200, 400, 404           | Drafts visible only to owner/admin (404 otherwise); includes venue, seatsLeft, presigned banner URL                                                                                                     |
| PUT    | `/api/events/:id`                   | owner, Ad   | as create                                                | 200, 400, 403, 404, 409 | Cancelled/completed -> 409 `EVENT_LOCKED`; capacity < seatsTaken -> 409; re-checks clash; published + time/venue change -> SQS `EVENT_UPDATED` + new reminder schedule                                  |
| PATCH  | `/api/events/:id/status`            | owner, Ad   | status in {published, cancelled, completed}              | 200, 400, 403, 404, 409 | Transitions: draft->published/cancelled, published->cancelled/completed (only after the end); invalid -> 409 `INVALID_TRANSITION`; publish schedules the 24 h reminder; cancel -> SQS `EVENT_CANCELLED` |
| DELETE | `/api/events/:id`                   | owner, Ad   |                                                          | 204, 403, 404, 409      | Only drafts without registrations                                                                                                                                                                       |
| POST   | `/api/events/:id/banner/upload-url` | owner, Ad   | contentType in {jpeg, png, webp}                         | 200, 400, 403           | Presigned POST: type, 1 B-2 MB, key `banners/<eventId>/<uuid>`                                                                                                                                          |
| PATCH  | `/api/events/:id/banner`            | owner, Ad   | key                                                      | 200, 400, 403, 413      | Key must be under the event prefix; object checked with HeadObject (type, size)                                                                                                                         |
| GET    | `/api/events/:id/weather`           | any         |                                                          | 200, 404, 502, 503      | **OpenWeatherMap**, cached 1 h; beyond 5 days -> `{available:false}`; outdoor + rain -> `warning: OUTDOOR_RAIN_RISK`                                                                                    |

**Internal Lambda `event-internal`** (not behind API Gateway; invoke permission only for the registration role):
`reserveSeat({eventId})` -> `{reserved:true}` or `{reserved:false, reason: FULL|NOT_OPEN|NOT_FOUND}`; `releaseSeat`; `getEventSummary`.

## 3.3 Registration & Ticketing service

| Method | Path                            | Who                        | Status codes                 | Rules                                                                                                                                                                                                                                                                      |
| ------ | ------------------------------- | -------------------------- | ---------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| POST   | `/api/events/:id/registrations` | A                          | 201, 401, 403, 404, 409, 502 | Event published and not started; one active registration per event (`ALREADY_REGISTERED`); <= 10 upcoming (`REGISTRATION_LIMIT`); seat via Lambda Invoke -> `confirmed` + ticket `CE-XXXX-XXXX`, or `waitlisted` (201 both); compensation: seat released if the save fails |
| GET    | `/api/registrations/me`         | A                          | 200, 400                     | `?status&upcoming&page` - own only                                                                                                                                                                                                                                         |
| GET    | `/api/registrations/:id`        | owner, event organizer, Ad | 200, 403, 404                | **Anyone else -> 403** (IDOR); waitlisted/cancelled show no ticket code                                                                                                                                                                                                    |
| DELETE | `/api/registrations/:id`        | owner, Ad                  | 204, 403, 404, 409           | Not after the start; releases the seat and **promotes the earliest waitlisted** attendee (new ticket, queue renumbered)                                                                                                                                                    |
| PATCH  | `/api/registrations/checkin`    | organizer of the event, Ad | 200, 400, 403, 404, 409      | Body `{ticketCode}`; window 2 h before start to end (`CHECKIN_WINDOW_CLOSED`); must be `confirmed`; atomic (double scan accepted once)                                                                                                                                     |
| GET    | `/api/events/:id/registrations` | owner, Ad                  | 200, 403, 404                | Attendee + waiting list, per-status counts, `?status&page`                                                                                                                                                                                                                 |
| POST   | `/api/events/:id/feedback`      | A                          | 201, 400, 403, 409           | Only after the end; only if `checked_in` (`NOT_ATTENDED` 403); once (`FEEDBACK_EXISTS`)                                                                                                                                                                                    |
| GET    | `/api/events/:id/feedback`      | owner, Ad                  | 200, 403                     | List + average rating                                                                                                                                                                                                                                                      |

## 3.4 Notification & Reporting service

| Method | Path                            | Who       | Status codes                      | Rules                                                                                                                                                                   |
| ------ | ------------------------------- | --------- | --------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| POST   | `/api/events/:id/announcements` | owner, Ad | 202, 400, 403, 404, 409, 429, 502 | subject <= 120, body <= 2000 (no HTML); event published; **max 3 per event per 24 h** (429); delivered asynchronously                                                   |
| GET    | `/api/events/:id/report`        | owner, Ad | 200, 403, 404                     | Counts by status, check-in rate, fill rate, waiting list, average rating, registrations per day; `?format=csv` -> `text/csv` download with formula-injection protection |
| GET    | `/api/notifications/me`         | any       | 200, 400                          | Own history from DynamoDB, cursor pagination (`nextToken` bound to the caller)                                                                                          |
| GET    | `/api/admin/stats`              | Ad        | 200, 403                          | Users by role, events by status, registrations, average fill rate, top 5, failed logins + 403s in the last 24 h (audit log)                                             |
| GET    | `/api/admin/users`              | Ad        | 200, 400, 403                     | `?role&status&q&page`                                                                                                                                                   |
| PATCH  | `/api/admin/users/:id/role`     | Ad        | 200, 400, 403, 404, 409           | Cognito groups + mirror; **not for yourself** (`SELF_ROLE_CHANGE` 409); signs the user out; audited                                                                     |
| PATCH  | `/api/admin/users/:id/status`   | Ad        | 200, 400, 403, 404, 409           | Disable/enable in Cognito (+ global sign-out); not for yourself                                                                                                         |
| GET    | `/api/admin/audit`              | Ad        | 200, 400, 403                     | `?date&result&limit`                                                                                                                                                    |

Asynchronous entry points: `notification-consumer` (SQS: REGISTRATION_CONFIRMED, WAITLISTED, WAITLIST_PROMOTED, REGISTRATION_CANCELLED,
EVENT_UPDATED, EVENT_CANCELLED, ANNOUNCEMENT) and `notification-reminder` (Scheduler `{eventId}` or sweep).

## 3.5 Data model

```mermaid
erDiagram
  USERS ||--o{ VENUES : "creates (createdBy = sub)"
  USERS ||--o{ EVENTS : "organizes (organizerId = sub)"
  VENUES ||--o{ EVENTS : "hosts (venueId)"
  USERS ||--o{ REGISTRATIONS : "holds (userId = sub)"
  EVENTS ||--o{ REGISTRATIONS : "has (eventId)"
  REGISTRATIONS ||--o| FEEDBACKS : "reviewed by (registrationId)"
  EVENTS ||--o{ ANNOUNCEMENTS : "receives (eventId)"
  USERS ||--o{ NOTIFICATIONS : "gets (PK userId)"
  EVENTS ||--o{ NOTIFICATIONS : "about (GSI eventId)"
  USERS {
    string cognitoSub UK
    string email UK
    string name
    string role "attendee|organizer|admin"
    string status "active|disabled"
  }
  VENUES {
    ObjectId _id PK
    string name
    string address
    string city
    object location "lat,lng"
    int maxCapacity
    bool isOutdoor
    string createdBy FK
  }
  EVENTS {
    ObjectId _id PK
    string title
    string category
    date startAt
    date endAt
    ObjectId venueId FK
    string organizerId FK
    int capacity
    int seatsTaken "0..capacity"
    string status "draft|published|cancelled|completed"
    string bannerKey
    bool reminderScheduled
  }
  REGISTRATIONS {
    ObjectId _id PK
    ObjectId eventId FK
    string userId FK
    string ticketCode UK
    string status "confirmed|waitlisted|cancelled|checked_in"
    int waitlistPosition
    date checkedInAt
  }
  FEEDBACKS {
    ObjectId _id PK
    ObjectId eventId FK
    string userId FK
    int rating "1..5"
    string comment
  }
  ANNOUNCEMENTS {
    ObjectId _id PK
    ObjectId eventId FK
    string authorId FK
    string subject
  }
  NOTIFICATIONS {
    string userId PK
    string sk "time#messageId"
    string type
    string eventId
    string status "pending|sent|failed"
  }
  AUDITLOG {
    string date PK "YYYY-MM-DD"
    string sk "time#requestId"
    string actorSub
    string action
    string result "success|denied|failed"
    number statusCode
    number expiresAt "TTL 90 days"
  }
```

| Store    | Entity                       | Owner (writes)                                                | Also reads                                          | Indexes                                                                                                                                             |
| -------- | ---------------------------- | ------------------------------------------------------------- | --------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| MongoDB  | `users`                      | auth-service (+ notification-service for role/status changes) | all (identity mirror)                               | unique `cognitoSub`, unique `email`                                                                                                                 |
| MongoDB  | `venues`, `events`           | event-service                                                 | registration (via Lambda), notification (read-only) | text(title, description), `{venueId,startAt,endAt}`, `{status,startAt}`, `organizerId`, `category`                                                  |
| MongoDB  | `registrations`, `feedbacks` | registration-service                                          | notification (read-only, reports/broadcasts)        | **unique partial `{eventId,userId}` where status active**, `{eventId,status,createdAt}`, unique `ticketCode`; unique `{eventId,userId}` on feedback |
| MongoDB  | `announcements`              | notification-service                                          |                                                     | `{eventId, createdAt}`                                                                                                                              |
| DynamoDB | `Notifications`              | notification-consumer / reminder                              | notification-api                                    | PK userId, SK `time#id`, GSI `eventId-index`                                                                                                        |
| DynamoDB | `AuditLog`                   | every API Lambda (PutItem only)                               | notification-api (Query)                            | PK date, SK `time#requestId`, TTL 90 d                                                                                                              |

`organizerId`, `createdBy` and `userId` hold the **Cognito `sub`** (what the verified token contains), so ownership checks need no lookup.

## 3.6 CRUD and query operations per service

| Service       | Create                             | Read / query                                                                                   | Update                                                          | Delete                    |
| ------------- | ---------------------------------- | ---------------------------------------------------------------------------------------------- | --------------------------------------------------------------- | ------------------------- |
| Event & Venue | venue, event                       | list/search/filter/paginate events and venues, detail, mine, weather                           | venue, event (PUT), status (PATCH), banner, atomic seat counter | draft event, unused venue |
| Registration  | registration, feedback             | my tickets (filters), ticket by id, attendee/waiting list with counts, feedback list + average | cancel (status), check-in, promotion, queue renumbering         | - (cancel keeps history)  |
| Notification  | announcement, notification records | history (cursor), report + CSV, stats aggregations, user directory, audit query                | user role/status                                                | -                         |

## 3.7 Inter-service communication

| From -> To                                                   | Mechanism                                | Purpose                                                         |
| ------------------------------------------------------------ | ---------------------------------------- | --------------------------------------------------------------- |
| registration -> event-internal                               | **Lambda Invoke** (sync, IAM-restricted) | reserve/release a seat, event summary for ownership and windows |
| event / registration / notification -> notification-consumer | **SQS** typed envelopes                  | e-mails + history, decoupled and retried                        |
| event -> notification-reminder                               | **EventBridge Scheduler**                | 24 h reminder                                                   |
| notification -> event/registration data                      | read-only Mongo views                    | reports, broadcast recipients                                   |
