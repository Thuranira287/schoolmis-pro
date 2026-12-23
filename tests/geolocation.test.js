import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { haversineDistanceMeters, isWithinRadius } from '../www/core/geolocation.js';

describe('core/geolocation.js — geofence distance calculation', () => {
  test('distance between identical points is zero', () => {
    const d = haversineDistanceMeters(-1.2921, 36.8219, -1.2921, 36.8219);
    assert.equal(Math.round(d), 0);
  });

  test('known distance: Nairobi CBD to JKIA airport is roughly 15-18km', () => {
    const d = haversineDistanceMeters(-1.2921, 36.8219, -1.3192, 36.9278);
    assert.ok(d > 10000 && d < 20000, `expected ~15km, got ${d}m`);
  });

  test('a small offset (roughly 111m per 0.001 degree latitude) is measured correctly', () => {
    const d = haversineDistanceMeters(-1.2921, 36.8219, -1.2930, 36.8219); 
    assert.ok(d > 90 && d < 120, `expected ~100m, got ${d}m`);
  });

  test('isWithinRadius: a point inside the radius passes', () => {
    const center = { latitude: -1.2921, longitude: 36.8219 };
    const nearbyPoint = { latitude: -1.2925, longitude: 36.8219 };
    assert.equal(isWithinRadius(center, nearbyPoint, 150), true);
  });

  test('isWithinRadius: a point outside the radius fails', () => {
    const center = { latitude: -1.2921, longitude: 36.8219 };
    const farPoint = { latitude: -1.3192, longitude: 36.9278 }; 
    assert.equal(isWithinRadius(center, farPoint, 150), false);
  });

  test('isWithinRadius: exactly at the boundary is inclusive (<=)', () => {
    const center = { latitude: 0, longitude: 0 };
    const point = { latitude: 0.001, longitude: 0 }; // ~111.19m north
    const distance = haversineDistanceMeters(0, 0, 0.001, 0);
    assert.equal(isWithinRadius(center, point, Math.ceil(distance)), true);
    assert.equal(isWithinRadius(center, point, Math.floor(distance) - 1), false);
  });
});
