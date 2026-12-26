import { withSuperAdminContext } from '../src/db.js';
import { generateSalt, hashPassword } from '../src/utils/password.js';

const SCHOOL_FIXTURES = [
  ['SCH-API-TEST-A', 'API Integration Test School A'],
  ['SCH-API-TEST-B', 'API Integration Test School B'],
  ['SCH-GEOFENCE-API-TEST', 'Geofence Integration Test School']
];

const USER_FIXTURES = [
  ['super@api.test', 'Sup3rSecret1', 'super_admin', null, 'API Test Super Admin'],
  ['admina@api.test', 'Passw0rd1', 'admin', 'SCH-API-TEST-A', 'API Test Admin A'],
  ['adminb@api.test', 'Passw0rd1', 'admin', 'SCH-API-TEST-B', 'API Test Admin B'],
  ['super@geofence-api.test', 'Sup3rSecret1', 'super_admin', null, 'Geofence Test Super Admin'],
  ['teacher@geofence-api.test', 'Passw0rd1', 'teacher', 'SCH-GEOFENCE-API-TEST', 'Geofence Test Teacher']
];

export async function seedIntegrationFixtures() {
  await withSuperAdminContext(async (client) => {
    for (const [adminKey, name] of SCHOOL_FIXTURES) {
      await client.query(
        `INSERT INTO schools (admin_key, name, plan, subscription_expires_at)
         VALUES ($1, $2, 'premium', now() + interval '365 days')
         ON CONFLICT (admin_key) DO NOTHING`,
        [adminKey, name]
      );
    }

    for (const [email, password, role, schoolId, name] of USER_FIXTURES) {
      const salt = generateSalt();
      const passwordHash = hashPassword(password, salt);
      await client.query(
        `INSERT INTO users
          (email, password_hash, password_salt, role, school_id, name, active)
         VALUES ($1, $2, $3, $4, $5, $6, true)
         ON CONFLICT (email) DO NOTHING`,
        [email, passwordHash, salt, role, schoolId, name]
      );
    }
  });
}
