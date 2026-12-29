'use strict';

const fs = require('node:fs');
const path = require('node:path');

const [runtimeDirectory, configFile, timeoutText, ...rids] = process.argv.slice(2);
if (!runtimeDirectory || !configFile || !rids.length) {
  console.error('usage: wait-records.cjs <hydro-runtime> <config.json> [timeout-ms] <rid>...');
  process.exit(2);
}
const timeout = Number(timeoutText) || 90000;
const { MongoClient, ObjectId } = require(path.join(runtimeDirectory, 'node_modules/mongodb'));
const config = JSON.parse(fs.readFileSync(configFile, 'utf8'));
const names = {
  0: 'Waiting', 1: 'Accepted', 2: 'Wrong Answer', 3: 'Time Exceeded', 4: 'Memory Exceeded',
  5: 'Output Exceeded', 6: 'Runtime Error', 7: 'Compile Error', 8: 'System Error',
  20: 'Running', 21: 'Compiling', 22: 'Fetched',
};

async function main() {
  const client = new MongoClient(config.url);
  await client.connect();
  try {
    const collection = client.db().collection('record');
    const deadline = Date.now() + timeout;
    const pending = new Set(rids.map(String));
    const finalRecords = new Map();
    while (Date.now() < deadline) {
      const records = await collection.find({ _id: { $in: [...pending].map((id) => new ObjectId(id)) } }).toArray();
      for (const item of records) {
        finalRecords.set(String(item._id), item);
        if (![0, 20, 21, 22].includes(item.status)) pending.delete(String(item._id));
      }
      if (!pending.size) break;
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }
    const output = [...finalRecords.values()].map((item) => ({
      rid: String(item._id), lang: item.lang, status: item.status, result: names[item.status] || 'Unknown',
      score: item.score, time: item.time, memory: item.memory,
      compilerTexts: item.compilerTexts || item.judgeTexts?.slice(0, 3) || undefined,
    }));
    console.log(JSON.stringify(output, null, 2));
    if (pending.size) {
      console.error(`timed out waiting for: ${[...pending].join(', ')}`);
      process.exitCode = 1;
    } else if (output.some((item) => item.status !== 1)) {
      process.exitCode = 1;
    }
  } finally {
    await client.close();
  }
}

main().catch((error) => {
  console.error(error.message || error);
  process.exitCode = 1;
});
