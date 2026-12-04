import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { normalizePropertyMedia } from './property-gallery-utils.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

test('returns empty array when media is empty, null, or undefined', () => {
  assert.deepEqual(normalizePropertyMedia([]), []);
  assert.deepEqual(normalizePropertyMedia(null), []);
  assert.deepEqual(normalizePropertyMedia(undefined), []);
});

test('preserves 1, 2, and 5+ images ordered by displayOrder', () => {
  const one = normalizePropertyMedia([
    { id: '1', url: 'https://pub-test.r2.dev/1.png', type: 'IMAGE', displayOrder: 1 },
  ]);
  assert.equal(one.length, 1);

  const two = normalizePropertyMedia([
    { id: '2', url: 'https://pub-test.r2.dev/2.png', type: 'IMAGE', displayOrder: 2 },
    { id: '1', url: 'https://pub-test.r2.dev/1.png', type: 'IMAGE', displayOrder: 1 },
  ]);
  assert.deepEqual(
    two.map((m) => m.id),
    ['1', '2'],
  );

  const five = normalizePropertyMedia([
    { id: '5', url: 'https://pub-test.r2.dev/5.png', type: 'IMAGE', displayOrder: 5 },
    { id: '2', url: 'https://pub-test.r2.dev/2.png', type: 'IMAGE', displayOrder: 2 },
    { id: '4', url: 'https://pub-test.r2.dev/4.png', type: 'IMAGE', displayOrder: 4 },
    { id: '1', url: 'https://pub-test.r2.dev/1.png', type: 'IMAGE', displayOrder: 1 },
    { id: '3', url: 'https://pub-test.r2.dev/3.png', type: 'IMAGE', displayOrder: 3 },
  ]);
  assert.equal(five.length, 5);
  assert.deepEqual(
    five.map((m) => m.displayOrder),
    [1, 2, 3, 4, 5],
  );
});

test('filters out empty URLs, non-image types, and duplicate media entries', () => {
  const normalized = normalizePropertyMedia([
    { id: '1', url: 'https://pub-test.r2.dev/1.png', type: 'IMAGE', displayOrder: 1 },
    { id: '1', url: 'https://pub-test.r2.dev/1.png', type: 'IMAGE', displayOrder: 1 },
    { id: '2', url: '   ', type: 'IMAGE', displayOrder: 2 },
    { id: '3', url: 'https://pub-test.r2.dev/tour.mp4', type: 'VIDEO', displayOrder: 3 },
    { id: '4', url: 'https://pub-test.r2.dev/4.png', type: 'IMAGE', displayOrder: 4 },
  ]);

  assert.deepEqual(
    normalized.map((m) => m.id),
    ['1', '4'],
  );
});

test('PropertyDetailPage uses PropertyImageGallery with SafeImage fallback and lightbox', () => {
  const detailPage = fs.readFileSync(
    path.join(__dirname, '../../app/property/[id]/page.tsx'),
    'utf8',
  );
  const gallery = fs.readFileSync(
    path.join(__dirname, 'PropertyImageGallery.tsx'),
    'utf8',
  );

  assert.match(detailPage, /<PropertyImageGallery/);
  assert.match(detailPage, /media=\{property\.media\}/);
  assert.match(gallery, /View all photos/);
  assert.match(gallery, /PLACEHOLDER_IMAGE = '\/assets\/property-placeholder\.png'/);
  assert.match(gallery, /role="dialog"/);
});
