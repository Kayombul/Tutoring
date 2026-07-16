import { SetMetadata } from '@nestjs/common';
import { staff_role } from '../../generated/prisma/client';

export const ROLES_KEY = 'staffRoles';

/** Restrict a route to specific staff roles. No decorator = any authenticated staff. */
export const Roles = (...roles: staff_role[]) => SetMetadata(ROLES_KEY, roles);
