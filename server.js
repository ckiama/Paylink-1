const path = require('path');
const fs = require('fs');
const express = require('express');
const cors = require('cors');
const QRCode = require('qrcode');
const { PrismaClient } = require('@prisma/client');
require('dotenv').config();

const { initiateSTKPush } = require('./mpesa');
const { sendPaymentNotification } = require('./email');

/**
 * Extract a named value from Safaricom CallbackMetadata.Item array.
 */
function getCallbackValue(metadata, name) {
  if (!metadata || !Array.isArray(metadata.Item)) {
    return null;
  }
  const item = metadata.Item.find((entry) => entry.Name === name);
  return item && item.Value !== undefined ? item.Value : null;
}

/**
 * Normalize Kenyan phone numbers (07..., 01..., +254...) to 254XXXXXXXXX.
 * Returns null when invalid.
 */
function formatPhoneNumber(phoneNumber) {
  let formatted = String(phoneNumber || '').trim();
  if (formatted.startsWith('0')) {
    formatted = '254' + formatted.substring(1);
  }
  if (formatted.startsWith('+')) {
    formatted = formatted.substring(1);
  }
  return /^254[17]\d{8}$/.test(formatted) ? formatted : null;
}

/**
 * Generate a random alphanumeric lowercase slug.
 */
function generateRandomSlug(length = 8) {
  const chars = 'abcdefghijklmnopqrstuvwxyz0123456789';
  let slug = '';
  for (let i = 0; i < length; i++) {
    slug += chars.charAt(Math.floor(Math.random() * chars.length));
  }
  return slug;
}

/**
 * Normalize a user-provided slug to lowercase letters, numbers, and single dashes.
 */
function normalizeSlug(raw) {
  return String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-]/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
}

/**
 * Escape a single CSV field according to RFC 4180.
 */
function escapeCsvField(value) {
  const str = value === null || value === undefined ? '' : String(value);
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

/**
 * Build the Express application with optional dependency overrides for testing.
 */
function createApp(options = {}) {
  const prisma = options.prisma || new PrismaClient();
  const sendSTKPush = options.initiateSTKPush || initiateSTKPush;
  const notifyPayment = options.sendPaymentNotification || sendPaymentNotification;

  const app = express();
  app.use(cors());
  app.use(express.json());

  // Health check
  app.get('/api/health', (req, res) => {
    res.json({
      status: 'ok',
      mpesa_configured:
        !!process.env.MPESA_CONSUMER_KEY && !!process.env.MPESA_CONSUMER_SECRET,
      environment: process.env.MPESA_ENV || 'not set',
    });
  });

  // Create a payment link
  app.post('/api/links', async (req, res) => {
    try {
      const { amount, description, slug } = req.body || {};
      const parsedAmount = Number(amount);

      if (!amount || Number.isNaN(parsedAmount) || parsedAmount < 1) {
        return res.status(400).json({
          success: false,
          error: 'Amount must be at least 1 KES.',
        });
      }

      if (!description || String(description).trim().length === 0) {
        return res.status(400).json({
          success: false,
          error: 'Description is required.',
        });
      }

      const hasCustomSlug = slug !== undefined && slug !== null && String(slug).trim() !== '';
      let finalSlug = hasCustomSlug ? normalizeSlug(slug) : generateRandomSlug();

      if (!finalSlug) {
        return res.status(400).json({
          success: false,
          error: 'Invalid custom slug. Use letters, numbers, and dashes only.',
        });
      }

      if (hasCustomSlug) {
        const existing = await prisma.paymentLink.findUnique({
          where: { slug: finalSlug },
        });
        if (existing) {
          return res.status(400).json({
            success: false,
            error: `The slug "${finalSlug}" is already taken. Try a different one.`,
          });
        }
      } else {
        // Retry random slug generation on unlikely collision
        for (let attempt = 0; attempt < 5; attempt++) {
          const existing = await prisma.paymentLink.findUnique({
            where: { slug: finalSlug },
          });
          if (!existing) break;
          finalSlug = generateRandomSlug();
        }
      }

      const link = await prisma.paymentLink.create({
        data: {
          slug: finalSlug,
          amount: parseFloat(parsedAmount),
          description: String(description).trim(),
        },
      });

      res.json({
        success: true,
        data: {
          id: link.id,
          slug: link.slug,
          amount: link.amount,
          description: link.description,
          active: link.active,
          url: `/pay/${link.slug}`,
          createdAt: link.createdAt,
        },
      });
    } catch (error) {
      res.status(500).json({ success: false, error: error.message });
    }
  });

  // List all payment links with stats
  app.get('/api/links', async (req, res) => {
    try {
      const links = await prisma.paymentLink.findMany({
        include: {
          _count: {
            select: { payments: true },
          },
          payments: {
            where: { status: 'completed' },
            select: { amount: true },
          },
        },
        orderBy: { createdAt: 'desc' },
      });

      const data = links.map((link) => ({
        id: link.id,
        slug: link.slug,
        amount: link.amount,
        description: link.description,
        active: link.active,
        totalPayments: link._count.payments,
        completedPayments: link.payments.length,
        totalCollected: link.payments.reduce((sum, p) => sum + p.amount, 0),
        url: `/pay/${link.slug}`,
        createdAt: link.createdAt,
      }));

      res.json({ success: true, data });
    } catch (error) {
      res.status(500).json({ success: false, error: error.message });
    }
  });

  // Get a payment link by slug
  app.get('/api/links/:slug', async (req, res) => {
    try {
      const link = await prisma.paymentLink.findUnique({
        where: { slug: req.params.slug },
        include: {
          payments: {
            where: { status: 'completed' },
            select: { amount: true, createdAt: true },
          },
        },
      });

      if (!link) {
        return res.status(404).json({
          success: false,
          error: 'Payment link not found.',
        });
      }

      if (!link.active) {
        return res.status(410).json({
          success: false,
          error: 'This payment link is no longer active.',
        });
      }

      res.json({
        success: true,
        data: {
          id: link.id,
          slug: link.slug,
          amount: link.amount,
          description: link.description,
          active: link.active,
          totalPayments: link.payments.length,
        },
      });
    } catch (error) {
      res.status(500).json({ success: false, error: error.message });
    }
  });

  // Toggle payment link active state (deactivation / reactivation)
  app.patch('/api/links/:slug/toggle', async (req, res) => {
    try {
      const link = await prisma.paymentLink.findUnique({
        where: { slug: req.params.slug },
      });

      if (!link) {
        return res.status(404).json({
          success: false,
          error: 'Payment link not found.',
        });
      }

      const nextActive =
        typeof req.body?.active === 'boolean' ? req.body.active : !link.active;

      const updated = await prisma.paymentLink.update({
        where: { slug: req.params.slug },
        data: { active: nextActive },
      });

      res.json({
        success: true,
        data: {
          id: updated.id,
          slug: updated.slug,
          active: updated.active,
        },
      });
    } catch (error) {
      res.status(500).json({ success: false, error: error.message });
    }
  });

  // Generate QR code for a payment link
  app.get('/api/links/:slug/qr', async (req, res) => {
    try {
      const link = await prisma.paymentLink.findUnique({
        where: { slug: req.params.slug },
      });

      if (!link) {
        return res.status(404).json({
          success: false,
          error: 'Payment link not found.',
        });
      }

      const baseUrl = process.env.APP_URL || 'http://localhost:5173';
      const url = `${baseUrl.replace(/\/$/, '')}/pay/${link.slug}`;
      const qrDataUrl = await QRCode.toDataURL(url, { width: 300, margin: 2 });

      res.json({ success: true, data: { qr: qrDataUrl, url } });
    } catch (error) {
      res.status(500).json({ success: false, error: error.message });
    }
  });

  // Export payments for a specific link as CSV
  app.get('/api/links/:slug/export', async (req, res) => {
    try {
      const link = await prisma.paymentLink.findUnique({
        where: { slug: req.params.slug },
        include: {
          payments: {
            orderBy: { createdAt: 'desc' },
          },
        },
      });

      if (!link) {
        return res.status(404).json({
          success: false,
          error: 'Payment link not found.',
        });
      }

      const headers = [
        'Payment ID',
        'Created At',
        'Phone Number',
        'Amount (KES)',
        'Status',
        'M-Pesa Receipt',
        'Result Description',
      ];

      const rows = link.payments.map((p) => [
        p.id,
        p.createdAt.toISOString(),
        p.phoneNumber,
        p.amount,
        p.status,
        p.mpesaReceiptNumber || '',
        p.resultDesc || '',
      ]);

      const csv = [headers, ...rows]
        .map((row) => row.map(escapeCsvField).join(','))
        .join('\r\n');

      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="payments-${link.slug}.csv"`
      );
      res.send(csv);
    } catch (error) {
      res.status(500).json({ success: false, error: error.message });
    }
  });

  // Initiate STK Push (optionally linked to a PaymentLink)
  app.post('/api/mpesa/stkpush', async (req, res) => {
    try {
      const { phoneNumber, amount, accountReference, transactionDesc, linkSlug } =
        req.body || {};

      if (!phoneNumber) {
        return res
          .status(400)
          .json({ success: false, error: 'Phone number is required.' });
      }
      const parsedAmount = Number(amount);
      if (!amount || Number.isNaN(parsedAmount) || parsedAmount < 1) {
        return res
          .status(400)
          .json({ success: false, error: 'Amount must be at least 1 KES.' });
      }

      const formattedPhone = formatPhoneNumber(phoneNumber);
      if (!formattedPhone) {
        return res.status(400).json({
          success: false,
          error: 'Invalid phone number. Use 07XXXXXXXX, 01XXXXXXXX, or 254XXXXXXXXX.',
        });
      }

      let paymentLinkId = null;
      let resolvedRef = accountReference || 'PayLink';
      let resolvedDesc = transactionDesc || 'Payment';

      if (linkSlug) {
        const link = await prisma.paymentLink.findUnique({
          where: { slug: linkSlug },
        });
        if (!link) {
          return res.status(404).json({
            success: false,
            error: 'Payment link not found.',
          });
        }
        if (!link.active) {
          return res.status(410).json({
            success: false,
            error: 'This payment link is no longer active.',
          });
        }
        paymentLinkId = link.id;
        if (!accountReference) {
          resolvedRef = link.slug.slice(0, 12) || 'PayLink';
        }
        if (!transactionDesc) {
          resolvedDesc = link.description.slice(0, 60);
        }
      }

      const result = await sendSTKPush(
        formattedPhone,
        parsedAmount,
        resolvedRef,
        resolvedDesc
      );

      const payment = await prisma.payment.create({
        data: {
          checkoutRequestId: result.CheckoutRequestID,
          merchantRequestId: result.MerchantRequestID,
          phoneNumber: formattedPhone,
          amount: parsedAmount,
          accountReference: resolvedRef,
          transactionDesc: resolvedDesc,
          status: 'pending',
          paymentLinkId,
        },
      });

      res.json({
        success: true,
        message: 'STK Push sent. Check your phone for the M-Pesa prompt.',
        data: {
          paymentId: payment.id,
          checkoutRequestId: result.CheckoutRequestID,
        },
      });
    } catch (error) {
      console.error('STK Push error:', error.message);
      res.status(500).json({ success: false, error: error.message });
    }
  });

  // M-Pesa callback endpoint
  app.post('/api/mpesa/callback', async (req, res) => {
    // Always respond 200 immediately so Safaricom does not retry
    res.status(200).json({ ResultCode: 0, ResultDesc: 'Accepted' });

    try {
      const stkCallback = req.body?.Body?.stkCallback;
      if (!stkCallback || !stkCallback.CheckoutRequestID) {
        console.warn('Received invalid M-Pesa callback payload');
        return;
      }

      const {
        CheckoutRequestID,
        ResultCode,
        ResultDesc,
        CallbackMetadata,
      } = stkCallback;

      console.log(`Callback received for ${CheckoutRequestID}: ResultCode=${ResultCode}`);

      const existing = await prisma.payment.findUnique({
        where: { checkoutRequestId: CheckoutRequestID },
        include: { paymentLink: true },
      });

      if (!existing) {
        console.warn(`No payment record found for CheckoutRequestID: ${CheckoutRequestID}`);
        return;
      }

      // Idempotency guard: ignore duplicate callbacks once finalized
      if (existing.status !== 'pending') {
        console.log(
          `Duplicate callback ignored for ${CheckoutRequestID} (already ${existing.status})`
        );
        return;
      }

      if (ResultCode === 0) {
        const receipt = getCallbackValue(CallbackMetadata, 'MpesaReceiptNumber');
        const transactionDate = getCallbackValue(CallbackMetadata, 'TransactionDate');

        await prisma.payment.update({
          where: { checkoutRequestId: CheckoutRequestID },
          data: {
            status: 'completed',
            resultCode: ResultCode,
            resultDesc: ResultDesc,
            mpesaReceiptNumber: receipt ? String(receipt) : null,
            transactionDate: transactionDate != null ? String(transactionDate) : null,
          },
        });

        console.log(`Payment ${CheckoutRequestID} completed. Receipt: ${receipt}`);

        // Optional confirmation email notification
        try {
          await notifyPayment(null, {
            amount: existing.amount,
            receipt: receipt ? String(receipt) : 'N/A',
            phone: existing.phoneNumber,
            description:
              existing.paymentLink?.description || existing.transactionDesc || 'Payment',
          });
        } catch (emailErr) {
          console.error('Failed to send payment notification email:', emailErr.message);
        }
      } else {
        const status = ResultCode === 1032 ? 'cancelled' : 'failed';

        await prisma.payment.update({
          where: { checkoutRequestId: CheckoutRequestID },
          data: {
            status,
            resultCode: ResultCode,
            resultDesc: ResultDesc,
          },
        });

        console.log(`Payment ${CheckoutRequestID} ${status}: ${ResultDesc}`);
      }
    } catch (error) {
      console.error('Error processing callback:', error.message);
      // Do not throw -- 200 response was already sent
    }
  });

  // Shared handler for polling/reading a single payment
  async function handleGetPayment(req, res) {
    try {
      const payment = await prisma.payment.findUnique({
        where: { id: req.params.id },
        include: {
          paymentLink: {
            select: { slug: true, description: true },
          },
        },
      });

      if (!payment) {
        return res.status(404).json({ success: false, error: 'Payment not found' });
      }

      res.json({ success: true, data: payment });
    } catch (error) {
      res.status(500).json({ success: false, error: error.message });
    }
  }

  app.get('/api/payments/:id/poll', handleGetPayment);
  app.get('/api/payments/:id', handleGetPayment);

  // List all payments (optionally filtered by linkSlug)
  app.get('/api/payments', async (req, res) => {
    try {
      const { linkSlug } = req.query || {};
      const where = linkSlug ? { paymentLink: { slug: String(linkSlug) } } : undefined;

      const payments = await prisma.payment.findMany({
        where,
        include: {
          paymentLink: {
            select: { slug: true, description: true },
          },
        },
        orderBy: { createdAt: 'desc' },
      });

      res.json({ success: true, data: payments });
    } catch (error) {
      res.status(500).json({ success: false, error: error.message });
    }
  });

  // Serve built React frontend in production if client/dist exists
  const clientDistPath = path.join(__dirname, 'client', 'dist');
  if (fs.existsSync(clientDistPath)) {
    app.use(express.static(clientDistPath));
    app.get(/^\/(?!api\/).*/, (req, res) => {
      res.sendFile(path.join(clientDistPath, 'index.html'));
    });
  }

  return { app, prisma };
}

if (require.main === module) {
  const { app, prisma } = createApp();
  const PORT = process.env.PORT || 3000;
  const server = app.listen(PORT, () => {
    console.log(`Server running on http://localhost:${PORT}`);
  });

  const shutdown = async () => {
    server.close();
    await prisma.$disconnect();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

module.exports = {
  createApp,
  getCallbackValue,
  formatPhoneNumber,
  generateRandomSlug,
  normalizeSlug,
};
