'use strict';

const createDebug = require('debug');
const { ProxyAgent } = require('proxy-agent');

const debug = createDebug('superagent-proxy');

module.exports = setup;

function setup(superagent, uri) {
  if (superagent.Request) {
    superagent.Request.prototype.proxy = proxy;
    return superagent;
  }
  return proxy.call(superagent, uri);
}

function proxy(uri) {
  debug('Request#proxy(%o)', uri);
  setupUrl(this);

  this.agent(new ProxyAgent({
    getProxyForUrl: () => uri,
  }));
  this._proxyUri = uri;
  return this;
}

function setupUrl(req) {
  const descriptor = Object.getOwnPropertyDescriptor(req, 'url');
  if (descriptor?.get === getUrl && descriptor?.set === setUrl) return;

  req._url = req.url;
  delete descriptor.value;
  delete descriptor.writable;
  Object.defineProperty(req, 'url', {
    ...descriptor,
    get: getUrl,
    set: setUrl,
  });
}

function getUrl() {
  return this._url;
}

function setUrl(value) {
  this._url = value;
  proxy.call(this, this._proxyUri);
}
