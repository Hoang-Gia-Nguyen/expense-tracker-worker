# Receipt scan telemetry

Staging and production bind `RECEIPT_ANALYTICS` to the `receipt_scans` Analytics Engine dataset. `APP_ENV` distinguishes environments. Existing `ANALYTICS_TEST` expense events are unchanged. Local development logs events without an analytics binding.

Each completed extraction handler writes one terminal server event (`success`, `empty`, or `failed`) and a structured Workers log. Errors include the failing stage, a stable code, and the provider HTTP status when available. AI duration includes reading the response body. Storage duration includes the D1 batch. An empty result is HTTP 200 with zero extracted items and is counted separately from useful results.

`X-Receipt-Request-Id` accepts a UUID or generates one; the response returns it on both success and failure. Search Workers Logs for `event = receipt_scan` and `requestId` to investigate. Production and staging retain invocation logs at 100% head sampling, with traces sampled at 10%.

Browser failures use the authenticated `POST /api/expenses/scan-events` endpoint and `source = browser`. Stages are `preparation` (decode/compress), `upload` (fetch rejected), and `response` (body read/parse failed). Reports contain only bounded metadata and are best effort. Non-2xx extraction responses already have a server event and are not reported again by the browser. A failed upload may still have reached the server; browser reports must not be added to server attempt counts. Browser reports are client supplied and are diagnostic hints.

No image bytes, filenames, merchant, descriptions, amounts, categories, API keys, provider bodies, or raw browser error messages are written to scan telemetry. Analytics failures cannot change the scan response. Metrics only cover handlers that finish: Worker termination, authentication failures before the handler, lost browser reports, and tab closure may require invocation logs. Events cannot reconstruct historical failures from before deployment.

## Dataset schema v1

One index: `environment:source` (sampling key).

| Column | Meaning |
| --- | --- |
| blob1 | `receipt_scan` |
| blob2 | environment |
| blob3 | source: `server` or `browser` |
| blob4 | outcome: `success`, `empty`, `failed` |
| blob5 | stage |
| blob6 | stable error code, empty on success/empty |
| blob7 | configured AI model, empty for browser reports |
| blob8 | request UUID |
| blob9 | image MIME type, empty if validation stopped before reading it |
| blob10 | `v1` |
| double1 | response HTTP status, 0 for browser reports |
| double2 | provider HTTP status, 0 if unavailable |
| double3 | total duration in milliseconds |
| double4 | provider duration in milliseconds |
| double5 | storage duration in milliseconds |
| double6 | uploaded image size in bytes (original size for browser reports) |
| double7 | extracted item count |
| double8 | save requested (0 or 1) |
| double9 | saved (0 or 1) |

Server error codes: `configuration_missing`, `validation_error`, `provider_timeout`, `provider_network_error`, `provider_http_error`, `provider_invalid_json`, `provider_invalid_content`, `provider_invalid_schema`, `storage_error`, `internal_error`. Browser codes: `browser_preparation_error`, `browser_upload_error`, `browser_response_error`.

## Queries

Outcome distribution, including all attempts as the failure-rate denominator:

```sql
SELECT blob4 AS outcome, SUM(_sample_interval) AS attempts
FROM receipt_scans
WHERE timestamp > NOW() - INTERVAL '7' DAY
  AND blob2 = 'production' AND blob3 = 'server' AND blob10 = 'v1'
GROUP BY outcome
```

Failures grouped by cause and upstream HTTP status:

```sql
SELECT blob5 AS stage, blob6 AS error_code, double2 AS provider_status,
       SUM(_sample_interval) AS failures
FROM receipt_scans
WHERE timestamp > NOW() - INTERVAL '7' DAY
  AND blob2 = 'production' AND blob3 = 'server' AND blob4 = 'failed'
GROUP BY stage, error_code, provider_status
ORDER BY failures DESC
```

Average total, AI and storage latency:

```sql
SELECT blob4 AS outcome,
       SUM(_sample_interval * double3) / SUM(_sample_interval) AS total_ms,
       SUM(_sample_interval * double4) / SUM(_sample_interval) AS ai_ms,
       SUM(_sample_interval * double5) / SUM(_sample_interval) AS storage_ms
FROM receipt_scans
WHERE timestamp > NOW() - INTERVAL '1' DAY
  AND blob2 = 'production' AND blob3 = 'server'
GROUP BY outcome
```

Use separate `blob3 = 'browser'` queries grouped by stage to inspect client failures. Analytics Engine can sample data, so counts and averages above use `_sample_interval`. Dataset creation happens on the first write after deploying the binding; absence before the first scan is expected.

References: [writing events](https://developers.cloudflare.com/analytics/analytics-engine/get-started/), [SQL and sampling](https://developers.cloudflare.com/analytics/analytics-engine/sql-api/).
