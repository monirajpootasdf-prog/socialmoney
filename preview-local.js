'use strict';

const crypto = require('node:crypto');
const { createMemoryStore } = require('./database');
const { createApp } = require('./server');

const host = '127.0.0.1';
const port = Number(process.env.PREVIEW_PORT || 3001);
const adminMobile = process.env.PREVIEW_ADMIN_MOBILE || '9000000000';
const adminPassword = process.env.PREVIEW_ADMIN_PASSWORD || `Preview-${crypto.randomBytes(24).toString('hex')}!`;

if (!Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error('PREVIEW_PORT must be a valid TCP port.');
}

createApp({
  db: createMemoryStore(),
  adminMobile,
  adminPassword
}).then(({ app }) => {
  app.listen(port, host, () => {
    console.log(`Local in-memory preview ready at http://${host}:${port}/`);
    console.log(`Temporary admin login: ${adminMobile}`);
    if (!process.env.PREVIEW_ADMIN_PASSWORD) console.log(`Temporary admin password: ${adminPassword}`);
    console.log('Preview data is temporary and resets when the process stops.');
  });
}).catch(error => {
  console.error('Local preview startup failed:', error);
  process.exitCode = 1;
});
