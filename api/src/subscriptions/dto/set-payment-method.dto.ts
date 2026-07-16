import { IsEnum, IsString, Matches } from 'class-validator';
import { momo_provider } from '../../generated/prisma/client';

export class SetPaymentMethodDto {
  @IsEnum(momo_provider)
  provider!: momo_provider; // 'mtn' | 'airtel' | 'zamtel' | 'other'

  // The mobile-money number to charge (defaults to the signup phone on the client).
  // Only a masked reference is persisted — never the raw number.
  @IsString()
  @Matches(/^\+?[0-9]{7,15}$/, {
    message: 'payerNumber must be 7–15 digits, optionally prefixed with +',
  })
  payerNumber!: string;
}
