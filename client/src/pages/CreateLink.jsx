import { useState, useEffect } from 'react';
import { Link } from 'react-router-dom';

function normalizeSlugPreview(value) {
  return value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-]/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
}

export default function CreateLink() {
  const [amount, setAmount] = useState('');
  const [description, setDescription] = useState('');
  const [slug, setSlug] = useState('');
  const [createdLink, setCreatedLink] = useState(null);
  const [qrDataUrl, setQrDataUrl] = useState('');
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const hasRawSlug = slug.trim().length > 0;
  const normalizedSlug = normalizeSlugPreview(slug);
  const slugHasInvalidChars = hasRawSlug && !/^[a-z0-9-]+$/.test(slug.trim());

  useEffect(() => {
    if (!createdLink?.slug) {
      setQrDataUrl('');
      return;
    }

    let cancelled = false;
    fetch(`/api/links/${createdLink.slug}/qr`)
      .then((res) => res.json())
      .then((result) => {
        if (!cancelled && result.success) {
          setQrDataUrl(result.data.qr);
        }
      })
      .catch(() => {});

    return () => {
      cancelled = true;
    };
  }, [createdLink]);

  async function handleSubmit(e) {
    e.preventDefault();
    setError('');

    const parsedAmount = Number(amount);
    if (!parsedAmount || parsedAmount < 1) {
      setError('Amount must be at least 1 KES.');
      return;
    }

    if (!description.trim()) {
      setError('Description is required.');
      return;
    }

    if (hasRawSlug && !normalizedSlug) {
      setError('Custom slug must contain letters or numbers.');
      return;
    }

    setLoading(true);
    try {
      const response = await fetch('/api/links', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          amount: parsedAmount,
          description: description.trim(),
          slug: normalizedSlug || undefined,
        }),
      });

      const result = await response.json();
      if (!result.success) {
        setError(result.error || 'Failed to create payment link.');
        return;
      }

      setCreatedLink(result.data);
    } catch {
      setError('Failed to create payment link. Please try again.');
    } finally {
      setLoading(false);
    }
  }

  function getFullUrl() {
    return `${window.location.origin}/pay/${createdLink.slug}`;
  }

  async function copyToClipboard() {
    try {
      await navigator.clipboard.writeText(getFullUrl());
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  }

  function resetForm() {
    setCreatedLink(null);
    setQrDataUrl('');
    setCopied(false);
    setAmount('');
    setDescription('');
    setSlug('');
    setError('');
  }

  return (
    <div className="max-w-lg mx-auto">
      <h1 className="text-2xl font-bold text-gray-900 mb-6">Create Payment Link</h1>

      {createdLink ? (
        <div className="bg-white rounded-xl shadow-lg p-6 space-y-5">
          <div>
            <span className="inline-block px-2.5 py-1 text-xs font-semibold rounded-full bg-green-100 text-green-700 mb-2">
              Ready to Share
            </span>
            <h2 className="text-lg font-semibold text-gray-900">
              {createdLink.description}
            </h2>
            <p className="text-2xl font-bold text-green-600 mt-1">
              KES {Number(createdLink.amount).toLocaleString()}
            </p>
          </div>

          <div className="bg-gray-50 border border-gray-200 rounded-lg p-4">
            <p className="text-xs font-medium text-gray-500 mb-1">Share this link:</p>
            <p className="font-mono text-sm break-all text-gray-900">{getFullUrl()}</p>
          </div>

          {qrDataUrl && (
            <div className="flex flex-col items-center bg-gray-50 border border-gray-200 rounded-lg p-4">
              <img
                src={qrDataUrl}
                alt={`QR code for ${createdLink.slug}`}
                className="w-44 h-44 rounded"
              />
              <a
                href={qrDataUrl}
                download={`paylink-${createdLink.slug}.png`}
                className="mt-2 text-xs font-medium text-green-600 hover:underline"
              >
                Download QR Code
              </a>
            </div>
          )}

          <div className="flex flex-col sm:flex-row gap-3">
            <button
              type="button"
              onClick={copyToClipboard}
              className="flex-1 bg-green-600 text-white py-2.5 px-4 rounded-lg font-medium hover:bg-green-700 transition-colors cursor-pointer"
            >
              {copied ? 'Copied!' : 'Copy Link'}
            </button>
            <Link
              to={`/pay/${createdLink.slug}`}
              className="flex-1 text-center bg-green-50 text-green-700 py-2.5 px-4 rounded-lg font-medium hover:bg-green-100 transition-colors"
            >
              Open Link
            </Link>
            <button
              type="button"
              onClick={resetForm}
              className="flex-1 bg-gray-100 text-gray-700 py-2.5 px-4 rounded-lg font-medium hover:bg-gray-200 transition-colors cursor-pointer"
            >
              Create Another
            </button>
          </div>
        </div>
      ) : (
        <form onSubmit={handleSubmit} className="bg-white rounded-xl shadow-lg p-6 space-y-5">
          <div>
            <label htmlFor="amount" className="block text-sm font-medium text-gray-700 mb-1">
              Amount (KES)
            </label>
            <input
              id="amount"
              type="number"
              min="1"
              step="any"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              placeholder="1500"
              className="w-full px-4 py-3 border border-gray-300 rounded-lg focus:ring-2 focus:ring-green-500 focus:border-green-500 outline-none"
              required
            />
          </div>

          <div>
            <label htmlFor="description" className="block text-sm font-medium text-gray-700 mb-1">
              Description
            </label>
            <input
              id="description"
              type="text"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Invoice #1042 - Logo design"
              className="w-full px-4 py-3 border border-gray-300 rounded-lg focus:ring-2 focus:ring-green-500 focus:border-green-500 outline-none"
              required
            />
          </div>

          <div>
            <label htmlFor="slug" className="block text-sm font-medium text-gray-700 mb-1">
              Custom Link (optional)
            </label>
            <div className="flex items-center">
              <span className="text-gray-500 text-sm mr-2 select-none">/pay/</span>
              <input
                id="slug"
                type="text"
                value={slug}
                onChange={(e) => setSlug(e.target.value)}
                placeholder="logo-design"
                className="flex-1 px-4 py-3 border border-gray-300 rounded-lg focus:ring-2 focus:ring-green-500 focus:border-green-500 outline-none"
              />
            </div>
            {hasRawSlug ? (
              <div className="mt-1.5 space-y-1">
                <p className="text-xs text-gray-600">
                  Preview:{' '}
                  <span className="font-mono text-green-700">
                    {window.location.origin}/pay/{normalizedSlug || '...'}
                  </span>
                </p>
                {slugHasInvalidChars && (
                  <p className="text-xs text-amber-600">
                    Only lowercase letters, numbers, and dashes are allowed; other characters will be normalized.
                  </p>
                )}
              </div>
            ) : (
              <p className="text-gray-400 text-xs mt-1">
                Leave blank for a random link. Lowercase letters, numbers, and dashes only.
              </p>
            )}
          </div>

          {error && (
            <div className="bg-red-50 border border-red-200 text-red-700 px-4 py-3 rounded-lg text-sm">
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={loading}
            className="w-full bg-green-600 text-white py-3 rounded-lg font-semibold hover:bg-green-700 transition-colors disabled:opacity-50 cursor-pointer"
          >
            {loading ? 'Creating...' : 'Create Payment Link'}
          </button>
        </form>
      )}
    </div>
  );
}
