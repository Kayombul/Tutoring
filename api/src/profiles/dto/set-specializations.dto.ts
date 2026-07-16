import { ArrayMaxSize, IsArray, IsNumberString } from 'class-validator';

/** Replaces the tutor's full set of taught courses (FR-3.2). */
export class SetSpecializationsDto {
  @IsArray()
  @ArrayMaxSize(50)
  @IsNumberString({}, { each: true })
  courseIds!: string[];
}
