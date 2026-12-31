# Inspection Hub — Manufacturing Quality, Production & Ledger Automation

An end-to-end quality control, production tracking, autonomous maintenance, and shopfloor automation platform built for manufacturing plants (IATF 16949 / ISO 9001 workflows).

Operators record part measurements hands-free using **Faster-Whisper** voice recognition, submit **Jishu Hozen (JH)** autonomous maintenance checklists, log **Daily Production** and **Downtime**, view **PDI / Run Chart / Setup Approval** reports, and collaborate via real-time messaging—fully synchronized between the **Flutter Mobile App** and the **React Supervisor Dashboard**.

> **Database Architecture:** PostgreSQL-only (inspection readings, voice logs, and report snapshots are stored in PostgreSQL JSONB fields). MongoDB has been fully removed.

---

## Live Demo

- **Dashboard URL:** [https://dashboard-production-6c50126c.up.railway.app/login](https://dashboard-production-6c50126c.up.railway.app/login)
- **Demo Username:** `admin`
- **Demo Password:** `test123`

> **Tip:** Log in as `admin` to explore HR Access Control, Production Module, Quality Analyzer, Master Database, Document Control, PPC, Inventory, and real-time Messaging.

---

## Screenshots

### HR & Personnel Directory
![HR and Personnel Directory](DOC/screenshots/hr-access-control.png)

### User & Role Management
![User and Role Management](DOC/screenshots/user-management.png)

### Production Module
![Production Module](DOC/screenshots/production-module.png)

### Quality Analyzer
![Quality Analyzer](DOC/screenshots/quality-analyzer.png)

### Master Database & Parameters Builder
![Master Parameters](DOC/screenshots/master-parameters.png)

### Document Control (L1–L4 & DCR)
![Document Control](DOC/screenshots/document-control.png)

---

## System Architecture

```mermaid
flowchart TB
    subgraph Clients["Clients"]
        Mobile["Flutter Mobile App\n(Android APK, English + Marathi, Light Theme)"]
        Dashboard["React 19 + Vite 8 Dashboard\n(Web Control Center)"]
    end

    subgraph Backend["Backend & Realtime (Railway / ASGI)"]
        API["Django 6 + DRF API\n(14 Modular Apps)"]
        ASGI["Daphne / Django Channels\n(WebSockets: Live Inspections, PPC & Chat)"]
        Whisper["Faster-Whisper STT\n(Voice-to-Measurement Engine)"]
        Scheduler["In-App Workers\n(Daily S3 Backup & Reminders)"]
    end

    subgraph Storage["Data, Media & Messaging"]
        Postgres[("PostgreSQL\nMaster Data, Auth, Inspections (JSONB), JH, POs")]
        Redis[("Redis\nChannels Layer & Cache")]
        S3[("S3-Compatible Storage\nMedia Uploads + Daily DB Backups")]
        FCM["Firebase Cloud Messaging\nPush Notifications"]
    end

    Mobile -->|REST + Audio| API
    Mobile -->|WSS| ASGI
    Dashboard -->|REST + WSS| ASGI
    API --> Whisper
    API --> Postgres
    API --> S3
    ASGI <--> Redis
    Scheduler --> S3
    API --> FCM
```

---

## Modules Overview

| Module | Dashboard | Mobile | Key Capabilities |
|---|:---:|:---:|---|
| **HR & Access Control** | ✅ | Enforced | Account registry, role bundles, per-user grants/denials, shift assignments |
| **Master Database / Parameters** | ✅ | ✅ | Machine → Part → Operation → Product/Process params, Visual specs, bulk entry, review/approve lock & DCRs |
| **1st Piece & Hourly Inspection** | ✅ | ✅ | Voice-driven entry (Faster-Whisper), tolerance checks, corrective retrials, setup approval |
| **Live Daily Report (Form F02)** | ✅ | ✅ | Real-time WebSocket inspection feed & live shift monitoring |
| **Daily Production Reports (Form F19)** | ✅ | ✅ | Shift output, target achievement %, CR/MR/RW rejections, PDF/CSV export, delete (manage perm) |
| **Downtime Reports (Form QF/MF-06)** | ✅ | ✅ | Category-wise downtime minutes, consolidated reports & exports |
| **JH-Inspection (Form QF/MF-08)** | ✅ | ✅ | Autonomous maintenance checklists, Hindi/English parser, 31-day compliance matrix, Excel export |
| **OEE Report** | ✅ | ✅ | Availability/Performance/Quality KPIs, All Machines, dynamic shifts, operator name, Excel `.xlsx` export |
| **PDI / Final Inspection** | ✅ | ✅ | Five-job pre-dispatch inspection reports synced with `Final Inspection` operations |
| **Run Chart** | ✅ | ✅ | Piece-by-piece critical parameter tracking & PDF export |
| **Gauge Calibration** | ✅ | — | Equipment registry, calibration schedules, results & overdue alerts |
| **Document Control (L1–L4)** | ✅ | ✅ | Quality manuals, SOPs, work instructions, approval workflow & DCRs |
| **Development** | ✅ | — | Drawings & Control Plans management |
| **PPC / PO Manager & Marketing** | ✅ | My PO Orders | Production orders, phase routing, partial handovers, delivery tracking |
| **Inventory & Store** | ✅ | — | Stock receipts, reconciliation & part-grouped inventory |
| **Task Manager** | ✅ | ✅ | Task allocation, accept/complete workflow, attachments & notifications |
| **Messaging** | ✅ | ✅ | 1-on-1 and group chats, read receipts, typing indicators & attachments |
| **Support / Bug Reports** | ✅ | ✅ | Issue reporting with screenshots stored on S3 |

---

## HR Access Control

Permissions are managed centrally in **HR → Manage Roles / User Access** (`backend/apps/users/access.py`) and enforced across Backend, Dashboard (`dashboard/src/utils/access.js`), and Mobile (`mobile/lib/screens/app_home_screen.dart`).

**9 Access Groups:**
- **Common Access** — Messages, Documents, Tasks, Support/Issues
- **Production** — Daily Production & JH Reports (`production.view`, `production.manage`)
- **Downtime Reports (Web & Mobile)** — `production.downtime.view`, `production.downtime.manage`
- **Quality Analyzer** — Quality reports/analysis, **OEE Report (`oee.view`, isolated strictly)**, Calibration
- **Master Database** — `master_database.view`, `master_database.manage` (auto-grants required part/machine/template/parameter manage actions)
- **Development** — Drawings & Control Plans
- **Users and Roles** — HR & account administration
- **Inventory Management** — View & manage store inventory
- **Purchase Order Management** — PO Manager view & manage

---

## Technology Stack

| Layer | Technology |
|---|---|
| **Backend** | Django 6.0, Django REST Framework, Python 3.12+ |
| **Realtime** | Daphne + Django Channels + Redis |
| **Database** | PostgreSQL (with JSONB) |
| **Voice STT** | Faster-Whisper (CTranslate2 CPU int8) |
| **Storage & Backups** | S3-compatible object storage (media uploads + automated daily DB backup thread) |
| **Dashboard** | React 19, Vite 8, React Router 7, Recharts, Lucide React, Axios, Sentry |
| **Mobile** | Flutter (Dart SDK ^3.12), Provider, Secure Storage, Firebase Messaging (FCM), Sentry |
| **Hosting & CI/CD** | Railway (Backend, Postgres, Redis, Dashboard, S3 buckets) + GitHub Actions |

---

## Repository Layout

```text
Ledger-Entry-Automation/
├── backend/
│   ├── apps/
│   │   ├── analytics/          # OEE, run chart & inspection analytics
│   │   ├── calibration/        # Instruments & calibration schedules
│   │   ├── dashboard/          # WebSocket consumers & daily S3 backup scheduler
│   │   ├── document_control/   # L1–L4 documents, approvals & DCRs
│   │   ├── inspections/        # 1st Piece, Hourly, PDI, JH, DPR, Downtime & PDF/Excel exports
│   │   ├── inventory/          # Store inventory & reconciliation
│   │   ├── machines/           # Factories, plants, shifts & machines
│   │   ├── messaging/          # Real-time WebSocket chat
│   │   ├── parts/              # Parts, operations, templates, parameters & template DCRs
│   │   ├── purchase/           # PO Manager, PPC routing & Marketing orders
│   │   ├── support/            # Bug reports & mobile update endpoint
│   │   ├── tasks/              # Task allocation & tracking
│   │   ├── users/              # Auth, JWT, HR roles & access control
│   │   └── voice/              # Faster-Whisper transcription & parsing
│   ├── config/                 # Django settings, ASGI/WSGI, URLs & email backend
│   ├── manage.py
│   └── requirements.txt
├── dashboard/                  # React 19 + Vite 8 web app
│   ├── src/pages/              # Module hubs & report screens
│   ├── src/components/         # Reusable layouts, modals & widgets
│   ├── src/api/                # Axios API clients
│   └── src/utils/access.js     # Route & permission gating
├── mobile/                     # Flutter mobile app (Android/iOS/Web)
│   ├── lib/screens/            # Floor inspection, DPR, OEE, Master Params, JH, Tasks, Chat
│   ├── lib/widgets/            # Reusable forms & Master Parameters sheets
│   ├── lib/services/           # REST, WebSocket, Marathi localization & update services
│   └── lib/providers/          # Auth, Company, Inspection & Messaging state
├── playwright-tests/           # Browser automation scripts
├── DOC/                        # Technical plans, audits & screenshots
└── .github/workflows/          # CI backend tests, APK builds & deployment workflows
```

---

## Local Development Setup

### 1. Backend
```bash
cd backend
python -m venv venv
venv\Scripts\activate      # Windows (or: source venv/bin/activate)
pip install -r requirements.txt
python manage.py migrate
python manage.py runserver 0.0.0.0:8000 --noreload
```

### 2. Dashboard
```bash
cd dashboard
npm install
npm run dev
```

### 3. Mobile
```bash
cd mobile
flutter pub get
flutter run --dart-define=API_BASE_URL=http://localhost:8000/api
```

### Key Environment Variables (`backend/.env`)
- **Core:** `SECRET_KEY`, `DEBUG`, `ALLOWED_HOSTS`, `FRONTEND_URL`, `CORS_ALLOWED_ORIGINS`
- **Database & Cache:** `DATABASE_URL` (or `DB_NAME`, `DB_USER`, `DB_PASSWORD`, `DB_HOST`, `DB_PORT`), `USE_REDIS`, `REDIS_URL`
- **Media Storage (S3):** `AWS_STORAGE_BUCKET_NAME`, `AWS_S3_REGION_NAME`, `AWS_S3_ENDPOINT_URL`, `AWS_S3_ADDRESSING_STYLE`, `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`
- **Daily DB Backups (S3):** `BACKUP_ENABLED`, `BACKUP_BUCKET_NAME`, `BACKUP_ENDPOINT_URL`, `BACKUP_ACCESS_KEY_ID`, `BACKUP_SECRET_ACCESS_KEY`, `BACKUP_REGION`, `BACKUP_RETENTION_DAYS`, `BACKUP_HOUR_UTC`
- **Voice & Observability:** `WHISPER_MODEL`, `WHISPER_BACKEND`, `OPENAI_API_KEY`, `SENTRY_DSN`
- **Email:** `EMAIL_BACKEND`, `EMAIL_HOST_USER`, `EMAIL_HOST_PASSWORD`, `DEFAULT_FROM_EMAIL`, `SUPPORT_EMAIL`

*(Never commit real secrets or API keys.)*

---

## Testing & Verification

### Backend Test Suite (matches GitHub Actions CI)
```bash
cd backend
python manage.py test apps
```

### Dashboard Production Build
```bash
cd dashboard
npm run build
```

### Mobile Static Analysis
```bash
cd mobile
flutter analyze
```

---

## Additional Documentation

- [Railway Deployment Guide](RAILWAY_DEPLOYMENT.md)
- [AWS S3 Media Storage](AWS_S3_MEDIA_STORAGE.md)
- [Plant Acceptance Test Plan](PLANT_ACCEPTANCE_TEST_PLAN.md)
- [Task Management Improvement Plan](DOC/TASK_MANAGEMENT_IMPROVEMENT_PLAN.md)
- [AI Mailbox Management Plan](DOC/AI_MAILBOX_MANAGEMENT_PLAN.md)
- [Quick Start Railway](DOC/QUICK_START_RAILWAY.md)
- [Testing Checklist](DOC/TESTING_CHECKLIST.md)

---

## License

Distributed under the MIT License. See `LICENSE` for more information.
