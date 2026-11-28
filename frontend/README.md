# CloudEvents frontend

The web app: React 18 + Vite, plain JavaScript and plain CSS.

## Run it

The backend must be running first (`npm run dev` in `backend/`).

```bash
cp .env.example .env   # only needed once
npm install
npm run dev            # http://localhost:5173
```

Log in with the demo accounts created by `npm run seed` in the backend.

| Script | What it does |
|---|---|
| `npm run dev` | Start the app for development |
| `npm run build` | Build the files for deployment into `dist/` |
| `npm run preview` | Try the built files locally |
| `npm run lint` | Check the code for mistakes |

## Folders

```
frontend/
├── app/
│   ├── (routes)/       the pages, grouped by area (AppRoutes.jsx lists every URL)
│   │   ├── auth/             log in, sign up, my account
│   │   ├── events/           event search and event page
│   │   ├── my-registrations/ the attendee's tickets
│   │   ├── organizer/        manage events, venues, tickets
│   │   └── admin/            users and statistics
│   ├── api/            every call to the backend (api/auth/ for login and sign-up)
│   ├── components/     pieces used by the pages (event/ and manage/ for bigger parts)
│   ├── hooks/          useAuth, useFetch (load data), useAction (buttons), useForm
│   ├── redux/          the logged-in user
│   ├── styles/         CSS for layout, forms and tables
│   ├── utils/          small helper functions
│   ├── favicon.ico
│   ├── globals.css     basic page style
│   ├── layout.jsx      the menu and the frame around every page
│   └── main.jsx        starting point
├── public/             files served as they are
├── .env                address of the backend
└── .eslintrc.json      code check rules
```

## How a page works

1. `(routes)/AppRoutes.jsx` decides which page a URL shows and which roles may open it.
2. The page loads data with `useFetch`, which calls a function in `api/`.
3. Buttons and forms use `useAction`, which shows the success or error message.
4. `api/client.js` adds the login token to every request.

The screen only hides what a role cannot use. The real permission checks are in the backend.

## Who can do what

| Page | Address | Roles |
|---|---|---|
| Log in, sign up | `/login`, `/signup` | anyone |
| Events, event page, account | `/events`, `/events/:id`, `/account` | logged in |
| My registrations | `/my-registrations` | attendee |
| Manage events, venues, find ticket | `/organizer/...` | organizer, admin |
| Users, statistics | `/admin/...` | admin |

## Deployment note

`npm run build` creates static files in `dist/`. Set `VITE_API_URL` before building,
add the website's address to the backend's `CORS_ORIGIN`, and configure the web host to
answer every address with `index.html` (the app handles the page addresses itself).
