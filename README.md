# CloudEvents

A cloud-based event management system: organizers publish events, attendees register (with a
waiting list), and the system sends emails and reports.

**Live application:** <https://cloudevents-omar.spaincentral.cloudapp.azure.com>

## Services

| Service | What it does | AWS services (on Floci) |
|---|---|---|
| Event | Venues, events, clash and capacity rules, banners, weather | API Gateway, Lambda, S3, EventBridge |
| Registration & Ticketing | Seats, waiting list and promotion, tickets, check-in, feedback | API Gateway, Lambda, SQS |
| Notification & Reporting | Emails, reminders, announcements, reports and CSV | API Gateway, Lambda, SQS, SES, S3, EventBridge |

All services also use IAM and CloudWatch.

## Technology

React 18 and Vite (frontend), Node.js and Express (backend), MongoDB Atlas (database),
Floci (AWS emulator) running on an Azure virtual machine, Nominatim and Open-Meteo (external APIs).

## Repository structure

| Folder | Content |
|---|---|
| `frontend/` | React web application ([details](frontend/README.md)) |
| `backend/` | API, business logic, tests ([details](backend/README.md)) |
| `backend/lambda/` | Lambda entry points |
| `backend/deploy/` | Deployment scripts and end-to-end test |
| `backend/docs/` | API tables, Postman collection, test results |

Setup, environment variables and deployment steps are in [backend/README.md](backend/README.md).

## Branching

Work is done on `feature/*` branches and merged into `main` with merge commits.
