# 5 - External integrations

Two external APIs do real work inside business workflows (neither is a decorative call), plus the OpenStreetMap tile server for the browser map.

## 5.1 Nominatim (OpenStreetMap geocoding) - venues

|                       |                                                                                                                                                                                                                                                                                                                    |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Workflow**          | `POST /api/venues` and `PUT /api/venues/:id` (address changed): the organizer types an address; the server resolves it to `lat`, `lng` and `city`. The client can never supply coordinates (strict schema rejects `location`/`city`). The coordinates feed the **map**, the **weather** lookup and city **search** |
| **Code**              | `services/event-service/src/clients/nominatim.client.js`, used by `venue.service.js`                                                                                                                                                                                                                               |
| **Policy compliance** | Descriptive `User-Agent` (no personal data), at most 1 request/second (serialised queue with a 1.1 s gap), results cached per Lambda container, `accept-language=en` so city names are consistent                                                                                                                  |
| **Failure handling**  | Not found -> `400 ADDRESS_NOT_FOUND` (seen for real when seeding: the British University in Egypt address is not in OSM); timeout (5 s) / non-2xx -> `502 UPSTREAM_ERROR`; nothing is saved                                                                                                                        |
| **Tests**             | Integration tests mock the client (201 / 400 / 502 paths); live checks in the seed script and E2E-01                                                                                                                                                                                                               |

## 5.2 OpenWeatherMap (5-day / 3-hour forecast) - outdoor warnings

|                                  |                                                                                                                                                                                                                                                 |
| -------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Workflow 1 - event page**      | `GET /api/events/:id/weather`: forecast slot closest to the event start; `OUTDOOR_RAIN_RISK` when the venue is outdoor and the rain probability is >= 50 % or the condition is rain/drizzle/thunderstorm. The web app shows a prominent warning |
| **Workflow 2 - reminder e-mail** | `notification-reminder` (24 h before the start) fetches a fresh forecast for outdoor venues and adds the warning to the e-mail                                                                                                                  |
| **Code**                         | `packages/shared/src/clients/openWeather.js` (shared by both services), rules in `packages/shared/src/utils/weatherRules.js`                                                                                                                    |
| **Secret**                       | The API key lives in **Secrets Manager** (`cloudevents/openweather-key`); Lambdas receive only the secret _name_; the URL (which contains the key) is never logged                                                                              |
| **Cost control**                 | Result cached on the event for 1 hour; outside the 5-day window the API answers `{available:false, reason}` without calling upstream                                                                                                            |
| **Failure handling**             | 3 s timeout, one retry; upstream failure -> `502`; key not configured -> `503 WEATHER_NOT_CONFIGURED`; in the reminder any failure simply means "no warning" - **a reminder is never blocked by the weather API** (verified live)               |
| **Tests**                        | `rules.test.js` (slot choice, rain rule, cache TTL, window), reminder integration tests (warning present/absent/API down), Postman "Weather forecast"                                                                                           |

## 5.3 OpenStreetMap tiles (browser only)

The Leaflet map loads tiles from `tile.openstreetmap.org` with the required attribution. The venue name in the popup is built from a text node
(no HTML injection). No user data is sent besides the tile coordinates.

## 5.4 What the integrations do **not** do

No personal data of attendees is sent to either API (only an address string and coordinates of a venue). API keys never reach the browser.
