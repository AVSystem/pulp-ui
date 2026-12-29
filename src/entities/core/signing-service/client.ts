import {
  signingServicesList,
  signingServicesRead,
} from '@pulp-ui/sdk/core/signing-services';
import { z } from 'zod';
import { type Page } from 'src/entities/plugin/model';
import { asParams, toListRequest } from 'src/entities/plugin/request';
import { parseResponse } from 'src/entities/response-shape';
import { requestErrorStatus } from 'src/utilities/request-error';
import {
  type SigningService,
  type SigningServiceChoice,
  type SigningServiceListParams,
  signingServiceChoicePageSchema,
  signingServiceChoiceSchema,
  signingServicePageSchema,
} from './model';

// The most services a choice offers. The read asks for one page of this size
// and the choice says so when the server holds more.
export const CHOICE_LIMIT = 1000;

const CHOICE_FIELDS = ['pulp_href', 'name', 'pubkey_fingerprint'];

// The fields a page is asked for: what the screen shows and nothing more, so
// the script of a service never reaches the browser.
const FIELDS = [
  'pulp_href',
  'name',
  'pubkey_fingerprint',
  'public_key',
  'pulp_created',
];

// One page of the signing services. A failure of the read is thrown for the
// screen to show; it is never turned into an empty page.
async function list(
  params: SigningServiceListParams,
  options?: RequestInit,
): Promise<Page<SigningService>> {
  const data = await signingServicesList(
    asParams<Parameters<typeof signingServicesList>[0]>({
      ...toListRequest(params, ['name']),
      fields: FIELDS,
    }),
    options,
  );

  return parseResponse(signingServicePageSchema, data);
}

// The signing services to choose from: one read of the first CHOICE_LIMIT
// services by name, with the address, the name and the fingerprint of each. The
// total is kept, so a choice can say that it offers only the first ones. A
// failure of the read is thrown; it is never turned into an empty list.
async function choices(
  options?: RequestInit,
): Promise<Page<SigningServiceChoice>> {
  const data = await signingServicesList(
    asParams<Parameters<typeof signingServicesList>[0]>({
      offset: 0,
      limit: CHOICE_LIMIT,
      ordering: ['name'],
      fields: CHOICE_FIELDS,
    }),
    options,
  );

  return parseResponse(signingServiceChoicePageSchema, data);
}

// The collection segment is spelled with a hyphen by current servers and with
// an underscore by older ones; both address the same resource.
const SIGNING_SERVICE_HREF =
  /^(?:\/[A-Za-z0-9_-]+)+\/api\/v3\/signing[_-]services\/[A-Za-z0-9-]+\/$/;

function refuseOtherAddress(href: string): void {
  if (!SIGNING_SERVICE_HREF.test(href)) {
    throw new Error('The address is not the address of a signing service.');
  }
}

// Whether a failed read of one service only says the account cannot have it: a
// refusal, a service that is gone or a session that is not signed in.
function isUnreadable(error: unknown): boolean {
  const status = requestErrorStatus(error);

  return status === 401 || status === 403 || status === 404;
}

const publicKeySchema = z.looseObject({ public_key: z.string().nullish() });

// The public key of one signing service, armored, or null when the service has
// none or the user may not read it (a refusal or a service that is gone). Any
// other failure is thrown. An address that is not a signing service's is
// refused before any request.
async function publicKeyOf(
  href: string,
  options?: RequestInit,
): Promise<string | null> {
  refuseOtherAddress(href);
  try {
    const row = parseResponse(
      publicKeySchema,
      await signingServicesRead(href, { fields: ['public_key'] }, options),
    );

    return row.public_key ?? null;
  } catch (error) {
    if (isUnreadable(error)) {
      return null;
    }
    throw error;
  }
}

// One signing service by its address, with what a choice shows of it, or null
// when the account may not read it or it is gone. It names a service that the
// first page of the choices does not hold. Any other failure is thrown. An
// address that is not a signing service's is refused before any request.
async function choiceOf(
  href: string,
  options?: RequestInit,
): Promise<SigningServiceChoice | null> {
  refuseOtherAddress(href);
  try {
    return parseResponse(
      signingServiceChoiceSchema,
      await signingServicesRead(href, { fields: CHOICE_FIELDS }, options),
    );
  } catch (error) {
    if (isUnreadable(error)) {
      return null;
    }
    throw error;
  }
}

export const SigningServiceClient = {
  list,
  choices,
  publicKeyOf,
  choiceOf,
};
