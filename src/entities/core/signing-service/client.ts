import { signingServicesList } from '@pulp-ui/sdk/core/signing-services';
import { type Page } from 'src/entities/plugin/model';
import { asParams, toListRequest } from 'src/entities/plugin/request';
import { parseResponse } from 'src/entities/response-shape';
import {
  type SigningService,
  type SigningServiceChoice,
  type SigningServiceListParams,
  signingServiceChoicePageSchema,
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

export const SigningServiceClient = { list, choices };
