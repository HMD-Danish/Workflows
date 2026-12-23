# Webhooks

Every workflow has one public webhook URL. Any app that can send an HTTP `POST` with JSON can create alerts in the workflow's channel. The sender needs no FlowTeams account.

## v1.0.0 payload rendering

- **Adaptive Card payloads (`application/vnd.microsoft.card.adaptive`):** rendered with the official `adaptivecards` renderer inside one bordered card. The sender line shows `<workflow name> via Workflows`; FlowTeams adds no Source, Incident Number, Message, Sent At, ID/copy chip, footer or status badge inside the card. Every TextBlock is shown in payload order, including empty values; size, weight, colour, subtle, wrap, alignment and spacing come from the payload. `$schema` is ignored and never fetched. Supported elements: TextBlock, FactSet, ColumnSet/Column, Container, Image (HTTPS URLs only), Table, inputs, Markdown; Actions: OpenUrl (HTTP/HTTPS only), ShowCard, ToggleVisibility, Submit. Unknown elements are skipped safely. Version is kept as sent (for example `1.0`).
- **Fallbacks only when there is no Adaptive Card:** MessageCard and plain `{"text":"..."}` show their text in the same card container; any other JSON shows a key and value list in the same card container.
- **Security:** all text is escaped and rendered as text, never inline HTML; only `http` and `https` links are kept; `javascript:` and `data:` URLs are blocked; remote images must use `https://`; malformed or oversized cards show a safe message without breaking the page. CSP is `img-src 'self' https:`.
- **Storage:** the original payload and posted card are stored unchanged so Run history and Resubmit keep working. The raw payload is visible only in Run history, not in the channel feed.
- **Limits:** body size 256 KB (HTTP 413 above that), JSON depth/nodes/keys limits, display cap 512 KB in the browser, and normal webhook rate limits. See the status table below.

## How workflows and webhook URLs work

- A workflow belongs to one team and one channel and has a name, an on/off state and a webhook secret.
- **Create:** open the Workflows rail item, or the channel menu → **Workflows**, then use the template **"Send webhook alerts to a channel"**. Pick the Team and Channel, then save.
- **URL shape:** `<BASE_URL>/api/hooks/<workflowId>/<secret>`
  - `<BASE_URL>` is `PUBLIC_URL` when set, otherwise the request host.
  - `workflowId` looks like `wf_<uuid>`.
  - `secret` is a 36-byte random token encoded as URL-safe base64.
- **Who can see it:** only team **Owners**. Members can view workflows and run history but cannot read or copy the URL.
- **Copy and regenerate:** the workflow detail dialog has **Copy webhook link** (with a "Copied to clipboard" tooltip). Owners can regenerate the link; the old URL stops working immediately.
- **Optional secret header:** an Owner can also enable a required `X-FlowTeams-Token` header through the API (`POST /api/workflows/:id/header`, see [Limits](#limits)); it has no UI button yet.
- **Turn off:** a disabled workflow returns HTTP 403. Turn it on again to accept alerts.
- **Delete:** the URL stops working (HTTP 401).
- Each accepted `POST` creates one new alert post in the channel and one row in the workflow's run history.
- The alert appears as **"<workflow name> via Workflows"** in the channel.

Treat the webhook URL like a password. Anyone who has it can post alerts to the channel. This repository never stores real webhook URLs; documentation uses `<WEBHOOK_URL>`.

## Accepted payload formats

Send `POST` with `Content-Type: application/json`. The service detects the format from the body:

### 1. Teams Adaptive Card wrapper

```json
{
  "type": "message",
  "attachments": [
    {
      "contentType": "application/vnd.microsoft.card.adaptive",
      "content": {
        "type": "AdaptiveCard",
        "version": "1.5",
        "body": [
          { "type": "TextBlock", "text": "Database replication lag", "weight": "Bolder", "size": "Large" },
          { "type": "TextBlock", "text": "Replication lag is 42 seconds on db-replica-2." },
          {
            "type": "FactSet",
            "facts": [
              { "title": "Service", "value": "orders-api" },
              { "title": "Severity", "value": "High" }
            ]
          },
          {
            "type": "ActionSet",
            "actions": [
              { "type": "Action.OpenUrl", "title": "Open dashboard", "url": "https://dashboards.example.com/orders" }
            ]
          }
        ]
      }
    }
  ]
}
```

The full card is rendered with the official `adaptivecards` library: text, images, FactSet, columns, containers, tables, inputs, OpenUrl, ShowCard, ToggleVisibility and Submit. Unsafe links (`javascript:` and other non-`http`/`https` schemes) are removed.

### 2. MessageCard

```json
{
  "@type": "MessageCard",
  "@context": "http://schema.org/extensions",
  "themeColor": "D70015",
  "summary": "Disk usage above 90%",
  "title": "Disk usage above 90% on web-01",
  "sections": [
    {
      "facts": [
        { "name": "Host", "value": "web-01" },
        { "name": "Mount", "value": "/var" }
      ],
      "text": "Disk usage is 93%."
    }
  ],
  "potentialAction": [
    { "@type": "OpenUri", "name": "Open host", "targets": [{ "os": "default", "uri": "https://dashboards.example.com/hosts/web-01" }] }
  ]
}
```

MessageCards are converted to an Adaptive Card before storage. `themeColor` helps detect the status (`Triggered`, `Acknowledged`, `Resolved`).

### 3. Plain text

```json
{ "text": "Disk usage above 90% on web-01" }
```

The first line becomes the title. The text becomes the card body.

Optional `title`, `subject` or `message` fields refine the title and details.

### 4. Generic JSON

Any other JSON object or array becomes a fact list with flattened keys and values (nested objects use dotted keys; arrays are indexed).

```json
{
  "title": "Deploy finished",
  "service": "checkout-api",
  "version": "v2.14.0",
  "environment": "production",
  "message": "The production deploy completed with no errors."
}
```

Fields such as `title`, `message`, `incident_number`, `severity` and `status` are also read as alert metadata. Empty fields are hidden in the feed.

## Status detection

Status comes from fields such as `incident_status`, `alert_status`, `message_type`, `monitorStatus`, `status`, `state`, `event_type`, a MessageCard `themeColor`, and finally words in the title or text:

- **Triggered** (red): `trigger`, `triggered`, `firing`, `critical`, `warning`, `alert`, `open`, `page`
- **Acknowledged** (amber): `acknowledge`, `acknowledged`, `acked`, `ack`
- **Resolved** (green): `resolved`, `resolve`, `recovered`, `closed`, `cleared`, `ok`

If nothing matches, the alert is stored as `triggered`. Every status is shown as text plus a symbol, never by colour alone.

## Responses

| Status | Meaning | Body |
| --- | --- | --- |
| `202` | Alert stored and broadcast | `{ "ok": true, "message": "...", "alertId": 123, "runId": 45, "incidentNumber": "INC-123", "status": "triggered", "alert": { ... } }` |
| `400` | Empty body, invalid JSON, or the body could not be turned into an alert | `{ "error": "...", "runId": 46 }` |
| `401` | Unknown workflow, wrong signature, deleted workflow, missing or wrong optional header token | `{ "error": "Invalid webhook URL or signature." }` (same message for every case) |
| `403` | Workflow is turned off | `{ "error": "...", "runId": 47 }` |
| `405` | Method other than `POST` on a hook URL | `{ "error": "Use POST to send alerts to this webhook." }` with `Allow: POST` |
| `408` | Request body was not received within 10 seconds | `{ "error": "The request timed out. Please try again." }` |
| `413` | Payload larger than 256 KB | `{ "error": "The payload is larger than 256 KB." }` |
| `415` | `Content-Type` is not `application/json` | `{ "error": "Send a JSON body with Content-Type: application/json." }` |
| `429` | Webhook rate limit, per-IP limit, or failed-attempt lockout exceeded | `{ "error": "Too many alerts for this workflow. Please retry shortly." }` or an IP/abuse-limit message, with `Retry-After` |
| `500` | Unexpected server error | `{ "error": "Something went wrong on our side. Please try again." }` |

A successful response also has `Cache-Control: no-store`, and `X-RateLimit-Limit` / `X-RateLimit-Remaining` headers. Rate-limited, failed and rejected requests are recorded in the workflow's run history.

## Limits

| Limit | Value |
| --- | --- |
| Request method | `POST` only |
| Content type | `application/json` only (parameters such as `; charset=utf-8` are allowed); anything else gets 415 |
| Body shape | One JSON object only; nesting depth ≤ 20, ≤ 1000 values, ≤ 200 keys or array items per object, key length ≤ 100 |
| Body size | 256 KB (hard limit; larger bodies get 413 and the connection is closed) |
| Request timeout | 10 seconds to read the body, otherwise 408 |
| Webhook rate limit | 120 requests per minute per workflow by default (`WEBHOOK_RATE_LIMIT` can change it; the Worker reads it from its environment) |
| Per-IP limits | 600 requests per minute per IP; 30 failed signature, oversize or parse attempts in 15 minutes lock that IP out of webhooks for 15 minutes |
| Secret storage | The URL secret is generated from 36 random bytes. Only its SHA-256 hash is used to verify requests; an AES-256-GCM encrypted copy is kept for Owners to copy the URL. |
| Optional header | Owners can call `POST /api/workflows/:id/header` with `{"enabled":true}`. The response shows `token` once; send it as `X-FlowTeams-Token` on every request. `{"enabled":false}` turns the requirement off. |
| Request login | None. Do not add FlowTeams cookies. No `X-Requested-With` header is needed. |
| Run history | Every attempt is stored with payload, status code and error (never the URL secret) |
| Alert retention | On each alert delivery, alerts and runs older than `ALERT_RETENTION_DAYS` (default 30) are deleted automatically |
| Alert posts | One new alert post per accepted `POST`; repeated `acknowledge`/`resolve` events create new posts and do not edit older ones |

Other API limits (not for webhooks): general API 1500 requests per 15 minutes per IP on the Node server, and auth 80 requests per 15 minutes per IP on Node (100 per 15 minutes per IP and action in the Worker).

## Examples

Replace `<WEBHOOK_URL>` with the URL shown in your workflow. Never commit a real URL to a repository or paste it into a ticket.

### curl

```bash
curl -X POST '<WEBHOOK_URL>' \
  -H 'Content-Type: application/json' \
  -d '{
    "title": "Checkout API error rate",
    "incident_number": "INC-12345",
    "Severity": "High",
    "Service": "checkout-api",
    "Region": "eu-west-1",
    "Owner": "Payments",
    "status": "triggered"
  }'
```

Expected response: HTTP 202 with `"ok": true`.

### PowerShell

```powershell
$body = @{
  title           = "Checkout API error rate"
  incident_number = "INC-12345"
  Severity        = "High"
  Service         = "checkout-api"
  Region          = "eu-west-1"
  Owner           = "Payments"
  status          = "triggered"
} | ConvertTo-Json

Invoke-RestMethod -Method Post -Uri '<WEBHOOK_URL>' `
  -ContentType 'application/json' -Body $body
```

### Python

Standard library only (Python 3.8+):

```python
import json
import urllib.request

WEBHOOK_URL = "<WEBHOOK_URL>"

payload = {
    "title": "Checkout API error rate",
    "incident_number": "INC-12345",
    "Severity": "High",
    "Service": "checkout-api",
    "Region": "eu-west-1",
    "Owner": "Payments",
    "status": "triggered",
}

request = urllib.request.Request(
    WEBHOOK_URL,
    data=json.dumps(payload).encode("utf-8"),
    headers={"Content-Type": "application/json"},
    method="POST",
)

with urllib.request.urlopen(request, timeout=15) as response:
    print(response.status)          # 202
    print(response.read().decode())  # JSON body
```

### Adaptive Card with an action button and a response form

```bash
curl -X POST '<WEBHOOK_URL>' \
  -H 'Content-Type: application/json' \
  -d '{
    "type": "message",
    "attachments": [{
      "contentType": "application/vnd.microsoft.card.adaptive",
      "content": {
        "type": "AdaptiveCard",
        "version": "1.5",
        "body": [
          { "type": "TextBlock", "text": "Deploy finished", "weight": "Bolder", "size": "Large" },
          { "type": "FactSet", "facts": [
            { "title": "Service", "value": "checkout-api" },
            { "title": "Version", "value": "v2.14.0" }
          ]},
          { "type": "Input.Text", "id": "note", "label": "Note", "placeholder": "Add a short note" }
        ],
        "actions": [
          { "type": "Action.OpenUrl", "title": "Open dashboard", "url": "https://dashboards.example.com" },
          { "type": "Action.Submit", "title": "Acknowledge", "data": { "action": "ack" } }
        ]
      }
    }]
  }'
```

For Action.Submit buttons in a webhook alert, the first accepted Submit stores the action and its data in `card_submissions` and shows a confirmation toast.

## Sending from scripts that use the FlowTeams API

All other `/api` write requests need the `ft_session` cookie and either the header `X-Requested-With: FlowTeams` or a same-origin `Origin` header. The webhook route is the only public write route. See [SPLUNK_ONCALL.md](SPLUNK_ONCALL.md) for the Splunk On-Call setup.
