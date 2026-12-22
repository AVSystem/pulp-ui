import { screen, within } from '@testing-library/react';
import { HttpResponse, http } from 'msw';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { isDebPackageHref } from 'src/entities/deb/package';
import { readOf } from 'src/test-utils/pulp';
import { renderWithProviders } from 'src/test-utils/render';
import { server } from 'src/test-utils/server';
import { PackagePanel } from './package-panel';

// The side panel of one deb package: the package read by its address and shown
// with its control fields in the order of a control file.

const PACKAGES = '/pulp/api/v3/content/deb/packages/';
const hrefOf = (n: number) =>
  `${PACKAGES}00000000-0000-4000-8000-${String(n).padStart(12, '0')}/`;

interface Fields {
  pulp_href: string;
  [field: string]: unknown;
}

// A package as the server answers a read of it: every control field it has,
// in an order that is not the one the panel shows them in, and empty texts for
// the fields the package does not carry.
const full = (overrides: Record<string, unknown> = {}): Fields => ({
  pulp_href: hrefOf(1),
  depends: 'libc6 (>= 2.34), libssl3',
  version: '2:1.4.2-1',
  description: 'A fast tool\n It does one thing\n and does it well.',
  maintainer: 'Pat Doe <pat@example.com>',
  section: '',
  installed_size: '842',
  architecture: 'amd64',
  package: 'zz-synth-tool',
  sha256: 'ab'.repeat(32),
  ...overrides,
});

const close = vi.fn();

function renderPanel(href: string, version: string | undefined = '/v/1/') {
  return renderWithProviders(
    <PackagePanel
      href={href}
      version={version}
      section='present'
      close={close}
    />,
    { signedIn: true },
  );
}

// Every request the browser sends, as path and query.
function recordRequests() {
  const seen: string[] = [];
  server.events.on('request:start', ({ request }) => {
    const url = new URL(request.url);
    // the session check is not about the panel
    if (
      url.pathname.includes('/content/') ||
      url.pathname.includes('/users/')
    ) {
      seen.push(`${url.pathname}${url.search}`);
    }
  });

  return seen;
}

// The text beside a term of the panel, by the term.
const valueOf = (term: string) =>
  screen.getAllByRole('term').find((each) => each.textContent?.trim() === term)
    ?.nextElementSibling as HTMLElement;

afterEach(() => {
  server.events.removeAllListeners();
  close.mockClear();
});

describe('Unit: the address of a deb package', { tags: ['unit'] }, () => {
  it.each([
    hrefOf(1),
    '/pulp/api/v3/content/deb/packages/5b1c0f2e-0c4a-4b6e-9f1d-2f6c1a8e7d10/',
    '/pulp/zz-domain/api/v3/content/deb/packages/00000000-0000-4000-8000-000000000001/',
  ])('accepts %s', (href) => {
    expect(isDebPackageHref(href)).toBe(true);
  });

  it.each([
    '',
    '/pulp/api/v3/users/1/',
    '/pulp/api/v3/content/file/files/00000000-0000-4000-8000-000000000001/',
    '/pulp/api/v3/content/deb/packages/',
    '/pulp/api/v3/content/deb/packages/../',
    '/pulp/api/v3/content/deb/packages/../../../users/1/',
    '/pulp/api/v3/content/deb/packages/00000000-0000-4000-8000-000000000001',
    '/pulp/api/v3/content/deb/packages/00000000-0000-4000-8000-000000000001/?x=1',
    '/pulp/api/v3/content/deb/packages/00000000-0000-4000-8000-000000000001/set_label/',
    '//evil.example/pulp/api/v3/content/deb/packages/00000000-0000-4000-8000-000000000001/',
    'https://evil.example/pulp/api/v3/content/deb/packages/00000000-0000-4000-8000-000000000001/',
    '/pulp/../api/v3/content/deb/packages/00000000-0000-4000-8000-000000000001/',
  ])('refuses %j', (href) => {
    expect(isDebPackageHref(href)).toBe(false);
  });
});

describe(
  'Integration: the side panel of a deb package',
  { tags: ['integration'] },
  () => {
    it('shows Package, Version and Architecture, then the control fields in the order of a control file', async () => {
      server.use(readOf(PACKAGES, [full()]).handler);
      renderPanel(hrefOf(1));

      expect(
        await screen.findByRole('heading', {
          name: 'zz-synth-tool 2:1.4.2-1 (amd64)',
        }),
      ).toBeVisible();

      const terms = screen
        .getAllByRole('term')
        .map((term) => term.textContent?.trim());
      expect(terms).toEqual([
        'Package',
        'Version',
        'Architecture',
        'Maintainer',
        'Installed-Size',
        'Depends',
        'Description',
      ]);
      const value = valueOf;
      expect(value('Package')).toHaveTextContent('zz-synth-tool');
      expect(value('Version')).toHaveTextContent('2:1.4.2-1');
      expect(value('Architecture')).toHaveTextContent('amd64');
      expect(value('Maintainer')).toHaveTextContent(
        'Pat Doe <pat@example.com>',
      );
      expect(value('Installed-Size')).toHaveTextContent('842');
      expect(value('Depends')).toHaveTextContent('libc6 (>= 2.34), libssl3');
    });

    it('leaves out a field the server returns empty or does not return', async () => {
      server.use(readOf(PACKAGES, [full({ homepage: null })]).handler);
      renderPanel(hrefOf(1));

      await screen.findByRole('heading', { name: /zz-synth-tool/ });

      const terms = screen
        .getAllByRole('term')
        .map((term) => term.textContent?.trim());
      expect(terms).toContain('Maintainer');
      expect(terms).not.toContain('Section');
      expect(terms).not.toContain('Homepage');
      expect(terms).not.toContain('Priority');
    });

    it('orders every control field as the control file names them', async () => {
      const control = {
        maintainer: 'm',
        original_maintainer: 'om',
        installed_size: '1',
        depends: 'a',
        pre_depends: 'b',
        recommends: 'c',
        suggests: 'd',
        enhances: 'e',
        breaks: 'f',
        conflicts: 'g',
        provides: 'h',
        replaces: 'i',
        section: 'j',
        priority: 'k',
        essential: 'l',
        build_essential: 'n',
        multi_arch: 'o',
        source: 'p',
        built_using: 'q',
        origin: 'r',
        bugs: 's',
        homepage: 't',
        tag: 'u',
        auto_built_package: 'v',
        description: 'w',
      };
      // the server's own order is alphabetical
      const shuffled = Object.fromEntries(Object.entries(control).reverse());
      server.use(readOf(PACKAGES, [full({ ...shuffled })]).handler);
      renderPanel(hrefOf(1));

      await screen.findByRole('heading', { name: /zz-synth-tool/ });

      expect(
        screen.getAllByRole('term').map((term) => term.textContent?.trim()),
      ).toEqual([
        'Package',
        'Version',
        'Architecture',
        'Maintainer',
        'Original-Maintainer',
        'Installed-Size',
        'Depends',
        'Pre-Depends',
        'Recommends',
        'Suggests',
        'Enhances',
        'Breaks',
        'Conflicts',
        'Provides',
        'Replaces',
        'Section',
        'Priority',
        'Essential',
        'Build-Essential',
        'Multi-Arch',
        'Source',
        'Built-Using',
        'Origin',
        'Bugs',
        'Homepage',
        'Tag',
        'Auto-Built-Package',
        'Description',
      ]);
    });

    it('reads the package once by its address, with no narrowing of the fields', async () => {
      server.use(readOf(PACKAGES, [full()]).handler);
      const seen = recordRequests();
      renderPanel(hrefOf(1));

      await screen.findByRole('heading', { name: /zz-synth-tool/ });

      expect(seen).toEqual([hrefOf(1)]);
    });

    it('shows a control field holding markup as the characters, never as markup', async () => {
      const markup = '<script>x</script><img src=x onerror=alert(1)>';
      server.use(
        readOf(PACKAGES, [
          full({ description: markup, maintainer: '<b>bold</b>' }),
        ]).handler,
      );
      const { container } = renderPanel(hrefOf(1));

      await screen.findByRole('heading', { name: /zz-synth-tool/ });

      const description = valueOf('Description');
      expect(description).toHaveTextContent(markup);
      expect(valueOf('Maintainer')).toHaveTextContent('<b>bold</b>');
      expect(container.querySelector('script')).toBeNull();
      expect(container.querySelector('img')).toBeNull();
      expect(container.querySelector('b')).toBeNull();
      expect(within(description).queryAllByRole('img')).toHaveLength(0);
    });

    it('keeps the lines of a multi-line description as text', async () => {
      server.use(readOf(PACKAGES, [full()]).handler);
      renderPanel(hrefOf(1));

      await screen.findByRole('heading', { name: /zz-synth-tool/ });

      const description = valueOf('Description');
      expect(description.textContent).toBe(
        'A fast tool\n It does one thing\n and does it well.',
      );
    });

    it('says that a package that is gone no longer exists', async () => {
      server.use(readOf(PACKAGES, [full()]).handler);
      renderPanel(hrefOf(2));

      expect(
        await screen.findByText('This package no longer exists'),
      ).toBeVisible();
      expect(screen.queryAllByRole('term')).toHaveLength(0);
    });

    it.each([
      '/pulp/api/v3/users/1/',
      '/pulp/api/v3/content/deb/packages/../',
      '//evil.example/pulp/api/v3/content/deb/packages/00000000-0000-4000-8000-000000000001/',
      'not an address',
    ])('says the same for %j and sends no request', async (href) => {
      server.use(readOf(PACKAGES, [full()]).handler);
      const seen = recordRequests();
      renderPanel(href);

      expect(
        await screen.findByText('This package no longer exists'),
      ).toBeVisible();
      expect(seen).toEqual([]);
    });

    it('closes through the Close button, also when the package is gone', async () => {
      server.use(readOf(PACKAGES, [full()]).handler);
      const { user } = renderPanel(hrefOf(2));

      await screen.findByText('This package no longer exists');
      await user.click(screen.getByRole('button', { name: 'Close' }));

      expect(close).toHaveBeenCalledTimes(1);
    });

    it('shows the error of a failed read with Retry and reads again on it', async () => {
      let attempts = 0;
      server.use(
        http.get(`*${PACKAGES}:id/`, () => {
          attempts += 1;

          return attempts === 1
            ? HttpResponse.json({ detail: 'Boom.' }, { status: 500 })
            : HttpResponse.json(full());
        }),
      );
      const { user } = renderPanel(hrefOf(1));

      await user.click(await screen.findByRole('button', { name: 'Retry' }));

      expect(
        await screen.findByRole('heading', { name: /zz-synth-tool/ }),
      ).toBeVisible();
    });
  },
);
