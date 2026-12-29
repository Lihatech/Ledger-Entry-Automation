# AI Mailbox Management Module — Architecture & Feature Plan

**Target Codebase:** `Ledger-Entry-Automation` (Django 6 + DRF + Channels + PostgreSQL backend; React 19 + Vite 8 dashboard)  
**Purpose:** Eliminate the client's morning inbox bottleneck by automatically triaging incoming emails into business-relevant categories, presenting an executive Morning Digest, summarizing threads, and drafting contextual AI replies that **only send after explicit human approval**.

---

## 1. Problem Statement & Core Goals

### Current Pain Points
1. **High Noise-to-Signal Ratio:** The client receives a mix of *Promotional*, *Spam*, *Payment-related*, *New Purchase / Inquiry / PO-related*, and *Other Important Business* emails in one flat inbox.
2. **Manual Morning Triage:** Every morning, the client has to open and read emails individually just to figure out which ones are urgent or relevant.
3. **Repetitive Reply Drafting:** Writing responses to routine business, purchase, and payment emails consumes valuable time.

### Module Objectives
- **Zero-Effort Morning Triage:** Automatically classify, score, and summarize every incoming email before the client opens the dashboard.
- **Morning Executive Digest:** Give the client a 30-second overview of what arrived overnight (urgent items, new purchase inquiries, payment updates, and noise filtered out).
- **Human-in-the-Loop AI Drafting:** Automatically prepare a contextual reply draft when an email is opened (or pre-draft for high-priority categories), with a strict **Approve & Send** gate so no email is ever sent autonomously without the client's review.
- **ERP / Ledger Synergy:** Connect email insights directly to existing `Ledger-Entry-Automation` modules (`purchase`, `tasks`, `messaging`, `users`).

---

## 2. Market Research & Inspirations

Features adapted from leading AI email platforms:

| Reference Product | Key Idea Adopted for This Module |
| :--- | :--- |
| **Superhuman** | **Split Inbox** (separating VIP/Urgent, Purchase, Payments, and Noise), keyboard-friendly triage, and **"Awaiting Reply" follow-up reminders**. |
| **Shortwave** | **AI Thread Summarization** (1-line card preview + bulleted TL;DR), **Morning Digest**, and tone-matched **Ghostwriter** reply drafting. |
| **Missive** | **Team Collaboration & Internal Notes** on email threads, **AI Rules** for routing/tagging, and **BYOA (Bring Your Own AI)** abstraction. |
| **Front** | **Actionable Operations Workflow** — turning emails into tracked business items (Purchase Orders, Tasks, Payment Records) with clear ownership and audit trails. |

---

## 3. Core Features & User Workflow

### 3.1 Morning Routine Flow (End-to-End)
1. **Overnight Background Sync & Triage:** New emails are synced, sanitized, and processed by the AI Triage Engine into categories with priority scores (1–10), 1-line summaries, and extracted entities (amounts, PO/Invoice numbers, deadlines).
2. **Morning Digest View:** When the client opens **Mailbox** in the morning, a collapsible **Morning Briefing** banner shows:
   - Count breakdown: e.g., *4 Urgent, 6 New Purchase/PO, 3 Payment Updates, 32 Promotional/Spam auto-filed*.
   - Top priority items with 1-sentence summaries and extracted amounts/deadlines.
3. **Split Inbox Browsing:** The client clicks through focused tabs (`Important`, `Urgent`, `Purchase & POs`, `Payments`, `Promotional`, `Spam`, `Pending Approval`) instead of wading through raw chronological mail.
4. **Open Email → Instant AI Context + Draft:**
   - Top card shows **AI TL;DR** (2–3 bullets for long threads) + **Extracted Details** (Vendor/Client, Amount, Invoice/PO #, Due Date).
   - Bottom composer already holds an **AI-Generated Draft Reply** tailored to the thread.
5. **Review, Edit & Approve-to-Send:**
   - Client can edit the draft, switch tone (*Professional*, *Short & Direct*, *Confirm Receipt*, *Request Info*, *Polite Decline*), or give a quick instruction (e.g., *"Tell them delivery will be Friday and ask for GST number"*).
   - Clicking **Approve & Send** logs approval metadata (`approved_by`, `approved_at`) and dispatches the email.

### 3.2 Email Categories & Smart Actions

| Category | Examples | Automated Handling & UI Action |
| :--- | :--- | :--- |
| **Urgent / VIP** | Escalations, key clients, time-sensitive approvals | Pinned to top, high-priority badge, pre-drafted reply ready. |
| **New Purchase / PO** | RFQs, new customer orders, vendor quotes, PO PDFs | Extracts items/PO #/deadline; 1-click **"Create Purchase / Task"** bridge to `apps/purchase` or `apps/tasks`. |
| **Payments & Invoices** | Payment confirmations, invoices, overdue reminders, bank alerts | Extracts amount, currency, invoice #, due date; flags overdue or mismatched amounts. |
| **Other Important** | Operations, logistics, HR, compliance | Kept in primary view with 1-line summary and on-demand AI draft. |
| **Promotional** | Newsletters, SaaS updates, marketing blasts | Auto-filed out of primary inbox into **Promotional** tab; summarized if needed. |
| **Spam / Cold Outreach** | Unsolicited sales pitches, suspicious links, junk | Auto-quarantined into **Spam** tab; excluded from Morning Digest & notifications. |

### 3.3 Additional High-Value Features
- **VIP Senders & Feedback Learning Rules:** Clicking *"Always mark sender as Promotional"* or *"Mark sender as VIP"* creates a `MailboxRule` that overrides/guides future AI classification.
- **Internal Team Notes (Missive-style):** Staff and the client can leave internal comments on an email thread (e.g., *"Checked warehouse, stock is available"*) before the client approves the external reply.
- **Snooze & Follow-Up Tracker:** Snooze an email until tomorrow/next week, or flag sent emails as *"Remind me if no reply in 48h"*.
- **Draft Approval Workflow (RBAC-aware):** Optional multi-role mode where a manager/staff member can request or refine an AI draft, while only users with `mailbox.send` permission (the client/admin) can hit **Approve & Send**.

---

## 4. Technical Architecture (Aligned with `Ledger-Entry-Automation`)

### 4.1 Current Codebase Fit
- **Backend:** Django 6.0.7 + DRF 3.17.1 + PostgreSQL + Django Channels 4.2.2 (`config/asgi.py`) + Redis (`USE_REDIS`). Background work uses Python `threading` + Redis (Celery is not installed in `requirements.txt`).
- **Existing Email:** `config/mailjet_backend.py` (`MailjetAPIBackend`) currently handles **outbound** email only. There is no inbound email sync yet.
- **Existing AI:** `apps/purchase/views.py` already uses **Groq Chat Completions** (`https://api.groq.com/openai/v1/chat/completions`, `GROQ_API_KEY`, `llama-3.3-70b-versatile` with `response_format: {'type': 'json_object'}` and deterministic fallback).
- **Frontend:** React 19 + Vite 8 (`dashboard/src/`), `axios.js` JWT client, `App.jsx` lazy-loaded `<ProtectedLayout>`, `Sidebar.jsx` `MODULES` registry, `access.js` RBAC helpers, and plain CSS custom properties (`index.css`), mirroring `MessagesPage.jsx` split-pane patterns.

### 4.2 Inbound & Outbound Mail Transport Strategy
To read the client's real mailbox and send approved replies from their actual business address:
- **Primary / Universal Connector (Phase 1): IMAP + SMTP**
  - Works with any provider (Google Workspace / Gmail via App Password, Zoho Mail, Microsoft 365, cPanel/Hostinger custom domains).
  - Inbound: `imaplib` / `imap-tools` incremental sync using `UIDVALIDITY` and last-seen `UID` so only new messages are fetched.
  - Outbound: Send approved replies via the account's configured SMTP (setting `In-Reply-To` and `References` headers so replies stay threaded in the recipient's inbox), with `MailjetAPIBackend` available as fallback if needed.
- **Optional OAuth2 Connectors (Phase 3):** Gmail API (with Pub/Sub push) and Microsoft Graph API for zero-password enterprise OAuth2 login.

### 4.3 Backend Module Structure (`backend/apps/mailbox/`)

```text
backend/apps/mailbox/
├── __init__.py
├── admin.py
├── apps.py
├── models.py              # MailboxAccount, EmailThread, EmailMessage, EmailAttachment, EmailDraft, MailboxRule, EmailInternalNote
├── serializers.py
├── views.py               # REST ViewSets + Digest, Triage, Draft, Approve & Send endpoints
├── urls.py                # Mounted at /api/mailbox/ in config/urls.py
├── routing.py             # WebSocket ws/mailbox/ in config/asgi.py
├── consumers.py           # Channels consumer for real-time new-mail & classification updates
└── services/
    ├── __init__.py
    ├── crypto.py          # Encrypt/decrypt IMAP/SMTP credentials at rest
    ├── imap_sync.py       # Incremental IMAP fetch, MIME parsing, attachment storage (S3/local)
    ├── smtp_sender.py     # Threaded reply dispatch (In-Reply-To / References)
    ├── ai_triage.py       # Groq JSON classification + summary + entity extraction + rule overrides
    ├── ai_drafter.py      # Context-aware reply generation (thread + notes + tone + instruction)
    └── sync_worker.py     # Background polling thread + Redis lock (prevents duplicate syncs)
```

### 4.4 Core Data Models (`models.py`)

1. **`MailboxAccount`**
   - `owner` (FK `users.User`), `email_address`, `display_name`, `provider` (`imap`, `gmail`, `outlook`)
   - `imap_host`, `imap_port`, `smtp_host`, `smtp_port`, `encrypted_credentials` (Fernet-encrypted JSON)
   - `last_synced_uid`, `uid_validity`, `last_synced_at`, `sync_status`, `signature_html`
2. **`EmailThread`**
   - `account` (FK `MailboxAccount`), `thread_key` (RFC `References`/`In-Reply-To` root or normalized subject+sender hash)
   - `subject`, `snippet`, `last_message_at`, `message_count`
   - `ai_category` (`urgent`, `purchase`, `payment`, `important`, `promotional`, `spam`)
   - `ai_priority` (SmallInteger 1–10), `ai_summary` (TextField), `ai_entities` (JSONField: `amount`, `currency`, `po_number`, `invoice_number`, `due_date`, `company`)
   - `is_read`, `is_starred`, `is_archived`, `snoozed_until`, `awaiting_reply`, `assigned_to` (FK `users.User`, null=True)
3. **`EmailMessage`**
   - `thread` (FK `EmailThread`), `message_id` (unique per account), `in_reply_to`, `references`
   - `direction` (`inbound`, `outbound`), `from_email`, `from_name`, `to_emails` (JSON), `cc_emails` (JSON)
   - `body_text`, `body_html_sanitized`, `sent_at`, `imap_uid`
4. **`EmailAttachment`**
   - `message` (FK `EmailMessage`), `filename`, `content_type`, `size_bytes`, `file` (FileField → S3 or local media)
5. **`EmailDraft`** *(Human-in-the-Loop Approval Record)*
   - `thread` (FK `EmailThread`), `in_reply_to_message` (FK `EmailMessage`)
   - `to_emails`, `cc_emails`, `subject`, `ai_generated_body`, `final_body`
   - `tone` (`professional`, `concise`, `confirm`, `decline`, `custom`), `instruction_prompt`
   - `status` (`pending_approval`, `approved`, `sent`, `discarded`, `failed`)
   - `created_by` (FK `users.User`), `approved_by` (FK `users.User`, null=True), `approved_at`, `sent_at`, `error_message`
6. **`MailboxRule`**
   - `account` (FK `MailboxAccount`), `match_type` (`sender_email`, `domain`, `subject_keyword`), `match_value`, `target_category`, `is_vip`, `auto_archive`
7. **`EmailInternalNote`**
   - `thread` (FK `EmailThread`), `author` (FK `users.User`), `note`, `created_at`

### 4.5 AI Pipeline Design (`ai_triage.py` & `ai_drafter.py`)

#### Stage 1: Incoming Triage (Runs automatically on sync)
1. **Deterministic Rule Check First:** Check `MailboxRule` (VIP senders, blocked/promotional domains) before calling the LLM—saves tokens and guarantees user overrides are respected.
2. **Groq LLM Classification (`llama-3.3-70b-versatile` with JSON mode):**
   - Input: Sender, Subject, and truncated clean body (e.g., first 2,500 chars, stripped of signatures/HTML tags).
   - Output JSON:
     ```json
     {
       "category": "payment",
       "priority": 8,
       "one_line_summary": "Vendor ABC sent Invoice #INV-4092 for ₹48,500 due Jan 5.",
       "needs_reply": true,
       "entities": {
         "company": "Vendor ABC",
         "amount": 48500,
         "currency": "INR",
         "invoice_number": "INV-4092",
         "po_number": null,
         "due_date": "2027-01-05"
       }
     }
     ```
   - **Fallback:** If Groq is unavailable or rate-limited, a keyword heuristic classifies obvious invoices/POs/unsubscribes and marks `ai_summary` as pending retry.

#### Stage 2: Reply Drafting (On-demand when opened, or pre-drafted for `urgent`/`purchase`/`payment`)
- **Inputs:** Last 3–5 messages in the thread + `ai_entities` + any `EmailInternalNote`s + user's `tone` + optional `instruction_prompt` + `MailboxAccount.signature_html`.
- **Guardrails:**
  - Never invent prices, dates, or commitments not present in the thread or `instruction_prompt`; insert `[VERIFY: ...]` placeholders if key info is missing.
  - Always save as `EmailDraft(status='pending_approval')` — **never auto-send**.

### 4.6 REST API Endpoints (`/api/mailbox/`)
- `GET /api/mailbox/accounts/` & `POST /api/mailbox/accounts/` — Connect/test IMAP+SMTP account.
- `POST /api/mailbox/accounts/{id}/sync/` — Trigger manual sync.
- `GET /api/mailbox/digest/` — Morning Digest summary (counts by category, top urgent/purchase/payment items).
- `GET /api/mailbox/threads/?category=urgent&q=...` — Filtered, paginated split-inbox list.
- `GET /api/mailbox/threads/{id}/` — Full thread messages, attachments, AI summary, and latest draft.
- `POST /api/mailbox/threads/{id}/reclassify/` — Change category + optionally create a `MailboxRule`.
- `POST /api/mailbox/threads/{id}/draft/` — Generate or regenerate AI reply draft (accepts `tone`, `instruction_prompt`).
- `POST /api/mailbox/drafts/{id}/approve-send/` — **Explicit approval gate**: validates `final_body`, records `approved_by`/`approved_at`, sends via SMTP, and updates thread `awaiting_reply`.
- `POST /api/mailbox/threads/{id}/notes/` — Add internal team note.
- `POST /api/mailbox/threads/{id}/create-task/` — Convert email into a task in `apps/tasks`.

### 4.7 RBAC Permissions (`apps/users/access.py` & `dashboard/src/utils/access.js`)
- `mailbox.view` — View Mailbox, Morning Digest, and threads.
- `mailbox.draft` — Generate and edit AI reply drafts & internal notes.
- `mailbox.send` — **Approve & Send** drafts (restricted to client/admin by default).
- `mailbox.manage` — Connect/edit `MailboxAccount` credentials and global `MailboxRule`s.

### 4.8 Frontend UI Design (`dashboard/src/`)
Follows the existing `MessagesPage.jsx` + `Sidebar.jsx` + CSS variables architecture:

```text
dashboard/src/
├── api/mailbox.js
├── pages/
│   ├── MailboxPage.jsx
│   └── MailboxPage.css
└── components/mailbox/
    ├── MorningDigestBanner.jsx   # Collapsible overnight briefing card
    ├── CategoryRail.jsx          # Split-inbox tabs + unread/priority counters
    ├── ThreadList.jsx            # Compact cards with AI 1-line summary & entity pills (₹ / PO#)
    ├── ThreadDetail.jsx          # Conversation view + AI TL;DR + Internal Notes
    ├── AiDraftComposer.jsx       # Tone chips, custom instruction box, editable draft, "Approve & Send" button
    └── MailboxSettingsModal.jsx  # IMAP/SMTP setup, signature, VIP/filter rules
```

---

## 5. Security, Reliability & Guardrails

1. **No Autonomous Sending:** Sending is only reachable through `POST /api/mailbox/drafts/{id}/approve-send/` with `mailbox.send` permission and an explicit user click.
2. **HTML / XSS Sanitization:** Incoming `body_html` must be sanitized server-side (e.g., `bleach` or `nh3`) and/or rendered inside a sandboxed container/`DOMPurify` on the React frontend to block tracking pixels and scripts.
3. **Credential Protection:** IMAP/SMTP passwords or OAuth tokens are encrypted at rest using Fernet (`cryptography`) and never returned in API responses.
4. **Sync Concurrency & Rate Limits:** Use Redis distributed lock (`cache.add` with TTL) in `sync_worker.py` so multiple gunicorn/daphne workers do not sync the same mailbox simultaneously.
5. **PII / LLM Data Minimization:** Strip excessive HTML markup and limit body length sent to Groq; log classification decisions without storing raw API keys.

---

## 6. Phased Implementation Roadmap

### Phase 1: Foundation, Sync & AI Triage (Week 1–2)
- Create `apps/mailbox` models, migrations, RBAC keys, and encrypted `MailboxAccount` setup.
- Build incremental IMAP sync (`imap_sync.py`) + background polling thread with Redis lock.
- Implement `ai_triage.py` (Groq JSON classification, priority scoring, entity extraction, rule overrides).
- Build `MailboxPage.jsx` split-inbox UI + **Morning Digest** banner.

### Phase 2: AI Reply Drafting & Approve-to-Send (Week 2–3)
- Implement `ai_drafter.py` (thread-aware drafting, tone presets, custom prompt steering).
- Build `smtp_sender.py` with proper `In-Reply-To` / `References` threading.
- Build `AiDraftComposer.jsx` with editable draft, regenerate controls, and **Approve & Send** audit flow.
- Add Django Channels `ws/mailbox/` real-time notifications for new urgent/purchase/payment emails.

### Phase 3: Business Workflow Integrations & Polish (Week 3–4)
- Add `MailboxRule` UI (*"Always file as Promotional"*, *"Mark as VIP"*).
- Add `EmailInternalNote`s for team collaboration before client approval.
- Add 1-click **"Create Task"** (`apps/tasks`) and **"Link to Purchase"** (`apps/purchase`) actions from `Purchase`/`Payment` emails.
- Add Snooze & *"Awaiting Reply"* follow-up reminders.

### Phase 4: Optional Enhancements (Post-Launch)
- Gmail / Microsoft 365 OAuth2 connectors (replacing app passwords).
- PDF attachment parsing (`pdfplumber`, already in `requirements.txt`) so AI reads attached Invoices/POs before drafting.
- Mobile dashboard / FCM push alerts (`firebase-admin`) for Urgent VIP emails.
