import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { Layout } from './components/Layout';
import { AuthProvider } from './lib/auth';
import { AdminPage } from './pages/AdminPage';
import { AuthPage } from './pages/AuthPage';
import { DonorHome } from './pages/DonorHome';
import { ImpactPage } from './pages/ImpactPage';
import { MatchesPage } from './pages/MatchesPage';
import { NeedsPage } from './pages/NeedsPage';
import { NewListingPage } from './pages/NewListingPage';
import { OrgDashboard } from './pages/OrgDashboard';
import { RequestDetailPage } from './pages/RequestDetailPage';
import { VerifyPage } from './pages/VerifyPage';
import { VolunteerHome } from './pages/VolunteerHome';

export function App() {
  return (
    <AuthProvider>
      <BrowserRouter>
        <Layout>
          <Routes>
            <Route path="/" element={<Navigate to="/donor" replace />} />
            <Route path="/donor" element={<DonorHome />} />
            <Route path="/donor/new" element={<NewListingPage />} />
            <Route path="/needs" element={<NeedsPage />} />
            <Route path="/volunteer" element={<VolunteerHome />} />
            <Route path="/org" element={<OrgDashboard />} />
            <Route path="/requests/:id" element={<RequestDetailPage />} />
            <Route path="/impact" element={<ImpactPage />} />
            <Route path="/matches" element={<MatchesPage />} />
            <Route path="/admin" element={<AdminPage />} />
            <Route path="/auth" element={<AuthPage />} />
            <Route path="/verify/:id" element={<VerifyPage />} />
            <Route path="*" element={<Navigate to="/donor" replace />} />
          </Routes>
        </Layout>
      </BrowserRouter>
    </AuthProvider>
  );
}

export default App;
