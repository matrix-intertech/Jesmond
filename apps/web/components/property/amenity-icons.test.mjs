import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  normalizePropertyAmenities,
  resolveAmenityIconKey,
} from './amenity-icons.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

test('resolves expected icon keys for common amenities and fallback for unmapped', () => {
  assert.equal(resolveAmenityIconKey('High-speed WiFi'), 'wifi');
  assert.equal(resolveAmenityIconKey('Parking'), 'car');
  assert.equal(resolveAmenityIconKey('Swimming Pool'), 'waves');
  assert.equal(resolveAmenityIconKey('Air Conditioning'), 'snowflake');
  assert.equal(resolveAmenityIconKey('Restaurant'), 'utensils');
  assert.equal(resolveAmenityIconKey('Gym'), 'dumbbell');
  assert.equal(resolveAmenityIconKey('Garden'), 'trees');
  assert.equal(resolveAmenityIconKey('Laundry'), 'washing-machine');
  assert.equal(resolveAmenityIconKey('24/7 Security'), 'shield-check');
  assert.equal(resolveAmenityIconKey('CCTV'), 'camera');
  assert.equal(resolveAmenityIconKey('Pet Friendly'), 'paw-print');
  assert.equal(resolveAmenityIconKey('BBQ Area'), 'flame');
  assert.equal(resolveAmenityIconKey('Central Heating'), 'thermometer');
  assert.equal(resolveAmenityIconKey('Private Balcony'), 'door-open');
  assert.equal(resolveAmenityIconKey('Elevator'), 'arrow-up-down');
  assert.equal(resolveAmenityIconKey('Study Hub'), 'book-open');
  assert.equal(resolveAmenityIconKey('Rooftop Helipad'), 'fallback');
  assert.equal(resolveAmenityIconKey('Custom', 'wifi'), 'wifi');
});

test('handles empty, single, multiple, and many amenities without truncation', () => {
  assert.deepEqual(normalizePropertyAmenities([]), []);
  assert.deepEqual(normalizePropertyAmenities(null), []);
  assert.deepEqual(normalizePropertyAmenities(undefined), []);

  const single = normalizePropertyAmenities([
    { id: '1', name: 'Gym', category: 'Wellness', icon: null },
  ]);
  assert.equal(single.length, 1);
  assert.equal(single[0].name, 'Gym');

  const many = Array.from({ length: 16 }, (_, i) => ({
    id: `a-${i}`,
    name: `Amenity ${i + 1}`,
    category: 'General',
  }));
  const normalizedMany = normalizePropertyAmenities(many);
  assert.equal(normalizedMany.length, 16);

  const deduped = normalizePropertyAmenities([
    { id: '1', name: 'Gym' },
    { id: '1', name: 'Gym' },
    { name: '   ' },
    'Wi-Fi',
  ]);
  assert.deepEqual(
    deduped.map((a) => a.name),
    ['Gym', 'Wi-Fi'],
  );
});

test('PropertyDetailPage renders PropertyAmenities after Property Overview', () => {
  const detailPage = fs.readFileSync(
    path.join(__dirname, '../../app/property/[id]/page.tsx'),
    'utf8',
  );
  const amenitiesComp = fs.readFileSync(
    path.join(__dirname, 'PropertyAmenities.tsx'),
    'utf8',
  );

  const overviewIdx = detailPage.indexOf('Property Overview');
  const amenitiesIdx = detailPage.indexOf('<PropertyAmenities');
  assert.ok(overviewIdx !== -1 && amenitiesIdx > overviewIdx);
  assert.match(detailPage, /amenities=\{property\.amenities\}/);
  assert.match(amenitiesComp, /Amenities &amp; Facilities/);
  assert.match(amenitiesComp, /if \(items\.length === 0\) \{\s*return null;/);
});
