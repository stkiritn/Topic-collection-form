# Topic-collection-form

## Login and production proxy settings

Login is locked for 20 minutes after five consecutive incorrect passwords from
the same client IP. A successful login clears that IP's failure count. Attempts
are held in the server process; users who share an IP also share the attempt
limit. The session and attempt data are both in memory, so this setup is for a
single application process. Multiple instances require both a shared session
store and a shared attempt limiter store.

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
