# 1 - Problem definition

**Project:** CloudEvents - a cloud-based event management system (Cloud Computing module, final phase).
**Student:** Omar Nagy (227750) - individual project, so one student owns all three services.

## The problem

Student societies, departments and small companies still organise events with spreadsheets, WhatsApp groups and e-mail threads.
Four concrete failures keep recurring:

| #   | What goes wrong today                                                          | Consequence                                                                              | How CloudEvents prevents it                                                                                                                                                                                                    |
| --- | ------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1   | Sign-ups are collected in a sheet that several people edit                     | **Over-booking**: 60 people confirmed for 50 seats; nobody knows who really holds a seat | One atomic seat counter per event; the 51st person is placed on a **waiting list** and promoted automatically when a seat frees up (tested with 20 parallel registrations on 5 seats: exactly 5 confirmed)                     |
| 2   | Rooms are booked by message                                                    | **Double-booking**: two events in the same hall at overlapping times                     | Venue-clash check on every create/edit (touching times allowed, cancelled events ignored) -> `409 VENUE_CLASH` naming the clashing event                                                                                       |
| 3   | Changes and cancellations are announced in a chat that half the attendees mute | Attendees turn up to a cancelled or moved event                                          | Every registration, cancellation, change and announcement is queued and e-mailed (SES), a copy stays in the attendee's notification history; a reminder goes out 24 h before the start, with a rain warning for outdoor venues |
| 4   | No single place to find, join and prove attendance                             | Organizers cannot tell who attended; attendees cannot find events                        | One web app: search, tickets with code + QR, check-in by ticket code, reports with fill rate / check-in rate / ratings, CSV export                                                                                             |

## Users and roles

| Role          | Goal                               | Main capabilities                                                                                                                           |
| ------------- | ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| **Attendee**  | Find an event, get a seat, show up | Search/filter, register or join the waiting list, ticket (code + QR), cancel, weather + map, feedback after attending, notification history |
| **Organizer** | Run events without double-bookings | Manage venues and **their own** events, status workflow, banner, check-in, attendee list, announcements, reports                            |
| **Admin**     | Keep the platform safe             | Users and roles, enable/disable accounts, statistics, security audit log, oversight of every event                                          |

## Scope

- **In scope:** everything above, three business services (Event & Venue, Registration & Ticketing, Notification & Reporting) plus a shared
  authentication component, a React web app, deployment on the Floci AWS emulator, monitoring, security tests.
- **Out of scope:** payments, mobile apps, real e-mail delivery (SES is emulated and captured), multi-tenant organisations, SSO.

## Why three services (and not one CRUD app)

Each service owns a business capability, applies rules, and talks to the others:

1. **Event & Venue** - clash detection, capacity vs venue maximum, status workflow (draft -> published -> cancelled/completed), atomic seat counter,
   geocoding (Nominatim), weather (OpenWeatherMap), banner upload (S3). Offers an internal Lambda used by Registration.
2. **Registration & Ticketing** - seat reservation through a Lambda Invoke, waiting list with automatic promotion, ticket codes, 2-hour check-in window,
   feedback only for attendees who checked in, per-attendee limits. Publishes events to SQS.
3. **Notification & Reporting** - SQS consumer + SES e-mails (idempotent), 24 h reminders (EventBridge Scheduler), announcements with a 3-per-24 h limit,
   reports and CSV, admin statistics from the audit log, user and role management.

## Success criteria (all verified - see docs 12 and 13)

- No overbooking under concurrency; no double-booked venue.
- Every protected call is authenticated and authorised **in the backend**; changing an id in a URL never exposes another user's data.
- Every attendee-visible change produces an e-mail and a history record, exactly once.
- A complete lifecycle works through the browser UI and through the API on the Floci deployment, deployable from zero with one command.
