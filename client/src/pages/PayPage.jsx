import { useState, useEffect } from 'react';
import { useParams, Link } from 'react-router-dom';
import PaymentForm from '../components/PaymentForm';

export default function PayPage() {
  const { slug } = useParams();
  const [link, setLink] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [statusCode, setStatusCode] = useState(null);

  useEffect(() => {
    let cancelled = false;

    async function fetchLink() {
      setLoading(true);
      setError('');
      try {
        const response = await fetch(`/api/links/${slug}`);
        const result = await response.json();
        if (cancelled) return;

        if (!result.success) {
          setStatusCode(response.status);
          setError(result.error || 'Payment link not found.');
          return;
        }
        setLink(result.data);
      } catch {
        if (!cancelled) {
          setError('Could not load payment link. Please try again.');
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    }

    fetchLink();
    return () => {
      cancelled = true;
    };
  }, [slug]);

  if (loading) {
    return (
      <div className="flex items-center justify-center min-h-[400px]">
        <div className="w-8 h-8 border-4 border-green-200 border-t-green-600 rounded-full animate-spin" />
      </div>
    );
  }

  if (error) {
    return (
      <div className="max-w-md mx-auto bg-white rounded-2xl shadow-lg p-8 text-center">
        <h2 className="text-xl font-bold text-gray-900 mb-2">
          {statusCode === 410 ? 'Payment Link Inactive' : 'Link Not Found'}
        </h2>
        <p className="text-gray-600 mb-6">{error}</p>
        <Link
          to="/dashboard"
          className="inline-block bg-green-600 text-white px-5 py-2.5 rounded-lg font-medium hover:bg-green-700 transition-colors"
        >
          Go to Dashboard
        </Link>
      </div>
    );
  }

  return (
    <div className="max-w-md mx-auto">
      <PaymentForm
        amount={link.amount}
        description={link.description}
        linkSlug={link.slug}
      />
    </div>
  );
}
