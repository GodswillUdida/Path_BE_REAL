# Chat real-time transport decision

## Current infrastructure
- Express HTTP API process + separate BullMQ worker process.
- Redis is used for queues and session store (`connect-redis`, `ioredis`).
- **No** Socket.IO, `ws`, or native WebSocket server exists in `package.json` or `server.ts`.
- Deployment model: API and worker can scale independently; multi-instance API is expected.

## Decision
**Phase 3 ships HTTP-only chat** (send, history, edit, delete, moderation, read-state).

Real-time delivery is **not** implemented in this phase.

### Rationale
1. Adding Socket.IO (or `ws`) is a new dependency and a new long-lived connection surface that must share authentication, cohort authorization, rate limits, and membership revocation with the HTTP path.
2. Multi-instance Socket.IO requires a Redis adapter. Redis is already present for queues, but introducing a second Redis usage mode (pub/sub adapter) without a product requirement for sub-second delivery increases operational risk.
3. Schema already supports durable messages with `clientMessageId` idempotency and cursor pagination. Clients can poll `GET .../messages?after=<cursor>` safely until a transport is added.
4. The architecture notes require: persist before broadcast, recheck access on join, handle membership revocation mid-connection. Those are transport concerns; the domain layer is complete without them.

### Future path (not implemented)
When product requires push delivery:
1. Prefer Socket.IO on the API process with Redis adapter only if multiple API replicas are confirmed.
2. Authenticate socket with the same JWT used by `authGuard`.
3. Authorize room join exclusively via `requireCommunityAccess` / membership snapshot — never trust client-supplied cohort IDs.
4. On `CohortMember` suspend/remove, disconnect sockets for that user+room (membership change event or short TTL revalidation).
5. Persist message in DB first; broadcast only after successful write.
6. Keep HTTP endpoints as the source of truth; sockets are a delivery optimization.

### What this module provides now
- Cohort-scoped rooms (derived membership — no room-member table).
- Message create/list/edit/delete with policy.
- Instructor/admin moderation delete.
- Cursor pagination on `(createdAt, id)`.
- Read-state (`ChatReadState`).
- Rate-limit friendly design via existing Express rate limiter + `clientMessageId` uniqueness.
