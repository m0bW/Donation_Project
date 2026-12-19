import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import type { Organisation, TrustSummary, User, VolunteerProfile } from '../../shared/types';
import { ApiError, api, getStoredToken, setStoredToken } from './api';
import { IS_DEMO, remember } from './demo';

interface AuthContextValue {
  user: User | null;
  volunteerProfile: VolunteerProfile | null;
  organisations: Organisation[];
  /** How far this person is verified: email, ID seen by a home, track record. */
  trust: TrustSummary | null;
  loading: boolean;
  refreshMe: () => Promise<void>;
  setSession: (token: string, user: User, volunteerProfile?: VolunteerProfile, organisations?: Organisation[]) => void;
  switchDemoUser: (userId: string) => Promise<void>;
  logout: () => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [volunteerProfile, setVolunteerProfile] = useState<VolunteerProfile | null>(null);
  const [organisations, setOrganisations] = useState<Organisation[]>([]);
  const [trust, setTrust] = useState<TrustSummary | null>(null);
  const [loading, setLoading] = useState(true);

  const retriesRef = useRef(0);
  const refreshMe = useCallback(async () => {
    const token = getStoredToken();
    if (!token) {
      setUser(null);
      setVolunteerProfile(null);
      setOrganisations([]);
      setLoading(false);
      return;
    }
    try {
      const data = await api.me();
      retriesRef.current = 0;
      setUser(data.user);
      setVolunteerProfile(data.volunteerProfile ?? null);
      setOrganisations(data.organisations ?? []);
      setTrust(data.trust ?? null);
    } catch (err) {
      // Only an invalid or expired session signs you out. A network blip or a server restart
      // keeps the session and tries again shortly.
      if (err instanceof ApiError && err.status === 401) {
        setStoredToken(null);
        setUser(null);
        setVolunteerProfile(null);
        setOrganisations([]);
      } else if (retriesRef.current < 5) {
        retriesRef.current += 1;
        setTimeout(() => void refreshMe(), 1500 * retriesRef.current);
        return;
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refreshMe();
  }, [refreshMe]);

  const setSession = useCallback(
    (token: string, nextUser: User, nextVol?: VolunteerProfile, nextOrgs?: Organisation[]) => {
      setStoredToken(token);
      setUser(nextUser);
      setVolunteerProfile(nextVol ?? null);
      setOrganisations(nextOrgs ?? []);
      setTrust(null);
      void refreshMe(); // pick up trust and anything else the response didn't carry
    },
    [refreshMe],
  );

  const switchDemoUser = useCallback(async (userId: string) => {
    const res = await api.switchDemoPersona(userId);
    if (IS_DEMO) remember('demo');
    setStoredToken(res.token);
    setUser(res.user);
    setVolunteerProfile(res.volunteerProfile ?? null);
    setOrganisations(res.organisations ?? []);
    await refreshMe();
  }, [refreshMe]);

  const logout = useCallback(() => {
    setStoredToken(null);
    setUser(null);
    setVolunteerProfile(null);
    setOrganisations([]);
  }, []);

  return (
    <AuthContext.Provider
      value={{
        user,
        volunteerProfile,
        organisations,
        trust,
        loading,
        refreshMe,
        setSession,
        switchDemoUser,
        logout,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
