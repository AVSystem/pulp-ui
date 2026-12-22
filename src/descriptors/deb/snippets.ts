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
import {
  type AptFacts,
  KEY_TERMINATOR,
  armoredKey,
  safeSuites,
} from './apt-facts';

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

// Whether the repository is signed: what the served publication says when it
// says, else whether the deployment names a key. Null when neither tells.
const signedOf = (input: SnippetInput): boolean | null => {
  const signed = factsOf(input)?.signed;

  return signed === true || signed === false
    ? signed
    : input.entry?.signingKey
      ? true
      : null;
};

// Said when a name of the server was replaced by its placeholder.
const LEFT_OUT_NOTE =
  '# A suite or component name the snippet cannot write safely was left out.';

// Said when the read of the facts failed.
const FACTS_FAILED_NOTE =
  '# The suites and components of the publication could not be read, so they are left for you to fill in.';

// Said before every trusted form: what `trusted=yes` gives up.
const UNSIGNED_NOTE = [
  '# This repository is unsigned: apt cannot check that packages come from it.',
  '# Trusted: yes turns that check off for it, so use it only on a network you trust.',
];

interface Stanza {
  suites: string[];
  components: string[];
}

// The suites and components to write: those the publication publishes, with the
// deployment's components where the publication does not say, else the
// deployment's own suite and components. A name that is not safe to write, as
// the facts say or as this file finds, takes the place of a placeholder.
function stanzasOf(input: SnippetInput): { stanzas: Stanza[]; left: boolean } {
  const facts = factsOf(input);
  if (!facts || facts.suites.length === 0) {
    return {
      stanzas: [
        { suites: [entrySuite(input)], components: entryComponents(input) },
      ],
      left: false,
    };
  }
  const safe = safeSuites(facts.suites);
  const rows = safe.suites.map((suite) => ({
    suite: suite.name ?? '<suite>',
    components:
      suite.components === null || suite.components.length === 0
        ? entryComponents(input)
        : suite.components.map((name) => name ?? '<component>'),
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

  return { stanzas, left: safe.dropped > 0 || facts.dropped > 0 };
}

// The client configuration of a deb distribution. The files are line-oriented,
// so a value with a line break is refused, and every address is written with
// whitespace encoded.
export const debSnippets: SnippetDef[] = [
  {
    id: 'sources',
    label: msg`APT sources`,
    language: 'ini',
    build: (input) => {
      const stanzas = stanzasOf(input);

      return [
        `# /etc/apt/sources.list.d/${stemOf(input)}.sources`,
        ...(input.factsFailed ? [FACTS_FAILED_NOTE] : []),
        ...(signedOf(input) === false ? UNSIGNED_NOTE : []),
        ...(stanzas.left ? [LEFT_OUT_NOTE] : []),
        ...stanzas.stanzas.flatMap(({ suites, components }, position) => [
          ...(position > 0 ? [''] : []),
          'Types: deb',
          `URIs: ${urlValue(readUrl(input))}`,
          `Suites: ${suites.join(' ')}`,
          `Components: ${components.join(' ')}`,
          ...(signedOf(input) === true
            ? [`Signed-By: ${keyringOf(input)}`]
            : signedOf(input) === false
              ? ['Trusted: yes']
              : []),
        ]),
      ].join('\n');
    },
  },
  // The same sources as one line each, for a client that reads sources.list.
  {
    id: 'apt-line',
    label: msg`APT source line`,
    language: 'text',
    build: (input) => {
      const signed = signedOf(input);
      const stanzas = stanzasOf(input);
      const options =
        signed === true
          ? `[signed-by=${keyringOf(input)}] `
          : signed === false
            ? '[trusted=yes] '
            : '';

      return [
        `# /etc/apt/sources.list.d/${stemOf(input)}.list`,
        ...(input.factsFailed ? [FACTS_FAILED_NOTE] : []),
        ...(signed === false ? UNSIGNED_NOTE : []),
        ...(stanzas.left ? [LEFT_OUT_NOTE] : []),
        ...stanzas.stanzas.flatMap(({ suites, components }) =>
          suites.map(
            (suite) =>
              `deb ${options}${urlValue(readUrl(input))} ${suite} ${components.join(' ')}`,
          ),
        ),
      ].join('\n');
    },
  },
  // The key that signs the repository: fetched from the address the deployment
  // names, else written from the public key of the signing service when the
  // reader may read it, else fetched from an address the reader fills in.
  {
    id: 'signing-key',
    label: msg`Signing key`,
    language: 'shell',
    when: (input) => signedOf(input) === true,
    build: (input) => {
      const keyring = shellQuote(keyringOf(input));
      const key = input.entry?.signingKey
        ? null
        : armoredKey(factsOf(input)?.keyText);

      return key === null
        ? `sudo curl -fsSL --create-dirs -o ${keyring} ${shellQuote(input.entry?.signingKey ?? '<signing-key-url>')}`
        : [
            `sudo mkdir -p ${shellQuote('/etc/apt/keyrings')}`,
            `sudo tee ${keyring} > /dev/null <<'${KEY_TERMINATOR}'`,
            key,
            KEY_TERMINATOR,
          ].join('\n');
    },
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
