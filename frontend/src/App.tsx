import { Navigate, Route, Routes } from 'react-router-dom';
import Layout from './components/Layout';
import { useAuth } from './lib/auth';
import AuthPage from './pages/AuthPage';
import HistoryPage from './pages/HistoryPage';
import HomePage from './pages/HomePage';
import JobPage from './pages/JobPage';
import OfflinePage from './pages/OfflinePage';

function Protected({ children }: { children: React.ReactNode }) {
  const { email, ready } = useAuth();
  if (!ready) return null;
  return email ? <>{children}</> : <Navigate to="/login" replace />;
}

export default function App() {
  return (
    <Routes>
      <Route element={<Layout />}>
        <Route path="/login" element={<AuthPage mode="login" />} />
        <Route path="/register" element={<AuthPage mode="register" />} />
        {/* offline mode works without an account or a server */}
        <Route path="/offline" element={<OfflinePage />} />
        <Route path="/" element={<Protected><HomePage /></Protected>} />
        <Route path="/history" element={<Protected><HistoryPage /></Protected>} />
        <Route path="/t/:id" element={<Protected><JobPage /></Protected>} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  );
}
