import { useState, useEffect } from 'react';
import { Link } from 'react-router-dom';

const STATUS_BADGES = {
  completed: 'bg-green-100 text-green-700',
  pending: 'bg-amber-100 text-amber-700',
  cancelled: 'bg-gray-100 text-gray-600',
  failed: 'bg-red-100 text-red-700',
};

export default function Dashboard() {
  const [links, setLinks] = useState([]);
  const [payments, setPayments] = useState([]);
  const [loading, setLoading] = useState(true);
  const [copiedSlug, setCopiedSlug] = useState('');
  const [qrModal, setQrModal] = useState(null);
  const [togglingSlug, setTogglingSlug] = useState('');
  const [selectedSlugFilter, setSelectedSlugFilter] = useState('');

  async function fetchDashboardData() {
    try {
      const [linksRes, paymentsRes] = await Promise.all([
        fetch('/api/links'),
        fetch('/api/payments'),
      ]);
      const [linksJson, paymentsJson] = await Promise.all([
        linksRes.json(),
        paymentsRes.json(),
      ]);

      if (linksJson.success) setLinks(linksJson.data);
      if (paymentsJson.success) setPayments(paymentsJson.data);
    } catch (err) {
      console.error('Failed to fetch dashboard data:', err);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    fetchDashboardData();
  }, []);

  async function handleCopy(slug) {
    try {
      await navigator.clipboard.writeText(`${window.location.origin}/pay/${slug}`);
      setCopiedSlug(slug);
      setTimeout(() => setCopiedSlug(''), 2000);
    } catch {
      setCopiedSlug('');
    }
  }

  async function handleToggleActive(slug) {
    setTogglingSlug(slug);
    try {
      const res = await fetch(`/api/links/${slug}/toggle`, { method: 'PATCH' });
      const result = await res.json();
      if (result.success) {
        setLinks((prev) =>
          prev.map((item) =>
            item.slug === slug ? { ...item, active: result.data.active } : item
          )
        );
      }
    } catch (err) {
      console.error('Failed to toggle link:', err);
    } finally {
      setTogglingSlug('');
    }
  }

  async function handleShowQr(link) {
    try {
      const res = await fetch(`/api/links/${link.slug}/qr`);
      const result = await res.json();
      if (result.success) {
        setQrModal({
          slug: link.slug,
          description: link.description,
          amount: link.amount,
          qr: result.data.qr,
          url: `${window.location.origin}/pay/${link.slug}`,
        });
      }
    } catch (err) {
      console.error('Failed to load QR code:', err);
    }
  }

  const totalCollected = links.reduce((sum, link) => sum + link.totalCollected, 0);
  const totalPayments = links.reduce((sum, link) => sum + link.totalPayments, 0);

  const visiblePayments = selectedSlugFilter
    ? payments.filter((p) => p.paymentLink?.slug === selectedSlugFilter)
    : payments;

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap justify-between items-center gap-3">
        <h1 className="text-2xl font-bold text-gray-900">Dashboard</h1>
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={fetchDashboardData}
            className="bg-white border border-gray-300 text-gray-700 px-3.5 py-2 rounded-lg text-sm font-medium hover:bg-gray-50 transition-colors cursor-pointer"
          >
            Refresh
          </button>
          <Link
            to="/create"
            className="bg-green-600 text-white px-4 py-2 rounded-lg text-sm font-medium hover:bg-green-700 transition-colors"
          >
            Create Link
          </Link>
        </div>
      </div>

      {/* Summary Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="bg-white rounded-xl shadow p-5">
          <p className="text-gray-500 text-sm">Total Links</p>
          <p className="text-2xl font-bold text-gray-900 mt-1">{links.length}</p>
        </div>
        <div className="bg-white rounded-xl shadow p-5">
          <p className="text-gray-500 text-sm">Total Payments</p>
          <p className="text-2xl font-bold text-gray-900 mt-1">{totalPayments}</p>
        </div>
        <div className="bg-white rounded-xl shadow p-5">
          <p className="text-gray-500 text-sm">Total Collected</p>
          <p className="text-2xl font-bold text-green-600 mt-1">
            KES {totalCollected.toLocaleString()}
          </p>
        </div>
      </div>

      {/* Payment Links Table */}
      <section className="space-y-3">
        <h2 className="text-lg font-semibold text-gray-900">Payment Links</h2>

        {loading ? (
          <div className="bg-white rounded-xl shadow p-6 text-gray-500">Loading...</div>
        ) : links.length === 0 ? (
          <div className="text-center py-12 bg-white rounded-xl shadow">
            <p className="text-gray-500 mb-4">You have not created any payment links yet.</p>
            <Link to="/create" className="text-green-600 font-medium hover:underline">
              Create your first link
            </Link>
          </div>
        ) : (
          <div className="bg-white rounded-xl shadow overflow-x-auto">
            <table className="w-full min-w-[680px]">
              <thead className="bg-gray-50">
                <tr>
                  <th className="text-left px-4 py-3 text-xs font-semibold uppercase tracking-wider text-gray-500">
                    Description
                  </th>
                  <th className="text-right px-4 py-3 text-xs font-semibold uppercase tracking-wider text-gray-500">
                    Amount
                  </th>
                  <th className="text-right px-4 py-3 text-xs font-semibold uppercase tracking-wider text-gray-500">
                    Payments
                  </th>
                  <th className="text-right px-4 py-3 text-xs font-semibold uppercase tracking-wider text-gray-500">
                    Collected
                  </th>
                  <th className="text-center px-4 py-3 text-xs font-semibold uppercase tracking-wider text-gray-500">
                    Status
                  </th>
                  <th className="text-right px-4 py-3 text-xs font-semibold uppercase tracking-wider text-gray-500">
                    Actions
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {links.map((link) => (
                  <tr key={link.id} className="hover:bg-gray-50">
                    <td className="px-4 py-3">
                      <p className="font-medium text-gray-900">{link.description}</p>
                      <Link
                        to={`/pay/${link.slug}`}
                        className="text-xs font-mono text-green-600 hover:underline"
                      >
                        /pay/{link.slug}
                      </Link>
                    </td>
                    <td className="px-4 py-3 text-right text-gray-900">
                      KES {Number(link.amount).toLocaleString()}
                    </td>
                    <td className="px-4 py-3 text-right text-gray-900">
                      {link.totalPayments}
                    </td>
                    <td className="px-4 py-3 text-right font-medium text-green-600">
                      KES {Number(link.totalCollected).toLocaleString()}
                    </td>
                    <td className="px-4 py-3 text-center">
                      <span
                        className={`inline-block px-2 py-0.5 text-xs font-medium rounded-full ${
                          link.active
                            ? 'bg-green-100 text-green-700'
                            : 'bg-gray-100 text-gray-600'
                        }`}
                      >
                        {link.active ? 'Active' : 'Inactive'}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-right">
                      <div className="inline-flex items-center gap-3 text-xs font-medium">
                        <button
                          type="button"
                          onClick={() => handleCopy(link.slug)}
                          className="text-green-600 hover:underline cursor-pointer"
                        >
                          {copiedSlug === link.slug ? 'Copied!' : 'Copy'}
                        </button>
                        <button
                          type="button"
                          onClick={() => handleShowQr(link)}
                          className="text-gray-700 hover:underline cursor-pointer"
                        >
                          QR
                        </button>
                        <a
                          href={`/api/links/${link.slug}/export`}
                          className="text-gray-700 hover:underline"
                        >
                          CSV
                        </a>
                        <button
                          type="button"
                          disabled={togglingSlug === link.slug}
                          onClick={() => handleToggleActive(link.slug)}
                          className={`hover:underline cursor-pointer disabled:opacity-50 ${
                            link.active ? 'text-red-600' : 'text-green-600'
                          }`}
                        >
                          {link.active ? 'Deactivate' : 'Activate'}
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Recent Payments Table */}
      <section className="space-y-3">
        <div className="flex flex-wrap justify-between items-center gap-3">
          <h2 className="text-lg font-semibold text-gray-900">Recent Payments</h2>
          {links.length > 0 && (
            <select
              value={selectedSlugFilter}
              onChange={(e) => setSelectedSlugFilter(e.target.value)}
              className="bg-white border border-gray-300 rounded-lg px-3 py-1.5 text-sm text-gray-700 outline-none focus:ring-2 focus:ring-green-500"
            >
              <option value="">All Links</option>
              {links.map((link) => (
                <option key={link.id} value={link.slug}>
                  {link.description} (/pay/{link.slug})
                </option>
              ))}
            </select>
          )}
        </div>

        {visiblePayments.length === 0 ? (
          <div className="bg-white rounded-xl shadow p-8 text-center text-gray-500 text-sm">
            No payments recorded yet.
          </div>
        ) : (
          <div className="bg-white rounded-xl shadow overflow-x-auto">
            <table className="w-full min-w-[680px]">
              <thead className="bg-gray-50">
                <tr>
                  <th className="text-left px-4 py-3 text-xs font-semibold uppercase tracking-wider text-gray-500">
                    Link / Description
                  </th>
                  <th className="text-left px-4 py-3 text-xs font-semibold uppercase tracking-wider text-gray-500">
                    Phone
                  </th>
                  <th className="text-right px-4 py-3 text-xs font-semibold uppercase tracking-wider text-gray-500">
                    Amount
                  </th>
                  <th className="text-center px-4 py-3 text-xs font-semibold uppercase tracking-wider text-gray-500">
                    Status
                  </th>
                  <th className="text-left px-4 py-3 text-xs font-semibold uppercase tracking-wider text-gray-500">
                    Receipt
                  </th>
                  <th className="text-right px-4 py-3 text-xs font-semibold uppercase tracking-wider text-gray-500">
                    Date
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100 text-sm">
                {visiblePayments.map((p) => (
                  <tr key={p.id} className="hover:bg-gray-50">
                    <td className="px-4 py-3">
                      <p className="font-medium text-gray-900">
                        {p.paymentLink?.description || p.transactionDesc || 'Direct Payment'}
                      </p>
                      {p.paymentLink?.slug && (
                        <p className="text-xs font-mono text-gray-400">
                          /pay/{p.paymentLink.slug}
                        </p>
                      )}
                    </td>
                    <td className="px-4 py-3 font-mono text-gray-700">{p.phoneNumber}</td>
                    <td className="px-4 py-3 text-right font-medium text-gray-900">
                      KES {Number(p.amount).toLocaleString()}
                    </td>
                    <td className="px-4 py-3 text-center">
                      <span
                        className={`inline-block px-2 py-0.5 text-xs font-medium rounded-full capitalize ${
                          STATUS_BADGES[p.status] || 'bg-gray-100 text-gray-700'
                        }`}
                      >
                        {p.status}
                      </span>
                    </td>
                    <td className="px-4 py-3 font-mono text-xs text-gray-700">
                      {p.mpesaReceiptNumber || '—'}
                    </td>
                    <td className="px-4 py-3 text-right text-xs text-gray-500">
                      {new Date(p.createdAt).toLocaleString()}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* QR Modal */}
      {qrModal && (
        <div
          className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4"
          onClick={() => setQrModal(null)}
        >
          <div
            className="bg-white rounded-2xl shadow-xl max-w-sm w-full p-6 text-center space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div>
              <h3 className="text-lg font-bold text-gray-900">{qrModal.description}</h3>
              <p className="text-green-600 font-semibold">
                KES {Number(qrModal.amount).toLocaleString()}
              </p>
            </div>
            <img
              src={qrModal.qr}
              alt={`QR code for ${qrModal.slug}`}
              className="w-52 h-52 mx-auto rounded-lg border border-gray-100"
            />
            <p className="text-xs font-mono text-gray-500 break-all">{qrModal.url}</p>
            <div className="flex gap-3">
              <a
                href={qrModal.qr}
                download={`paylink-${qrModal.slug}.png`}
                className="flex-1 bg-green-600 text-white py-2 rounded-lg text-sm font-medium hover:bg-green-700"
              >
                Download PNG
              </a>
              <button
                type="button"
                onClick={() => setQrModal(null)}
                className="flex-1 bg-gray-100 text-gray-700 py-2 rounded-lg text-sm font-medium hover:bg-gray-200 cursor-pointer"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
