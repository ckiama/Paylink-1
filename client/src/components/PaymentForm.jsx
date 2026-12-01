import { useState, useEffect, useRef } from 'react';

const POLL_INTERVAL_MS = 2500;
const MAX_POLL_ATTEMPTS = 36; // 90 seconds

function formatDisplayPhone(phone) {
  const clean = String(phone || '').trim();
  if (clean.startsWith('0')) return '254' + clean.substring(1);
  if (clean.startsWith('+')) return clean.substring(1);
  return clean;
}

export default function PaymentForm({ amount, description, linkSlug }) {
  const [phoneNumber, setPhoneNumber] = useState('');
  const [stage, setStage] = useState('idle'); // idle | submitting | polling | completed | failed | cancelled | timeout
  const [error, setError] = useState('');
  const [payment, setPayment] = useState(null);
  const pollTimerRef = useRef(null);
  const attemptsRef = useRef(0);

  function stopPolling() {
    if (pollTimerRef.current) {
      clearTimeout(pollTimerRef.current);
      pollTimerRef.current = null;
    }
  }

  useEffect(() => {
    return () => stopPolling();
  }, []);

  async function pollStatus(paymentId) {
    attemptsRef.current += 1;
    try {
      const response = await fetch(`/api/payments/${paymentId}/poll`);
      const result = await response.json();

      if (result.success && result.data) {
        const current = result.data;
        if (current.status === 'completed') {
          setPayment(current);
          setStage('completed');
          return;
        }
        if (current.status === 'cancelled') {
          setPayment(current);
          setStage('cancelled');
          return;
        }
        if (current.status === 'failed') {
          setPayment(current);
          setStage('failed');
          return;
        }
      }
    } catch {
      // Transient network error while polling; continue retrying until timeout
    }

    if (attemptsRef.current >= MAX_POLL_ATTEMPTS) {
      setStage('timeout');
      return;
    }

    pollTimerRef.current = setTimeout(() => pollStatus(paymentId), POLL_INTERVAL_MS);
  }

  async function handleSubmit(e) {
    e.preventDefault();
    setError('');

    const normalized = formatDisplayPhone(phoneNumber);
    if (!/^254[17]\d{8}$/.test(normalized)) {
      setError('Enter a valid Kenyan M-Pesa number (e.g. 0712345678 or 254712345678).');
      return;
    }

    setStage('submitting');
    try {
      const response = await fetch('/api/mpesa/stkpush', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          phoneNumber: normalized,
          amount,
          accountReference: linkSlug ? linkSlug.slice(0, 12) : 'PayLink',
          transactionDesc: description,
          linkSlug,
        }),
      });

      const result = await response.json();
      if (!result.success) {
        setError(result.error || 'Could not initiate M-Pesa payment.');
        setStage('idle');
        return;
      }

      const { paymentId } = result.data;
      setPayment({ id: paymentId, phoneNumber: normalized, amount });
      attemptsRef.current = 0;
      setStage('polling');
      pollTimerRef.current = setTimeout(() => pollStatus(paymentId), POLL_INTERVAL_MS);
    } catch {
      setError('Network error while sending STK Push. Please try again.');
      setStage('idle');
    }
  }

  function handleRetry() {
    stopPolling();
    setError('');
    setPayment(null);
    setStage('idle');
  }

  return (
    <div className="bg-white rounded-2xl shadow-lg overflow-hidden">
      {/* Header */}
      <div className="bg-green-600 text-white px-6 py-5">
        <p className="text-xs uppercase tracking-wider text-green-100 font-semibold">
          M-Pesa Payment Request
        </p>
        <h1 className="text-xl font-bold mt-1">{description}</h1>
        <p className="text-3xl font-extrabold mt-3">
          KES {Number(amount).toLocaleString()}
        </p>
      </div>

      <div className="p-6">
        {stage === 'idle' || stage === 'submitting' ? (
          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label htmlFor="phone" className="block text-sm font-medium text-gray-700 mb-1">
                M-Pesa Phone Number
              </label>
              <input
                id="phone"
                type="tel"
                value={phoneNumber}
                onChange={(e) => setPhoneNumber(e.target.value)}
                placeholder="0712 345 678"
                disabled={stage === 'submitting'}
                className="w-full px-4 py-3 border border-gray-300 rounded-lg focus:ring-2 focus:ring-green-500 focus:border-green-500 outline-none disabled:bg-gray-50"
                required
              />
              <p className="text-xs text-gray-400 mt-1">
                Accepts 07XXXXXXXX, 01XXXXXXXX, +254..., or 254...
              </p>
            </div>

            {error && (
              <div className="bg-red-50 border border-red-200 text-red-700 px-4 py-3 rounded-lg text-sm">
                {error}
              </div>
            )}

            <button
              type="submit"
              disabled={stage === 'submitting'}
              className="w-full bg-green-600 text-white py-3.5 rounded-lg font-semibold hover:bg-green-700 transition-colors disabled:opacity-60 flex items-center justify-center gap-2 cursor-pointer"
            >
              {stage === 'submitting' ? (
                <>
                  <span className="w-4 h-4 border-2 border-white/40 border-t-white rounded-full animate-spin" />
                  Sending STK Push...
                </>
              ) : (
                `Pay KES ${Number(amount).toLocaleString()}`
              )}
            </button>
          </form>
        ) : stage === 'polling' ? (
          <div className="text-center py-6 space-y-4">
            <div className="w-12 h-12 mx-auto border-4 border-green-200 border-t-green-600 rounded-full animate-spin" />
            <div>
              <h2 className="text-lg font-bold text-gray-900">Check Your Phone</h2>
              <p className="text-sm text-gray-600 mt-1">
                An M-Pesa prompt for{' '}
                <span className="font-semibold">KES {Number(amount).toLocaleString()}</span> has
                been sent to <span className="font-mono">{payment?.phoneNumber}</span>.
              </p>
              <p className="text-xs text-gray-400 mt-2">
                Enter your M-Pesa PIN to complete the payment...
              </p>
            </div>
            <button
              type="button"
              onClick={handleRetry}
              className="text-sm text-gray-500 hover:text-gray-700 underline cursor-pointer"
            >
              Cancel and use another number
            </button>
          </div>
        ) : stage === 'completed' ? (
          <div className="text-center py-4 space-y-4">
            <div className="w-14 h-14 mx-auto rounded-full bg-green-100 text-green-600 flex items-center justify-center">
              <svg className="w-8 h-8" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth="2.5"
                  d="M5 13l4 4L19 7"
                />
              </svg>
            </div>
            <div>
              <h2 className="text-xl font-bold text-gray-900">Payment Successful</h2>
              <p className="text-sm text-gray-600 mt-1">
                Thank you! Your payment has been confirmed.
              </p>
            </div>
            <div className="bg-gray-50 rounded-lg p-4 text-left text-sm space-y-2 border border-gray-200">
              <div className="flex justify-between">
                <span className="text-gray-500">Amount</span>
                <span className="font-semibold text-gray-900">
                  KES {Number(payment?.amount ?? amount).toLocaleString()}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-gray-500">M-Pesa Receipt</span>
                <span className="font-mono font-semibold text-green-700">
                  {payment?.mpesaReceiptNumber || 'Confirmed'}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-gray-500">Phone</span>
                <span className="font-mono text-gray-800">{payment?.phoneNumber}</span>
              </div>
            </div>
          </div>
        ) : (
          <div className="text-center py-4 space-y-4">
            <div className="w-14 h-14 mx-auto rounded-full bg-red-100 text-red-600 flex items-center justify-center">
              <svg className="w-8 h-8" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth="2.5"
                  d="M6 18L18 6M6 6l12 12"
                />
              </svg>
            </div>
            <div>
              <h2 className="text-xl font-bold text-gray-900">
                {stage === 'cancelled'
                  ? 'Payment Cancelled'
                  : stage === 'timeout'
                    ? 'Confirmation Timed Out'
                    : 'Payment Failed'}
              </h2>
              <p className="text-sm text-gray-600 mt-1">
                {stage === 'timeout'
                  ? 'We did not receive confirmation in time. If you completed the payment on your phone, check the dashboard.'
                  : payment?.resultDesc || 'The M-Pesa transaction could not be completed.'}
              </p>
            </div>
            <button
              type="button"
              onClick={handleRetry}
              className="w-full bg-green-600 text-white py-3 rounded-lg font-semibold hover:bg-green-700 transition-colors cursor-pointer"
            >
              Try Again
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
