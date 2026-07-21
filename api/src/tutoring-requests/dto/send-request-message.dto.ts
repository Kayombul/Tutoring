import { IsString, MaxLength, MinLength } from 'class-validator';

export class SendRequestMessageDto {
  @IsString()
  @MinLength(1)
  @MaxLength(4000)
  body!: string;
}
