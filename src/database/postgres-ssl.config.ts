export type VerifiedPostgresSsl = false | { rejectUnauthorized: true; ca?: string };

type SslEnvironment = {
  DB_SSL?: string;
  DB_SSL_CA?: string;
  MIGRATION_DB_SSL?: string;
  MIGRATION_DB_SSL_CA?: string;
};

function parseSslOptions(modeValue: string | undefined, caValue: string | undefined, modeName: string, caName: string): VerifiedPostgresSsl {
  if (modeValue === undefined) {
    if (caValue?.trim()) throw new Error(`${caName} requires ${modeName}=true`);
    return false;
  }

  const mode = modeValue.trim().toLowerCase();
  if (mode !== 'true' && mode !== 'false') {
    throw new Error(`${modeName} must be true or false`);
  }

  const ca = caValue?.trim().replace(/\\n/g, '\n');
  if (mode === 'false') {
    if (ca) throw new Error(`${caName} requires ${modeName}=true`);
    return false;
  }

  return ca ? { rejectUnauthorized: true, ca } : { rejectUnauthorized: true };
}

export function createApplicationPostgresSslOptions(environment: SslEnvironment): VerifiedPostgresSsl {
  return parseSslOptions(environment.DB_SSL, environment.DB_SSL_CA, 'DB_SSL', 'DB_SSL_CA');
}

export function createMigrationPostgresSslOptions(environment: SslEnvironment): VerifiedPostgresSsl {
  const mode = environment.MIGRATION_DB_SSL ?? environment.DB_SSL;
  const ca = environment.MIGRATION_DB_SSL_CA ?? environment.DB_SSL_CA;
  const modeName = environment.MIGRATION_DB_SSL === undefined ? 'DB_SSL' : 'MIGRATION_DB_SSL';
  const caName = environment.MIGRATION_DB_SSL_CA === undefined ? 'DB_SSL_CA' : 'MIGRATION_DB_SSL_CA';
  return parseSslOptions(mode, ca, modeName, caName);
}
