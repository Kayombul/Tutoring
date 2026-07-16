import { BadRequestException } from '@nestjs/common';

/**
 * Parse a route param / DTO id string into a BigInt, rejecting anything that isn't a
 * positive integer. Ids are BigInt in the DB and travel as strings over the API.
 */
export function toBigId(value: string, field = 'id'): bigint {
  if (!/^\d+$/.test(value)) {
    throw new BadRequestException(`${field} must be a positive integer`);
  }
  return BigInt(value);
}
