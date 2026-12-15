'use strict';

// Runs only against the repository's explicit disposable test target.
const { configureDisposableTestDatabase } = require('../apps/api/scripts/disposable-test-database.cjs');
configureDisposableTestDatabase(process.env);
process.env.TS_NODE_PROJECT = require('path').resolve(__dirname, '../apps/api/tsconfig.json');
require('../apps/api/node_modules/ts-node/register/transpile-only');
const { PrismaClient, Prisma } = require('../apps/api/node_modules/@prisma/client');
const { NotificationsService } = require('../apps/api/src/modules/notifications/notifications.service');
const { ProcurementNotificationAccess } = require('../apps/api/src/modules/notifications/procurement-notification-access');
const { ProcurementNotificationDiagnostics } = require('../apps/api/src/modules/notifications/procurement-notification-diagnostics');
const { notificationBaseSql, notificationVisibilitySql } = require('../apps/api/src/modules/notifications/notification-visibility-sql');
const { randomUUID } = require('crypto');

async function main() {
  let queryCount = 0;
  let lastQuery;
  const prisma = new PrismaClient({ log: [{ emit: 'event', level: 'query' }] });
  prisma.$on('query', event => { queryCount += 1; lastQuery = event; });
  const service = new NotificationsService(prisma);
  // Measure scheduled work separately to avoid attributing its asynchronous
  // query to a neighboring operation; it is one bounded query when scheduled.
  service.procurementDiagnostics.schedule = () => {};
  const diagnostics = new ProcurementNotificationDiagnostics(prisma);
  const key = randomUUID();
  const sizes = process.env.BENCH_SIZES ? process.env.BENCH_SIZES.split(',').map(Number) : [100, 1000, 10000, 50000];
  async function measure(size, label, fn) {
    queryCount = 0;
    const memoryStart = process.memoryUsage().heapUsed;
    const started = performance.now();
    const result = await fn();
    process.stdout.write(JSON.stringify({ size, label, queries: queryCount, elapsedMs: Math.round((performance.now() - started) * 100) / 100, heapDeltaBytes: process.memoryUsage().heapUsed - memoryStart, resultCount: result?.data?.length ?? result?.count ?? result?.markedCount ?? null, examined: result?.examined, missing: result?.missing, inconsistent: result?.inconsistent }) + '\n');
  }
  if (process.env.BENCH_REUSE === '1') {
    for (const size of sizes) {
      if (![100, 1000, 10000, 50000].includes(size)) throw new Error('Invalid benchmark size');
      const user = await prisma.user.findFirstOrThrow({ where: { email: { startsWith: `bench-${size}-`, endsWith: '@test.invalid' } }, orderBy: { createdAt: 'desc' } });
      const staff = await prisma.orgStaff.findFirstOrThrow({ where: { userId: user.id } });
      // Restore the original one-in-three read pattern in these synthetic fixtures.
      await prisma.$executeRaw`WITH numbered AS (SELECT id, row_number() OVER (ORDER BY "createdAt" DESC) AS i FROM "Notification" WHERE "recipientId" = ${user.id}) UPDATE "Notification" n SET "isRead" = (numbered.i % 3 = 0) FROM numbered WHERE n.id = numbered.id`;
      await measure(size, 'list', () => service.getUserNotifications(user.id, staff.organizationId, 1, 20, false));
      await measure(size, 'unread', () => service.getUnreadCount(user.id, staff.organizationId));
      await measure(size, 'diagnostic', () => diagnostics.inspect(user.id, staff.organizationId));
      if (process.env.BENCH_PLAN === '1' && size === 50000) {
        const diagnosticQuery = lastQuery;
        const explain = await prisma.$queryRawUnsafe(`EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) ${diagnosticQuery.query}`, ...JSON.parse(diagnosticQuery.params));
        const plan = explain[0]['QUERY PLAN'][0];
        const nodes = [];
        const visit = n => { if (n['Index Name'] || n['Relation Name'] === 'Notification' || n['Node Type'] === 'Limit' || n['Node Type'] === 'Aggregate') nodes.push({ node: n['Node Type'], relation: n['Relation Name'], index: n['Index Name'], rows: n['Actual Rows'], loops: n['Actual Loops'] }); for (const child of n.Plans || []) visit(child); };
        visit(plan.Plan);
        process.stdout.write(JSON.stringify({ size, label: 'plan-diagnostic', executionMs: plan['Execution Time'], planningMs: plan['Planning Time'], nodes }) + '\n');
      }
      if (process.env.BENCH_SINGLE === '1') {
        const access = new ProcurementNotificationAccess(prisma);
        const candidates = await prisma.notification.findMany({ where: { recipientId: user.id, type: 'VENDOR_ORDER_ACCEPTED' }, take: 10 });
        let authorized;
        for (const candidate of candidates) if (await access.canRead(candidate)) { authorized = candidate; break; }
        if (!authorized) throw new Error('No authorized benchmark notification');
        await measure(size, 'push-authorization-only', () => access.canRead(authorized));
        await measure(size, 'mark-one', () => service.markAsRead(user.id, authorized.id));
      }
      if (process.env.BENCH_PLAN === '1' && size === 50000) {
        for (const unread of [false, true]) {
          const where = Prisma.sql`${notificationBaseSql(user.id, staff.organizationId, unread)} AND ${notificationVisibilitySql()}`;
          const explain = unread
            ? await prisma.$queryRaw`EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) SELECT count(*) FROM "Notification" n WHERE ${where}`
            : await prisma.$queryRaw`EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) SELECT n.id FROM "Notification" n WHERE ${where} ORDER BY n."createdAt" DESC, n.id DESC LIMIT 20`;
          const result = explain[0]['QUERY PLAN'][0];
          const nodes = [];
          const visit = node => { if (node['Index Name'] || node['Relation Name'] === 'Notification' || node['Node Type'] === 'Limit' || node['Node Type'] === 'Aggregate') nodes.push({ node: node['Node Type'], relation: node['Relation Name'], index: node['Index Name'], rows: node['Actual Rows'], loops: node['Actual Loops'], removed: node['Rows Removed by Filter'] }); for (const child of node.Plans || []) visit(child); };
          visit(result.Plan);
          process.stdout.write(JSON.stringify({ size, label: unread ? 'plan-unread' : 'plan-page', executionMs: result['Execution Time'], planningMs: result['Planning Time'], nodes }) + '\n');
        }
      }
      if (process.env.BENCH_INCLUDE_BULK === '1') await measure(size, 'markAll', () => service.markAllAsRead(user.id, staff.organizationId));
    }
    await prisma.$disconnect();
    return;
  }
  const buyer = await prisma.organization.create({ data: { name: 'Benchmark buyer', type: 'RETAIL', status: 'VERIFIED' } });
  const vendor = await prisma.organization.create({ data: { name: 'Benchmark supplier', type: 'RETAIL', status: 'VERIFIED' } });
  const branch = await prisma.retailBranch.create({ data: { name: 'Assigned', organizationId: buyer.id } });
  const otherBranch = await prisma.retailBranch.create({ data: { name: 'Other', organizationId: buyer.id } });
  const vendorAccount = await prisma.vendorAccount.create({ data: { organizationId: vendor.id, status: 'APPROVED' } });
  const profile = await prisma.vendorBusinessProfile.create({ data: { vendorAccountId: vendorAccount.id, name: 'Benchmark supplier', slug: `bench-${key}`, fulfilmentOptions: [] } });
  const creator = await prisma.user.create({ data: { email: `bench-creator-${key}@test.invalid`, password: 'test', firstName: 'Bench', lastName: 'Creator' } });
  const makeOrder = (buyerBranchId) => prisma.vendorOrder.create({ data: { orderNumber: `BENCH-${randomUUID()}`, buyerOrganizationId: buyer.id, buyerBranchId, vendorAccountId: vendorAccount.id, profileId: profile.id, subtotalMinor: 100, totalMinor: 100, createdByUserId: creator.id } });
  const [own, other] = await Promise.all([makeOrder(branch.id), makeOrder(otherBranch.id)]);
  for (const size of sizes) {
    if (![100, 1000, 10000, 50000].includes(size)) throw new Error('Invalid benchmark size');
    const user = await prisma.user.create({ data: { email: `bench-${size}-${key}@test.invalid`, password: 'test', firstName: 'Bench', lastName: 'User' } });
    await prisma.orgStaff.create({ data: { userId: user.id, organizationId: buyer.id, role: 'ORG_STAFF', permissions: [], retailBranchId: branch.id } });
    await prisma.$executeRaw`INSERT INTO "Notification" ("id", "recipientId", "organizationId", "type", "title", "body", "isRead", "metadata", "createdAt", "updatedAt") SELECT gen_random_uuid()::text, ${user.id}, ${buyer.id}, CASE WHEN i % 5 = 0 THEN 'SYSTEM_TEST' ELSE 'VENDOR_ORDER_ACCEPTED' END, 'Benchmark notification', 'Benchmark body', (i % 3 = 0), CASE WHEN i % 5 = 0 THEN NULL ELSE jsonb_build_object('orderId', CASE WHEN i % 2 = 0 THEN ${own.id}::text ELSE ${other.id}::text END) END, now() - i * interval '1 second', now() FROM generate_series(1, ${size}::integer) i`;
    await measure(size, 'list', () => service.getUserNotifications(user.id, buyer.id, 1, 20, false));
    await measure(size, 'unread', () => service.getUnreadCount(user.id, buyer.id));
    if (process.env.BENCH_INCLUDE_BULK === '1') await measure(size, 'markAll', () => service.markAllAsRead(user.id, buyer.id));
  }
  await prisma.$disconnect();
}

main().catch((error) => { process.stderr.write(`${error.stack}\n`); process.exitCode = 1; });
