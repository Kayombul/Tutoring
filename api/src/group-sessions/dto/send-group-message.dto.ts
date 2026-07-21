import { IsString, MaxLength, MinLength } from 'class-validator';

export class SendGroupMessageDto {
  @IsString()
  @MinLength(1)
  @MaxLength(4000)
  body!: string;
}
