import { afterEach, describe, expect, it, vi } from 'vitest';
import type * as UiConfig from 'src/ui-config';
import { uploadDefaults } from './upload-defaults';

const holder = vi.hoisted(() => ({ config: null as unknown }));

vi.mock('src/ui-config', async (importOriginal) => ({
  ...(await importOriginal<typeof UiConfig>()),
  get config() {
    return holder.config;
  },
}));

const configure = (value: unknown) => {
  holder.config = { UPLOAD_DEFAULTS: value };
};

afterEach(() => {
  holder.config = null;
});

describe('Unit: upload defaults of the deployment', { tags: ['unit'] }, () => {
  it('holds the values a deployment names for a plugin', () => {
    configure({ deb: { distribution: 'bookworm', component: 'non-free' } });

    expect(uploadDefaults('deb')).toStrictEqual({
      distribution: 'bookworm',
      component: 'non-free',
    });
  });

  it('holds nothing for a plugin the deployment names none for', () => {
    configure({ deb: { distribution: 'bookworm' } });

    expect(uploadDefaults('rpm')).toStrictEqual({});
  });

  it('holds nothing before the configuration is loaded', () => {
    holder.config = null;

    expect(uploadDefaults('deb')).toStrictEqual({});
  });

  it('holds nothing when the key is missing from the configuration', () => {
    holder.config = { API_BASE_PATH: '/pulp/api/v3/' };

    expect(uploadDefaults('deb')).toStrictEqual({});
  });

  it.each([
    ['null', null],
    ['a list', [{ distribution: 'bookworm' }]],
    ['a string', 'deb'],
    ['a number', 7],
    ['an empty object', {}],
  ])('holds nothing when UPLOAD_DEFAULTS is %s', (_name, value) => {
    configure(value);

    expect(uploadDefaults('deb')).toStrictEqual({});
  });

  it.each([
    ['a string', 'bookworm'],
    ['null', null],
    ['a list', ['bookworm']],
    ['a number', 7],
  ])('holds nothing for a plugin whose entry is %s', (_name, value) => {
    configure({ deb: value });

    expect(uploadDefaults('deb')).toStrictEqual({});
  });

  it.each([
    ['an empty string', ''],
    ['a number', 3],
    ['null', null],
    ['a boolean', true],
    ['a list', ['main']],
    ['an object', { name: 'main' }],
  ])('leaves out a value that is %s and keeps the others', (_name, value) => {
    configure({ deb: { distribution: 'bookworm', component: value } });

    expect(uploadDefaults('deb')).toStrictEqual({
      distribution: 'bookworm',
    });
  });

  it('does not take a value from the prototype of the entry', () => {
    configure({ deb: Object.create({ distribution: 'bookworm' }) });

    expect(uploadDefaults('deb')).toStrictEqual({});
  });
});
