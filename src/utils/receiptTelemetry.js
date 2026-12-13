// Positional schema v1 is documented in docs/receipt-analytics.md.
export function recordReceiptScan(env, event) {
  const data = {
    event: 'receipt_scan',
    version: 1,
    environment: env.APP_ENV || 'unknown',
    model: event.source === 'browser' ? '' : (env.AI_MODEL || 'gpt-6.2-astra'),
    source: 'server',
    outcome: 'failed',
    stage: 'configuration',
    errorCode: '',
    requestId: '',
    imageType: '',
    status: 0,
    providerStatus: 0,
    durationMs: 0,
    providerMs: 0,
    storageMs: 0,
    imageBytes: 0,
    itemCount: 0,
    saveRequested: false,
    saved: false,
    ...event,
  };
  // Only bounded metadata is logged; never image contents, filenames, or provider bodies.
  const log = data.outcome === 'failed' ? console.error : console.log;
  log(JSON.stringify(data));
  try {
    env.RECEIPT_ANALYTICS?.writeDataPoint({
      indexes: [`${data.environment}:${data.source}`],
      blobs: [data.event, data.environment, data.source, data.outcome, data.stage,
        data.errorCode, data.model, data.requestId, data.imageType, 'v1'],
      doubles: [data.status, data.providerStatus, data.durationMs, data.providerMs,
        data.storageMs, data.imageBytes, data.itemCount, Number(data.saveRequested), Number(data.saved)],
    });
  } catch {
    console.warn(JSON.stringify({ event: 'receipt_telemetry_write_failed', requestId: data.requestId }));
  }
}
