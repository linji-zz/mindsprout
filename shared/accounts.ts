export interface Account {
  id: string;
  username: string;
  displayName: string;
  role: 'admin' | 'user';
  disabled: boolean;
  mustChangePassword: boolean;
  createdAt: string;
  guestExpiresAt?: number;
}
export interface AccessState {
  required: true;
  authenticated: boolean;
  needsSetup: boolean;
  setupAllowed: boolean;
  user?: Account;
}
