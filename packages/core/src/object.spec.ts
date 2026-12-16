/**
 * Tests for SmrtObject functionality
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ObjectSpecTestCouncil,
  TestObject,
} from './__tests__/fixtures/object-spec-test-classes.js';
import { SmrtObject } from './object';

describe('SmrtObject', () => {
  describe('Basic Instantiation', () => {
    it('should create a new instance with provided values', async () => {
      const obj = new TestObject({
        id: 'test-id',
        name: 'Test Object',
        _skipLoad: true,
      });
      await obj.initialize();

      expect(obj).toBeInstanceOf(SmrtObject);
      expect(obj).toBeInstanceOf(TestObject);
      expect(obj.name).toBe('Test Object');
      expect(obj.id).toBe('test-id');
    });

    it('should handle missing ID (returns null)', async () => {
      const obj = new TestObject({ name: 'No ID Object', _skipLoad: true });
      await obj.initialize();

      expect(obj.name).toBe('No ID Object');
      expect(obj.id).toBeNull();
    });

    it('should accept ID in options', async () => {
      const customId = 'custom-test-id';
      const obj = new TestObject({
        id: customId,
        name: 'Test',
        _skipLoad: true,
      });
      await obj.initialize();

      expect(obj.id).toBe(customId);
    });
  });

  describe('Static Properties', () => {
    it('should have proper table name', () => {
      expect(TestObject.tableName).toBe('test_objects');
    });
  });

  describe('Instance Properties', () => {
    let testObj: TestObject;

    beforeEach(async () => {
      testObj = new TestObject({
        id: 'test-instance-id',
        name: 'Test Instance',
        _skipLoad: true,
      });
      await testObj.initialize();
    });

    it('should have proper property access', () => {
      expect(testObj.id).toBe('test-instance-id');
      expect(testObj.name).toBe('Test Instance');
    });

    it('should have timestamp properties', () => {
      expect(testObj).toHaveProperty('created_at');
      expect(testObj).toHaveProperty('updated_at');
    });
  });

  describe('Property Assignment', () => {
    it('should allow property updates', async () => {
      const obj = new TestObject({
        id: 'test-id',
        name: 'Initial',
        _skipLoad: true,
      });
      await obj.initialize();

      obj.name = 'Updated';
      obj.description = 'Added description';
      obj.count = 5;

      expect(obj.name).toBe('Updated');
      expect(obj.description).toBe('Added description');
      expect(obj.count).toBe(5);
    });
  });

  it('hydrates schema-backed fields when a model defines domain getFields()', async () => {
    const object = new ObjectSpecTestCouncil({ _skipLoad: true });
    await object.initialize();
    const domainFields = vi
      .spyOn(object, 'getFields')
      .mockResolvedValue([{ name: 'Tracker field' }]);

    await object.loadDataFromDb({
      id: 'stored-council',
      slug: 'stored-council',
      context: '',
      name: 'Stored name',
      description: 'Stored description',
    });

    expect(object.name).toBe('Stored name');
    expect(object.description).toBe('Stored description');
    expect(domainFields).not.toHaveBeenCalled();
  });

  describe('Readonly Property Handling (Issue #61)', () => {
    it('should not throw error when tableName is specified in decorator', async () => {
      // This would previously throw:
      // "TypeError: Cannot set property tableName of #<SmrtObject> which has only a getter"
      expect(async () => {
        const council = new ObjectSpecTestCouncil({
          name: 'Test Council',
          description: 'A test council',
          _skipLoad: true,
        });
        await council.initialize();
      }).not.toThrow();
    });

    it('should allow accessing tableName getter after initialization', async () => {
      const council = new ObjectSpecTestCouncil({
        name: 'Test Council',
        _skipLoad: true,
      });
      await council.initialize();

      // The tableName getter should return the value from the decorator
      expect(council.tableName).toBe('custom_councils');
    });

    it('should handle object creation with property values', async () => {
      const council = new ObjectSpecTestCouncil({
        name: 'City Council',
        description: 'Main city governing body',
        _skipLoad: true,
      });
      await council.initialize();

      // Verify all properties were set correctly
      expect(council.name).toBe('City Council');
      expect(council.description).toBe('Main city governing body');
      expect(council.tableName).toBe('custom_councils');
    });

    it('should not throw error in loadDataFromDb (Issue #63)', async () => {
      // Test loadDataFromDb() directly - it should skip readonly properties
      const council = new ObjectSpecTestCouncil({
        _skipLoad: true,
      });
      await council.initialize();

      // Simulate database data with table_name field
      const dbData = {
        id: 'test-id',
        name: 'Database Council',
        description: 'Loaded from DB',
        slug: 'database-council',
        context: '',
        tableName: 'custom_councils', // This would be in DB as table_name
        created_at: new Date(),
        updated_at: new Date(),
      };

      // loadDataFromDb should not throw when encountering readonly tableName
      await council.loadDataFromDb(dbData);

      // Verify data was loaded correctly
      expect(council.name).toBe('Database Council');
      expect(council.description).toBe('Loaded from DB');

      // tableName getter should still work
      expect(council.tableName).toBe('custom_councils');
    });
  });
});
