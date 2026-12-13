export type DreamNotificationKind = 'initial' | 'manual';
export type DreamNotificationState = 'leased' | 'retryable' | 'sent' | 'unknown';

interface D1Result {
  meta?: { changes?: number };
}

interface D1Statement {
  bind(...values: (string | number | null)[]): D1Statement;
  first<T>(): Promise<T | null>;
  run(): Promise<D1Result>;
}

interface D1Database {
  prepare(query: string): D1Statement;
}

export interface NotificationOperationsEnv {
  DREAMS_DB: D1Database;
}

export interface NotificationOperation {
  id: string;
  dream_id: string;
  operation_kind: DreamNotificationKind;
  state: DreamNotificationState;
  idempotency_key: string;
  recipient: string;
  recipient_name: string | null;
  locale: 'hy' | 'ru' | 'en';
  lease_token: string | null;
  lease_expires_at: string | null;
  idempotency_expires_at: string;
  provider_id: string | null;
  sent_at: string | null;
}

export type NotificationClaim =
  | { kind: 'claimed'; operation: NotificationOperation }
  | { kind: 'in_progress' }
  | { kind: 'unknown' }
  | { kind: 'already_sent'; sentAt: string };

export interface ClaimNotificationInput {
  dreamId: string;
  operationKind: DreamNotificationKind;
  recipient: string;
  recipientName: string | null;
  locale: 'hy' | 'ru' | 'en';
}

const LEASE_MILLISECONDS = 5 * 60 * 1000;
const RESEND_IDEMPOTENCY_MILLISECONDS = 24 * 60 * 60 * 1000;

const asIso = (date: Date): string => date.toISOString();
const hasChanges = (result: D1Result): boolean => Number(result.meta?.changes || 0) > 0;

export async function claimDreamNotification(
  env: NotificationOperationsEnv,
  input: ClaimNotificationInput,
  now = new Date(),
): Promise<NotificationClaim> {
  const current = asIso(now);
  await expireLeases(env, input.dreamId, current);

  const active = await findActiveOperation(env, input.dreamId);
  if (active) {
    if (active.state === 'unknown') return { kind: 'unknown' };
    if (active.state === 'leased') return { kind: 'in_progress' };
    if (active.idempotency_expires_at <= current) {
      await env.DREAMS_DB.prepare(
        "UPDATE dream_notification_operations SET state = 'unknown', updated_at = ?, last_failure_kind = 'idempotency_expired' WHERE id = ? AND state = 'retryable' AND idempotency_expires_at <= ?",
      ).bind(current, active.id, current).run();
      return { kind: 'unknown' };
    }
    const reclaimed = await leaseExistingOperation(env, active, current);
    if (reclaimed) return { kind: 'claimed', operation: reclaimed };
    return claimDreamNotification(env, input, now);
  }

  if (input.operationKind === 'initial') {
    const sent = await env.DREAMS_DB.prepare(
      "SELECT sent_at FROM dream_notification_operations WHERE dream_id = ? AND operation_kind = 'initial' AND state = 'sent' ORDER BY created_at DESC LIMIT 1",
    ).bind(input.dreamId).first<{ sent_at: string | null }>();
    if (sent?.sent_at) return { kind: 'already_sent', sentAt: sent.sent_at };
  }

  const operation = newOperation(input, now);
  const inserted = await env.DREAMS_DB.prepare(
    `INSERT OR IGNORE INTO dream_notification_operations
      (id, dream_id, operation_kind, state, idempotency_key, recipient, recipient_name,
       locale, lease_token, lease_expires_at, idempotency_expires_at, created_at, updated_at)
     VALUES (?, ?, ?, 'leased', ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).bind(
    operation.id,
    operation.dream_id,
    operation.operation_kind,
    operation.idempotency_key,
    operation.recipient,
    operation.recipient_name,
    operation.locale,
    operation.lease_token,
    operation.lease_expires_at,
    operation.idempotency_expires_at,
    current,
    current,
  ).run();
  if (hasChanges(inserted)) return { kind: 'claimed', operation };

  return claimDreamNotification(env, input, now);
}

export async function completeDreamNotification(
  env: NotificationOperationsEnv,
  operation: NotificationOperation,
  providerId: string | undefined,
  now = new Date(),
): Promise<boolean> {
  const result = await env.DREAMS_DB.prepare(
    `UPDATE dream_notification_operations
     SET state = 'sent', provider_id = ?, sent_at = ?, lease_token = NULL,
         lease_expires_at = NULL, last_failure_kind = NULL, attempt_count = attempt_count + 1,
         updated_at = ?
     WHERE id = ? AND state = 'leased' AND lease_token = ?`,
  ).bind(providerId || null, asIso(now), asIso(now), operation.id, operation.lease_token).run();
  return hasChanges(result);
}

export async function failDreamNotification(
  env: NotificationOperationsEnv,
  operation: NotificationOperation,
  failureKind: 'provider' | 'network',
  now = new Date(),
): Promise<void> {
  const current = asIso(now);
  const state: DreamNotificationState = failureKind === 'network' ? 'unknown' : 'retryable';
  await env.DREAMS_DB.prepare(
    `UPDATE dream_notification_operations
     SET state = ?, lease_token = NULL, lease_expires_at = NULL, last_failure_kind = ?,
         attempt_count = attempt_count + 1, updated_at = ?
     WHERE id = ? AND state = 'leased' AND lease_token = ?`,
  ).bind(state, failureKind, current, operation.id, operation.lease_token).run();
}

async function expireLeases(env: NotificationOperationsEnv, dreamId: string, current: string): Promise<void> {
  await env.DREAMS_DB.prepare(
    `UPDATE dream_notification_operations
     SET state = 'unknown', lease_token = NULL, last_failure_kind = 'lease_expired', updated_at = ?
     WHERE dream_id = ? AND state = 'leased' AND lease_expires_at <= ?`,
  ).bind(current, dreamId, current).run();
}

function findActiveOperation(env: NotificationOperationsEnv, dreamId: string): Promise<NotificationOperation | null> {
  return env.DREAMS_DB.prepare(
    `SELECT id, dream_id, operation_kind, state, idempotency_key, recipient, recipient_name,
            locale, lease_token, lease_expires_at, idempotency_expires_at, provider_id, sent_at
     FROM dream_notification_operations
     WHERE dream_id = ? AND state IN ('leased', 'retryable', 'unknown')
     ORDER BY created_at DESC LIMIT 1`,
  ).bind(dreamId).first<NotificationOperation>();
}

async function leaseExistingOperation(
  env: NotificationOperationsEnv,
  operation: NotificationOperation,
  current: string,
): Promise<NotificationOperation | null> {
  const leaseToken = crypto.randomUUID();
  const leaseExpiresAt = asIso(new Date(Date.parse(current) + LEASE_MILLISECONDS));
  const result = await env.DREAMS_DB.prepare(
    `UPDATE dream_notification_operations
     SET state = 'leased', lease_token = ?, lease_expires_at = ?, updated_at = ?
     WHERE id = ? AND state = 'retryable' AND idempotency_expires_at > ?`,
  ).bind(leaseToken, leaseExpiresAt, current, operation.id, current).run();
  return hasChanges(result)
    ? { ...operation, state: 'leased', lease_token: leaseToken, lease_expires_at: leaseExpiresAt }
    : null;
}

function newOperation(input: ClaimNotificationInput, now: Date): NotificationOperation {
  const id = crypto.randomUUID();
  const current = asIso(now);
  const leaseToken = crypto.randomUUID();
  return {
    id,
    dream_id: input.dreamId,
    operation_kind: input.operationKind,
    state: 'leased',
    idempotency_key: `dream-answer/${input.operationKind}/${input.dreamId}/${id}`,
    recipient: input.recipient,
    recipient_name: input.recipientName,
    locale: input.locale,
    lease_token: leaseToken,
    lease_expires_at: asIso(new Date(now.getTime() + LEASE_MILLISECONDS)),
    idempotency_expires_at: asIso(new Date(now.getTime() + RESEND_IDEMPOTENCY_MILLISECONDS)),
    provider_id: null,
    sent_at: null,
  };
}
