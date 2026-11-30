import { describe, expect, it } from 'vitest';
import { AppError } from '../../../src/contracts/errors.js';
import {
  assertInvitationActionable,
  computeInvitationExpiresAt,
  isInvitationExpired,
  MAX_GROUP_DESCRIPTION_LENGTH,
  MAX_GROUP_NAME_LENGTH,
  projectEffectiveInvitationStatus,
  validateCreateGroupInput,
  validateExpectedVersion,
  validateInvitationStatusFilter,
  validateInviteMemberInput,
  validateRespondInvitationInput
} from '../../../src/domain/identity/group.js';

describe('Domain: Group & Invitation pure validation and lifecycle (slide/08 BVA & EP)', () => {
  describe('validateCreateGroupInput', () => {
    it('accepts valid name at boundaries (1 and 200 chars) and trims whitespace', () => {
      expect(validateCreateGroupInput({ name: '  A  ' })).toEqual({
        name: 'A',
        description: null
      });

      const exact200 = 'x'.repeat(MAX_GROUP_NAME_LENGTH);
      expect(validateCreateGroupInput({ name: exact200, description: '   ' })).toEqual({
        name: exact200,
        description: null
      });

      const exact2000 = 'm'.repeat(MAX_GROUP_DESCRIPTION_LENGTH);
      expect(validateCreateGroupInput({ name: 'Gia đình A', description: exact2000 })).toEqual({
        name: 'Gia đình A',
        description: exact2000
      });
    });

    it('rejects empty name, name > 200 chars, and description > 2000 chars with 422', () => {
      try {
        validateCreateGroupInput({ name: '   ' });
        expect.unreachable('should fail');
      } catch (err) {
        expect(err).toBeInstanceOf(AppError);
        const appErr = err as AppError;
        expect(appErr.statusCode).toBe(422);
        expect(appErr.code).toBe('VALIDATION_FAILED');
        expect(appErr.fieldErrors?.some((e) => e.field === 'name')).toBe(true);
      }

      expect(() =>
        validateCreateGroupInput({ name: 'x'.repeat(MAX_GROUP_NAME_LENGTH + 1) })
      ).toThrowError(AppError);

      try {
        validateCreateGroupInput({
          name: 'Gia đình A',
          description: 'd'.repeat(MAX_GROUP_DESCRIPTION_LENGTH + 1)
        });
        expect.unreachable('should fail');
      } catch (err) {
        const appErr = err as AppError;
        expect(appErr.statusCode).toBe(422);
        expect(appErr.fieldErrors?.some((e) => e.field === 'description')).toBe(true);
      }
    });
  });

  describe('validateInviteMemberInput & validateExpectedVersion', () => {
    it('normalizes recipientIdentifier and checks version >= 1', () => {
      expect(
        validateInviteMemberInput({
          recipientIdentifier: '  UserB@Example.Invalid  ',
          expectedVersion: 1
        })
      ).toEqual({
        recipientIdentifier: 'userb@example.invalid',
        expectedVersion: 1
      });
    });

    it('rejects blank recipientIdentifier and version 0 / non-integer', () => {
      expect(() =>
        validateInviteMemberInput({ recipientIdentifier: '   ', expectedVersion: 1 })
      ).toThrowError(AppError);
      expect(() =>
        validateInviteMemberInput({ recipientIdentifier: 'user_b', expectedVersion: 0 })
      ).toThrowError(AppError);
      expect(() => validateExpectedVersion(0)).toThrowError(AppError);
      expect(() => validateExpectedVersion(1.5)).toThrowError(AppError);
      expect(validateExpectedVersion(1)).toBe(1);
    });
  });

  describe('validateInvitationStatusFilter & validateRespondInvitationInput', () => {
    it('accepts all 5 valid invitation statuses and undefined', () => {
      expect(validateInvitationStatusFilter(undefined)).toBeUndefined();
      for (const s of ['PENDING', 'ACCEPTED', 'REJECTED', 'CANCELLED', 'EXPIRED']) {
        expect(validateInvitationStatusFilter(s)).toBe(s);
      }
    });

    it('rejects invalid invitation status with 422', () => {
      try {
        validateInvitationStatusFilter('UNKNOWN');
        expect.unreachable('should fail');
      } catch (err) {
        const appErr = err as AppError;
        expect(appErr.statusCode).toBe(422);
        expect(appErr.fieldErrors?.[0]?.field).toBe('status');
      }
    });

    it('validates ACCEPT/REJECT decisions and rejects invalid decisions', () => {
      expect(validateRespondInvitationInput({ decision: 'ACCEPT', expectedVersion: 1 })).toEqual({
        decision: 'ACCEPT',
        expectedVersion: 1
      });
      expect(validateRespondInvitationInput({ decision: 'REJECT', expectedVersion: 2 })).toEqual({
        decision: 'REJECT',
        expectedVersion: 2
      });
      expect(() =>
        validateRespondInvitationInput({
          decision: 'CANCEL' as 'ACCEPT',
          expectedVersion: 1
        })
      ).toThrowError(AppError);
    });
  });

  describe('expiry boundary (now >= expiresAt) and actionable guard', () => {
    const sentAt = new Date('2026-11-18T01:00:00.000Z');
    const expiresAt = computeInvitationExpiresAt(sentAt, 7);

    it('computes exact 7-day TTL expiry in UTC ISO format', () => {
      expect(expiresAt).toBe('2026-11-25T01:00:00.000Z');
    });

    it('treats 1ms before expiry as NOT expired, exact expiresAt and 1ms after as EXPIRED', () => {
      const before = new Date('2026-11-25T00:59:59.999Z');
      const exact = new Date('2026-11-25T01:00:00.000Z');
      const after = new Date('2026-11-25T01:00:00.001Z');

      expect(isInvitationExpired(expiresAt, before)).toBe(false);
      expect(isInvitationExpired(expiresAt, exact)).toBe(true);
      expect(isInvitationExpired(expiresAt, after)).toBe(true);

      expect(projectEffectiveInvitationStatus('PENDING', expiresAt, before)).toBe('PENDING');
      expect(projectEffectiveInvitationStatus('PENDING', expiresAt, exact)).toBe('EXPIRED');
      expect(projectEffectiveInvitationStatus('ACCEPTED', expiresAt, after)).toBe('ACCEPTED');
    });

    it('assertInvitationActionable prioritizes INVITATION_NOT_PENDING over VERSION_CONFLICT for expired/handled rows', () => {
      const before = new Date('2026-11-24T00:00:00.000Z');
      const exact = new Date('2026-11-25T01:00:00.000Z');

      // Valid pending & matching version -> passes
      expect(() =>
        assertInvitationActionable({
          status: 'PENDING',
          expiresAt,
          now: before,
          currentVersion: 1,
          expectedVersion: 1
        })
      ).not.toThrow();

      // Still pending & unexpired, version mismatch -> 409 VERSION_CONFLICT
      try {
        assertInvitationActionable({
          status: 'PENDING',
          expiresAt,
          now: before,
          currentVersion: 2,
          expectedVersion: 1
        });
        expect.unreachable('should fail');
      } catch (err) {
        const appErr = err as AppError;
        expect(appErr.statusCode).toBe(409);
        expect(appErr.code).toBe('VERSION_CONFLICT');
      }

      // Expired at exact boundary -> 409 INVITATION_NOT_PENDING
      try {
        assertInvitationActionable({
          status: 'PENDING',
          expiresAt,
          now: exact,
          currentVersion: 1,
          expectedVersion: 1
        });
        expect.unreachable('should fail');
      } catch (err) {
        const appErr = err as AppError;
        expect(appErr.statusCode).toBe(409);
        expect(appErr.code).toBe('INVITATION_NOT_PENDING');
      }

      // Already CANCELLED (even with stale version 1 vs 2) -> 409 INVITATION_NOT_PENDING
      try {
        assertInvitationActionable({
          status: 'CANCELLED',
          expiresAt,
          now: before,
          currentVersion: 2,
          expectedVersion: 1
        });
        expect.unreachable('should fail');
      } catch (err) {
        const appErr = err as AppError;
        expect(appErr.statusCode).toBe(409);
        expect(appErr.code).toBe('INVITATION_NOT_PENDING');
      }
    });
  });
});
