import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { Lock, ShieldCheck, LogOut } from 'lucide-react';
import {
  clearAdminToken,
  getAdminToken,
  onAdminUnauthorized,
  setAdminToken,
} from '../lib/adminAuth';

interface OwnerAuthGateProps {
  children: ReactNode;
}

export function OwnerAuthGate({ children }: OwnerAuthGateProps) {
  const [checking, setChecking] = useState(true);
  const [authenticated, setAuthenticated] = useState(false);
  const [needsSetup, setNeedsSetup] = useState(false);
  const [authMode, setAuthMode] = useState<'env' | 'claimed' | 'unset'>('unset');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function refreshAuthStatus() {
    try {
      const token = getAdminToken();
      const res = await fetch('/api/auth/status', {
        headers: token ? { Authorization: `Bearer ${token}` } : undefined,
        cache: 'no-store',
      });
      if (!res.ok) throw new Error('Unable to verify access status.');
      const data = (await res.json()) as {
        authenticated?: boolean;
        needsSetup?: boolean;
        authMode?: 'env' | 'claimed' | 'unset';
      };
      setNeedsSetup(Boolean(data.needsSetup));
      setAuthMode(data.authMode ?? 'unset');
      if (data.authenticated && token) {
        setAuthenticated(true);
      } else {
        clearAdminToken();
        setAuthenticated(false);
      }
    } catch {
      setError('Server connection check failed. Please retry.');
    } finally {
      setChecking(false);
    }
  }

  useEffect(() => {
    void refreshAuthStatus();
    return onAdminUnauthorized(() => {
      setAuthenticated(false);
      setPassword('');
      setError('Session expire ho gaya. Kripya dobara sign in karein.');
      void refreshAuthStatus();
    });
  }, []);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);

    if (needsSetup) {
      if (password.trim().length < 8) {
        setError('Kam se kam 8 characters ka strong password rakhein.');
        return;
      }
      if (password !== confirmPassword) {
        setError('Dono password match nahi kar rahe.');
        return;
      }
    } else if (!password) {
      setError('Apna Owner Password dalein.');
      return;
    }

    setSubmitting(true);
    try {
      const endpoint = needsSetup ? '/api/auth/setup' : '/api/auth/login';
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        token?: string;
        error?: string;
        needsSetup?: boolean;
      };
      if (!res.ok || !data.token) {
        if (data.needsSetup) setNeedsSetup(true);
        throw new Error(data.error || 'Access denied.');
      }
      setAdminToken(data.token);
      setPassword('');
      setConfirmPassword('');
      setNeedsSetup(false);
      setAuthenticated(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sign in failed.');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleLogout() {
    const token = getAdminToken();
    if (token) {
      await fetch('/api/auth/logout', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      }).catch(() => {});
    }
    clearAdminToken();
    setAuthenticated(false);
    setPassword('');
    setError(null);
  }

  if (checking) {
    return (
      <div className="min-h-screen bg-[#F5F7FA] flex items-center justify-center p-4">
        <div className="text-sm font-semibold text-[#64748B]">Verifying owner access...</div>
      </div>
    );
  }

  if (!authenticated) {
    return (
      <div className="min-h-screen bg-[#F5F7FA] flex items-center justify-center p-4">
        <div className="w-full max-w-[400px] bg-white border border-[#E8ECF2] rounded-2xl p-6 shadow-sm">
          <div className="w-11 h-11 rounded-xl bg-[#EEF2FF] text-[#635BFF] flex items-center justify-center mb-4">
            {needsSetup ? <ShieldCheck className="w-5 h-5" /> : <Lock className="w-5 h-5" />}
          </div>
          <h1 className="text-xl font-bold text-[#172033]">
            {needsSetup ? 'Set Owner Password' : 'Owner Panel Locked'}
          </h1>
          <p className="text-sm text-[#64748B] mt-1.5 leading-relaxed">
            {needsSetup
              ? 'One-time setup: Apne bot control panel ke liye strong password set karein. Uske baad koi aur is link se open nahi kar payega.'
              : 'Yeh control panel protected hai. Aage badhne ke liye apna Owner Password dalein.'}
          </p>

          <form onSubmit={(e) => void handleSubmit(e)} className="mt-5 space-y-3.5">
            <div>
              <label
                htmlFor="owner-password"
                className="block text-xs font-semibold text-[#334155] mb-1.5"
              >
                {needsSetup ? 'New Owner Password (min 8 chars)' : 'Owner Password'}
              </label>
              <input
                id="owner-password"
                type="password"
                autoComplete={needsSetup ? 'new-password' : 'current-password'}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder={needsSetup ? 'Strong password banayein' : 'Enter password'}
                className="w-full px-3.5 py-2.5 text-sm rounded-xl border border-[#CBD5E1] text-[#172033] outline-none focus:border-[#635BFF] focus:ring-2 focus:ring-[#635BFF]/15"
              />
            </div>

            {needsSetup && (
              <div>
                <label
                  htmlFor="owner-password-confirm"
                  className="block text-xs font-semibold text-[#334155] mb-1.5"
                >
                  Confirm Password
                </label>
                <input
                  id="owner-password-confirm"
                  type="password"
                  autoComplete="new-password"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder="Password dubara likhein"
                  className="w-full px-3.5 py-2.5 text-sm rounded-xl border border-[#CBD5E1] text-[#172033] outline-none focus:border-[#635BFF] focus:ring-2 focus:ring-[#635BFF]/15"
                />
              </div>
            )}

            {error && (
              <div className="text-xs font-semibold text-[#B91C1C] bg-[#FEF2F2] border border-[#FECACA] rounded-lg px-3 py-2">
                {error}
              </div>
            )}

            <button
              type="submit"
              disabled={submitting}
              className="w-full py-2.5 px-4 rounded-xl bg-[#635BFF] hover:bg-[#5248E5] text-white text-sm font-semibold transition disabled:opacity-60 cursor-pointer"
            >
              {submitting
                ? 'Verifying...'
                : needsSetup
                  ? 'Lock Panel & Continue'
                  : 'Unlock Control Panel'}
            </button>
          </form>

          {authMode === 'env' && (
            <p className="text-[11px] text-[#64748B] mt-4 text-center">
              Protected by server-configured ADMIN_PASSWORD
            </p>
          )}
        </div>
      </div>
    );
  }

  return (
    <>
      {children}
      <button
        type="button"
        onClick={() => void handleLogout()}
        title="Lock Panel / Logout"
        className="fixed bottom-4 right-4 z-50 flex items-center gap-1.5 px-3 py-2 rounded-xl bg-white border border-[#E2E8F0] shadow-sm text-xs font-semibold text-[#334155] hover:bg-[#F8FAFC] cursor-pointer"
      >
        <LogOut className="w-3.5 h-3.5" />
        Lock
      </button>
    </>
  );
}
