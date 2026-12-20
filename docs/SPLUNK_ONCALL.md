# Splunk On-Call (VictorOps) outgoing webhook

FlowTeams accepts Splunk On-Call outgoing webhook payloads and turns each event into an alert post in a channel. This guide shows the setup that is tested by the live suite, the payload used, and troubleshooting.

## Setup

1. In FlowTeams, open the channel and choose **Workflows** (or open **Workflows** in the left rail).
2. Create a workflow from the template **"Send webhook alerts to a channel"** and choose the Team and Channel.
3. Sign in as a team **Owner** and copy the webhook URL from the workflow. Copy the link once; treat it as a password. This documentation uses `<WEBHOOK_URL>`.
4. In Splunk On-Call, open **Integrations → Outgoing Webhooks → Add** and set:
   - **Event:** `Any-Incident`
   - **Method:** `POST`
   - **Content Type:** `application/json`
   - **Endpoint URL:** `<WEBHOOK_URL>`
5. Save the webhook in Splunk On-Call.
6. Trigger a test incident. A post named **"<workflow name> via Workflows"** appears in the channel.

Notes:

- No FlowTeams login, cookie or extra header is needed. The URL contains the workflow ID and its secret.
- One outgoing webhook per FlowTeams workflow URL. Use several workflows if you want different channels or filters.
- Each event (trigger, acknowledge, resolve) creates a new compact post. Acknowledge and resolve posts show the amber and green status badges.
- Empty fields are hidden in the feed.
- If your Splunk On-Call template leaves a variable as `${{VARIABLE_NAME}}`, FlowTeams hides or replaces it so the raw placeholder never appears in the feed (see below).

## Exact payload used

This is the payload the live test suite sends to a workflow webhook URL. The test uses the same fields for trigger, acknowledge and resolve. Hostnames and IDs are placeholders.

### Trigger

```json
{
  "_raw": "Incident triggered",
  "routing_key": "",
  "message_type": "trigger",
  "monitorID": "INC-12345",
  "monitorName": "Checkout API error rate",
  "monitorType": "availability",
  "monitorStatus": "Triggered",
  "incident_status": "Triggered",
  "entity_id": "checkout-api",
  "entity_display_name": "checkout-api-prod",
  "alert_id": "INC-12345",
  "alert_status": "Triggered",
  "alert_severity": "SEV-1",
  "organization_id": "org-${{ORG_ID}}",
  "organization_name": "Acme ${{ORG_NAME}}",
  "team": "${{TEAM}}",
  "team_id": "${{TEAM_ID}}",
  "service_name": "checkout",
  "cluster": "prod-eu",
  "timestamp": "2026-12-19T07:00:00.000Z",
  "state_message": "Error rate is ${{ALERT_VALUE}}% (threshold 5%)",
  "pause_url": "https://oncall.example.com/${{INCIDENT_ID}}/pause",
  "ack_url": "https://oncall.example.com/${{INCIDENT_ID}}/ack",
  "resolve_url": "https://oncall.example.com/${{INCIDENT_ID}}/resolve"
}
```

Expected response: **HTTP 202**, status `triggered`, incident number `INC-12345`, and no `${{` text anywhere in the stored card.

### Acknowledge

Send the same payload with these fields changed:

```json
{
  "_raw": "Incident acknowledged",
  "message_type": "acknowledge",
  "incident_status": "Acknowledged",
  "alert_status": "Acknowledged",
  "monitorStatus": "Acknowledged"
}
```

Expected response: **HTTP 202**, status `acknowledged` (amber badge).

### Resolve

Send the same payload with these fields changed:

```json
{
  "_raw": "Incident resolved",
  "message_type": "resolve",
  "incident_status": "Resolved",
  "alert_status": "Resolved",
  "monitorStatus": "Resolved"
}
```

Expected response: **HTTP 202**, status `resolved` (green badge).

### With a routing key

The same trigger payload with `routing_key` set to a real key (for example `"<ROUTING_KEY>"`) also returns HTTP 202. Empty routing keys are valid and ignored.

## How FlowTeams maps the fields

| Feed item | Source fields (first match wins) |
| --- | --- |
| Workflow name (sender line) | The FlowTeams workflow name |
| Alert title | `monitorName`, `monitor_name`, `entity_display_name`, `summary`, `title`, `name`, ... |
| Incident number | `alert_id`, `entity_id`, `monitorID`, `incident_number`, ... |
| Status | `message_type`, `incident_status`, `alert_status`, `monitorStatus`, `state`, then words in the text; default `triggered` |
| Severity | `alert_severity`, `severity`, `priority`, ...; formatted as `Critical`, `High`, `Warning`, etc. |
| Details | `state_message`, `message`, `description`, `details`, then `_raw` |
| Extra fields | All other JSON keys appear as `Label: value` facts (empty values hidden) |

### Placeholder handling

- A field whose whole value is a placeholder (for example `"team": "${{TEAM}}"`) is treated as empty and hidden.
- A placeholder inside a longer value (for example `"Error rate is ${{ALERT_VALUE}}% (threshold 5%)"`) is replaced with an em dash `—`. The result is `Error rate is —% (threshold 5%)`.
- Partial values keep their surrounding text so the alert stays readable.
- This applies to text, headings and card fields. Raw `${{...}}` tokens never reach the feed.

### Empty routing keys

Splunk On-Call can send `"routing_key": ""`. FlowTeams accepts it. The empty field is hidden from the card facts.

## Troubleshooting

| Symptom | Likely cause | Fix |
| --- | --- | --- |
| HTTP 401 "Invalid webhook URL or signature." | Wrong URL, extra slash or truncated secret, workflow deleted, or link regenerated | Copy the URL again from the workflow as an Owner. Check for spaces and line breaks. |
| HTTP 403 "This workflow is turned off." | Workflow is disabled | Turn the workflow on in FlowTeams. |
| HTTP 400 | Empty body or invalid JSON | Set Content Type to `application/json` and use the Splunk On-Call outgoing webhook (not form-encoded). |
| HTTP 405 | A method other than POST reached the URL | Set Method to `POST`. A browser visit to the URL shows this error; that is expected. |
| HTTP 413 | Body larger than 256 KB | Trim the outgoing webhook payload or template. |
| HTTP 429 with `Retry-After` | More than 120 requests per minute for this workflow | Wait for the retry time. Raise `WEBHOOK_RATE_LIMIT` if your volume is higher. |
| No alert and no error in Splunk On-Call | Wrong channel or team, or a different host was used | Open the run history of that workflow: every attempt, including failures, is recorded with the status code and payload. |
| HTTP 202 but the alert is not visible in an open channel | The alert belongs to another channel, the browser lost its live connection, or the channel was filtered | Open the right channel. Reload the page. Check the Workflows run history to confirm the alert was stored. |
| The send succeeded, but a second incident event shows as a new post | Each accepted POST creates a new post. Acknowledge and resolve are separate posts and do not edit the original. | This is the current design. See the roadmap for a possible incident update model. |
| Text shows `—` where a value should be | Splunk On-Call did not substitute a template variable, so the payload contained `${{...}}` | Check the Splunk On-Call payload template and variable names. |
| Fields are missing in the card | Empty values are hidden on purpose | Check the payload for empty strings or whole-field placeholders. |
| Works on the Workflows page but the "Copy webhook link" button is hidden | Only team Owners can see and copy webhook URLs | Ask a team Owner for the link, or use an Owner account. |
| Alerts appear only after reload | The live connection is blocked or disconnected | The feed refreshes on reconnect. Check that the browser allows WebSocket connections to the site. |

## Manual check with curl (placeholders)

```bash
curl -i -X POST '<WEBHOOK_URL>' \
  -H 'Content-Type: application/json' \
  -d '{
    "routing_key": "",
    "message_type": "trigger",
    "monitorID": "INC-12345",
    "monitorName": "Checkout API error rate",
    "monitorStatus": "Triggered",
    "incident_status": "Triggered",
    "entity_id": "checkout-api",
    "alert_id": "INC-12345",
    "alert_status": "Triggered",
    "alert_severity": "SEV-1",
    "state_message": "Error rate is ${{ALERT_VALUE}}% (threshold 5%)",
    "pause_url": "https://oncall.example.com/${{INCIDENT_ID}}/pause"
  }'
```

Change `message_type` and the status fields to `acknowledge` / `Acknowledged` and `resolve` / `Resolved` to check the other two states. More formats are in [WEBHOOKS.md](WEBHOOKS.md).
