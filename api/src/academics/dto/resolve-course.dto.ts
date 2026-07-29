import { IsNumberString, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';

/** Body for POST /academics/courses/resolve. `programId` is only used to attach a
 *  brand-new pending course's required program_id FK — omit it and the fallback
 *  catch-all program is used (see AcademicsService.fallbackProgramId). */
export class ResolveCourseDto {
  @IsString()
  @MinLength(2)
  @MaxLength(200)
  text: string;

  @IsOptional()
  @IsNumberString()
  programId?: string;
}
