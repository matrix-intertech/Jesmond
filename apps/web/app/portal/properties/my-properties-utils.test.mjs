import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  filterPortalProperties,
  getPropertyStatusCounts,
  paginatePortalProperties,
} from './my-properties-utils.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const sampleProperties = [
  {
    id: '1',
    name: 'Alpha House',
    address: '10 Main St',
    status: 'PUBLISHED',
    suburb: { name: 'Jesmond', city: { name: 'Newcastle' } },
  },
  {
    id: '2',
    name: 'Beta Lodge',
    address: '22 King Rd',
    status: 'UNLISTED',
    suburb: { name: 'Callaghan', city: { name: 'Newcastle' } },
  },
  {
    id: '3',
    name: 'Gamma Studio',
    address: '5 Queen Ave',
    status: 'DRAFT',
    suburb: { name: 'Carlton', city: { name: 'Melbourne' } },
  },
  {
    id: '4',
    name: 'Delta Suites',
    address: '99 Park Ln',
    status: 'PENDING_APPROVAL',
    suburb: { name: 'Clayton', city: { name: 'Melbourne' } },
  },
  {
    id: '5',
    name: 'Epsilon Villa',
    address: '7 Oak Dr',
    status: 'UNLISTED',
    suburb: { name: 'Jesmond', city: { name: 'Newcastle' } },
  },
];

test('computes accurate status counts across all tabs', () => {
  assert.deepEqual(getPropertyStatusCounts(sampleProperties), {
    ALL: 5,
    PUBLISHED: 1,
    UNLISTED: 2,
    DRAFT: 1,
    PENDING_APPROVAL: 1,
  });
});

test('filters properties by status and search query', () => {
  const unlisted = filterPortalProperties(sampleProperties, 'UNLISTED', '');
  assert.deepEqual(
    unlisted.map((p) => p.id),
    ['2', '5'],
  );

  const jesmondUnlisted = filterPortalProperties(
    sampleProperties,
    'UNLISTED',
    'jesmond',
  );
  assert.deepEqual(
    jesmondUnlisted.map((p) => p.id),
    ['5'],
  );

  const addressSearch = filterPortalProperties(sampleProperties, 'ALL', 'king rd');
  assert.deepEqual(
    addressSearch.map((p) => p.id),
    ['2'],
  );
});

test('paginates filtered properties cleanly', () => {
  const page1 = paginatePortalProperties(sampleProperties, 1, 2);
  assert.equal(page1.totalPages, 3);
  assert.equal(page1.currentPage, 1);
  assert.deepEqual(
    page1.items.map((p) => p.id),
    ['1', '2'],
  );

  const clamped = paginatePortalProperties(sampleProperties, 99, 2);
  assert.equal(clamped.currentPage, 3);
  assert.deepEqual(
    clamped.items.map((p) => p.id),
    ['5'],
  );
});

test('StatusBadge and portal pages wire UNLISTED/Unpublished and publish/unpublish flows', () => {
  const statusBadge = fs.readFileSync(
    path.join(__dirname, '../../../components/ui/StatusBadge.tsx'),
    'utf8',
  );
  const listPage = fs.readFileSync(path.join(__dirname, 'page.tsx'), 'utf8');
  const detailPage = fs.readFileSync(
    path.join(__dirname, '[id]/page.tsx'),
    'utf8',
  );

  assert.match(statusBadge, /UNLISTED:\s*\{[^}]*label:\s*"UNPUBLISHED"/);
  assert.match(listPage, /label:\s*'Unpublished'/);
  assert.match(listPage, /getPropertyStatusCounts/);
  assert.match(detailPage, /\/api\/v1\/properties\/my\/\$\{id\}\/unpublish/);
  assert.match(detailPage, /\/api\/v1\/properties\/my\/\$\{id\}\/publish/);
  assert.match(detailPage, /Confirm Unpublish/);
  assert.match(detailPage, /Confirm Publish/);
});
