export type UserRole = 'owner' | 'admin' | 'finance' | 'sales' | 'viewer';

export interface SessionUser {
  id: string;
  email: string;
  displayName: string;
  role: UserRole;
  customerId?: string | null;
  active: boolean;
  mustChangePassword: boolean;
  createdAt: string;
}

export interface TeamUser extends SessionUser {}
