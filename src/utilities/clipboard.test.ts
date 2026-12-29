import { afterEach, describe, expect, it, vi } from 'vitest';
import { copyText } from './clipboard';

const withClipboard = (value: unknown) =>
  Object.defineProperty(navigator, 'clipboard', {
    value,
    configurable: true,
  });

describe('Unit: copying text to the clipboard', { tags: ['unit'] }, () => {
  const original = Object.getOwnPropertyDescriptor(navigator, 'clipboard');

  afterEach(() => {
    if (original) {
      Object.defineProperty(navigator, 'clipboard', original);
    } else {
      Reflect.deleteProperty(navigator, 'clipboard');
    }
  });

  it('writes the text and says it was copied', async () => {
    const writeText = vi.fn(async () => undefined);
    withClipboard({ writeText });

    await expect(copyText('abc')).resolves.toBe(true);
    expect(writeText).toHaveBeenCalledWith('abc');
  });

  it('says nothing was copied, and does not throw, on a page that has no clipboard', async () => {
    withClipboard(undefined);

    await expect(copyText('abc')).resolves.toBe(false);
  });

  it('says nothing was copied when the browser refuses the write', async () => {
    withClipboard({
      writeText: vi.fn(async () => {
        throw new DOMException('denied', 'NotAllowedError');
      }),
    });

    await expect(copyText('abc')).resolves.toBe(false);
  });

  it('says nothing was copied when there is no text to copy', async () => {
    const writeText = vi.fn(async () => undefined);
    withClipboard({ writeText });

    await expect(copyText(undefined)).resolves.toBe(false);
    expect(writeText).not.toHaveBeenCalled();
  });
});
