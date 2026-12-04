# Topic-collection-form

## Login and production proxy settings

Login is locked for 20 minutes after five consecutive incorrect guesses from
the same client IP. A successful login clears that IP's failed-attempt count.
Changing the client IP gives it a separate attempt budget. Lockout state is
checked through `/api/login-status`; URL parameters cannot create a lockout.
Session and attempt data are held in memory, so this setup is for one
application process. Multiple instances require both a shared session store
and a shared attempt limiter store.

In production, the session cookie is marked `Secure`. Set
`TRUSTED_PROXY_IPS` to a comma-separated list of the TLS proxy's exact IP
addresses or CIDRs. The proxy must set `X-Forwarded-Proto: https` and overwrite
`X-Forwarded-For` with the client address. Keep the app listener private so
clients cannot bypass that proxy. Production startup fails if the trusted proxy
list is missing. Development does not trust forwarded headers.

The session stores a version derived from `APP_PASSWORD` and `SESSION_SECRET`.
For password rotation, update the value on every worker and remove all old
workers from service; workers with the new value reject previously issued
sessions. Restarting all workers also clears the current in-memory sessions.

## Shared topics

The protected display page posts topics to `POST /api/topics` and loads the
shared list from `GET /api/topics`. Each record stores an author name and topic
text in `frontend/db/app.sqlite`. The author name starts as `匿名`; names are
limited to 50 characters and topic text to 500. Blank values are rejected.
The page shuffles the loaded list before rendering it, while the database keeps
the saved records for later page loads. SQLite is provided by Node.js, so the
runtime must be Node.js 22.13.0 or newer. Development uses the ignored local
file `frontend/db/app.sqlite`; production must set `TOPIC_DATABASE_PATH` to a
database file on persistent storage. The database file is excluded from Git.
Set `PORT` to change the HTTP listener port.
