import { IsString, MaxLength, MinLength } from 'class-validator';

/** Body for POST /academics/{programs,courses}/resolve — the free text a user typed
 *  past the suggestions, to be matched against (or added to) the catalog. */
export class ResolveTextDto {
  @IsString()
  @MinLength(2)
  @MaxLength(200)
  text: string;
}
