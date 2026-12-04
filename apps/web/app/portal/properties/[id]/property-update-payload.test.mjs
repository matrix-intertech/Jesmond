import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildUpdatePropertyPayload } from './property-update-payload.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

test('omits top-level bedrooms, bathrooms, parkingSpaces, cityId, stateId and nests config', () => {
  const payload = buildUpdatePropertyPayload({
    name: 'Jesmond House',
    address: '10 Main Rd',
    postcode: '2299',
    lat: '-32.9',
    lng: '151.69',
    description: 'Nice property',
    suburbId: '44444444-4444-4444-8444-444444444444',
    propertyType: 'HOUSE',
    offeringType: 'ENTIRE_PLACE',
    furnishingType: 'FURNISHED',
    availableFrom: '2026-12-10',
    minimumStay: '4',
    maximumStay: '52',
    maximumOccupancy: '6',
    pricePerWeek: '450.5',
    bedrooms: '3',
    bathrooms: '2',
    parkingSpaces: '0',
    showContactDetails: true,
    cityId: 'city-1',
    stateId: 'state-1',
  });

  assert.equal('bedrooms' in payload, false);
  assert.equal('bathrooms' in payload, false);
  assert.equal('parkingSpaces' in payload, false);
  assert.equal('cityId' in payload, false);
  assert.equal('stateId' in payload, false);

  assert.deepEqual(payload.configuration, {
    bedrooms: 3,
    bathrooms: 2,
    parkingSpaces: 0,
  });
  assert.equal(payload.suburbId, '44444444-4444-4444-8444-444444444444');
  assert.equal(payload.lat, -32.9);
  assert.equal(payload.lng, 151.69);
  assert.equal(payload.minimumStay, 4);
  assert.equal(payload.maximumStay, 52);
  assert.equal(payload.maximumOccupancy, 6);
  assert.equal(payload.pricePerWeek, 45050);
  assert.equal(payload.showContactDetails, true);
});

test('sends suburbId only when a valid UUID is selected', () => {
  const emptySuburb = buildUpdatePropertyPayload({
    name: 'Jesmond House',
    address: '10 Main Rd',
    postcode: '2299',
    lat: '-32.9',
    lng: '151.69',
    description: 'Nice property',
    suburbId: '',
  });
  assert.equal('suburbId' in emptySuburb, false);

  const invalidSuburb = buildUpdatePropertyPayload({
    name: 'Jesmond House',
    address: '10 Main Rd',
    postcode: '2299',
    lat: '-32.9',
    lng: '151.69',
    description: 'Nice property',
    suburbId: 'not-a-uuid',
  });
  assert.equal('suburbId' in invalidSuburb, false);
});

test('omits empty optional configuration fields so existing configuration is not erased', () => {
  const allEmpty = buildUpdatePropertyPayload({
    name: 'Jesmond House',
    address: '10 Main Rd',
    postcode: '2299',
    lat: '-32.9',
    lng: '151.69',
    description: 'Nice property',
    bedrooms: '',
    bathrooms: '',
    parkingSpaces: '',
  });
  assert.equal('configuration' in allEmpty, false);

  const partial = buildUpdatePropertyPayload({
    name: 'Jesmond House',
    address: '10 Main Rd',
    postcode: '2299',
    lat: '-32.9',
    lng: '151.69',
    description: 'Nice property',
    bedrooms: '4',
    bathrooms: '',
    parkingSpaces: '',
  });
  assert.deepEqual(partial.configuration, { bedrooms: 4 });
});

test('page.tsx uses PUT /api/v1/properties/my/${id} with buildUpdatePropertyPayload', () => {
  const pageSource = fs.readFileSync(path.join(__dirname, 'page.tsx'), 'utf8');
  assert.match(pageSource, /\$\{getApiUrl\(\)\}\/api\/v1\/properties\/my\/\$\{id\}/);
  assert.match(pageSource, /method:\s*'PUT'/);
  assert.match(pageSource, /buildUpdatePropertyPayload\(editPropForm\)/);
  const updateSection = pageSource.slice(
    pageSource.indexOf('const handleUpdateProperty'),
    pageSource.indexOf('const handleDeleteRoom'),
  );
  assert.doesNotMatch(updateSection, /\.\.\.editPropForm/);
});
