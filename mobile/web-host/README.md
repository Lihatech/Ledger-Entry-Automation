# Mobile interface on Railway

Service: `mobile-web` in `stellar-endurance`, production.

URL: https://mobile-web-production-c6074c2d.up.railway.app

The Flutter browser application uses the existing backend at
`https://ledger-entry-automation-production-46724130.up.railway.app/api`.
Users sign in with their existing mobile accounts. The desktop React dashboard
continues to run as a separate service.

To publish a later version, build from `mobile`:

```powershell
flutter build web --release --no-wasm-dry-run --dart-define=API_BASE_URL=https://ledger-entry-automation-production-46724130.up.railway.app/api
```

Copy the contents of `mobile/build/web` into `mobile/web-host/site`, then run from
the repository root:

```powershell
railway up mobile/web-host --path-as-root --no-gitignore --project 4da0fc0f-c920-42c2-9eca-e977b9331978 --environment production --service mobile-web --detach
```

Only the dedicated `web-host` directory is uploaded. `site/` is generated output,
kept out of Git, and must therefore be included explicitly with `--no-gitignore`.
This service is deployed manually from compiled assets; pushing GitHub code
alone does not rebuild it.

The backend `CORS_ALLOWED_ORIGINS` contains both the desktop dashboard and this
mobile-web origin. APK installation and Android-only push notifications remain
native-app features. Browser camera and microphone use requires browser permission.
