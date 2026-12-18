require('dotenv').config();
const fs = require('fs');
const path = require('path');
const { Client } = require('pg');

async function createDatabase(url) {
  const dbName = url.pathname.slice(1);
  const adminUrl = new URL(url);
  adminUrl.pathname = '/postgres';
  const admin = new Client({ connectionString: adminUrl.toString() });
  await admin.connect();
  await admin.query(`CREATE DATABASE "${dbName.replace(/"/g, '')}"`);
  await admin.end();
  console.log(`Database "${dbName}" created.`);
}

async function main() {
  const url = new URL(process.env.DATABASE_URL);
  let client = new Client({ connectionString: url.toString() });
  try {
    await client.connect();
  } catch (err) {
    if (err.code !== '3D000') throw err; // 3D000 = database does not exist
    await createDatabase(url);
    client = new Client({ connectionString: url.toString() });
    await client.connect();
  }
  await client.query(fs.readFileSync(path.join(__dirname, '..', 'db', 'schema.sql'), 'utf8'));
  await client.end();
  console.log('Schema is ready.');
}

main().catch((err) => {
  console.error('Database init failed:', err.message);
  process.exit(1);
});
