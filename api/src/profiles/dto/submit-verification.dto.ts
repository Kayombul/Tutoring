import { IsString, MaxLength, MinLength } from 'class-validator';

/**
 * A tutor submits for verification (FR-3.4). The refs point to files the client has
 * already uploaded to object storage (S3/R2) via signed URLs — the API stores only the
 * reference, never the file. Staff review these in the admin app.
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
