# Topic-collection-form

## Login and production proxy settings

Login is locked for 20 minutes after five consecutive incorrect passwords from
the same client IP. A successful login clears that IP's failure count. Attempts
are held in the server process, so run a single application instance or use a
shared limiter store when deploying multiple instances.

In production, the session cookie is marked `Secure`. The server trusts one
reverse proxy hop by default so Express can recognize HTTPS forwarded by a TLS
terminating proxy. Set `TRUST_PROXY_HOPS` to the number of trusted proxy hops
when the deployment uses a different topology, and ensure the proxy sets
`X-Forwarded-Proto: https` for HTTPS requests.
