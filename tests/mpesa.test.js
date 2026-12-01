const test = require('node:test');
const assert = require('node:assert/strict');
const { getBaseUrl, getTimestamp, getAccessToken, initiateSTKPush } = require('../mpesa');

test('mpesa: getTimestamp returns 14-digit YYYYMMDDHHmmss format', () => {
  const sample = new Date(2026, 4, 3, 14, 30, 55); // 2026-05-03 14:30:55
  assert.equal(getTimestamp(sample), '20260503143055');
});

test('mpesa: getBaseUrl switches between sandbox and production', () => {
  const prevEnv = process.env.MPESA_ENV;
  try {
    process.env.MPESA_ENV = 'sandbox';
    assert.equal(getBaseUrl(), 'https://sandbox.safaricom.co.ke');
    process.env.MPESA_ENV = 'production';
    assert.equal(getBaseUrl(), 'https://api.safaricom.co.ke');
  } finally {
    process.env.MPESA_ENV = prevEnv;
  }
});

test('mpesa: getAccessToken and initiateSTKPush build valid Daraja requests', async (t) => {
  const prev = {
    MPESA_ENV: process.env.MPESA_ENV,
    MPESA_CONSUMER_KEY: process.env.MPESA_CONSUMER_KEY,
    MPESA_CONSUMER_SECRET: process.env.MPESA_CONSUMER_SECRET,
    MPESA_SHORTCODE: process.env.MPESA_SHORTCODE,
    MPESA_PASSKEY: process.env.MPESA_PASSKEY,
    MPESA_CALLBACK_URL: process.env.MPESA_CALLBACK_URL,
  };
  const origFetch = global.fetch;

  t.after(() => {
    Object.assign(process.env, prev);
    global.fetch = origFetch;
  });

  process.env.MPESA_ENV = 'sandbox';
  process.env.MPESA_CONSUMER_KEY = 'test-key';
  process.env.MPESA_CONSUMER_SECRET = 'test-secret';
  process.env.MPESA_SHORTCODE = '174379';
  process.env.MPESA_PASSKEY = 'test-passkey';
  process.env.MPESA_CALLBACK_URL = 'https://example.ngrok-free.app/api/mpesa/callback';

  const calls = [];
  global.fetch = async (url, init) => {
    calls.push({ url, init });
    if (url.includes('/oauth/v1/generate')) {
      return {
        ok: true,
        statusText: 'OK',
        json: async () => ({ access_token: 'mock-access-token' }),
      };
    }
    return {
      ok: true,
      statusText: 'OK',
      json: async () => ({
        MerchantRequestID: '29115-34620561-1',
        CheckoutRequestID: 'ws_CO_DMZ_123456789',
        ResponseCode: '0',
        ResponseDescription: 'Success. Request accepted for processing',
      }),
    };
  };

  const token = await getAccessToken();
  assert.equal(token, 'mock-access-token');

  const result = await initiateSTKPush('254708374149', 1, 'TestPay', 'Test payment');
  assert.equal(result.CheckoutRequestID, 'ws_CO_DMZ_123456789');

  const stkCall = calls.find((c) => c.url.includes('/mpesa/stkpush/v1/processrequest'));
  assert.ok(stkCall);
  assert.equal(stkCall.init.headers.Authorization, 'Bearer mock-access-token');
  const sentBody = JSON.parse(stkCall.init.body);
  assert.equal(sentBody.BusinessShortCode, '174379');
  assert.equal(sentBody.Amount, 1);
  assert.equal(sentBody.PhoneNumber, '254708374149');
  assert.equal(sentBody.CallBackURL, 'https://example.ngrok-free.app/api/mpesa/callback');
  assert.equal(sentBody.AccountReference, 'TestPay');
});
