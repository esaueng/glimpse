# Security Policy

## Reporting a vulnerability

Please report suspected vulnerabilities through
[GitHub private vulnerability reporting](https://github.com/esaueng/glimpse/security/advisories/new).
Do not post vulnerabilities, credentials, or confidential files in public issues.

Include the affected version or commit, reproduction steps using a minimal
non-sensitive example, expected and actual behavior, and the potential impact.
Redact tokens, personal information, and private project data from attachments.

## Scope

Most of Glimpse sits behind Cloudflare Access. These paths are designed to be public, so
reports about them are especially useful:

- `/t/<site key>.js`, `/t/<site key>` and `/t/event`: the web analytics script, the page that says what a site counts, and collection.
- `/hooks/*`: webhooks, each with its own secret.
- `/demo`: a separate Worker with made-up data and no database.

A site key (`gl_...`) is public and is not a credential. Sending invented events with one is a
known limit of web analytics. These would be vulnerabilities: reading any stored data without
Access, storing something that a site's settings switch off or count only with a yes that was not given, sending a message
after a visitor switched counting off on that website address, also when its site key was replaced since, storing an IP address or user agent, keeping the nameless code of a visitor after its day, or
changing what a site counts without signing in.

Test on your own deployment. Do not send load or invented events to the production site.

## Supported versions

Security fixes target the current default branch. Older versions do not have a
separate security maintenance commitment.
