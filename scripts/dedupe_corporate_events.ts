/**
 * Idempotent CorporateEvent Deduplication & Unique Index Migration (Phase P0.4)
 *
 * Execution order (safe on live tables):
 *   1. Add nullable "headlineHash" TEXT column if it does not exist.
 *   2. Backfill "headlineHash" = md5(lower(regexp_replace(btrim(COALESCE(headline, '')), '\s+', ' ', 'g')))
 *      for any rows where "headlineHash" IS NULL.
 *   3. Delete older/sparser duplicate rows sharing (symbol, "eventDate", "headlineHash"),
 *      retaining the richest/newest row (non-null summary/rawUrl, highest id).
 *   4. Enforce NOT NULL on "headlineHash".
 *   5. Create UNIQUE INDEX IF NOT EXISTS "uq_corporate_event_dedupe"
 *      ON "CorporateEvent"(symbol, "eventDate", "headlineHash").
 *
 * Running this script repeatedly is a clean no-op once converged.
 */

import { prisma, ensurePrismaConnected } from '../src/db/prisma.js';

async function main() {
  await ensurePrismaConnected();

  const beforeCount = await prisma.corporateEvent.count();

  // 1. Add nullable column if missing
  await prisma.$executeRawUnsafe(`
    ALTER TABLE "CorporateEvent"
    ADD COLUMN IF NOT EXISTS "headlineHash" TEXT
  `);

  // 2. Backfill NULL / empty headlineHash values deterministically using MD5 of normalized headline
  const backfilled = await prisma.$executeRawUnsafe(`
    UPDATE "CorporateEvent"
    SET "headlineHash" = md5(lower(regexp_replace(btrim(COALESCE("headline", '')), '\\s+', ' ', 'g')))
    WHERE "headlineHash" IS NULL OR "headlineHash" = ''
  `);

  // 3. Remove duplicate rows keeping the richest / newest record
  const deleted = await prisma.$executeRawUnsafe(`
    WITH ranked AS (
      SELECT
        id,
        ROW_NUMBER() OVER (
          PARTITION BY symbol, "eventDate", "headlineHash"
          ORDER BY
            CASE WHEN "summary" IS NOT NULL AND btrim("summary") <> '' THEN 1 ELSE 0 END DESC,
            CASE WHEN "rawUrl" IS NOT NULL AND btrim("rawUrl") <> '' THEN 1 ELSE 0 END DESC,
            CASE WHEN "catalystScore" IS NOT NULL THEN 1 ELSE 0 END DESC,
            id DESC
        ) AS rn
      FROM "CorporateEvent"
    )
    DELETE FROM "CorporateEvent" ce
    USING ranked r
    WHERE ce.id = r.id AND r.rn > 1
  `);

  // 4. Enforce NOT NULL once every row has a hash
  await prisma.$executeRawUnsafe(`
    ALTER TABLE "CorporateEvent"
    ALTER COLUMN "headlineHash" SET NOT NULL
  `);

  // 5. Ensure unique index exists (matches prisma/schema.prisma map name)
  await prisma.$executeRawUnsafe(`
    CREATE UNIQUE INDEX IF NOT EXISTS "uq_corporate_event_dedupe"
    ON "CorporateEvent"("symbol", "eventDate", "headlineHash")
  `);

  const afterCount = await prisma.corporateEvent.count();
  const remainingDupes: Array<{ dup_groups: number }> = await prisma.$queryRawUnsafe(`
    SELECT COUNT(*)::int AS dup_groups
    FROM (
      SELECT symbol, "eventDate", "headlineHash"
      FROM "CorporateEvent"
      GROUP BY 1, 2, 3
      HAVING COUNT(*) > 1
    ) t
  `);

  console.log(
    JSON.stringify(
      {
        beforeCount,
        backfilledRows: Number(backfilled),
        deletedDuplicates: Number(deleted),
        afterCount,
        remainingDuplicateGroups: remainingDupes?.[0]?.dup_groups ?? 0,
      },
      null,
      2
    )
  );
}

main()
  .catch(err => {
    console.error('[dedupe_corporate_events] Failed:', err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
