// Reuse same logic as backend (keeps UX consistent with server)
export const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/i;
// >=8 chars, ≥1 uppercase, and ≥1 (digit OR symbol)
export const PASSWORD_RE = /^(?=.*[A-Z])(?=.*(?:\d|[^A-Za-z0-9])).{8,}$/;

export const validateEmail = (email: string) =>
  !!email && EMAIL_RE.test(email.trim());

export const validatePassword = (pw: string) =>
  !!pw && PASSWORD_RE.test(pw);
