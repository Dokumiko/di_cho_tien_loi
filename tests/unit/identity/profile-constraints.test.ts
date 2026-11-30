import { describe, expect, it } from 'vitest';
import { AppError } from '../../../src/contracts/errors.js';
import type {
  DietaryRuleLookupRecord,
  DinerConstraintDataRecord,
  ProfileConstraintView
} from '../../../src/contracts/profile.js';
import {
  detectRemovedConstraints,
  DINER_CONSTRAINTS_UNAVAILABLE_MESSAGE,
  evaluateDinersConstraintBundle,
  hasConstraintsChanged,
  MAX_CONSTRAINTS_PER_PROFILE,
  MAX_DISPLAY_NAME_LENGTH,
  MAX_RAW_CONSTRAINT_LENGTH,
  reconcileDesiredConstraints,
  validateConstraintsAgainstCatalog,
  validateProfileWriteInput
} from '../../../src/domain/identity/profile-constraints.js';

const RULE_PEANUT = '11111111-1111-4111-8111-111111111111';
const RULE_VEGETARIAN = '22222222-2222-4222-8222-222222222222';
const RULE_LOW_SALT = '33333333-3333-4333-8333-333333333333';
const USER_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const USER_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

describe('Unit: profile-constraints (UC-03, H1, DB-T03)', () => {
  describe('validateProfileWriteInput — equivalence & boundary values', () => {
    it('accepts valid displayName boundaries (1 and 200 chars) and rawValue boundary (2000 chars)', () => {
      const minRes = validateProfileWriteInput({
        expectedVersion: 1,
        displayName: ' A ',
        constraints: [],
        confirmConstraints: true
      });
      expect(minRes.displayName).toBe('A');
      expect(minRes.confirmRemoval).toBe(false);

      const maxName = 'x'.repeat(MAX_DISPLAY_NAME_LENGTH);
      const maxRaw = 'r'.repeat(MAX_RAW_CONSTRAINT_LENGTH);
      const maxRes = validateProfileWriteInput({
        expectedVersion: 2,
        displayName: maxName,
        constraints: [{ rawValue: maxRaw, strength: 'HARD' }],
        confirmConstraints: true,
        confirmRemoval: true
      });
      expect(maxRes.displayName.length).toBe(MAX_DISPLAY_NAME_LENGTH);
      expect(maxRes.constraints[0]?.rawText?.length).toBe(MAX_RAW_CONSTRAINT_LENGTH);
    });

    it('rejects displayName empty or > 200 chars, rawValue empty or > 2000 chars, and invalid version', () => {
      expect(() =>
        validateProfileWriteInput({
          expectedVersion: 0,
          displayName: '   ',
          constraints: [],
          confirmConstraints: false
        })
      ).toThrowError(AppError);

      expect(() =>
        validateProfileWriteInput({
          expectedVersion: 1,
          displayName: 'a'.repeat(MAX_DISPLAY_NAME_LENGTH + 1),
          constraints: [],
          confirmConstraints: false
        })
      ).toThrowError(AppError);

      expect(() =>
        validateProfileWriteInput({
          expectedVersion: 1,
          displayName: 'Hợp lệ',
          constraints: [{ rawValue: '   ', strength: 'HARD' }],
          confirmConstraints: false
        })
      ).toThrowError(AppError);

      expect(() =>
        validateProfileWriteInput({
          expectedVersion: 1,
          displayName: 'Hợp lệ',
          constraints: [{ rawValue: 'r'.repeat(MAX_RAW_CONSTRAINT_LENGTH + 1), strength: 'HARD' }],
          confirmConstraints: false
        })
      ).toThrowError(AppError);
    });

    it('enforces ruleId XOR rawValue, rejects duplicate ruleIds and > 100 constraints', () => {
      // Neither ruleId nor rawValue
      expect(() =>
        validateProfileWriteInput({
          expectedVersion: 1,
          displayName: 'A',
          constraints: [{ strength: 'HARD' }],
          confirmConstraints: false
        })
      ).toThrowError(AppError);

      // Both ruleId and rawValue
      expect(() =>
        validateProfileWriteInput({
          expectedVersion: 1,
          displayName: 'A',
          constraints: [{ ruleId: RULE_PEANUT, rawValue: 'Đậu phộng', strength: 'HARD' }],
          confirmConstraints: false
        })
      ).toThrowError(AppError);

      // Duplicate ruleId
      expect(() =>
        validateProfileWriteInput({
          expectedVersion: 1,
          displayName: 'A',
          constraints: [
            { ruleId: RULE_PEANUT, strength: 'HARD' },
            { ruleId: RULE_PEANUT, strength: 'HARD' }
          ],
          confirmConstraints: false
        })
      ).toThrowError(AppError);

      // Exceeding 100 constraints
      const tooMany = Array.from({ length: MAX_CONSTRAINTS_PER_PROFILE + 1 }, (_, idx) => ({
        rawValue: `ràng buộc ${idx}`,
        strength: 'SOFT' as const
      }));
      expect(() =>
        validateProfileWriteInput({
          expectedVersion: 1,
          displayName: 'A',
          constraints: tooMany,
          confirmConstraints: false
        })
      ).toThrowError(AppError);
    });
  });

  describe('validateConstraintsAgainstCatalog — ALLERGEN always HARD & ACTIVE rule', () => {
    const rules = new Map<string, DietaryRuleLookupRecord>([
      [
        RULE_PEANUT,
        {
          ruleId: RULE_PEANUT,
          ruleKind: 'ALLERGEN',
          allergenFoodId: '44444444-4444-4444-8444-444444444444',
          allergenCategoryId: null,
          evaluatorKey: null,
          status: 'ACTIVE',
          version: 1
        }
      ],
      [
        RULE_VEGETARIAN,
        {
          ruleId: RULE_VEGETARIAN,
          ruleKind: 'DIET',
          allergenFoodId: null,
          allergenCategoryId: null,
          evaluatorKey: 'diet.vegetarian',
          status: 'ACTIVE',
          version: 1
        }
      ],
      [
        RULE_LOW_SALT,
        {
          ruleId: RULE_LOW_SALT,
          ruleKind: 'TASTE',
          allergenFoodId: null,
          allergenCategoryId: null,
          evaluatorKey: 'taste.low_salt',
          status: 'INACTIVE',
          version: 2
        }
      ]
    ]);

    it('rejects SOFT strength for ALLERGEN rule and INACTIVE rules', () => {
      expect(() =>
        validateConstraintsAgainstCatalog(
          [{ ruleId: RULE_PEANUT, rawText: null, strength: 'SOFT' }],
          rules
        )
      ).toThrowError(AppError);

      expect(() =>
        validateConstraintsAgainstCatalog(
          [{ ruleId: RULE_LOW_SALT, rawText: null, strength: 'SOFT' }],
          rules
        )
      ).toThrowError(AppError);
    });

    it('accepts HARD ALLERGEN and SOFT/HARD ACTIVE DIET', () => {
      expect(() =>
        validateConstraintsAgainstCatalog(
          [
            { ruleId: RULE_PEANUT, rawText: null, strength: 'HARD' },
            { ruleId: RULE_VEGETARIAN, rawText: null, strength: 'SOFT' }
          ],
          rules
        )
      ).not.toThrow();
    });
  });

  describe('detectRemovedConstraints, hasConstraintsChanged & reconcileDesiredConstraints', () => {
    const existing: ProfileConstraintView[] = [
      { constraintId: 'c1', ruleId: RULE_PEANUT, rawValue: null, strength: 'HARD' },
      { constraintId: 'c2', ruleId: null, rawValue: 'Dị ứng tôm hùm', strength: 'HARD' }
    ];

    it('detects removal of standard or raw constraint and preserves IDs when unchanged', () => {
      expect(
        detectRemovedConstraints(existing, [
          { ruleId: RULE_PEANUT, rawText: null, strength: 'HARD' },
          { ruleId: null, rawText: 'Dị ứng tôm hùm', strength: 'HARD' }
        ])
      ).toBe(false);

      expect(
        hasConstraintsChanged(existing, [
          { ruleId: RULE_PEANUT, rawText: null, strength: 'HARD' },
          { ruleId: null, rawText: 'Dị ứng tôm hùm', strength: 'HARD' }
        ])
      ).toBe(false);

      expect(
        detectRemovedConstraints(existing, [
          { ruleId: RULE_PEANUT, rawText: null, strength: 'HARD' }
        ])
      ).toBe(true);

      const reconciled = reconcileDesiredConstraints(existing, [
        { ruleId: RULE_PEANUT, rawText: null, strength: 'HARD' },
        { ruleId: null, rawText: 'Dị ứng tôm hùm', strength: 'HARD' },
        { ruleId: null, rawText: 'Không ăn hành', strength: 'SOFT' }
      ]);
      expect(reconciled[0]).toMatchObject({ constraintId: 'c1', isNewlyCreated: false });
      expect(reconciled[1]).toMatchObject({ constraintId: 'c2', isNewlyCreated: false });
      expect(reconciled[2]?.isNewlyCreated).toBe(true);
    });
  });

  describe('evaluateDinersConstraintBundle — decision table (H1 / DB-T03)', () => {
    function makeDiner(overrides: Partial<DinerConstraintDataRecord> = {}): DinerConstraintDataRecord {
      return {
        accountId: USER_A,
        accountStatus: 'ACTIVE',
        profileVersion: 2,
        constraintsConfirmedAt: '2026-11-25T02:00:00.000Z',
        membershipStatus: 'ACTIVE',
        membershipVersion: 1,
        grantVersion: 1,
        grantRevokedAt: null,
        constraints: [
          {
            constraintId: 'c1',
            ruleId: RULE_PEANUT,
            rawText: null,
            strength: 'HARD',
            ruleKind: 'ALLERGEN',
            ruleStatus: 'ACTIVE',
            ruleVersion: 1,
            allergenFoodId: '44444444-4444-4444-8444-444444444444',
            allergenCategoryId: null,
            evaluatorKey: null
          }
        ],
        ...overrides
      };
    }

    it('succeeds in PERSONAL scope for self and rejects another accountId', () => {
      const bundle = evaluateDinersConstraintBundle('PERSONAL', USER_A, [USER_A], [makeDiner()]);
      expect(bundle.hardRules).toEqual([RULE_PEANUT]);
      expect(bundle.softRules).toEqual([]);
      expect(bundle.unresolvedHard).toBe(false);
      expect(bundle.stamps).toEqual([
        { accountId: USER_A, profileVersion: 2, grantVersion: null, membershipVersion: null }
      ]);

      expect(() =>
        evaluateDinersConstraintBundle('PERSONAL', USER_A, [USER_B], [makeDiner({ accountId: USER_B })])
      ).toThrowError(DINER_CONSTRAINTS_UNAVAILABLE_MESSAGE);
    });

    it('in GROUP scope: self needs no grant, other diner requires active grant & membership', () => {
      const selfNoGrant = makeDiner({ accountId: USER_A, grantVersion: null, grantRevokedAt: null });
      const otherWithGrant = makeDiner({
        accountId: USER_B,
        profileVersion: 4,
        grantVersion: 2,
        grantRevokedAt: null,
        membershipVersion: 3,
        constraints: [
          {
            constraintId: 'c2',
            ruleId: RULE_VEGETARIAN,
            rawText: null,
            strength: 'SOFT',
            ruleKind: 'DIET',
            ruleStatus: 'ACTIVE',
            ruleVersion: 1,
            allergenFoodId: null,
            allergenCategoryId: null,
            evaluatorKey: 'diet.vegetarian'
          }
        ]
      });

      const okBundle = evaluateDinersConstraintBundle(
        'GROUP',
        USER_A,
        [USER_B, USER_A],
        [selfNoGrant, otherWithGrant]
      );
      expect(okBundle.hardRules).toEqual([RULE_PEANUT]);
      expect(okBundle.softRules).toEqual([RULE_VEGETARIAN]);
      expect(okBundle.stamps).toEqual([
        { accountId: USER_A, profileVersion: 2, grantVersion: null, membershipVersion: 1 },
        { accountId: USER_B, profileVersion: 4, grantVersion: 2, membershipVersion: 3 }
      ]);

      // Other diner without grant -> 422 DINER_CONSTRAINTS_UNAVAILABLE
      const otherNoGrant = makeDiner({ accountId: USER_B, grantVersion: null, grantRevokedAt: null });
      try {
        evaluateDinersConstraintBundle('GROUP', USER_A, [USER_A, USER_B], [selfNoGrant, otherNoGrant]);
        expect.unreachable('Expected DINER_CONSTRAINTS_UNAVAILABLE');
      } catch (err) {
        expect(err).toBeInstanceOf(AppError);
        expect((err as AppError).statusCode).toBe(422);
        expect((err as AppError).code).toBe('DINER_CONSTRAINTS_UNAVAILABLE');
      }

      // Other diner with revoked grant -> 422
      const otherRevoked = makeDiner({
        accountId: USER_B,
        grantVersion: 2,
        grantRevokedAt: '2026-11-25T02:30:00.000Z'
      });
      expect(() =>
        evaluateDinersConstraintBundle('GROUP', USER_A, [USER_A, USER_B], [selfNoGrant, otherRevoked])
      ).toThrowError(DINER_CONSTRAINTS_UNAVAILABLE_MESSAGE);
    });

    it('rejects unconfirmed profile, raw HARD constraint, or HARD rule without evaluator', () => {
      expect(() =>
        evaluateDinersConstraintBundle(
          'PERSONAL',
          USER_A,
          [USER_A],
          [makeDiner({ constraintsConfirmedAt: null })]
        )
      ).toThrowError(DINER_CONSTRAINTS_UNAVAILABLE_MESSAGE);

      expect(() =>
        evaluateDinersConstraintBundle(
          'PERSONAL',
          USER_A,
          [USER_A],
          [
            makeDiner({
              constraints: [
                {
                  constraintId: 'c-raw',
                  ruleId: null,
                  rawText: 'Dị ứng bí mật không chuẩn hóa',
                  strength: 'HARD',
                  ruleKind: null,
                  ruleStatus: null,
                  ruleVersion: null,
                  allergenFoodId: null,
                  allergenCategoryId: null,
                  evaluatorKey: null
                }
              ]
            })
          ]
        )
      ).toThrowError(DINER_CONSTRAINTS_UNAVAILABLE_MESSAGE);

      expect(() =>
        evaluateDinersConstraintBundle(
          'PERSONAL',
          USER_A,
          [USER_A],
          [
            makeDiner({
              constraints: [
                {
                  constraintId: 'c-no-eval',
                  ruleId: RULE_VEGETARIAN,
                  rawText: null,
                  strength: 'HARD',
                  ruleKind: 'DIET',
                  ruleStatus: 'ACTIVE',
                  ruleVersion: 1,
                  allergenFoodId: null,
                  allergenCategoryId: null,
                  evaluatorKey: null
                }
              ]
            })
          ]
        )
      ).toThrowError(DINER_CONSTRAINTS_UNAVAILABLE_MESSAGE);
    });
  });
});
