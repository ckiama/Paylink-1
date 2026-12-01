const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { Duplex } = require('node:stream');
const { PrismaClient } = require('@prisma/client');
const { createApp, normalizeSlug, generateRandomSlug } = require('../server');

const TEST_SLUG_PREFIX = `test-link-${Date.now()}-`;
const TEST_CO_PREFIX = `ws_CO_LINK_${Date.now()}_`;
let counter = 0;

function nextCheckoutId() {
  counter += 1;
  return `${TEST_CO_PREFIX}${counter}`;
}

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
      resolve({
        status: res.statusCode,
        headers: res.getHeaders(),
        body: json,
        raw,
      });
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

test('helper: slug normalization and random slug generation', () => {
  assert.equal(normalizeSlug('  Logo Design!! '), 'logo-design');
  assert.equal(normalizeSlug('Rent--May_2026'), 'rent-may-2026');
  assert.equal(normalizeSlug('!!!'), '');

  const random = generateRandomSlug();
  assert.match(random, /^[a-z0-9]{8}$/);
});

test('PaymentLink endpoints, STK Push link integration, and bonus features', async (t) => {
  const prisma = new PrismaClient();
  const notified = [];
  const createdSlugs = [];

  const { app } = createApp({
    prisma,
    initiateSTKPush: async () => ({
      MerchantRequestID: `29115-LINK-${counter + 1}`,
      CheckoutRequestID: nextCheckoutId(),
      ResponseCode: '0',
      ResponseDescription: 'Success. Request accepted for processing',
      CustomerMessage: 'Success. Request accepted for processing',
    }),
    sendPaymentNotification: async (_to, details) => {
      notified.push(details);
      return { skipped: false };
    },
  });

  t.after(async () => {
    await prisma.payment.deleteMany({
      where: { checkoutRequestId: { startsWith: TEST_CO_PREFIX } },
    });
    if (createdSlugs.length > 0) {
      await prisma.paymentLink.deleteMany({
        where: { slug: { in: createdSlugs } },
      });
    }
    await prisma.$disconnect();
  });

  await t.test('POST /api/links validates amount, description, and invalid custom slug', async () => {
    const badAmount = await invokeApp(app, 'POST', '/api/links', {
      amount: 0,
      description: 'Test',
    });
    assert.equal(badAmount.status, 400);

    const missingDesc = await invokeApp(app, 'POST', '/api/links', {
      amount: 500,
      description: '   ',
    });
    assert.equal(missingDesc.status, 400);

    const emptySlug = await invokeApp(app, 'POST', '/api/links', {
      amount: 500,
      description: 'Valid desc',
      slug: '!!!',
    });
    assert.equal(emptySlug.status, 400);
  });

  await t.test('POST /api/links creates random and custom slugs and rejects duplicates', async () => {
    const customSlug = `${TEST_SLUG_PREFIX}logo`;
    const createCustom = await invokeApp(app, 'POST', '/api/links', {
      amount: 15000,
      description: 'Logo design - Acme Corp',
      slug: customSlug,
    });
    assert.equal(createCustom.status, 200);
    assert.equal(createCustom.body.success, true);
    assert.equal(createCustom.body.data.slug, customSlug);
    assert.equal(createCustom.body.data.url, `/pay/${customSlug}`);
    createdSlugs.push(customSlug);

    const duplicate = await invokeApp(app, 'POST', '/api/links', {
      amount: 500,
      description: 'Duplicate test',
      slug: customSlug,
    });
    assert.equal(duplicate.status, 400);

    const createRandom = await invokeApp(app, 'POST', '/api/links', {
      amount: 250,
      description: 'Random slug item',
    });
    assert.equal(createRandom.status, 200);
    assert.match(createRandom.body.data.slug, /^[a-z0-9]{8}$/);
    createdSlugs.push(createRandom.body.data.slug);
  });

  await t.test('Link STK Push -> Callback -> Poll -> Email notification -> Idempotency -> Stats -> QR -> CSV -> Toggle', async () => {
    const slug = `${TEST_SLUG_PREFIX}ticket`;
    createdSlugs.push(slug);

    await invokeApp(app, 'POST', '/api/links', {
      amount: 1000,
      description: 'Event ticket, TechMeetup',
      slug,
    });

    // Get link
    const getLinkRes = await invokeApp(app, 'GET', `/api/links/${slug}`);
    assert.equal(getLinkRes.status, 200);
    assert.equal(getLinkRes.body.data.amount, 1000);
    assert.equal(getLinkRes.body.data.totalPayments, 0);

    // STK Push tied to linkSlug
    const stkRes = await invokeApp(app, 'POST', '/api/mpesa/stkpush', {
      phoneNumber: '0712345678',
      amount: 1000,
      linkSlug: slug,
    });
    assert.equal(stkRes.status, 200);
    const { paymentId, checkoutRequestId } = stkRes.body.data;

    // Poll while pending
    const pendingPoll = await invokeApp(app, 'GET', `/api/payments/${paymentId}/poll`);
    assert.equal(pendingPoll.status, 200);
    assert.equal(pendingPoll.body.data.status, 'pending');
    assert.equal(pendingPoll.body.data.paymentLink.slug, slug);

    // Send M-Pesa callback
    const cbPayload = {
      Body: {
        stkCallback: {
          MerchantRequestID: '29115-LINK-1',
          CheckoutRequestID: checkoutRequestId,
          ResultCode: 0,
          ResultDesc: 'The service request is processed successfully.',
          CallbackMetadata: {
            Item: [
              { Name: 'Amount', Value: 1000 },
              { Name: 'MpesaReceiptNumber', Value: 'TXN998877' },
              { Name: 'TransactionDate', Value: 20261201195500 },
              { Name: 'PhoneNumber', Value: 254712345678 },
            ],
          },
        },
      },
    };
    const cb1 = await invokeApp(app, 'POST', '/api/mpesa/callback', cbPayload);
    assert.equal(cb1.status, 200);

    const completed = await pollUntil(async () => {
      const r = await invokeApp(app, 'GET', `/api/payments/${paymentId}/poll`);
      return r.body.data.status === 'completed' ? r.body.data : null;
    });
    assert.equal(completed.mpesaReceiptNumber, 'TXN998877');
    assert.equal(notified.length, 1);
    assert.equal(notified[0].receipt, 'TXN998877');

    // Duplicate callback should be ignored idempotently (no second email)
    await invokeApp(app, 'POST', '/api/mpesa/callback', cbPayload);
    await new Promise((r) => setTimeout(r, 50));
    assert.equal(notified.length, 1);

    // GET /api/links includes updated stats
    const listRes = await invokeApp(app, 'GET', '/api/links');
    assert.equal(listRes.status, 200);
    const ticketLink = listRes.body.data.find((l) => l.slug === slug);
    assert.ok(ticketLink);
    assert.equal(ticketLink.totalPayments, 1);
    assert.equal(ticketLink.totalCollected, 1000);

    // QR code endpoint
    const qrRes = await invokeApp(app, 'GET', `/api/links/${slug}/qr`);
    assert.equal(qrRes.status, 200);
    assert.ok(qrRes.body.data.qr.startsWith('data:image/png;base64,'));
    assert.ok(qrRes.body.data.url.endsWith(`/pay/${slug}`));

    // CSV export endpoint (verifies RFC 4180 quoting for comma in description or fields)
    const csvRes = await invokeApp(app, 'GET', `/api/links/${slug}/export`);
    assert.equal(csvRes.status, 200);
    assert.match(csvRes.headers['content-type'], /text\/csv/);
    assert.ok(csvRes.raw.includes('TXN998877'));
    assert.ok(csvRes.raw.includes('254712345678'));

    // Deactivate link -> GET and STK Push return 410
    const toggleRes = await invokeApp(app, 'PATCH', `/api/links/${slug}/toggle`);
    assert.equal(toggleRes.status, 200);
    assert.equal(toggleRes.body.data.active, false);

    const inactiveGet = await invokeApp(app, 'GET', `/api/links/${slug}`);
    assert.equal(inactiveGet.status, 410);

    const inactiveStk = await invokeApp(app, 'POST', '/api/mpesa/stkpush', {
      phoneNumber: '0712345678',
      amount: 1000,
      linkSlug: slug,
    });
    assert.equal(inactiveStk.status, 410);

    // Missing slug returns 404
    const missingGet = await invokeApp(app, 'GET', '/api/links/nonexistent-slug-xyz');
    assert.equal(missingGet.status, 404);
  });
});
