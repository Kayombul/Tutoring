import { IsString, MaxLength, MinLength } from 'class-validator';

/**
 * A tutor submits for verification (FR-3.4). The refs are storage keys returned by
 * POST /api/me/verification-documents (the client uploads the bytes first). The API stores
 * only the key; staff view the documents in the admin app.
 */
export class SubmitVerificationDto {
  @IsString()
  @MinLength(1)
  @MaxLength(500)
  resultSlipRef!: string;

  @IsString()
  @MinLength(1)
  @MaxLength(500)
  livePhotoRef!: string;
}
