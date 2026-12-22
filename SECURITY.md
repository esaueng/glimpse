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

- `/t/script.js`, `/t/event` and `/t/forget`: the web analytics tracker, collection and erasure.
- `/hooks/*`: webhooks, each with its own secret.
- `/demo`: a separate Worker with made-up data and no database.

A site key (`gl_...`) is public and is not a credential. Sending invented events with one is a
known limit of web analytics. These would be vulnerabilities: reading any stored data without
Access, storing detailed data for an event that carries no opt-in, storing an IP address or user agent, or erasing
someone's data without knowing their random ID.

Test on your own deployment. Do not send load or invented events to the production site.

## Supported versions

Security fixes target the current default branch. Older versions do not have a
separate security maintenance commitment.
