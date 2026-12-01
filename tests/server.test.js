const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { Duplex } = require('node:stream');
const { PrismaClient } = require('@prisma/client');
const { createApp, getCallbackValue, formatPhoneNumber } = require('../server');

const TEST_PREFIX = `ws_CO_TEST_${Date.now()}_`;
let counter = 0;

function nextCheckoutId() {
  counter += 1;
  return `${TEST_PREFIX}${counter}`;
}

/**
 * Dispatch an HTTP request directly through Express without binding a TCP port.
 */
function invokeApp(app, method, url, body) {
  return new Promise((resolve, reject) => {
    const payload = body !== undefined ? Buffer.from(JSON.stringify(body)) : null;
    const socket = new Duplex({
      read() {},
      write(_chunk, _encoding, cb) {
        cb();
      },
    });
    socket.remoteAddress = '127.0.0.1';

    const req = new http.IncomingMessage(socket);
    req.method = method;
    req.url = url;
    req.headers = { host: 'localhost' };
    if (payload) {
      req.headers['content-type'] = 'application/json';
      req.headers['content-length'] = String(payload.length);
    }

    const res = new http.ServerResponse(req);
    const chunks = [];
    const origWrite = res.write.bind(res);
    const origEnd = res.end.bind(res);

    res.write = (chunk, encoding, cb) => {
      if (chunk) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, encoding));
      return origWrite(chunk, encoding, cb);
    };
    res.end = (chunk, encoding, cb) => {
      if (chunk) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, encoding));
      const raw = Buffer.concat(chunks).toString('utf8');
      let json = null;
      try {
        json = raw ? JSON.parse(raw) : null;
      } catch {
        json = null;
      }
      resolve({ status: res.statusCode, body: json, raw });
      return origEnd(chunk, encoding, cb);
    };

    res.on('error', reject);
    app.handle(req, res, (err) => {
      if (err) reject(err);
    });

    if (payload) {
      req.push(payload);
    }
    req.push(null);
  });
}

async function pollUntil(fn, timeoutMs = 2000, intervalMs = 25) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const result = await fn();
    if (result) return result;
    await new Promise((r) => setTimeout(r, intervalMs));
  }
  throw new Error('Timed out waiting for async callback processing');
}

test('helper: getCallbackValue extracts values and handles missing entries', () => {
  const metadata = {
    Item: [
      { Name: 'Amount', Value: 1 },
      { Name: 'MpesaReceiptNumber', Value: 'SHK4G7Y8DR' },
      { Name: 'Balance' },
      { Name: 'TransactionDate', Value: 20260503143055 },
      { Name: 'PhoneNumber', Value: 254708374149 },
    ],
  };

  assert.equal(getCallbackValue(metadata, 'Amount'), 1);
  assert.equal(getCallbackValue(metadata, 'MpesaReceiptNumber'), 'SHK4G7Y8DR');
  assert.equal(getCallbackValue(metadata, 'Balance'), null);
  assert.equal(getCallbackValue(metadata, 'MissingField'), null);
  assert.equal(getCallbackValue(null, 'Amount'), null);
});

test('helper: formatPhoneNumber normalizes Kenyan numbers', () => {
  assert.equal(formatPhoneNumber('0708374149'), '254708374149');
  assert.equal(formatPhoneNumber('+254708374149'), '254708374149');
  assert.equal(formatPhoneNumber('254112345678'), '254112345678');
  assert.equal(formatPhoneNumber('12345'), null);
});

test('PayLink API end-to-end flow with Prisma SQLite', async (t) => {
  const prisma = new PrismaClient();
  const { app } = createApp({
    prisma,
    initiateSTKPush: async () => ({
      MerchantRequestID: `29115-34620561-${counter + 1}`,
      CheckoutRequestID: nextCheckoutId(),
      ResponseCode: '0',
      ResponseDescription: 'Success. Request accepted for processing',
      CustomerMessage: 'Success. Request accepted for processing',
    }),
  });

  t.after(async () => {
    await prisma.payment.deleteMany({
      where: {
        checkoutRequestId: { startsWith: TEST_PREFIX },
      },
    });
    await prisma.$disconnect();
  });

  await t.test('GET /api/health returns ok status', async () => {
    const res = await invokeApp(app, 'GET', '/api/health');
    assert.equal(res.status, 200);
    assert.equal(res.body.status, 'ok');
    assert.equal(typeof res.body.mpesa_configured, 'boolean');
  });

  await t.test('POST /api/mpesa/stkpush validates input', async () => {
    const missingPhone = await invokeApp(app, 'POST', '/api/mpesa/stkpush', { amount: 10 });
    assert.equal(missingPhone.status, 400);

    const badAmount = await invokeApp(app, 'POST', '/api/mpesa/stkpush', {
      phoneNumber: '254708374149',
      amount: 0,
    });
    assert.equal(badAmount.status, 400);

    const badPhone = await invokeApp(app, 'POST', '/api/mpesa/stkpush', {
      phoneNumber: '99999',
      amount: 10,
    });
    assert.equal(badPhone.status, 400);
  });

  await t.test('Successful STK Push -> Callback (ResultCode 0) -> completed payment', async () => {
    const stkRes = await invokeApp(app, 'POST', '/api/mpesa/stkpush', {
      phoneNumber: '0708374149',
      amount: 1,
      accountReference: 'TestPay',
      transactionDesc: 'Test payment',
    });
    assert.equal(stkRes.status, 200);
    assert.equal(stkRes.body.success, true);
    const { paymentId, checkoutRequestId } = stkRes.body.data;
    assert.ok(paymentId);
    assert.ok(checkoutRequestId.startsWith(TEST_PREFIX));

    const cbRes = await invokeApp(app, 'POST', '/api/mpesa/callback', {
      Body: {
        stkCallback: {
          MerchantRequestID: '29115-34620561-1',
          CheckoutRequestID: checkoutRequestId,
          ResultCode: 0,
          ResultDesc: 'The service request is processed successfully.',
          CallbackMetadata: {
            Item: [
              { Name: 'Amount', Value: 1 },
              { Name: 'MpesaReceiptNumber', Value: 'SHK4G7Y8DR' },
              { Name: 'Balance' },
              { Name: 'TransactionDate', Value: 20260503143055 },
              { Name: 'PhoneNumber', Value: 254708374149 },
            ],
          },
        },
      },
    });
    assert.equal(cbRes.status, 200);
    assert.deepEqual(cbRes.body, { ResultCode: 0, ResultDesc: 'Accepted' });

    const payment = await pollUntil(async () => {
      const r = await invokeApp(app, 'GET', `/api/payments/${paymentId}`);
      return r.body.data.status === 'completed' ? r.body.data : null;
    });

    assert.equal(payment.phoneNumber, '254708374149');
    assert.equal(payment.amount, 1);
    assert.equal(payment.resultCode, 0);
    assert.equal(payment.mpesaReceiptNumber, 'SHK4G7Y8DR');
    assert.equal(payment.transactionDate, '20260503143055');
  });

  await t.test('Cancelled callback (ResultCode 1032) updates status to cancelled', async () => {
    const stkRes = await invokeApp(app, 'POST', '/api/mpesa/stkpush', {
      phoneNumber: '+254708374149',
      amount: 50,
    });
    const { paymentId, checkoutRequestId } = stkRes.body.data;

    const cbRes = await invokeApp(app, 'POST', '/api/mpesa/callback', {
      Body: {
        stkCallback: {
          MerchantRequestID: '29115-34620561-2',
          CheckoutRequestID: checkoutRequestId,
          ResultCode: 1032,
          ResultDesc: 'Request cancelled by user.',
        },
      },
    });
    assert.equal(cbRes.status, 200);

    const payment = await pollUntil(async () => {
      const r = await invokeApp(app, 'GET', `/api/payments/${paymentId}`);
      return r.body.data.status === 'cancelled' ? r.body.data : null;
    });

    assert.equal(payment.resultCode, 1032);
    assert.equal(payment.resultDesc, 'Request cancelled by user.');
  });

  await t.test('Failed callback (non-zero, non-1032) updates status to failed', async () => {
    const stkRes = await invokeApp(app, 'POST', '/api/mpesa/stkpush', {
      phoneNumber: '254708374149',
      amount: 100,
    });
    const { paymentId, checkoutRequestId } = stkRes.body.data;

    const cbRes = await invokeApp(app, 'POST', '/api/mpesa/callback', {
      Body: {
        stkCallback: {
          MerchantRequestID: '29115-34620561-3',
          CheckoutRequestID: checkoutRequestId,
          ResultCode: 1,
          ResultDesc: 'The balance is insufficient for the transaction.',
        },
      },
    });
    assert.equal(cbRes.status, 200);

    const payment = await pollUntil(async () => {
      const r = await invokeApp(app, 'GET', `/api/payments/${paymentId}`);
      return r.body.data.status === 'failed' ? r.body.data : null;
    });

    assert.equal(payment.resultCode, 1);
  });

  await t.test('Callback handles unknown CheckoutRequestID and malformed payload safely', async () => {
    const unknownRes = await invokeApp(app, 'POST', '/api/mpesa/callback', {
      Body: {
        stkCallback: {
          CheckoutRequestID: 'ws_CO_NONEXISTENT_999',
          ResultCode: 0,
          ResultDesc: 'Success',
        },
      },
    });
    assert.equal(unknownRes.status, 200);

    const malformedRes = await invokeApp(app, 'POST', '/api/mpesa/callback', {
      unexpected: true,
    });
    assert.equal(malformedRes.status, 200);
  });

  await t.test('GET /api/payments lists payments and GET /api/payments/:id returns 404 when missing', async () => {
    const listRes = await invokeApp(app, 'GET', '/api/payments');
    assert.equal(listRes.status, 200);
    assert.equal(listRes.body.success, true);
    assert.ok(Array.isArray(listRes.body.data));
    assert.ok(listRes.body.data.length >= 3);

    const notFoundRes = await invokeApp(app, 'GET', '/api/payments/nonexistent-id-123');
    assert.equal(notFoundRes.status, 404);
  });
});
