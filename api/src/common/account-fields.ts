import { applyDecorators } from '@nestjs/common';
import { Transform } from 'class-transformer';
import { IsEmail, IsString, Matches, MaxLength, MinLength } from 'class-validator';

/**
 * Shared validation + normalisation for the account fields a user types themselves
 * (URGENT_BUGS item 4, "input guards" half).
 *
 * Two things were wrong before this existed:
 *
 *  1. Nothing was normalised. Names kept their leading/trailing whitespace, an email with
 *     a stray trailing space missed the account lookup entirely, and a phone typed the way
 *     people actually write one — `+260 97 123 4567` — was rejected outright for
 *     containing spaces.
 *  2. The rules were copy-pasted. The 7–15 digit phone regex appeared verbatim in three
 *     DTOs, which is exactly how they drift apart.
 *
 * Note on email case specifically: `app_user.email` is a Postgres `citext` column, so
 * uniqueness and lookups were *already* case-insensitive and mixed capitalisation never
 * forked an account or broke a sign-in. Lowercasing here is canonicalisation — one stored
 * form, so exports, logs and admin searches agree — not a correctness fix. The trimming
 * is the part that fixes a real failure, since citext folds case but not whitespace.
 *
 * Normalisation runs as a class-transformer `@Transform`, which works because the global
 * pipe in `main.ts` is constructed with `transform: true`. Order matters: transforms run
 * before validators, so each rule below validates the *cleaned* value.
 *
 * These are format guards only. Proving the address or number actually belongs to the
 * person is the separate "authenticity verification" half of item 4.
 */

/** Trim, collapse runs of internal whitespace to one space, and coerce non-strings to ''. */
const collapseWhitespace = ({ value }: { value: unknown }): unknown =>
  typeof value === 'string' ? value.trim().replace(/\s+/g, ' ') : value;

/**
 * Must begin with a letter; thereafter letters, digits, spaces, hyphens, apostrophes and
 * periods. Unicode-aware, because Zambian names are not ASCII-only.
 *
 * This rejects the junk class the owner could type — `12345`, `!!!!!`, `.`, `@@@` — without
 * inventing rules about what a real name looks like. Digits are allowed after the first
 * character on purpose: forbidding them outright is the classic over-strict name validator,
 * and it already broke two of this repo's own fixtures ("E2E User", "Prof E2E"). The leading
 * -letter requirement is what does the actual work here.
 */
const NAME_PATTERN = /^[\p{L}\p{M}][\p{L}\p{M}0-9'.\- ]*$/u;

/** 7–15 digits, optional leading '+' (FR-1.1). Separators are stripped before this runs. */
const PHONE_PATTERN = /^\+?[0-9]{7,15}$/;

/** At least one letter and one digit. Length is enforced separately. */
const PASSWORD_PATTERN = /^(?=.*[A-Za-z])(?=.*[0-9]).+$/;

/**
 * Email, trimmed and lowercased to a single canonical form. The trim is load-bearing (the
 * citext column folds case but not whitespace); the lowercase is for consistency. 254 is
 * the RFC 5321 maximum address length — without a cap the column takes whatever is sent.
 */
export function NormalizedEmail(): PropertyDecorator {
  return applyDecorators(
    Transform(({ value }) => (typeof value === 'string' ? value.trim().toLowerCase() : value)),
    IsString(),
    MaxLength(254),
    IsEmail({}, { message: 'email must be a valid email address' }),
  );
}

/** A person's display name: whitespace-collapsed, 2–120 chars, must look like a name. */
export function PersonName(): PropertyDecorator {
  return applyDecorators(
    Transform(collapseWhitespace),
    IsString(),
    MinLength(2, { message: 'name must be at least 2 characters' }),
    MaxLength(120),
    Matches(NAME_PATTERN, {
      message: 'name must start with a letter and may not contain symbols',
    }),
  );
}

/**
 * Phone number. Strips the separators people naturally type — spaces, hyphens, parentheses
 * and dots — before checking the digit rule, so `+260 97 123 4567` is accepted and stored
 * as `+260971234567` rather than being bounced back at the user.
 */
export function PhoneNumber(): PropertyDecorator {
  return applyDecorators(
    Transform(({ value }) =>
      typeof value === 'string' ? value.replace(/[\s\-().]/g, '') : value,
    ),
    IsString(),
    Matches(PHONE_PATTERN, {
      message: 'phone must be 7–15 digits, optionally prefixed with +',
    }),
  );
}

/**
 * Account password. Not normalised — a password is taken exactly as typed, since trimming
 * it would silently change a credential the user may have deliberately padded.
 *
 * The letter-and-digit rule is intentionally modest. Anything stricter pushes people
 * toward writing passwords down, and with no recovery flow in the pilot yet (item 3) a
 * forgotten password is currently unrecoverable.
 */
export function AccountPassword(): PropertyDecorator {
  return applyDecorators(
    IsString(),
    MinLength(8, { message: 'password must be at least 8 characters' }),
    MaxLength(128),
    Matches(PASSWORD_PATTERN, {
      message: 'password must contain at least one letter and one number',
    }),
  );
}
