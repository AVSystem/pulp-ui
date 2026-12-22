import { msg } from '@lingui/core/macro';
import type { SnippetDef, SnippetInput } from 'src/framework/descriptor';
import {
  iniValue,
  safeIdentifier,
  urlValue,
} from 'src/framework/snippets/quote';
import {
  TOKEN_PLACEHOLDER,
  USER_PLACEHOLDER,
  readUrl,
} from 'src/framework/snippets/urls';
import { shellQuote } from 'src/utilities/shell-quote';
import { type AptFacts } from './apt-facts';

// The name of the files a distribution's configuration goes into: the
// distribution's name reduced to what is safe in a file name.
const stemOf = ({ name }: SnippetInput): string => safeIdentifier(name);

// Where apt keeps the signing keys of third party repositories.
const keyringOf = (input: SnippetInput): string =>
  `/etc/apt/keyrings/${stemOf(input)}.asc`;

// What the served publication publishes, when the facts were read and have the
// shape this file writes from.
const factsOf = ({ facts }: SnippetInput): AptFacts | null =>
  facts !== null &&
  typeof facts === 'object' &&
  Array.isArray((facts as { suites?: unknown }).suites)
    ? (facts as AptFacts)
    : null;

// The suite and components the deployment names for the repository; the reader
// fills in the ones it does not.
const entrySuite = ({ entry }: SnippetInput): string =>
  entry?.suite ? iniValue(entry.suite) : '<suite>';

const entryComponents = ({ entry }: SnippetInput): string[] =>
  entry?.components?.length ? entry.components.map(iniValue) : ['<component>'];

interface Stanza {
  suites: string[];
  components: string[];
}

// The suites and components to write: those the publication publishes, with the
// deployment's components where the publication does not say, else the
// deployment's own suite and components.
function stanzasOf(input: SnippetInput): Stanza[] {
  const facts = factsOf(input);
  if (!facts || facts.suites.length === 0) {
    return [
      { suites: [entrySuite(input)], components: entryComponents(input) },
    ];
  }
  const rows = facts.suites.map((suite) => ({
    suite: suite.name === null ? '<suite>' : iniValue(suite.name),
    components:
      suite.components === null || suite.components.length === 0
        ? entryComponents(input)
        : suite.components.map((name) =>
            name === null ? '<component>' : iniValue(name),
          ),
  }));
  const stanzas: Stanza[] = [];

  for (const { suite, components } of rows) {
    const same = stanzas.find(
      (stanza) => stanza.components.join(' ') === components.join(' '),
    );
    if (same) {
      same.suites.push(suite);
    } else {
      stanzas.push({ suites: [suite], components });
    }
  }

  return stanzas;
}

// The client configuration of a deb distribution. The files are line-oriented,
// so a value with a line break is refused, and every address is written with
// whitespace encoded.
export const debSnippets: SnippetDef[] = [
  {
    id: 'sources',
    label: msg`APT sources`,
    language: 'ini',
    build: (input) =>
      [
        `# /etc/apt/sources.list.d/${stemOf(input)}.sources`,
        ...(input.factsFailed
          ? [
              '# The suites and components of the publication could not be read, so they are left for you to fill in.',
            ]
          : []),
        ...stanzasOf(input).flatMap(({ suites, components }, position) => [
          ...(position > 0 ? [''] : []),
          'Types: deb',
          `URIs: ${urlValue(readUrl(input))}`,
          `Suites: ${suites.join(' ')}`,
          `Components: ${components.join(' ')}`,
          ...(input.entry?.signingKey
            ? [`Signed-By: ${keyringOf(input)}`]
            : []),
        ]),
      ].join('\n'),
  },
  // The key that signs the repository is published at the address the
  // deployment names.
  {
    id: 'signing-key',
    label: msg`Signing key`,
    language: 'shell',
    when: ({ entry }) => Boolean(entry?.signingKey),
    build: (input) =>
      `sudo curl -fsSL --create-dirs -o ${shellQuote(keyringOf(input))} ${shellQuote(input.entry?.signingKey ?? '')}`,
  },
  // apt reads credentials for a host and path from auth.conf.d, never from the
  // sources entry.
  {
    id: 'auth',
    label: msg`APT credentials`,
    language: 'text',
    when: ({ guarded }) => guarded,
    build: (input) =>
      [
        `# /etc/apt/auth.conf.d/${stemOf(input)}.conf`,
        `machine ${urlValue(
          readUrl(input)
            .replace(/^https?:\/\//, '')
            .replace(/\/$/, ''),
        )} login ${USER_PLACEHOLDER} password ${TOKEN_PLACEHOLDER}`,
      ].join('\n'),
  },
  // A remote needs the suites to sync, which only the user knows unless the
  // deployment names them.
  {
    id: 'pulp-cli',
    label: msg`CLI configuration`,
    language: 'shell',
    build: (input) =>
      `pulp deb remote create --name ${shellQuote(input.repositoryName ?? input.name)} --url ${shellQuote(readUrl(input))} --distributions ${shellQuote(input.entry?.suite ?? '<suite>')}`,
  },
];
