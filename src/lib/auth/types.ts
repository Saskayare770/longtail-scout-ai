/** The signed-in user as the browser sees it (no secrets, no session token). */
export interface SessionUser {
  id: string;
  /** Display name chosen on the profile page; null until set. */
  name: string | null;
  /** Verified email (login by email code), if linked. */
  email: string | null;
  /** Solana wallet address (login by signature), if linked. */
  wallet: string | null;
  /** Same-origin URL of the uploaded photo, or null. */
  avatarUrl: string | null;
}

/** Short label for a user: name, else email, else shortened wallet. */
export function displayName(user: SessionUser): string {
  if (user.name) return user.name;
  if (user.email) return user.email;
  if (user.wallet) return `${user.wallet.slice(0, 4)}…${user.wallet.slice(-4)}`;
  return "Account";
}
