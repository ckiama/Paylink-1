import { BrowserRouter, Routes, Route, Link, NavLink } from 'react-router-dom';
import CreateLink from './pages/CreateLink';
import PayPage from './pages/PayPage';
import Dashboard from './pages/Dashboard';

export default function App() {
  const navLinkClass = ({ isActive }) =>
    `text-sm font-medium transition-colors ${
      isActive ? 'text-green-600' : 'text-gray-600 hover:text-gray-900'
    }`;

  return (
    <BrowserRouter>
      <div className="min-h-screen bg-gray-100 flex flex-col">
        <nav className="bg-white shadow-sm sticky top-0 z-10">
          <div className="max-w-5xl mx-auto px-4 py-3 flex items-center justify-between">
            <Link to="/dashboard" className="flex items-center gap-2 text-xl font-bold text-green-600">
              <span className="inline-flex items-center justify-center w-8 h-8 rounded-lg bg-green-600 text-white text-sm font-extrabold">
                P
              </span>
              PayLink
            </Link>
            <div className="flex items-center gap-5">
              <NavLink to="/dashboard" className={navLinkClass}>
                Dashboard
              </NavLink>
              <NavLink
                to="/create"
                className={({ isActive }) =>
                  `text-sm font-medium px-3 py-1.5 rounded-lg transition-colors ${
                    isActive
                      ? 'bg-green-700 text-white'
                      : 'bg-green-600 text-white hover:bg-green-700'
                  }`
                }
              >
                Create Link
              </NavLink>
            </div>
          </div>
        </nav>

        <main className="flex-1 max-w-5xl w-full mx-auto px-4 py-8">
          <Routes>
            <Route path="/" element={<Dashboard />} />
            <Route path="/dashboard" element={<Dashboard />} />
            <Route path="/create" element={<CreateLink />} />
            <Route path="/pay/:slug" element={<PayPage />} />
          </Routes>
        </main>
      </div>
    </BrowserRouter>
  );
}
