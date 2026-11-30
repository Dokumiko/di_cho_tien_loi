import { describe, expect, it } from 'vitest';
import { AppError } from '../../../src/contracts/errors.js';
import {
  ConversionPolicy,
  type ConversionRecord,
  type UnitDescriptor
} from '../../../src/domain/catalog/conversion-policy.js';

const UNIT_G: UnitDescriptor = {
  unitId: '20000000-0000-4000-8000-000000000001',
  code: 'g',
  name: 'Gam',
  dimensionCode: 'MASS',
  status: 'ACTIVE'
};

const UNIT_KG: UnitDescriptor = {
  unitId: '20000000-0000-4000-8000-000000000002',
  code: 'kg',
  name: 'Kilogam',
  dimensionCode: 'MASS',
  status: 'ACTIVE'
};

const UNIT_ML: UnitDescriptor = {
  unitId: '20000000-0000-4000-8000-000000000003',
  code: 'ml',
  name: 'Mililít',
  dimensionCode: 'VOLUME',
  status: 'ACTIVE'
};

const UNIT_L: UnitDescriptor = {
  unitId: '20000000-0000-4000-8000-000000000004',
  code: 'l',
  name: 'Lít',
  dimensionCode: 'VOLUME',
  status: 'ACTIVE'
};

const UNIT_PIECE: UnitDescriptor = {
  unitId: '20000000-0000-4000-8000-000000000005',
  code: 'piece',
  name: 'Cái/Quả',
  dimensionCode: 'COUNT_PIECE',
  status: 'ACTIVE'
};

const UNIT_PACK: UnitDescriptor = {
  unitId: '20000000-0000-4000-8000-000000000006',
  code: 'pack',
  name: 'Gói',
  dimensionCode: 'COUNT_PACK',
  status: 'ACTIVE'
};

function makeConversion(overrides: Partial<ConversionRecord> = {}): ConversionRecord {
  return {
    conversionId: '30000000-0000-4000-8000-000000000002',
    revisionNo: 1,
    factor: '1000',
    enabled: true,
    fromUnit: UNIT_KG,
    toUnit: UNIT_G,
    ...overrides
  };
}

describe('ConversionPolicy (H2 & DB-T10 unit tests — slide 08 partitioning & boundaries)', () => {
  describe('isStandardTarget', () => {
    it('accepts MASS -> g, VOLUME -> ml, and COUNT_* identity conversions', () => {
      expect(ConversionPolicy.isStandardTarget(UNIT_G, UNIT_G)).toBe(true);
      expect(ConversionPolicy.isStandardTarget(UNIT_KG, UNIT_G)).toBe(true);
      expect(ConversionPolicy.isStandardTarget(UNIT_ML, UNIT_ML)).toBe(true);
      expect(ConversionPolicy.isStandardTarget(UNIT_L, UNIT_ML)).toBe(true);
      expect(ConversionPolicy.isStandardTarget(UNIT_PIECE, UNIT_PIECE)).toBe(true);
      expect(ConversionPolicy.isStandardTarget(UNIT_PACK, UNIT_PACK)).toBe(true);
    });

    it('rejects non-standard targets and cross-dimension conversions', () => {
      // Non-standard targets within same dimension
      expect(ConversionPolicy.isStandardTarget(UNIT_G, UNIT_KG)).toBe(false);
      expect(ConversionPolicy.isStandardTarget(UNIT_ML, UNIT_L)).toBe(false);
      // Cross-dimension: COUNT_* <-> MASS/VOLUME, MASS <-> VOLUME, COUNT_PACK <-> COUNT_PIECE
      expect(ConversionPolicy.isStandardTarget(UNIT_PACK, UNIT_KG)).toBe(false);
      expect(ConversionPolicy.isStandardTarget(UNIT_PACK, UNIT_G)).toBe(false);
      expect(ConversionPolicy.isStandardTarget(UNIT_G, UNIT_ML)).toBe(false);
      expect(ConversionPolicy.isStandardTarget(UNIT_PACK, UNIT_PIECE)).toBe(false);
    });
  });

  describe('validateConversion & convertQuantityToStandard', () => {
    it('converts valid MASS (kg->g), VOLUME (l->ml), and COUNT identity accurately without float drift', () => {
      const massResult = ConversionPolicy.convertQuantityToStandard(
        '0.3',
        makeConversion({ fromUnit: UNIT_KG, toUnit: UNIT_G, factor: '1000' }),
        'NEW'
      );
      expect(massResult).toEqual({
        value: '300',
        standardUnitId: UNIT_G.unitId,
        fromUnitId: UNIT_KG.unitId,
        conversionId: '30000000-0000-4000-8000-000000000002',
        revisionNo: 1,
        dimensionCode: 'MASS'
      });

      const volResult = ConversionPolicy.convertQuantityToStandard(
        '1.25',
        makeConversion({
          conversionId: '30000000-0000-4000-8000-000000000004',
          fromUnit: UNIT_L,
          toUnit: UNIT_ML,
          factor: '1000'
        }),
        'NEW'
      );
      expect(volResult.value).toBe('1250');
      expect(volResult.standardUnitId).toBe(UNIT_ML.unitId);
      expect(volResult.dimensionCode).toBe('VOLUME');

      const countResult = ConversionPolicy.convertQuantityToStandard(
        '3',
        makeConversion({
          conversionId: '30000000-0000-4000-8000-000000000006',
          fromUnit: UNIT_PACK,
          toUnit: UNIT_PACK,
          factor: '1'
        }),
        'NEW'
      );
      expect(countResult.value).toBe('3');
      expect(countResult.dimensionCode).toBe('COUNT_PACK');
    });

    it('rejects pack -> kg and g -> kg with 422 CONVERSION_UNAVAILABLE', () => {
      expect(() =>
        ConversionPolicy.convertQuantityToStandard(
          '2',
          makeConversion({ fromUnit: UNIT_PACK, toUnit: UNIT_KG, factor: '0.5' }),
          'NEW'
        )
      ).toThrowError(AppError);

      try {
        ConversionPolicy.convertQuantityToStandard(
          '2',
          makeConversion({ fromUnit: UNIT_PACK, toUnit: UNIT_KG, factor: '0.5' }),
          'NEW'
        );
      } catch (err) {
        expect(err).toBeInstanceOf(AppError);
        const appErr = err as AppError;
        expect(appErr.statusCode).toBe(422);
        expect(appErr.code).toBe('CONVERSION_UNAVAILABLE');
      }

      try {
        ConversionPolicy.convertQuantityToStandard(
          '500',
          makeConversion({ fromUnit: UNIT_G, toUnit: UNIT_KG, factor: '0.001' }),
          'NEW'
        );
      } catch (err) {
        expect(err).toBeInstanceOf(AppError);
        const appErr = err as AppError;
        expect(appErr.statusCode).toBe(422);
        expect(appErr.code).toBe('CONVERSION_UNAVAILABLE');
      }
    });

    it('rejects factor <= 0 and identity conversion with factor != 1', () => {
      expect(() =>
        ConversionPolicy.validateConversion(makeConversion({ factor: '0' }), 'NEW')
      ).toThrowError(AppError);

      expect(() =>
        ConversionPolicy.validateConversion(makeConversion({ factor: '-10' }), 'NEW')
      ).toThrowError(AppError);

      expect(() =>
        ConversionPolicy.validateConversion(
          makeConversion({ fromUnit: UNIT_G, toUnit: UNIT_G, factor: '2' }),
          'NEW'
        )
      ).toThrowError(AppError);
    });

    it('rejects disabled conversion or INACTIVE unit in NEW mode, but allows them in HISTORICAL mode', () => {
      const disabledRev1 = makeConversion({
        revisionNo: 1,
        factor: '500',
        enabled: false
      });

      try {
        ConversionPolicy.convertQuantityToStandard('2', disabledRev1, 'NEW');
        expect.fail('Expected NEW mode to reject enabled=false');
      } catch (err) {
        expect((err as AppError).statusCode).toBe(422);
        expect((err as AppError).code).toBe('CONVERSION_UNAVAILABLE');
      }

      const historicalDisabled = ConversionPolicy.convertQuantityToStandard(
        '2',
        disabledRev1,
        'HISTORICAL'
      );
      expect(historicalDisabled.value).toBe('1000');
      expect(historicalDisabled.revisionNo).toBe(1);

      const inactiveUnitConv = makeConversion({
        fromUnit: { ...UNIT_KG, status: 'INACTIVE' },
        toUnit: UNIT_G,
        enabled: true
      });

      try {
        ConversionPolicy.convertQuantityToStandard('1.5', inactiveUnitConv, 'NEW');
        expect.fail('Expected NEW mode to reject INACTIVE unit');
      } catch (err) {
        expect((err as AppError).statusCode).toBe(422);
        expect((err as AppError).code).toBe('CONVERSION_UNAVAILABLE');
      }

      const historicalInactive = ConversionPolicy.convertQuantityToStandard(
        '1.5',
        inactiveUnitConv,
        'HISTORICAL'
      );
      expect(historicalInactive.value).toBe('1500');
    });

    it('rejects converted quantity that rounds to 0 at 6 decimals or overflows NUMERIC(18,6) with 422', () => {
      const identityG = makeConversion({
        conversionId: '30000000-0000-4000-8000-000000000001',
        fromUnit: UNIT_G,
        toUnit: UNIT_G,
        factor: '1'
      });

      // 0.0000004 rounds HALF_UP to 0.000000 -> 422
      try {
        ConversionPolicy.convertQuantityToStandard('0.0000004', identityG, 'NEW');
        expect.fail('Expected 0.0000004 to fail ROUNDED_TO_ZERO');
      } catch (err) {
        expect(err).toBeInstanceOf(AppError);
        expect((err as AppError).statusCode).toBe(422);
        expect((err as AppError).fieldErrors?.[0]?.code).toBe('ROUNDED_TO_ZERO');
      }

      // Boundary: 0.0000005 rounds HALF_UP to 0.000001 -> valid
      const minPassing = ConversionPolicy.convertQuantityToStandard('0.0000005', identityG, 'NEW');
      expect(minPassing.value).toBe('0.0000005');

      // Overflow beyond NUMERIC(18,6)
      try {
        ConversionPolicy.convertQuantityToStandard(
          '999999999999',
          makeConversion({ fromUnit: UNIT_KG, toUnit: UNIT_G, factor: '1000' }),
          'NEW'
        );
        expect.fail('Expected overflow to fail with 422');
      } catch (err) {
        expect(err).toBeInstanceOf(AppError);
        expect((err as AppError).statusCode).toBe(422);
        expect((err as AppError).fieldErrors?.[0]?.code).toBe('NUMERIC_OVERFLOW');
      }
    });
  });
});
