import { IsNumberString, IsOptional, IsString, MaxLength } from 'class-validator';

/**
 * Partial update — only provided fields change. When any of the academic ids are set,
 * the service validates hierarchy consistency (program → school → university) and
 * derives the missing levels from the program.
 */
export class UpdateStudentProfileDto {
  @IsOptional()
  @IsNumberString()
  universityId?: string;

  @IsOptional()
  @IsNumberString()
  schoolId?: string;

  @IsOptional()
  @IsNumberString()
  programId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  bio?: string;
}
