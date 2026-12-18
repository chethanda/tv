# Cable TV Customer Management & Payment Collection System

Production-ready full-stack application for managing Cable TV subscribers, area-wise admins, field workers, Excel bulk imports/replacements, monthly payment collections, dashboards, and exportable reports.

## Repository Structure

- `backend/` — Node.js + Express + TypeScript REST API + Prisma ORM + PostgreSQL
- `frontend/` — React Native CLI (TypeScript, non-Expo, Android-first) mobile application
- `samples/` — Standard Excel import template (`customer_import_template.xlsx`) and sample dataset (`sample_customers.xlsx`)
- `scripts/` — Automated PostgreSQL backup scripts (`backup-db.sh`, `backup-db.ps1`)
- `docs/` — Architecture & ER diagram (`ARCHITECTURE.md`), API reference (`API_SPEC.md`), setup (`SETUP.md`), testing (`TESTING.md`), and deployment (`DEPLOYMENT.md`)
- `docker-compose.yml` — Containerized PostgreSQL + API deployment

## Quick Start

See [docs/SETUP.md](./docs/SETUP.md) for local development, [docs/TESTING.md](./docs/TESTING.md) for running tests, and [docs/DEPLOYMENT.md](./docs/DEPLOYMENT.md) for production deployment and Android APK generation.
