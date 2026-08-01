import { IsOptional, IsString, IsNumberString, MaxLength } from 'class-validator';

/** body may be empty only when an attachment is present — enforced in the service, not
 *  here, since it needs to see both fields together. attachment* fields are only valid
 *  when echoing back exactly what the attachment upload endpoint just returned. */
export class SendMessageDto {
  @IsOptional()
  @IsString()
  @MaxLength(4000)
  body?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  attachmentKey?: string;

  @IsOptional()
  @IsString()
  @MaxLength(255)
  attachmentName?: string;

  @IsOptional()
  @IsString()
  @MaxLength(255)
  attachmentMime?: string;

  @IsOptional()
  @IsNumberString()
  attachmentSize?: string;
}
