import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import type { Organisation, User, VolunteerProfile } from '../../shared/types';
import { api, getStoredToken, setStoredToken } from './api';

interface AuthContextValue {
  user: User | null;
  volunteerProfile: VolunteerProfile | null;
  organisations: Organisation[];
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
  const [loading, setLoading] = useState(true);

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
      setUser(data.user);
      setVolunteerProfile(data.volunteerProfile ?? null);
      setOrganisations(data.organisations ?? []);
    } catch {
      setStoredToken(null);
      setUser(null);
      setVolunteerProfile(null);
      setOrganisations([]);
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
    },
    [],
  );

  const switchDemoUser = useCallback(async (userId: string) => {
    const res = await api.switchDemoPersona(userId);
    setStoredToken(res.token);
    setUser(res.user);
    setVolunteerProfile(res.volunteerProfile ?? null);
    setOrganisations(res.organisations ?? []);
  }, []);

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
