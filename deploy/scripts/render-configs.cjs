'use strict';

const fs = require('node:fs');
const path = require('node:path');

const [deployDirectory, secretsFile, appHome, judgeConfig] = process.argv.slice(2);
if (!deployDirectory || !secretsFile || !appHome || !judgeConfig) {
  throw new Error('usage: render-configs.cjs <deploy-dir> <secrets-file> <app-home> <judge-config>');
}
const secrets = JSON.parse(fs.readFileSync(secretsFile, 'utf8'));
const hydro = path.join(appHome, '.hydro');
fs.mkdirSync(hydro, { recursive: true, mode: 0o700 });

const mongoUrl = `mongodb://hydrouc_app:${encodeURIComponent(secrets.mongoApp)}@127.0.0.1:27017/hydrouc?directConnection=true&authSource=hydrouc`;
fs.writeFileSync(path.join(hydro, 'config.json'), `${JSON.stringify({ url: mongoUrl })}\n`, { mode: 0o600 });
fs.writeFileSync(
  path.join(hydro, 'addon.json'),
  `${JSON.stringify(['@hydrooj/ui-default', '/opt/hydrouc/releases/current/app/addons/hydrouc-site'])}\n`,
  { mode: 0o600 },
);

const template = fs.readFileSync(path.join(deployDirectory, 'config/judge.yaml.template'), 'utf8');
const rendered = template
  .replaceAll('__HYDROJUDGE_ACCOUNT__', 'hydrouc-judge')
  .replaceAll('__HYDROJUDGE_PASSWORD__', secrets.hydroJudge);
fs.writeFileSync(judgeConfig, rendered, { mode: 0o600 });
