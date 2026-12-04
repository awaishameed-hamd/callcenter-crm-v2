#!/bin/bash
# Recreates the LOCAL test database (never production): drop, create, migrate, seed.
# Needs the test Postgres from the README (port 5433). Usage: bash test/reset-db.sh
set -e
PG="${PG_BIN:-/c/Program Files/PostgreSQL/18/bin}"
export PGPASSWORD="${PGPASSWORD:-crmtest}"
DB="${TEST_DB:-callcenter_v2}"
"$PG/psql" -h localhost -p 5433 -U crm -d postgres -v ON_ERROR_STOP=1 -qc "DROP DATABASE IF EXISTS $DB WITH (FORCE);" -c "CREATE DATABASE $DB;"
cd "$(dirname "$0")/.."
export DATABASE_URL="postgresql://crm:crmtest@localhost:5433/$DB?schema=public"
npx prisma migrate deploy 2>&1 | tail -1
npx ts-node prisma/seed.ts 2>&1 | tail -1
