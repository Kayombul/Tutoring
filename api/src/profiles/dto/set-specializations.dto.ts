import { ArrayMaxSize, ArrayMinSize, IsArray, IsNumberString } from 'class-validator';

/** Replaces the tutor's full set of taught courses (FR-3.2). */
export class SetSpecializationsDto {
  @IsArray()
  // At least one. Every way a tutor is found — search, the matching-requests feed,
  // group-session creation — joins through tutor_specialization, so a tutor who saved an
  // empty set would silently disappear from the platform with no error to explain it.
  @ArrayMinSize(1, { message: 'a tutor must teach at least one course' })
  @ArrayMaxSize(50)
  @IsNumberString({}, { each: true })
  courseIds!: string[];
}
