import { describe, expect, it } from 'vitest';
import type { AffectedMembershipSummary } from '../../../src/contracts/admin-account.js';
import {
  assertNotProtectedAdmin,
  computeDeactivationImpact,
  selectLeaderSuccessor,
  validateAdminCreateAccountInput,
  validateAdminUpdateAccountInput,
  validateDeactivateAccountInput,
  validateListAccountsFilter,
  validateLockAccountInput,
  validateUnlockAccountInput
} from '../../../src/domain/identity/admin-account.js';

describe('Unit: Admin Account domain validation, protection, successor selection & impact fingerprint (T-11 / slide 08)', () => {
  describe('validateListAccountsFilter', () => {
    it('normalizes q and accepts valid statuses', () => {
      expect(validateListAccountsFilter({ q: '  thanh  ', status: 'ACTIVE' })).toEqual({
        q: 'thanh',
        status: 'ACTIVE'
      });
      expect(validateListAccountsFilter({ q: '   ', status: 'LOCKED' })).toEqual({
        q: undefined,
        status: 'LOCKED'
      });
      expect(validateListAccountsFilter({ status: 'DEACTIVATED' })).toEqual({
        q: undefined,
        status: 'DEACTIVATED'
      });
    });

    it('enforces q boundary 200 vs 201 and rejects invalid status', () => {
      expect(validateListAccountsFilter({ q: 'a'.repeat(200) }).q).toHaveLength(200);
      expect(() => validateListAccountsFilter({ q: 'a'.repeat(201) })).toThrowError(
        expect.objectContaining({ statusCode: 422, code: 'VALIDATION_FAILED' })
      );
      expect(() => validateListAccountsFilter({ status: 'PENDING' })).toThrowError(
        expect.objectContaining({ statusCode: 422, code: 'VALIDATION_FAILED' })
      );
      expect(() => validateListAccountsFilter({ status: '' })).toThrowError(
        expect.objectContaining({ statusCode: 422, code: 'VALIDATION_FAILED' })
      );
    });
  });

  describe('validateAdminCreateAccountInput', () => {
    it('normalizes displayName/username/email and preserves untrimmed initialPassword', () => {
      const res = validateAdminCreateAccountInput({
        displayName: '  Nguyễn Văn A  ',
        username: '  User_One  ',
        email: '  User.One@Example.Invalid  ',
        initialPassword: '  pass12  '
      });
      expect(res).toEqual({
        displayName: 'Nguyễn Văn A',
        username: 'user_one',
        email: 'user.one@example.invalid',
        initialPassword: '  pass12  '
      });
    });

    it('enforces UTF-8 byte length boundaries [8..72] on initialPassword', () => {
      // 7 bytes -> fail
      expect(() =>
        validateAdminCreateAccountInput({
          displayName: 'User',
          username: 'user_7b',
          email: 'u7@example.invalid',
          initialPassword: '1234567'
        })
      ).toThrowError(expect.objectContaining({ statusCode: 422, code: 'VALIDATION_FAILED' }));

      // 8 bytes -> pass
      expect(
        validateAdminCreateAccountInput({
          displayName: 'User',
          username: 'user_8b',
          email: 'u8@example.invalid',
          initialPassword: '12345678'
        }).initialPassword
      ).toBe('12345678');

      // 72 bytes -> pass
      const pass72 = 'a'.repeat(72);
      expect(
        validateAdminCreateAccountInput({
          displayName: 'User',
          username: 'user_72b',
          email: 'u72@example.invalid',
          initialPassword: pass72
        }).initialPassword
      ).toBe(pass72);

      // 73 bytes -> fail (also multibyte char pushing over 72 bytes)
      expect(() =>
        validateAdminCreateAccountInput({
          displayName: 'User',
          username: 'user_73b',
          email: 'u73@example.invalid',
          initialPassword: 'a'.repeat(71) + 'á' // 71 + 2 = 73 bytes
        })
      ).toThrowError(expect.objectContaining({ statusCode: 422, code: 'VALIDATION_FAILED' }));
    });
  });

  describe('validateAdminUpdateAccountInput', () => {
    it('accepts username/email update without expectedProfileVersion', () => {
      const res = validateAdminUpdateAccountInput({
        expectedVersion: 1,
        username: '  New_Name ',
        email: ' NEW@Example.Invalid '
      });
      expect(res).toEqual({
        expectedVersion: 1,
        username: 'new_name',
        email: 'new@example.invalid',
        displayName: undefined,
        expectedProfileVersion: undefined
      });
    });

    it('requires expectedProfileVersion >= 1 whenever displayName is provided', () => {
      expect(() =>
        validateAdminUpdateAccountInput({
          expectedVersion: 1,
          displayName: 'Tên mới'
        })
      ).toThrowError(expect.objectContaining({ statusCode: 422, code: 'VALIDATION_FAILED' }));

      expect(
        validateAdminUpdateAccountInput({
          expectedVersion: 1,
          displayName: '  Tên mới  ',
          expectedProfileVersion: 2
        })
      ).toEqual({
        expectedVersion: 1,
        username: undefined,
        email: undefined,
        displayName: 'Tên mới',
        expectedProfileVersion: 2
      });
    });

    it('rejects empty patch (no mutable fields) and non-positive versions', () => {
      expect(() => validateAdminUpdateAccountInput({ expectedVersion: 1 })).toThrowError(
        expect.objectContaining({ statusCode: 422, code: 'VALIDATION_FAILED' })
      );
      expect(() =>
        validateAdminUpdateAccountInput({ expectedVersion: 0, username: 'valid_user' })
      ).toThrowError(expect.objectContaining({ statusCode: 422, code: 'VALIDATION_FAILED' }));
    });
  });

  describe('lock, unlock, deactivate input validators & sole ADMIN protection', () => {
    it('enforces reason length boundaries [1..1000] and positive expectedVersion', () => {
      expect(validateLockAccountInput({ expectedVersion: 1, reason: '  Lý do  ' })).toEqual({
        expectedVersion: 1,
        reason: 'Lý do'
      });
      expect(validateLockAccountInput({ expectedVersion: 1, reason: 'x'.repeat(1000) }).reason).toHaveLength(
        1000
      );
      expect(() => validateLockAccountInput({ expectedVersion: 1, reason: '   ' })).toThrowError(
        expect.objectContaining({ statusCode: 422 })
      );
      expect(() =>
        validateLockAccountInput({ expectedVersion: 1, reason: 'x'.repeat(1001) })
      ).toThrowError(expect.objectContaining({ statusCode: 422 }));
      expect(() => validateUnlockAccountInput({ expectedVersion: 0 })).toThrowError(
        expect.objectContaining({ statusCode: 422 })
      );
    });

    it('requires confirmGroupImpact=true and non-empty impactFingerprint on deactivate', () => {
      expect(() =>
        validateDeactivateAccountInput({
          expectedVersion: 1,
          reason: 'Yêu cầu người dùng',
          confirmGroupImpact: false,
          impactFingerprint: 'sha256:abc'
        })
      ).toThrowError(expect.objectContaining({ statusCode: 422 }));

      expect(() =>
        validateDeactivateAccountInput({
          expectedVersion: 1,
          reason: 'Yêu cầu người dùng',
          confirmGroupImpact: true,
          impactFingerprint: '   '
        })
      ).toThrowError(expect.objectContaining({ statusCode: 422 }));

      expect(
        validateDeactivateAccountInput({
          expectedVersion: 2,
          reason: '  Yêu cầu  ',
          confirmGroupImpact: true,
          impactFingerprint: '  sha256:abc  '
        })
      ).toEqual({
        expectedVersion: 2,
        reason: 'Yêu cầu',
        confirmGroupImpact: true,
        impactFingerprint: 'sha256:abc'
      });
    });

    it('blocks ADMIN target with 403 FORBIDDEN and allows USER target', () => {
      expect(() => assertNotProtectedAdmin('ADMIN')).toThrowError(
        expect.objectContaining({ statusCode: 403, code: 'FORBIDDEN' })
      );
      expect(() => assertNotProtectedAdmin('USER')).not.toThrow();
    });
  });

  describe('selectLeaderSuccessor & computeDeactivationImpact (DB-T16 / SQ-15)', () => {
    const targetId = '00000000-0000-4000-8000-000000000001';
    const lockedEarlierId = '00000000-0000-4000-8000-000000000002';
    const tieAId = '00000000-0000-4000-8000-000000000003';
    const tieBId = '00000000-0000-4000-8000-000000000004';
    const laterId = '00000000-0000-4000-8000-000000000005';

    it('picks earliest ACTIVE USER by (joinedAt ASC, accountId ASC) and skips LOCKED/DEACTIVATED/target', () => {
      const members = [
        {
          accountId: targetId,
          joinedAt: '2026-11-01T00:00:00.000Z',
          membershipVersion: 1,
          isLeader: true,
          accountStatus: 'ACTIVE' as const,
          systemRole: 'USER' as const
        },
        {
          accountId: lockedEarlierId,
          joinedAt: '2026-11-02T00:00:00.000Z',
          membershipVersion: 1,
          isLeader: false,
          accountStatus: 'LOCKED' as const,
          systemRole: 'USER' as const
        },
        {
          accountId: tieBId,
          joinedAt: '2026-11-03T00:00:00.000Z',
          membershipVersion: 1,
          isLeader: false,
          accountStatus: 'ACTIVE' as const,
          systemRole: 'USER' as const
        },
        {
          accountId: tieAId,
          joinedAt: '2026-11-03T00:00:00.000Z',
          membershipVersion: 1,
          isLeader: false,
          accountStatus: 'ACTIVE' as const,
          systemRole: 'USER' as const
        },
        {
          accountId: laterId,
          joinedAt: '2026-11-04T00:00:00.000Z',
          membershipVersion: 1,
          isLeader: false,
          accountStatus: 'ACTIVE' as const,
          systemRole: 'USER' as const
        }
      ];

      expect(selectLeaderSuccessor(targetId, members)).toBe(tieAId);

      // When only target + LOCKED remain -> null (group must deactivate)
      expect(selectLeaderSuccessor(targetId, members.slice(0, 2))).toBeNull();
    });

    it('computes groupActions for leader groups only while hashing all affected memberships into sha256 fingerprint', () => {
      const baseMemberships: AffectedMembershipSummary[] = [
        {
          groupId: '10000000-0000-4000-8000-000000000002',
          groupVersion: 3,
          targetIsLeader: true,
          targetMembershipVersion: 1,
          activeMembers: [
            {
              accountId: targetId,
              joinedAt: '2026-11-01T00:00:00.000Z',
              membershipVersion: 1,
              isLeader: true,
              accountStatus: 'ACTIVE',
              systemRole: 'USER'
            },
            {
              accountId: lockedEarlierId,
              joinedAt: '2026-11-02T00:00:00.000Z',
              membershipVersion: 1,
              isLeader: false,
              accountStatus: 'LOCKED',
              systemRole: 'USER'
            }
          ]
        },
        {
          groupId: '10000000-0000-4000-8000-000000000001',
          groupVersion: 2,
          targetIsLeader: true,
          targetMembershipVersion: 1,
          activeMembers: [
            {
              accountId: targetId,
              joinedAt: '2026-11-01T00:00:00.000Z',
              membershipVersion: 1,
              isLeader: true,
              accountStatus: 'ACTIVE',
              systemRole: 'USER'
            },
            {
              accountId: tieAId,
              joinedAt: '2026-11-03T00:00:00.000Z',
              membershipVersion: 1,
              isLeader: false,
              accountStatus: 'ACTIVE',
              systemRole: 'USER'
            }
          ]
        },
        {
          groupId: '10000000-0000-4000-8000-000000000003',
          groupVersion: 5,
          targetIsLeader: false,
          targetMembershipVersion: 2,
          activeMembers: [
            {
              accountId: laterId,
              joinedAt: '2026-11-01T00:00:00.000Z',
              membershipVersion: 1,
              isLeader: true,
              accountStatus: 'ACTIVE',
              systemRole: 'USER'
            },
            {
              accountId: targetId,
              joinedAt: '2026-11-02T00:00:00.000Z',
              membershipVersion: 2,
              isLeader: false,
              accountStatus: 'ACTIVE',
              systemRole: 'USER'
            }
          ]
        }
      ];

      const impact1 = computeDeactivationImpact(targetId, 'ACTIVE', baseMemberships);
      expect(impact1.impactFingerprint).toMatch(/^sha256:[0-9a-f]{64}$/);
      expect(impact1.groupActions).toEqual([
        {
          groupId: '10000000-0000-4000-8000-000000000001',
          action: 'TRANSFER_LEADER',
          successorAccountId: tieAId
        },
        {
          groupId: '10000000-0000-4000-8000-000000000002',
          action: 'DEACTIVATE_GROUP',
          successorAccountId: null
        }
      ]);

      // Order-independent fingerprint
      const impactReversed = computeDeactivationImpact(
        targetId,
        'ACTIVE',
        [...baseMemberships].reverse()
      );
      expect(impactReversed.impactFingerprint).toBe(impact1.impactFingerprint);

      // Mutating even the non-leader group's version changes the fingerprint
      const mutated = baseMemberships.map((m) =>
        m.groupId === '10000000-0000-4000-8000-000000000003'
          ? { ...m, groupVersion: m.groupVersion + 1 }
          : m
      );
      const impactMutated = computeDeactivationImpact(targetId, 'ACTIVE', mutated);
      expect(impactMutated.impactFingerprint).not.toBe(impact1.impactFingerprint);

      // Already DEACTIVATED target returns empty groupActions with valid sha256 fingerprint
      const impactDeactivated = computeDeactivationImpact(targetId, 'DEACTIVATED', baseMemberships);
      expect(impactDeactivated.groupActions).toEqual([]);
      expect(impactDeactivated.impactFingerprint).toMatch(/^sha256:[0-9a-f]{64}$/);
    });
  });
});
