import { staff_role } from '../../generated/prisma/client';

export interface StaffJwtPayload {
  sub: string; // staff_user.id
  role: staff_role;
  type: 'staff';
}

export interface StaffContext {
  staffId: string;
  role: staff_role;
}

export interface StaffPublic {
  id: string;
  name: string;
  email: string | null;
  role: staff_role;
  isActive: boolean;
  createdAt: string;
}

export interface StaffAuthResult {
  staff: StaffPublic;
  accessToken: string;
  refreshToken: string;
}
