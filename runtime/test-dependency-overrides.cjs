'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const tar = require('tar');
const AdmZip = require('adm-zip');
const superagent = require('superagent');
const setupProxy = require('superagent-proxy');
const { convert } = require('html-to-text');

async function testTarRoundTrip() {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'hydrouc-tar-'));
  fs.writeFileSync(path.join(directory, 'answer.txt'), 'HydrOUC');
  const archive = path.join(directory, 'bundle.tgz');
  const output = path.join(directory, 'out');
  fs.mkdirSync(output);

  await tar.c({ cwd: directory, file: archive, gzip: true }, ['answer.txt']);
  await tar.x({ cwd: output, file: archive });
  assert.equal(fs.readFileSync(path.join(output, 'answer.txt'), 'utf8'), 'HydrOUC');
}

function testAdmZipRoundTrip() {
  const archive = new AdmZip();
  archive.addFile('answer.txt', Buffer.from('HydrOUC'));
  const reopened = new AdmZip(archive.toBuffer());
  assert.equal(reopened.getEntry('answer.txt').getData().toString(), 'HydrOUC');
}

function testHtmlToTextUsedByDefaultUi() {
  const result = convert('<p>题目 <code>p</code></p><math>不显示</math>', {
    selectors: [
      { selector: 'math', format: 'skip' },
    ],
  });
  assert.match(result, /题目 p/);
  assert.doesNotMatch(result, /不显示/);
}

async function testProxyAdapterUsesMaintainedAgent() {
  const proxyServer = http.createServer((request, response) => {
    response.writeHead(200, { 'content-type': 'text/plain' });
    response.end(`via-proxy:${request.url}`);
  });
  await new Promise((resolve) => proxyServer.listen(0, '127.0.0.1', resolve));
  const address = proxyServer.address();

  try {
    setupProxy(superagent);
    const response = await superagent
      .get('http://example.invalid/hydrouc')
      .proxy(`http://127.0.0.1:${address.port}`)
      .redirects(0);
    assert.equal(response.text, 'via-proxy:http://example.invalid/hydrouc');
  } finally {
    await new Promise((resolve, reject) => proxyServer.close((error) => (
      error ? reject(error) : resolve()
    )));
  }
}

function testOtherOverridesLoad() {
  require('koa-proxies');
  const uuid = require('./node_modules/koa-proxies/node_modules/uuid');
  const packageVersion = (name) => JSON.parse(
    fs.readFileSync(path.join(__dirname, 'node_modules', name, 'package.json'), 'utf8'),
  ).version;
  assert.equal(uuid.v4().length, 36);
  assert.equal(packageVersion('proxy-agent'), '6.5.0');
  assert.equal(packageVersion('htmlparser2'), '12.0.0');
  assert.equal(packageVersion('domutils'), '4.1.2');
  assert.equal(packageVersion('tar'), '8.2.3');
  assert.equal(packageVersion('adm-zip'), '0.7.2');
}

async function main() {
  testOtherOverridesLoad();
  testAdmZipRoundTrip();
  testHtmlToTextUsedByDefaultUi();
  await testTarRoundTrip();
  await testProxyAdapterUsesMaintainedAgent();
  console.log('依赖覆盖路径测试通过');
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
