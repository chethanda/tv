# Production Deployment & Android APK Build Guide

## 1. Backend Production Deployment (Cloud Run + Neon PostgreSQL)

1. **Environment Hardening**:
   - Set `NODE_ENV=production`, `DB_PROVIDER=neon`, `STORAGE_PROVIDER=gcs`, `GCS_BUCKET_NAME=<bucket>`, `TRUST_PROXY_HOPS=1` (or `2` behind External Application Load Balancer + Cloud Run), `TZ=Asia/Kolkata`, and `APP_TIMEZONE=Asia/Kolkata`.
   - Generate strong 64-byte random secrets for `JWT_ACCESS_SECRET` and `JWT_REFRESH_SECRET` in Secret Manager.
   - Set `DATABASE_URL` to the Neon `-pooler` endpoint (`?sslmode=require&connection_limit=5&pool_timeout=15&connect_timeout=10`).
   - Set `DIRECT_URL` explicitly to the Neon direct non-pooled endpoint (`?sslmode=require&connect_timeout=15`) **only** for migration and backup jobs. Never fall back to `DATABASE_URL` in production migrations/backups.
   - Restrict `CORS_ORIGIN` to trusted origins.

2. **Database Migration Execution (Separate From App Startup)**:
   - **Never** run migrations in the runtime container startup command (`Dockerfile` runtime stage uses `npm ci --omit=dev` and does not include `prisma` or `tsx`).
   - Execute `npm run prisma:migrate` (`tsx src/config/dbValidation.ts --check-direct && prisma migrate deploy`) from your CI runner or a Cloud Run Migration Job built from the Docker `builder` stage:
     ```bash
     DOCKER_BUILDKIT=1 docker build --target builder -t cable-tv-migrator ./backend
     # Provide BOTH DATABASE_URL (Neon -pooler, required by schema.prisma) and explicit DIRECT_URL (direct non-pooled):
     npm run prisma:migrate
     ```

3. **Build & Run Runtime Container**:
   ```bash
   DOCKER_BUILDKIT=1 docker build -t cable-tv-api ./backend
   ```
   - Configure Cloud Run startup/readiness probes against `GET /health/ready` (and lightweight liveness against `GET /health`).
   - Ensure the Cloud Run service account has `roles/storage.objectAdmin` on the private uploads bucket, `roles/secretmanager.secretAccessor`, and (if using `?format=signed-url`) `roles/iam.serviceAccountTokenCreator` on itself with `iamcredentials.googleapis.com` enabled.

4. **Database Backups**:
   - Schedule `scripts/backup-db.sh` (Linux/cron) or `scripts/backup-db.ps1` (Windows Task Scheduler) using explicit non-pooled `DIRECT_URL` under a role not capped by `statement_timeout=15000`.
   - Test command construction safely with `--dry-run` / `-DryRun`.
   - Verify restores into an isolated staging/recovery database before cutting over: `pg_restore --clean --if-exists --no-owner --dbname="$DIRECT_URL" <backup.dump>`.

---

## 2. Building Production Android APK (`frontend/`)

1. Update `frontend/src/config/apiConfig.ts` to point to your production HTTPS API URL.
2. Generate a release keystore (one-time, never commit `*.keystore` / `*.jks`):
   ```bash
   cd frontend/android/app
   keytool -genkeypair -v -storetype PKCS12 -keystore cabletv-release-key.keystore -alias cabletv-key-alias -keyalg RSA -keysize 2048 -validity 10000
   ```
3. Configure `android/gradle.properties` and `android/app/build.gradle` signing config for release builds.
4. Build the Android APK:
   ```bash
   cd frontend/android
   ./gradlew assembleRelease   # or gradlew.bat assembleRelease on Windows
   ```
   Output APK: `frontend/android/app/build/outputs/apk/release/CableTV-Ops-release.apk`
   (Debug APK for QA testing: `gradlew.bat assembleDebug` -> `CableTV-Ops-debug.apk`).
