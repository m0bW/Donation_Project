import crypto from 'node:crypto';
import type { Express, Response } from 'express';
import { HYDERABAD_LOCALITIES } from '../../shared/constants';
import { changePasswordSchema, forgotPasswordSchema, resetPasswordSchema, updateProfileSchema, verifyEmailSchema } from '../../shared/schemas';
import type { User } from '../../shared/types';
import { type AuthenticatedRequest, requireAuth, sanitizeUser, signAuthToken } from '../auth';
import { type LocalStore, hashPassword, verifyPassword } from '../store';

const RESET_TTL_MINUTES = 30;
const EMAIL_CODE_TTL_MINUTES = 30;
const EMAIL_CODE_MAX_ATTEMPTS = 5;

/**
 * Trust: a fresh 6-digit code proves the person owns their email. On AWS, Cognito sends and checks this
 * code itself (confirmSignUp). Locally there is no email, so the code is printed for the tester.
 * Returns the code so the caller can show it in demo mode only.
 */
export function issueEmailCode(store: LocalStore, user: User): string {
  const code = String(crypto.randomInt(0, 1_000_000)).padStart(6, '0');
  const state = store.getState();
  state.emailVerifications = state.emailVerifications.filter((v) => v.userId !== user.id);
  state.emailVerifications.push({
    userId: user.id,
    codeHash: sha256(`${user.id}:${code}`),
    expiresAt: new Date(Date.now() + EMAIL_CODE_TTL_MINUTES * 60_000).toISOString(),
    attempts: 0,
  });
  store.save();
  console.log(`[Cape of Care] Email code for ${user.email}: ${code}`);
  return code;
}
const sha256 = (v: string) => crypto.createHash('sha256').update(v).digest('hex');

function fail(res: Response, status: number, error: string) {
  res.status(status).json({ error });
}

/**
 * Item 5: account basics. On AWS these map to Cognito (updateUserAttributes, updatePassword,
 * resetPassword / confirmResetPassword); locally they live here.
 */
export function registerAccountRoutes(app: Express, store: LocalStore, options: { exposeDevResetLink?: boolean } = {}) {
  app.patch('/api/auth/me', requireAuth, (req: AuthenticatedRequest, res) => {
    const parsed = updateProfileSchema.safeParse(req.body);
    if (!parsed.success) return fail(res, 400, parsed.error.issues[0]?.message ?? 'Check the details.');
    const user = req.currentUser!;
    if (parsed.data.name) user.name = parsed.data.name;
    if (parsed.data.area) {
      user.area = parsed.data.area;
      Object.assign(user, HYDERABAD_LOCALITIES[parsed.data.area]);
    }
    if (parsed.data.addressPrivate !== undefined) user.addressPrivate = parsed.data.addressPrivate || undefined;
    store.save();
    res.json({ user: sanitizeUser(user, true) });
  });

  app.post('/api/auth/password', requireAuth, (req: AuthenticatedRequest, res) => {
    const parsed = changePasswordSchema.safeParse(req.body);
    if (!parsed.success) return fail(res, 400, parsed.error.issues[0]?.message ?? 'Check the passwords.');
    const state = store.getState();
    const user = req.currentUser!;
    const stored = state.passwords[user.id];
    if (!stored || !verifyPassword(parsed.data.currentPassword, stored)) return fail(res, 400, 'Your current password is not right.');
    state.passwords[user.id] = hashPassword(parsed.data.newPassword);
    user.passwordChangedAt = new Date().toISOString();
    store.save();
    // Other devices are signed out; this one gets a fresh session.
    res.json({ token: signAuthToken(user.id) });
  });

  // Always the same answer, so the form can't be used to find out who has an account.
  app.post('/api/auth/forgot', (req, res) => {
    const parsed = forgotPasswordSchema.safeParse(req.body);
    if (!parsed.success) return fail(res, 400, parsed.error.issues[0]?.message ?? 'Enter your email.');
    const state = store.getState();
    const user = state.users.find((u) => u.email.toLowerCase() === parsed.data.email.toLowerCase());
    const reply: Record<string, unknown> = { message: 'If that email has an account, a reset link is on its way. It works for 30 minutes.' };
    if (user) {
      const token = crypto.randomBytes(32).toString('base64url');
      state.passwordResets = state.passwordResets.filter((r) => r.userId !== user.id || (!r.usedAt && new Date(r.expiresAt) > new Date()));
      state.passwordResets.push({
        tokenHash: sha256(token),
        userId: user.id,
        expiresAt: new Date(Date.now() + RESET_TTL_MINUTES * 60_000).toISOString(),
      });
      store.save();
      const link = `/reset-password?token=${token}`;
      // Local mode has no email: print the link for the tester (and return it in dev only).
      console.log(`[Cape of Care] Password reset link for ${user.email}: http://localhost:5173${link}`);
      if (options.exposeDevResetLink) reply.devResetLink = link;
    }
    res.json(reply);
  });

  app.post('/api/auth/verify-email', requireAuth, (req: AuthenticatedRequest, res) => {
    const parsed = verifyEmailSchema.safeParse(req.body);
    if (!parsed.success) return fail(res, 400, parsed.error.issues[0]?.message ?? 'Enter the 6-digit code.');
    const state = store.getState();
    const user = req.currentUser!;
    if (user.emailVerifiedAt) return void res.json({ user: sanitizeUser(user, true) });
    const entry = state.emailVerifications.find((v) => v.userId === user.id);
    if (!entry || new Date(entry.expiresAt) < new Date()) return fail(res, 400, 'This code has expired. Send a new one.');
    if (entry.attempts >= EMAIL_CODE_MAX_ATTEMPTS) return fail(res, 429, 'Too many wrong codes. Send a new one.');
    if (entry.codeHash !== sha256(`${user.id}:${parsed.data.code}`)) {
      entry.attempts += 1;
      store.save();
      return fail(res, 400, `That code is not right. ${EMAIL_CODE_MAX_ATTEMPTS - entry.attempts} tries left.`);
    }
    const stored = state.users.find((u) => u.id === user.id)!;
    stored.emailVerifiedAt = new Date().toISOString();
    state.emailVerifications = state.emailVerifications.filter((v) => v !== entry);
    store.save();
    res.json({ user: sanitizeUser(stored, true) });
  });

  app.post('/api/auth/verify-email/resend', requireAuth, (req: AuthenticatedRequest, res) => {
    const user = req.currentUser!;
    if (user.emailVerifiedAt) return void res.json({ message: 'Your email is already confirmed.' });
    const code = issueEmailCode(store, user);
    res.json({ message: `We sent a new code to ${user.email}.`, ...(options.exposeDevResetLink ? { devVerificationCode: code } : {}) });
  });

  app.post('/api/auth/reset', (req, res) => {
    const parsed = resetPasswordSchema.safeParse(req.body);
    if (!parsed.success) return fail(res, 400, parsed.error.issues[0]?.message ?? 'Check the new password.');
    const state = store.getState();
    const entry = state.passwordResets.find((r) => r.tokenHash === sha256(parsed.data.token));
    if (!entry || entry.usedAt || new Date(entry.expiresAt) < new Date()) {
      return fail(res, 400, 'This reset link has expired or was already used. Ask for a new one.');
    }
    const user = state.users.find((u) => u.id === entry.userId);
    if (!user) return fail(res, 400, 'This reset link has expired or was already used. Ask for a new one.');
    state.passwords[user.id] = hashPassword(parsed.data.newPassword);
    user.passwordChangedAt = new Date().toISOString();
    entry.usedAt = new Date().toISOString();
    state.passwordResets = state.passwordResets.filter((r) => r.userId !== user.id || r === entry);
    store.save();
    res.json({ token: signAuthToken(user.id), user: sanitizeUser(user, true) });
  });
}
