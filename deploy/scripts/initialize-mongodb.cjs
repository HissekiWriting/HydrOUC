'use strict';

const fs = require('node:fs');
const path = require('node:path');

const [runtimeDirectory, secretsFile] = process.argv.slice(2);
if (!runtimeDirectory || !secretsFile) throw new Error('usage: initialize-mongodb.cjs <runtime> <secrets-file>');
const { MongoClient } = require(path.join(runtimeDirectory, 'node_modules/mongodb'));
const secrets = JSON.parse(fs.readFileSync(secretsFile, 'utf8'));

async function main() {
  const bootstrap = new MongoClient('mongodb://127.0.0.1:27017/admin?directConnection=true');
  await bootstrap.connect();
  try {
    await bootstrap.db('admin').command({
      createUser: 'hydrouc_admin',
      pwd: secrets.mongoAdmin,
      roles: [
        { role: 'userAdminAnyDatabase', db: 'admin' },
        { role: 'clusterMonitor', db: 'admin' },
        { role: 'backup', db: 'admin' },
        { role: 'restore', db: 'admin' },
      ],
    });
  } finally {
    await bootstrap.close();
  }

  const adminUri = `mongodb://hydrouc_admin:${encodeURIComponent(secrets.mongoAdmin)}@127.0.0.1:27017/admin?directConnection=true&authSource=admin`;
  const admin = new MongoClient(adminUri);
  await admin.connect();
  try {
    await admin.db('hydrouc').command({
      createUser: 'hydrouc_app',
      pwd: secrets.mongoApp,
      roles: [{ role: 'readWrite', db: 'hydrouc' }],
    });
  } finally {
    await admin.close();
  }
  console.log('MongoDB application account initialized');
}

main().catch((error) => {
  console.error(error.message || error);
  process.exitCode = 1;
});
