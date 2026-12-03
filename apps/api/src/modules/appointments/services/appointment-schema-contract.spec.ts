import * as fs from 'node:fs';
import * as path from 'node:path';

const migrationsDirectory = path.resolve(
  __dirname,
  '../../../../../../packages/db/prisma/migrations',
);
const schemaPath = path.join(migrationsDirectory, '..', 'schema.prisma');
const overrideMigrationPath = path.join(
  migrationsDirectory,
  '20261202100000_offline_appointment_schedule_override',
  'migration.sql',
);

const schema = fs.readFileSync(schemaPath, 'utf8');
const overrideMigration = fs.readFileSync(overrideMigrationPath, 'utf8');
const schemaDriftMigrationPath = path.join(
  migrationsDirectory,
  '20261203120000_business_profile_completion_array_default',
  'migration.sql',
);
const schemaDriftMigration = fs.readFileSync(schemaDriftMigrationPath, 'utf8');

function prismaEnumValues(enumName: string): string[] {
  const match = schema.match(new RegExp(`enum ${enumName}\\s*\\{([^}]*)\\}`));
  if (!match) throw new Error(`Prisma enum ${enumName} was not found`);

  return match[1]
    .split(/\r?\n/)
    .map((line) => line.replace(/\/\/.*$/, '').trim())
    .filter(Boolean)
    .map((line) => line.split(/\s+/)[0]);
}

function migrationEnumValues(enumName: string): string[] {
  const migrations = fs
    .readdirSync(migrationsDirectory, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .sort((left, right) => left.name.localeCompare(right.name));
  const values: string[] = [];

  for (const migration of migrations) {
    const sqlPath = path.join(
      migrationsDirectory,
      migration.name,
      'migration.sql',
    );
    if (!fs.existsSync(sqlPath)) continue;
    const sql = fs.readFileSync(sqlPath, 'utf8');
    const createPattern = new RegExp(
      `CREATE TYPE "${enumName}" AS ENUM \\(([^)]*)\\)`,
      'g',
    );
    const alterPattern = new RegExp(
      `ALTER TYPE "${enumName}" ADD VALUE(?: IF NOT EXISTS)? '([^']+)'`,
      'g',
    );

    for (const match of sql.matchAll(createPattern)) {
      for (const value of match[1].matchAll(/'([^']+)'/g)) {
        if (!values.includes(value[1])) values.push(value[1]);
      }
    }
    for (const match of sql.matchAll(alterPattern)) {
      if (!values.includes(match[1])) values.push(match[1]);
    }
  }

  return values;
}

function prismaModelBlock(modelName: string): string {
  const match = schema.match(new RegExp(`model ${modelName}\\s*\\{([^}]*)\\}`));
  if (!match) throw new Error(`Prisma model ${modelName} was not found`);
  return match[1];
}

describe('appointment Prisma/migration schema contract', () => {
  it('aligns Prisma declarations with existing database defaults and index names', () => {
    expect(prismaModelBlock('AppointmentReminder')).toMatch(
      /appointment\s+Appointment\s+@relation\([^\n]*onDelete: Cascade\)/,
    );

    for (const modelName of [
      'CredentialType',
      'CredentialRequirement',
      'BusinessCredential',
      'BusinessProfileCompletion',
      'BusinessNameChangeRequest',
    ]) {
      expect(prismaModelBlock(modelName)).toMatch(
        /updatedAt\s+DateTime\s+@default\(now\(\)\)\s+@updatedAt/,
      );
    }

    expect(prismaModelBlock('BusinessProfileCompletion')).toMatch(
      /missingRequirementIds\s+String\[\]\s+@default\(\[\]\)/,
    );
    expect(prismaModelBlock('CredentialRequirement')).toContain(
      'map: "CredentialRequirement_credentialTypeId_businessCategory_service"',
    );
    expect(prismaModelBlock('NotificationQueueMigration')).toContain(
      'map: "NotificationQueueMigration_destinationQueue_destinationJobId_id"',
    );
    expect(schemaDriftMigration).toMatch(
      /UPDATE "BusinessProfileCompletion"\s+SET "missingRequirementIds" = ARRAY\[\]::TEXT\[\]\s+WHERE "missingRequirementIds" IS NULL/,
    );
    expect(schemaDriftMigration).toMatch(
      /ALTER COLUMN "missingRequirementIds" SET DEFAULT ARRAY\[\]::TEXT\[\]/,
    );
    expect(schemaDriftMigration).toMatch(
      /ALTER COLUMN "missingRequirementIds" SET NOT NULL/,
    );
  });

  it('retains complete offline override audit evidence and restricts deletion of referenced records', () => {
    const model = prismaModelBlock('OfflineAppointmentScheduleOverride');

    for (const field of [
      'appointmentId String',
      'branchId      String',
      'actorId       String',
      'reason        String      @db.VarChar(500)',
      'restrictions  String[]',
      'createdAt     DateTime    @default(now())',
    ]) {
      expect(model).toContain(field);
    }

    expect(model).toMatch(
      /appointment\s+Appointment\s+@relation\([^\n]*onDelete: Restrict\)/,
    );
    expect(model).toMatch(
      /branch\s+RetailBranch\s+@relation\([^\n]*onDelete: Restrict\)/,
    );
    expect(model).toMatch(
      /actor\s+User\s+@relation\([^\n]*onDelete: Restrict\)/,
    );
    expect(model).toContain('@@index([appointmentId])');
    expect(model).toContain('@@index([branchId, createdAt])');
    expect(model).toContain('@@index([actorId, createdAt])');

    expect(overrideMigration).toContain('"reason" VARCHAR(500) NOT NULL');
    expect(overrideMigration).toContain('"restrictions" TEXT[] NOT NULL');
    expect(overrideMigration).toContain(
      '"createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP',
    );
    expect(overrideMigration).toMatch(
      /"appointmentId"\) REFERENCES "Appointment"\("id"\) ON DELETE RESTRICT/,
    );
    expect(overrideMigration).toMatch(
      /"branchId"\) REFERENCES "RetailBranch"\("id"\) ON DELETE RESTRICT/,
    );
    expect(overrideMigration).toMatch(
      /"actorId"\) REFERENCES "User"\("id"\) ON DELETE RESTRICT/,
    );
  });

  it.each([
    'DeliveryStatus',
    'EmailNotificationStatus',
    'WhatsAppNotificationStatus',
    'NotificationChannel',
  ])(
    'keeps Prisma %s declaration in the order established by migration history',
    (enumName) => {
      expect(prismaEnumValues(enumName)).toEqual(migrationEnumValues(enumName));
    },
  );
});
