# Setup Instructions

## Prerequisites
- **Node.js**: v20+ (tested on v24.14.0)
- **PostgreSQL**: v15+ (tested on v18.4)
- **Java JDK**: 17 (`JAVA_HOME` configured)
- **Android SDK**: Android API 35 / build-tools (`ANDROID_HOME` configured) for React Native CLI Android build

---

## 1. Database & Backend Setup

1. Create a PostgreSQL database (e.g., `cable_tv_db`):
   ```sql
   CREATE DATABASE cable_tv_db;
   ```
2. Configure environment variables:
   ```bash
   cd backend
   cp .env.example .env
   # Update DATABASE_URL, JWT_ACCESS_SECRET, and JWT_REFRESH_SECRET in .env
   ```
3. Install dependencies, run migrations, and seed sample accounts:
   ```bash
   npm install
   npx prisma generate
   npx prisma migrate deploy
   npm run prisma:seed
   npm run generate:samples
   ```
4. Start the backend API:
   ```bash
   npm run dev
   ```
   Default seeded accounts (login with phone number + password):
   - **Super Admin**: `8618395091` / `ADmin@123`
   - **Admin 1** (`ARCH_ROAD`, `RAJAJINAGAR`): `9900000011` / `Admin@1234`
   - **Admin 2** (`VIJAYANAGAR`, `BASAVANAGUDI`): `9900000012` / `Admin@1234`
   - **Worker 1** (under Admin 1): `9900000101` / `Worker@1234`
   - **Worker 2** (under Admin 2): `9900000102` / `Worker@1234`

---

## 2. React Native CLI Mobile App Setup (`frontend/`)

1. Install dependencies:
   ```bash
   cd frontend
   npm install
   ```
2. Configure API base URL in `frontend/src/config/apiConfig.ts` (defaults to `http://10.0.2.2:4000/api` for Android Emulator; set your LAN IP or production HTTPS URL for physical devices).
3. Start Metro & run on Android:
   ```bash
   npm start
   # In a separate terminal:
   npx react-native run-android
   ```
