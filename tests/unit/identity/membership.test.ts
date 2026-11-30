import { describe, expect, it } from 'vitest';
import { AppError } from '../../../src/contracts/errors.js';
import {
  assertCanRemoveMember,
  assertValidLeaderSuccessor,
  evaluateLeaveGroupDecision,
  validateLeaveGroupInput,
  validateTransferLeaderInput
} from '../../../src/domain/identity/group.js';

const LEADER_ID = '60000000-0000-4000-8000-000000000001';
const MEMBER_ID = '60000000-0000-4000-8000-000000000002';

describe('Domain: Membership lifecycle pure validation & decision table (slide/08)', () => {
  describe('validateLeaveGroupInput', () => {
    it('accepts boundary expectedVersion=1 with default confirmDeactivateGroup=false', () => {
      expect(validateLeaveGroupInput({ expectedVersion: 1 })).toEqual({
        expectedVersion: 1,
        confirmDeactivateGroup: false
      });
      expect(
        validateLeaveGroupInput({ expectedVersion: 5, confirmDeactivateGroup: true })
      ).toEqual({
        expectedVersion: 5,
        confirmDeactivateGroup: true
      });
    });

    it('rejects expectedVersion <= 0 or non-integer with 422', () => {
      for (const bad of [0, -1, 1.2]) {
        try {
          validateLeaveGroupInput({ expectedVersion: bad });
          expect.unreachable('should fail');
        } catch (err) {
          expect(err).toBeInstanceOf(AppError);
          const appErr = err as AppError;
          expect(appErr.statusCode).toBe(422);
          expect(appErr.code).toBe('VALIDATION_FAILED');
          expect(appErr.fieldErrors?.[0]?.field).toBe('expectedVersion');
        }
      }
    });
  });

  describe('validateTransferLeaderInput', () => {
    it('accepts valid confirmed=true and expectedVersion >= 1', () => {
      expect(
        validateTransferLeaderInput({
          expectedVersion: 1,
          successorAccountId: MEMBER_ID,
          confirmed: true
        })
      ).toEqual({
        expectedVersion: 1,
        successorAccountId: MEMBER_ID,
        confirmed: true
      });
    });

    it('rejects confirmed=false and invalid expectedVersion with 422', () => {
      try {
        validateTransferLeaderInput({
          expectedVersion: 0,
          successorAccountId: MEMBER_ID,
          confirmed: false
        });
        expect.unreachable('should fail');
      } catch (err) {
        const appErr = err as AppError;
        expect(appErr.statusCode).toBe(422);
        expect(appErr.code).toBe('VALIDATION_FAILED');
        const fields = appErr.fieldErrors?.map((f) => f.field) ?? [];
        expect(fields).toContain('expectedVersion');
        expect(fields).toContain('confirmed');
      }
    });
  });

  describe('evaluateLeaveGroupDecision (decision table: isLeader x otherActiveMemberCount x confirmDeactivateGroup)', () => {
    it('returns LEAVE_REGULAR for non-leader regardless of otherActiveMemberCount or confirmDeactivateGroup', () => {
      expect(
        evaluateLeaveGroupDecision({
          isLeader: false,
          otherActiveMemberCount: 2,
          confirmDeactivateGroup: false
        })
      ).toBe('LEAVE_REGULAR');

      expect(
        evaluateLeaveGroupDecision({
          isLeader: false,
          otherActiveMemberCount: 1,
          confirmDeactivateGroup: true
        })
      ).toBe('LEAVE_REGULAR');
    });

    it('throws 422 LEADER_TRANSFER_REQUIRED for leader when otherActiveMemberCount >= 1 (even if confirmDeactivateGroup=true)', () => {
      for (const confirm of [false, true]) {
        try {
          evaluateLeaveGroupDecision({
            isLeader: true,
            otherActiveMemberCount: 1,
            confirmDeactivateGroup: confirm
          });
          expect.unreachable('should fail');
        } catch (err) {
          const appErr = err as AppError;
          expect(appErr.statusCode).toBe(422);
          expect(appErr.code).toBe('LEADER_TRANSFER_REQUIRED');
        }
      }
    });

    it('throws 422 CONFIRM_GROUP_CLOSE for sole leader when confirmDeactivateGroup=false', () => {
      try {
        evaluateLeaveGroupDecision({
          isLeader: true,
          otherActiveMemberCount: 0,
          confirmDeactivateGroup: false
        });
        expect.unreachable('should fail');
      } catch (err) {
        const appErr = err as AppError;
        expect(appErr.statusCode).toBe(422);
        expect(appErr.code).toBe('CONFIRM_GROUP_CLOSE');
        expect(appErr.fieldErrors?.[0]?.field).toBe('confirmDeactivateGroup');
      }
    });

    it('returns DEACTIVATE_GROUP for sole leader when confirmDeactivateGroup=true', () => {
      expect(
        evaluateLeaveGroupDecision({
          isLeader: true,
          otherActiveMemberCount: 0,
          confirmDeactivateGroup: true
        })
      ).toBe('DEACTIVATE_GROUP');
    });
  });

  describe('assertCanRemoveMember', () => {
    it('allows removing a non-leader member', () => {
      expect(() =>
        assertCanRemoveMember({
          actorAccountId: LEADER_ID,
          targetAccountId: MEMBER_ID,
          targetIsLeader: false
        })
      ).not.toThrow();
    });

    it('rejects leader self-removal or removing a leader with 422', () => {
      for (const params of [
        { actorAccountId: LEADER_ID, targetAccountId: LEADER_ID, targetIsLeader: true },
        { actorAccountId: LEADER_ID, targetAccountId: LEADER_ID, targetIsLeader: false },
        { actorAccountId: LEADER_ID, targetAccountId: MEMBER_ID, targetIsLeader: true }
      ]) {
        try {
          assertCanRemoveMember(params);
          expect.unreachable('should fail');
        } catch (err) {
          const appErr = err as AppError;
          expect(appErr.statusCode).toBe(422);
          expect(appErr.code).toBe('VALIDATION_FAILED');
        }
      }
    });
  });

  describe('assertValidLeaderSuccessor', () => {
    it('accepts distinct ACTIVE USER account who is an ACTIVE member', () => {
      expect(() =>
        assertValidLeaderSuccessor({
          currentLeaderId: LEADER_ID,
          successorAccountId: MEMBER_ID,
          successorAccountActiveUser: true,
          successorMembershipActive: true
        })
      ).not.toThrow();
    });

    it('rejects self, inactive account, or inactive/non-member with 422 on successorAccountId', () => {
      const invalidCases = [
        {
          currentLeaderId: LEADER_ID,
          successorAccountId: LEADER_ID,
          successorAccountActiveUser: true,
          successorMembershipActive: true
        },
        {
          currentLeaderId: LEADER_ID,
          successorAccountId: MEMBER_ID,
          successorAccountActiveUser: false,
          successorMembershipActive: true
        },
        {
          currentLeaderId: LEADER_ID,
          successorAccountId: MEMBER_ID,
          successorAccountActiveUser: true,
          successorMembershipActive: false
        }
      ];

      for (const c of invalidCases) {
        try {
          assertValidLeaderSuccessor(c);
          expect.unreachable('should fail');
        } catch (err) {
          const appErr = err as AppError;
          expect(appErr.statusCode).toBe(422);
          expect(appErr.code).toBe('VALIDATION_FAILED');
          expect(appErr.fieldErrors?.[0]?.field).toBe('successorAccountId');
        }
      }
    });
  });
});
