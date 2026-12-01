const nodemailer = require('nodemailer');

/**
 * Create a Nodemailer transporter when email credentials are configured.
 */
function createTransporter() {
  const user = process.env.EMAIL_USER;
  const pass = process.env.EMAIL_APP_PASSWORD;

  if (!user || !pass) {
    return null;
  }

  return nodemailer.createTransport({
    service: process.env.EMAIL_SERVICE || 'gmail',
    auth: { user, pass },
  });
}

/**
 * Send a payment confirmation email to the link creator.
 * Silently no-ops if email credentials are not configured.
 */
async function sendPaymentNotification(to, paymentDetails) {
  const recipient = to || process.env.NOTIFY_EMAIL || process.env.EMAIL_USER;
  const transporter = createTransporter();

  if (!transporter || !recipient) {
    return { skipped: true };
  }

  const amountText = Number(paymentDetails.amount || 0).toLocaleString();
  const info = await transporter.sendMail({
    from: `"PayLink" <${process.env.EMAIL_USER}>`,
    to: recipient,
    subject: `Payment Received - KES ${amountText}`,
    html: `
      <h2>Payment Received</h2>
      <p>You received a payment of <strong>KES ${amountText}</strong>.</p>
      <p><strong>Receipt:</strong> ${paymentDetails.receipt || 'N/A'}</p>
      <p><strong>From:</strong> ${paymentDetails.phone || 'N/A'}</p>
      <p><strong>Description:</strong> ${paymentDetails.description || 'Payment'}</p>
    `,
  });

  return { skipped: false, messageId: info.messageId };
}

module.exports = {
  sendPaymentNotification,
};
