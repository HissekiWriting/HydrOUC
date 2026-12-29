'use strict';

const fs = require('node:fs');
const path = require('node:path');

const [runtimeDirectory, configFile, publicUrl] = process.argv.slice(2);
if (!runtimeDirectory || !configFile) {
  console.error('usage: configure-hydro.cjs <hydro-runtime> <config.json> [public-url]');
  process.exit(2);
}
const { MongoClient } = require(path.join(runtimeDirectory, 'node_modules/mongodb'));
const yaml = require(path.join(runtimeDirectory, 'node_modules/js-yaml'));
const config = JSON.parse(fs.readFileSync(configFile, 'utf8'));

async function main() {
  const client = new MongoClient(config.url);
  await client.connect();
  try {
    const system = client.db().collection('system');
    const languageRow = await system.findOne({ _id: 'hydrooj.langs' });
    if (!languageRow?.value) throw new Error('Hydro language settings are not initialized');
    const languages = yaml.load(languageRow.value);
    if (!languages?.java) throw new Error('Java language setting is missing');
    languages.java.compile = '/usr/bin/bash -c "javac -d /w -encoding utf8 ./Main.java && python3 -m zipfile -c Main.jar *.class"';
    await system.updateOne(
      { _id: 'hydrooj.langs' },
      { $set: { value: yaml.dump(languages) } },
      { upsert: true },
    );

    const updates = [
      ['server.name', 'HydrOUC'],
      ['ui-default.domainNavigation', false],
    ];
    if (publicUrl) updates.push(['server.url', publicUrl]);
    for (const [id, value] of updates) {
      await system.updateOne({ _id: id }, { $set: { value } }, { upsert: true });
    }
    console.log(JSON.stringify({ javaCompiler: languages.java.compile, publicUrl: publicUrl || null }, null, 2));
  } finally {
    await client.close();
  }
}

main().catch((error) => {
  console.error(error.message || error);
  process.exitCode = 1;
});
