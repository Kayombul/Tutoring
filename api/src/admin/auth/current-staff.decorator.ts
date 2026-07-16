import { createParamDecorator, ExecutionContext } from '@nestjs/common';
import type { Request } from 'express';
import { StaffContext } from './staff-types';

export const CurrentStaff = createParamDecorator(
  (_data: unknown, context: ExecutionContext): StaffContext => {
    const req = context.switchToHttp().getRequest<Request & { staff: StaffContext }>();
    return req.staff;
  },
);
