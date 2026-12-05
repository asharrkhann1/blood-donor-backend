# One Bag of Blood — Backend API Routes

Base URL: `http://localhost:3000` (configured via `PORT` in `.env`)  
Content-Type: `application/json` (5 MB body limit)

---

## Authentication & Authorization

Protected endpoints verify the Supabase JWT from the request header via `verifyAuth`:

```http
Authorization: Bearer <supabase_access_token>
```

Once verified, the server loads the matching row from `public.profiles` (`auth_user_id = user.id`). Endpoints marked **Profile Required** reject authenticated users who do not yet have a `public.profiles` row (`403`).

### Standard Error Responses

All errors return JSON:

```json
{
  "error": "Human-readable error message"
}
```

| Status | Meaning |
| --- | --- |
| `400` | Invalid UUID, missing/invalid field, invalid JSON payload, or invalid state transition |
| `401` | Missing, malformed, invalid, or expired Bearer token |
| `403` | Authenticated user lacks a profile, admin role, verified donor status, or resource ownership |
| `404` | Target profile, blood request, connection request, or route not found |
| `409` | Database uniqueness conflict (`23505`) |
| `413` | Request payload exceeds `5mb` |
| `500` | Unexpected server/database error |
| `503` | Supabase credentials missing or auth service unreachable |

---

## Route Overview

| Method | Path | Access | Description |
| --- | --- | --- | --- |
| `GET` | `/health` | Public | Server health and uptime |
| `GET` | `/api/admin/donors/pending` | Admin | List unverified donor registrations |
| `PATCH` | `/api/admin/donors/:id/verify` | Admin | Approve or reject a donor registration |
| `GET` | `/api/donors` | Public | List verified donors with compatibility & cooldown flags |
| `POST` | `/api/donors/:id/complete-donation` | Donor (self) / Admin | Record donation today (triggers 90-day cooldown) |
| `GET` | `/api/requests` | Public | List blood requests (defaults to open `Active` requests) |
| `POST` | `/api/requests` | Profile Required | Create a blood request (auto-expires in 48 hours) |
| `PATCH` | `/api/requests/:id/fulfill` | Owner / Admin | Mark an open blood request as `Fulfilled` |
| `POST` | `/api/connections` | Profile Required | Send a connection request to a verified donor (48h expiry) |
| `GET` | `/api/connections/user/:userId` | Owner / Admin | List connection requests sent by a user |
| `GET` | `/api/connections/donor/:donorId` | Donor (self) / Admin | List connection requests received by a donor |
| `PATCH` | `/api/connections/:id/respond` | Target Donor / Admin | Respond to a pending connection (`Accepted` or `Declined`) |
| `GET` | `/api/requests/:id/messages` | Participant / Admin | List messages for a blood request |
| `POST` | `/api/requests/:id/messages` | Verified Donor / Admin | Message a recipient on an open blood request |
| `GET` | `/api/chat/contacts` | Profile Required | List reachable BloodBridge contacts |
| `GET` | `/api/chat/conversations` | Profile Required | List Facebook-style conversations sorted by latest message |
| `GET` | `/api/chat/messages/:peerId` | Profile Required | List chronological chat messages with `:peerId` |
| `POST` | `/api/chat/messages` | Profile Required | Send a direct chat message to `receiver_id` |
| `GET` | `/api/chat/stream` | Profile Required | Real-time SSE stream (`message`, `typing`, `presence`) |
| `GET` | `/api/chat/contacts` | Profile Required | List reachable BloodBridge contacts with online flags |
| `GET` | `/api/chat/conversations` | Profile Required | List Facebook-style conversations sorted by latest message |
| `GET` | `/api/chat/messages/:peerId` | Profile Required | List chronological chat messages with `:peerId` |
| `POST` | `/api/chat/messages` | Profile Required | Send a direct real-time chat message to `receiver_id` |
| `POST` | `/api/chat/typing` | Profile Required | Broadcast real-time typing indicator to `receiver_id` |

---

## Health

### `GET /health`

Returns server status and uptime in seconds.

**Response `200`**
```json
{
  "ok": true,
  "uptime": 42
}
```

---

## Admin (`modules/admin`)

Requires `Authorization: Bearer <token>` and `profile.role === "admin"`.

### `GET /api/admin/donors/pending`

Lists all donor profiles waiting for admin approval (`role = 'donor'` and `is_verified = false`), ordered oldest first.

**Response `200`**
```json
{
  "ok": true,
  "count": 1,
  "data": [
    {
      "id": "44444444-4444-4444-8444-444444444442",
      "auth_user_id": "44444444-4444-4444-8444-444444444441",
      "full_name": "Pending Donor",
      "phone": "03000000005",
      "role": "donor",
      "blood_group": "B+",
      "karachi_area": "DHA",
      "hospital_nearby": null,
      "bio": null,
      "is_verified": false,
      "created_at": "2026-12-05T04:50:00.000Z"
    }
  ]
}
```

### `PATCH /api/admin/donors/:id/verify`

Approves or rejects a pending donor profile (`:id` is the profile UUID).

- **Approve** sets `is_verified = true`, `verified_at = now`, `verified_by = admin.id`.
- **Reject** sets `role = 'user'`, `is_verified = false`, `verified_at = null`, `verified_by = null`.

**Request Body** (any of the following formats)
```json
{ "approved": true }
```
or
```json
{ "action": "approve" }
```
or
```json
{ "status": "rejected" }
```

**Response `200`**
```json
{
  "ok": true,
  "action": "approved",
  "donor": {
    "id": "44444444-4444-4444-8444-444444444442",
    "role": "donor",
    "is_verified": true,
    "verified_at": "2026-12-05T05:00:00.000Z",
    "verified_by": "11111111-1111-4111-8111-111111111112"
  }
}
```

---

## Donors (`modules/donors`)

### `GET /api/donors`

Lists verified donors from `donor_directory_view` (`role = 'donor'` and `is_verified = true`). Always excludes unverified donors and includes `on_cooldown`, `cooldown_days_remaining`, and `active_today`.

**Query Parameters**
- `blood_group` *(optional)* — one of `A+`, `A-`, `B+`, `B-`, `AB+`, `AB-`, `O+`, `O-` (URL-encode `+` as `%2B`; unencoded spaces like `A ` are normalized to `A+`).
- `compatible` *(optional)* — set `true` to match all donor blood groups compatible with the recipient `blood_group` (`blood_group` is required when `compatible=true`).
- `karachi_area` *(optional)* — case-insensitive exact match on `karachi_area` (e.g. `Gulshan-e-Iqbal`).

**Blood Compatibility Mapping (`compatible=true`)**
| Recipient `blood_group` | Compatible Donor Blood Groups |
| --- | --- |
| `O-` | `O-` |
| `O+` | `O-`, `O+` |
| `A-` | `O-`, `A-` |
| `A+` | `O-`, `O+`, `A-`, `A+` |
| `B-` | `O-`, `B-` |
| `B+` | `O-`, `O+`, `B-`, `B+` |
| `AB-` | `O-`, `A-`, `B-`, `AB-` |
| `AB+` | `O-`, `O+`, `A-`, `A+`, `B-`, `B+`, `AB-`, `AB+` |

**Response `200`**
```json
{
  "ok": true,
  "count": 1,
  "data": [
    {
      "id": "33333333-3333-4333-8333-333333333332",
      "full_name": "Verified A+ Donor",
      "phone": "03000000003",
      "blood_group": "A+",
      "karachi_area": "Gulshan-e-Iqbal",
      "is_verified": true,
      "is_available_today": true,
      "last_donation_date": null,
      "last_active_at": "2026-12-05T04:50:00.000Z",
      "on_cooldown": false,
      "cooldown_days_remaining": 0,
      "active_today": true
    }
  ]
}
```

### `POST /api/donors/:id/complete-donation`

**Auth:** Bearer token + Profile Required (`self` matching `:id`, or `admin`).  
Records a completed donation for a verified donor by setting `last_donation_date` to today (`YYYY-MM-DD`) and updating `last_active_at`, triggering the 90-day cooldown.

**Response `200`**
```json
{
  "ok": true,
  "data": {
    "id": "33333333-3333-4333-8333-333333333332",
    "last_donation_date": "2026-12-05",
    "on_cooldown": true,
    "cooldown_days_remaining": 90,
    "active_today": true
  }
}
```

---

## Blood Requests (`modules/requests`)

### `GET /api/requests`

Lists blood requests ordered by `urgency` then `created_at` descending. Defaults to `status=Active` with `expires_at > now`.

**Query Parameters**
- `status` *(optional, default `Active`)* — `Active`, `Fulfilled`, or `Expired`
- `blood_group` *(optional)* — one of `A+`, `A-`, `B+`, `B-`, `AB+`, `AB-`, `O+`, `O-`
- `karachi_area` *(optional)* — case-insensitive area filter
- `urgency` *(optional)* — `Critical` or `Urgent`

**Response `200`**
```json
{
  "ok": true,
  "count": 1,
  "data": [
    {
      "id": "66666666-6666-4666-8666-666666666661",
      "user_id": "22222222-2222-4222-8222-222222222222",
      "patient_name": "Patient Zero",
      "blood_group": "A+",
      "units_needed": 2,
      "hospital": "Aga Khan",
      "karachi_area": "Gulshan-e-Iqbal",
      "urgency": "Urgent",
      "contact_phone": "03000000002",
      "notes": null,
      "status": "Active",
      "created_at": "2026-12-05T04:50:00.000Z",
      "expires_at": "2026-12-07T04:50:00.000Z"
    }
  ]
}
```

### `POST /api/requests`

**Auth:** Bearer token + Profile Required.  
Creates a new blood request owned by `req.profile.id` with `status: "Active"` and `expires_at` auto-set to 48 hours from creation.

**Request Body**
```json
{
  "patient_name": "Ali",
  "blood_group": "O+",
  "units_needed": 2,
  "hospital": "LNH",
  "karachi_area": "PECHS",
  "contact_phone": "03001112233",
  "urgency": "Critical",
  "notes": "Needed by evening"
}
```
- Required: `patient_name`, `blood_group`, `units_needed` (integer `1..10`), `hospital`, `karachi_area`, `contact_phone`.
- Optional: `urgency` (`Critical` | `Urgent`, default `Urgent`), `notes`.

**Response `201`**
```json
{
  "ok": true,
  "data": {
    "id": "generated-uuid",
    "status": "Active",
    "expires_at": "2026-12-07T04:50:00.000Z"
  }
}
```

### `PATCH /api/requests/:id/fulfill`

**Auth:** Bearer token + Profile Required (`request owner` or `admin`).  
Marks an open blood request as `Fulfilled`. Rejects expired requests with `400`.

**Response `200`**
```json
{
  "ok": true,
  "data": {
    "id": "66666666-6666-4666-8666-666666666661",
    "status": "Fulfilled"
  }
}
```

---

## Connections (`modules/connections`)

All connection routes require `Authorization: Bearer <token>` and a user profile (`req.profile`).

### `POST /api/connections`

Creates a `Pending` connection request from `req.profile.id` to a verified donor (`expires_at` auto-set to 48 hours). Cannot target yourself.

**Request Body**
```json
{
  "donor_id": "33333333-3333-4333-8333-333333333332",
  "blood_request_id": "66666666-6666-4666-8666-666666666661",
  "message": "Urgent help needed"
}
```
- Required: `donor_id` (UUID of a verified donor).
- Optional: `blood_request_id` (existing blood request UUID), `message`.

**Response `201`**
```json
{
  "ok": true,
  "data": {
    "id": "generated-uuid",
    "user_id": "22222222-2222-4222-8222-222222222222",
    "donor_id": "33333333-3333-4333-8333-333333333332",
    "status": "Pending",
    "expires_at": "2026-12-07T04:50:00.000Z"
  }
}
```

### `GET /api/connections/user/:userId`

**Access:** `self` (`req.profile.id === userId`) or `admin`.  
Lists connection requests created by `:userId`, newest first.

**Response `200`**
```json
{
  "ok": true,
  "count": 1,
  "data": []
}
```

### `GET /api/connections/donor/:donorId`

**Access:** `self` (`req.profile.id === donorId`) or `admin`.  
Lists connection requests sent to `:donorId`, newest first.

**Response `200`**
```json
{
  "ok": true,
  "count": 1,
  "data": []
}
```

### `PATCH /api/connections/:id/respond`

**Access:** Target donor (`conn.donor_id === req.profile.id`) or `admin`.  
Accepts or declines a `Pending` non-expired connection request and sets `responded_at`. Expired requests are marked `Expired` and return `400`.

**Request Body**
```json
{
  "status": "Accepted"
}
```
- Allowed values for `status`: `"Accepted"` or `"Declined"`.

**Response `200`**
```json
{
  "ok": true,
  "data": {
    "id": "77777777-7777-4777-8777-777777777771",
    "status": "Accepted",
    "responded_at": "2026-12-05T05:00:00.000Z"
  }
}
```

---

## Request Messages (`modules/messages`)

All message routes require `Authorization: Bearer <token>` and a user profile (`req.profile`).

### `GET /api/requests/:id/messages`

Lists messages on blood request `:id` ordered chronologically (`created_at` ascending). Non-admin users only see messages where they are `sender_id` or `receiver_id`.

**Response `200`**
```json
{
  "ok": true,
  "count": 1,
  "data": [
    {
      "id": "generated-uuid",
      "blood_request_id": "66666666-6666-4666-8666-666666666661",
      "sender_id": "33333333-3333-4333-8333-333333333332",
      "receiver_id": "22222222-2222-4222-8222-222222222222",
      "content": "I can donate today",
      "created_at": "2026-12-05T05:00:00.000Z"
    }
  ]
}
```

### `POST /api/requests/:id/messages`

Allows a **verified donor** (`role === 'donor'` and `is_verified === true`) or **admin** to message the recipient of an **open** (`status === 'Active'` and `expires_at > now`) blood request.

**Request Body**
```json
{
  "content": "I can donate today"
}
```
- Required: non-empty `content`.
- Optional *(admin only)*: `receiver_id` (defaults to the blood request owner `user_id`).

**Response `201`**
```json
{
  "ok": true,
  "data": {
    "id": "generated-uuid",
    "blood_request_id": "66666666-6666-4666-8666-666666666661",
    "sender_id": "33333333-3333-4333-8333-333333333332",
    "receiver_id": "22222222-2222-4222-8222-222222222222",
    "content": "I can donate today",
    "created_at": "2026-12-05T05:00:00.000Z"
  }
}
```

---

## Direct Messenger Chat (`modules/chat`)

All chat routes require `Authorization: Bearer <token>` and a user profile (`req.profile`). Real-time message delivery, typing indicators, and online presence are handled directly via Supabase Realtime (`postgres_changes` on `public.messages`, Broadcast, and Presence).

- `GET /api/chat/contacts` — Returns contacts (verified donors, active request owners, and visible profiles).
- `GET /api/chat/conversations` — Returns grouped peer conversations sorted by most recent message.
- `GET /api/chat/messages/:peerId` — Returns the peer summary and chronological thread with `:peerId`.
- `POST /api/chat/messages` — Sends a direct message (`{ receiver_id, content, blood_request_id?, connection_request_id? }`).

---

## Real-time Messenger Chat (`modules/chat`)

All chat routes require `Authorization: Bearer <token>` (or `?token=<jwt>` on `/api/chat/stream`) and a user profile (`req.profile`).

- `GET /api/chat/stream` — Opens an SSE stream emitting `connected`, `presence`, `message`, and `typing` events.
- `GET /api/chat/contacts` — Returns contacts (verified donors, active request owners, and profiles) with `online` flags.
- `GET /api/chat/conversations` — Returns grouped peer conversations sorted by most recent message.
- `GET /api/chat/messages/:peerId` — Returns the peer summary and chronological thread with `:peerId`.
- `POST /api/chat/messages` — Sends a direct message (`{ receiver_id, content, blood_request_id?, connection_request_id? }`) and emits it in real time to both sender and receiver.
- `POST /api/chat/typing` — Emits a real-time typing indicator (`{ receiver_id, is_typing }`) to `receiver_id`.
