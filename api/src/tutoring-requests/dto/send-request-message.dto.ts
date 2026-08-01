import { IsOptional, IsString, IsNumberString, MaxLength } from 'class-validator';

/** body may be empty only when an attachment is present — enforced in the service. */
export class SendRequestMessageDto {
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
