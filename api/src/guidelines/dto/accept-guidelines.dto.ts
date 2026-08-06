import { IsIn, IsString, MaxLength } from 'class-validator';
import { GUIDELINES_AUDIENCES } from '../guidelines.content';

export class AcceptGuidelinesDto {
  @IsIn(GUIDELINES_AUDIENCES as unknown as string[])
  audience!: string;

  /**
   * The version the user was actually shown. Sent by the client and checked server-side
   * against the current document, so an acceptance always names the text that was on
   * screen — an agreement to "whatever the current terms are" would be worthless as a
   * record.
   */
  @IsString()
  @MaxLength(40)
  version!: string;
}
