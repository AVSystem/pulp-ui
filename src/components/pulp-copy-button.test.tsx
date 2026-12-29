import { screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Sha256Cell } from 'src/descriptors/deb/sha256-cell';
import { renderWithProviders } from 'src/test-utils/render';
import { PulpCopyButton } from './pulp-copy-button';

// The two buttons that copy to the clipboard, on a page that is not served
// securely (no clipboard at all) and in a browser that refuses the write.

const noClipboard = () => {
  Object.defineProperty(navigator, 'clipboard', {
    value: undefined,
    configurable: true,
  });
  return undefined;
};
const refusingClipboard = () => {
  const writeText = vi.fn(async () => {
    throw new DOMException('denied', 'NotAllowedError');
  });
  Object.defineProperty(navigator, 'clipboard', {
    value: { writeText },
    configurable: true,
  });
  return writeText;
};

const SHA = 'a'.repeat(64);

// What the page lets escape: an error thrown by a handler and a promise nobody
// handled.
const escaped: unknown[] = [];
const onError = (event: ErrorEvent) => escaped.push(event.error);
const onRejection = (event: PromiseRejectionEvent) =>
  escaped.push(event.reason);

// A failure inside an event handler or an unhandled rejection fails the run,
// so the tests only press the buttons and look at what the page shows.
describe(
  'Integration: copy buttons without a usable clipboard',
  { tags: ['integration'] },
  () => {
    beforeEach(() => {
      escaped.length = 0;
      window.addEventListener('error', onError);
      window.addEventListener('unhandledrejection', onRejection);
    });

    afterEach(() => {
      window.removeEventListener('error', onError);
      window.removeEventListener('unhandledrejection', onRejection);
      Reflect.deleteProperty(navigator, 'clipboard');
    });

    it.each([
      ['the page has no clipboard', noClipboard],
      ['the browser refuses the write', refusingClipboard],
    ])(
      'the checksum button does not throw when %s',
      async (_title, arrange) => {
        const { user } = renderWithProviders(<Sha256Cell value={SHA} />);
        const writeText = arrange();

        await user.click(
          screen.getByRole('button', { name: 'Copy the SHA256 checksum' }),
        );

        if (writeText) {
          await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
        }
        // let a rejected write settle before looking at what escaped
        await new Promise((resolve) => setTimeout(resolve, 20));
        expect(escaped).toEqual([]);
      },
    );

    it.each([
      ['the page has no clipboard', noClipboard],
      ['the browser refuses the write', refusingClipboard],
    ])('the copy button does not throw when %s', async (_title, arrange) => {
      const { user } = renderWithProviders(<PulpCopyButton text='code' />);
      const writeText = arrange();

      await user.click(
        screen.getByRole('button', { name: 'Copy to clipboard' }),
      );

      if (writeText) {
        await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
      }
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(escaped).toEqual([]);
    });
  },
);
