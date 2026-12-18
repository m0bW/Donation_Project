import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { Layout } from './components/Layout';
import { Spinner } from './components/ui';
import { I18nProvider } from './i18n';
import { AuthProvider, useAuth } from './lib/auth';
import { AdminPage } from './pages/AdminPage';
import { AuthPage } from './pages/AuthPage';
import { DonorHome } from './pages/DonorHome';
import { HomePage } from './pages/HomePage';
import { ImpactPage } from './pages/ImpactPage';
import { LandingPage } from './pages/LandingPage';
import { MatchesPage } from './pages/MatchesPage';
import { MyItemPage } from './pages/MyItemPage';
import { NeedsPage } from './pages/NeedsPage';
import { NewListingPage } from './pages/NewListingPage';
import { OrgDashboard } from './pages/OrgDashboard';
import { ForgotPasswordPage, ResetPasswordPage } from './pages/PasswordPages';
import { RegisterHomePage } from './pages/RegisterHomePage';
import { RequestDetailPage } from './pages/RequestDetailPage';
import { VerifyEmailPage } from './pages/VerifyEmailPage';
import { VerifyPage } from './pages/VerifyPage';
import { VolunteerHome } from './pages/VolunteerHome';

/** Signed in: your own home screen. Signed out: the landing page. */
function Root() {
  const { user, loading } = useAuth();
  if (loading) return <Spinner label="…" />;
  return user ? <Navigate to="/home" replace /> : <LandingPage />;
}

function NotFound() {
  return <Navigate to="/" replace />;
}

export function App() {
  return (
    <I18nProvider>
      <AuthProvider>
        <BrowserRouter>
          <Layout>
            <Routes>
              <Route path="/" element={<Root />} />
              <Route path="/home" element={<HomePage />} />
              <Route path="/donor" element={<DonorHome />} />
              <Route path="/donor/new" element={<NewListingPage />} />
              <Route path="/my-items/:id" element={<MyItemPage />} />
              <Route path="/needs" element={<NeedsPage />} />
              <Route path="/volunteer" element={<VolunteerHome />} />
              <Route path="/org" element={<OrgDashboard />} />
              <Route path="/register-home" element={<RegisterHomePage />} />
              <Route path="/verify-email" element={<VerifyEmailPage />} />
              <Route path="/requests/:id" element={<RequestDetailPage />} />
              <Route path="/impact" element={<ImpactPage />} />
              <Route path="/matches" element={<MatchesPage />} />
              <Route path="/admin" element={<AdminPage />} />
              <Route path="/auth" element={<AuthPage />} />
              <Route path="/forgot-password" element={<ForgotPasswordPage />} />
              <Route path="/reset-password" element={<ResetPasswordPage />} />
              <Route path="/verify/:id" element={<VerifyPage />} />
              <Route path="*" element={<NotFound />} />
            </Routes>
          </Layout>
        </BrowserRouter>
      </AuthProvider>
    </I18nProvider>
  );
}

export default App;
