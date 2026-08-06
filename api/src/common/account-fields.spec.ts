import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { AccountPassword, NormalizedEmail, PersonName, PhoneNumber } from './account-fields';

class Fixture {
  @NormalizedEmail()
  email!: string;

  @PersonName()
  name!: string;

  @PhoneNumber()
  phone!: string;

  @AccountPassword()
  password!: string;
}

const VALID = {
  email: 'ada@unza.zm',
  name: 'Ada Mwansa',
  phone: '+260971234567',
  password: 'SuperSecret123',
};

/** Runs the same transform-then-validate sequence the global ValidationPipe applies. */
async function check(overrides: Partial<Record<keyof Fixture, unknown>>) {
  const instance = plainToInstance(Fixture, { ...VALID, ...overrides });
  const errors = await validate(instance);
  return { instance, failed: errors.map((e) => e.property) };
}

describe('account field guards', () => {
  it('accepts a well-formed account', async () => {
    const { failed } = await check({});
    expect(failed).toEqual([]);
  });

  describe('email', () => {
    it('trims and lowercases to one canonical stored form', async () => {
      const { instance, failed } = await check({ email: '  Ada@UNZA.zm ' });
      expect(failed).toEqual([]);
      expect(instance.email).toBe('ada@unza.zm');
    });

    it.each(['not-an-email', 'ada@', '@unza.zm', 'ada unza.zm', ''])(
      'rejects %p',
      async (email) => {
        const { failed } = await check({ email });
        expect(failed).toContain('email');
      },
    );
  });

  describe('name', () => {
    it('collapses whitespace', async () => {
      const { instance, failed } = await check({ name: '  Ada   Mwansa  ' });
      expect(failed).toEqual([]);
      expect(instance.name).toBe('Ada Mwansa');
    });

    it.each([
      ['whitespace only', '     '],
      ['single character', 'A'],
      ['digits only', '12345'],
      ['symbols only', '!!!!!'],
      ['leading digit', '2Pac'],
      ['an email address', 'ada@unza.zm'],
    ])('rejects %s', async (_label, name) => {
      const { failed } = await check({ name });
      expect(failed).toContain('name');
    });

    it.each([
      ["apostrophes", "N'gandu"],
      ['hyphens', 'Mary-Jane Phiri'],
      ['periods', 'J. Banda'],
      ['non-ASCII letters', 'Cholá Mwaǹsa'],
      ['an internal digit, as in this repo’s own fixtures', 'E2E User'],
    ])('accepts %s', async (_label, name) => {
      const { failed } = await check({ name });
      expect(failed).toEqual([]);
    });
  });

  describe('phone', () => {
    it('strips the separators people actually type', async () => {
      const { instance, failed } = await check({ phone: '+260 97 (123)-4567' });
      expect(failed).toEqual([]);
      expect(instance.phone).toBe('+260971234567');
    });

    it.each([
      ['too short', '12345'],
      ['too long', '1234567890123456'],
      ['letters', '+26097abcdef'],
      ['empty', ''],
    ])('rejects %s', async (_label, phone) => {
      const { failed } = await check({ phone });
      expect(failed).toContain('phone');
    });
  });

  describe('password', () => {
    it.each([
      ['under 8 characters', 'Ab1'],
      ['no digit', 'password'],
      ['no letter', '12345678'],
    ])('rejects one with %s', async (_label, password) => {
      const { failed } = await check({ password });
      expect(failed).toContain('password');
    });

    it('is taken exactly as typed — trimming would alter a credential', async () => {
      const { instance, failed } = await check({ password: '  Padded123  ' });
      expect(failed).toEqual([]);
      expect(instance.password).toBe('  Padded123  ');
    });
  });
});
