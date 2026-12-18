import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { Layout } from './components/Layout';
import { AuthProvider } from './lib/auth';
import { AdminPage } from './pages/AdminPage';
import { AuthPage } from './pages/AuthPage';
import { DonorHome } from './pages/DonorHome';
import { MatchesPage } from './pages/MatchesPage';
import { OrgDashboard } from './pages/OrgDashboard';
import { VolunteerHome } from './pages/VolunteerHome';

export function App() {
  return (
    <AuthProvider>
      <BrowserRouter>
        <Layout>
          <Routes>
            <Route path="/" element={<DonorHome />} />
            <Route path="/donor" element={<DonorHome />} />
            <Route path="/matches" element={<MatchesPage />} />
            <Route path="/volunteer" element={<VolunteerHome />} />
            <Route path="/org" element={<OrgDashboard />} />
            <Route path="/admin" element={<AdminPage />} />
            <Route path="/auth" element={<AuthPage />} />
            <Route path="*" element={<Navigate to="/donor" replace />} />
          </Routes>
        </Layout>
      </BrowserRouter>
    </AuthProvider>
  );
}

export default App;
